import {createHmac,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto'
import {equal,hash,password,passwordHash,fail,num} from './security.mjs'

const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
function base32(buf){
  let value=0,bits=0,result=''
  for(const byte of buf){
    value=(value<<8)|byte
    bits+=8
    while(bits>=5){bits-=5;result+=alphabet[(value>>>bits)&31]}
  }
  return result
}
export function totp(secret,step){
  const counter=Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const digest=createHmac('sha1',secret).update(counter).digest()
  return String((digest.readUInt32BE(digest[19]&15)&0x7fffffff)%1000000).padStart(6,'0')
}
function counterFor(secret,code,time,previous=-1){
  if(typeof code!=='string'||!/^\d{6}$/.test(code))return null
  const current=Math.floor(time/30000)
  for(const step of [current,current-1,current+1]){
    if(step>=0&&step>previous&&equal(totp(secret,step),code))return step
  }
  return null
}
function seal(secret,identity,key){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
  cipher.setAAD(Buffer.from(identity))
  const body=Buffer.concat([cipher.update(secret),cipher.final()])
  return Buffer.concat([iv,cipher.getAuthTag(),body])
}
export function openFactor(row,key){
  const data=Buffer.from(row.secret)
  const dec=createDecipheriv('aes-256-gcm',key,data.subarray(0,12))
  dec.setAAD(Buffer.from(row.identity))
  dec.setAuthTag(data.subarray(12,28))
  return Buffer.concat([dec.update(data.subarray(28)),dec.final()])
}
export function clearFactor(run,id){
  run('DELETE FROM recovery_codes WHERE admin=?',id)
  run('UPDATE admin_security SET secret=NULL,last_step=NULL,emergency=NULL WHERE admin=?',id)
}

export function factors({store,audit,key,now,sessions,limit}){
  const {one,run,transaction}=store
  const state=id=>one('SELECT * FROM admin_security WHERE admin=?',id)
  const required=id=>id!==1&&!!state(1).required
  const deny=()=>fail('验证码无效、已使用或已过期',401,'MFA_CODE')
  function forget(name,except){
    for(const [id,s] of sessions)if(s.name===name&&id!==except)sessions.delete(id)
  }
  function consume(row,code){
    if(typeof code!=='string'||code.length>40)deny()
    const recovery=code.replaceAll('-','').toLowerCase()
    if(/^[a-f0-9]{24}$/.test(recovery)){
      if(!run('DELETE FROM recovery_codes WHERE admin=? AND digest=?',row.admin,hash(recovery)).changes)deny()
      return true
    }
    const step=counterFor(openFactor(row,key),code,now(),row.last_step??-1)
    if(step===null||!run('UPDATE admin_security SET last_step=? WHERE admin=? AND (last_step IS NULL OR last_step<?)',step,row.admin,step).changes)deny()
    return false
  }
  function login(user,code,location){
    const row=state(user.id)
    if(row.secret&&!code)return {needsCode:true}
    const recovered=row.secret&&consume(row,code)
    const enroll=required(user.id)&&!row.secret
    const moved=!!row.last_ip&&row.last_ip!==location.address
    if(!enroll)run('UPDATE admin_security SET last_ip=? WHERE admin=?',location.address,user.id)
    audit.record({user,location,operation:recovered?'mfaRecover':enroll?'enrollment':'login',alert:moved,detail:moved?'登录来源发生变化':''})
    if(recovered)forget(user.name)
    return {enroll}
  }
  function info(user){
    const row=state(user.id)
    return {enabled:!!row.secret,required:required(user.id),forceAgents:user.id===1&&!!row.required,
      remaining:one('SELECT count(*) n FROM recovery_codes WHERE admin=?',user.id).n}
  }
  async function handle(op,b,user,session,sid,location){
    if(op==='mfaInfo')return info(user)
    limit('factor:'+user.identity,10)
    if(op==='mfaEnable'){
      const pending=session.pending
      if(!pending||pending.until<=now()||pending.identity!==user.identity)fail('请重新开始绑定',409)
      const step=counterFor(pending.secret,b.code,now())
      if(step===null)deny()
      const codes=Array.from({length:10},()=>randomBytes(12).toString('hex'))
      const emergency=user.id===1?randomBytes(32).toString('hex'):null
      transaction(()=>{
        clearFactor(run,user.id)
        run('UPDATE admin_security SET secret=?,last_step=?,emergency=? WHERE admin=?',
          seal(pending.secret,user.identity,key),step,emergency?hash(emergency):null,user.id)
        for(const code of codes)run('INSERT INTO recovery_codes VALUES(?,?)',user.id,hash(code))
        audit.record({user,operation:op,location})
      })
      forget(user.name)
      return {codes:codes.map(code=>code.match(/.{6}/g).join('-')),emergency}
    }
    const admin=one('SELECT password FROM admins WHERE id=?',user.id)
    if(!equal(await passwordHash(password(b.current),admin.password.split(':')[0]),admin.password))fail('当前密码错误',403)
    if(sessions.get(sid)!==session||session.until<=now()||
      !one('SELECT 1 FROM admins WHERE id=? AND password=?',user.id,admin.password))fail('请重新登录',401,'LOGIN')
    let invalidate
    const result=transaction(()=>{
      const row=state(user.id)
      if(row.secret)consume(row,b.code)
      if(op==='mfaBegin'){
        const secret=randomBytes(20)
        session.pending={secret,identity:user.identity,until:now()+300000}
        audit.record({user,operation:op,location})
        return {secret:base32(secret),id:user.id}
      }
      if(!row.secret)fail('请先绑定验证器',403)
      if(op==='mfaDisable'){
        if(required(user.id))fail('已强制要求双因素认证',403)
        clearFactor(run,user.id)
        invalidate=user.name
      }else if(user.id===1&&op==='mfaPolicy'){
        run('UPDATE admin_security SET required=? WHERE admin=1',num(b.required,0,1))
      }else if(user.id===1&&op==='mfaReset'){
        const target=one('SELECT name FROM admins WHERE id=?',num(b.id,2))
        if(!target)fail('管理员不存在',404)
        clearFactor(run,b.id)
        invalidate=target.name
      }else fail('无权执行该操作',403)
      audit.record({user,location,operation:op,target:op==='mfaReset'?b.id:user.id,detail:op==='mfaPolicy'?(b.required?'强制绑定':'取消强制'):''})
      return {}
    })
    if(invalidate)forget(invalidate)
    if(op==='mfaPolicy')for(const [id,s] of sessions)if(s.name!==user.name)sessions.delete(id)
    return result
  }
  return {handle,login,info}
}
