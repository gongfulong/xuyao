import {fail,hash,num,random,str} from './security.mjs'

const grants={
  trialCreate:'canTrialCreate',trialExport:'canTrialExport',trialRecords:'canTrialRecords',
  trialEnable:'canTrialManage',trialDisable:'canTrialManage',trialDelete:'canTrialManage',trialTerminate:'canTrialManage'
}
const digest=(app,value)=>hash('trial:'+app+':'+value)
const denied=()=>fail('试用口令无效或不可领取',403,'TRIAL_INVALID')
const expired=()=>fail('试用已结束或已终止',403,'TRIAL_EXPIRED')
const fields='id,name,note,starts,ends,minutes,quota,used,perDevice,gap,enabled,deleted'
const timestamp=n=>num(n,1,253402300799999)

// Called inside the same immediate transaction as the service audit event.
export function trialService({one,all,run,seal,unseal},now,profile,required){
  function admin(op,b,user){
    const app=num(b.app),owner=user.role==='owner'
    if(op!=='trialList'&&!Object.hasOwn(grants,op))fail('未知试用操作')
    const wallet=owner?null:profile(user.id)
    if(!owner){
      const allowed=op==='trialList'?Object.values(grants).some(k=>wallet[k]):wallet[grants[op]]
      if(!allowed||op==='trialTerminate'&&!wallet.canTrialRecords)fail('未获授权执行此试用操作',403,'FORBIDDEN')
    }
    required(one('SELECT id FROM apps WHERE id=?',app))
    const scope=owner?'app=?':'app=? AND issuer=?',args=owner?[app]:[app,user.identity]
    const find=id=>required(one('SELECT id,digest,sealed FROM trial_codes WHERE '+scope+' AND deleted=0 AND id=?',...args,num(id)))
    const t=now()
    if(op==='trialCreate'){
      const count=num(b.count,1,500),name=str(b.name,40),note=str(b.note??'',120,0)
      const minutes=num(b.minutes,1,525600),quota=num(b.quota,1,100000),perDevice=num(b.perDevice,1,quota)
      const gap=num(b.gap,0,87600),starts=b.starts==null?t:timestamp(b.starts),ends=b.ends==null?null:timestamp(b.ends)
      if(ends!==null&&ends<=Math.max(starts,t))fail('领取截止时间须晚于当前时间及开始时间')
      const custom=str(b.custom??'',64,0)
      if(custom&&(count!==1||!/^[A-Za-z0-9][A-Za-z0-9_-]{11,63}$/.test(custom)))
        fail('自定义口令仅限单个，须为 12 至 64 位字母、数字、下划线或短横线，以字母或数字开头')
      const keys=[]
      for(let i=0;i<count;i++){
        const key=custom||random().slice(0,32),d=digest(app,key)
        if(one('SELECT 1 FROM trial_codes WHERE digest=?',d))fail('该试用口令已使用',409)
        const id=run(`INSERT INTO trial_codes(app,issuer,digest,sealed,name,note,starts,ends,minutes,quota,perDevice,gap)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,app,user.identity,d,seal(key,d),name,note,starts,ends,minutes,quota,perDevice,gap).lastInsertRowid
        keys.push({id,key})
      }
      return {keys}
    }
    if(op==='trialList'||op==='trialRecords'){
      const page=num(b.page??1),size=25,offset=(page-1)*size
      if(op==='trialList'){
        const query=' FROM trial_codes WHERE '+scope
        return {page,size,now:t,total:one('SELECT COUNT(*) AS n'+query,...args).n,
          rows:all('SELECT '+fields+query+' ORDER BY id DESC LIMIT ? OFFSET ?',...args,size,offset)}
      }
      const {id,used}=required(one('SELECT id,used FROM trial_codes WHERE '+scope+' AND id=?',...args,num(b.id)))
      return {page,size,now:t,total:used,
        rows:all(`SELECT id,substr(device,1,12) AS device,started,expires,terminated
          FROM trial_claims WHERE code=? ORDER BY id DESC LIMIT ? OFFSET ?`,id,size,offset)}
    }
    if(op==='trialExport'){
      if(!Array.isArray(b.ids)||!b.ids.length||b.ids.length>500||new Set(b.ids).size!==b.ids.length)
        fail('请勾选 1 至 500 个不同的口令')
      return {keys:b.ids.map(id=>({id,key:unseal(find(id))}))}
    }
    if(op==='trialTerminate'){
      const id=num(b.id)
      required(one('SELECT 1 FROM trial_codes WHERE '+scope+' AND id=(SELECT code FROM trial_claims WHERE id=?)',...args,id))
      if(!run('UPDATE trial_claims SET terminated=? WHERE id=? AND terminated IS NULL AND expires>?',t,id,t).changes)
        fail('该试用已结束',409)
      return {}
    }
    const {id}=find(b.id)
    if(op==='trialDelete')run('UPDATE trial_codes SET deleted=1,enabled=0,sealed=NULL WHERE id=?',id)
    else run('UPDATE trial_codes SET enabled=? WHERE id=?',Number(op==='trialEnable'),id)
    return {}
  }
  function client(b,app,device,pin,t){
    const proof=hash(pin)
    if(b.claim!==undefined){
      if(b.trialCode!==undefined)fail('领取与状态查询不能同时提交')
      const row=one(`SELECT r.id,r.expires,r.terminated FROM trial_claims r JOIN trial_codes c ON c.id=r.code
        WHERE r.id=? AND c.app=? AND r.device=? AND r.proof=?`,num(b.claim),app,device,proof)
      if(!row)denied()
      if(row.terminated!==null||row.expires<=t)expired()
      return {claim:row.id,expires:row.expires}
    }
    if(!b.trialCode)fail('请提供试用口令',403,'TRIAL_REQUIRED')
    const code=one(`SELECT id,deleted,enabled,starts,ends,minutes,gap,perDevice FROM trial_codes
      WHERE app=? AND digest=?`,app,digest(app,str(b.trialCode,64)))
    if(!code||code.deleted||!code.enabled||code.starts>t||code.ends!==null&&code.ends<=t)denied()
    const last=one('SELECT * FROM trial_claims WHERE code=? AND device=? ORDER BY id DESC LIMIT 1',code.id,device)
    if(last){
      if(last.proof!==proof)denied()
      if(last.expires>t&&last.terminated===null)return {claim:last.id,expires:last.expires}
      if(last.expires+code.gap*3600000>t||
        one('SELECT COUNT(*) AS n FROM trial_claims WHERE code=? AND device=?',code.id,device).n>=code.perDevice)denied()
    }
    if(!run('UPDATE trial_codes SET used=used+1 WHERE id=? AND used<quota',code.id).changes)denied()
    const expires=t+code.minutes*60000
    const claim=run('INSERT INTO trial_claims(code,device,proof,started,expires) VALUES(?,?,?,?,?)',
      code.id,device,proof,t,expires).lastInsertRowid
    return {claim,expires}
  }
  return {admin,client}
}
