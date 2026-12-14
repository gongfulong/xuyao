import {createHmac} from 'node:crypto'
import {setImmediate as yieldTurn} from 'node:timers/promises'
import {fail,num,str} from './security.mjs'

const sensitive=new Set(['account','access','suspend','resetAgent','removeAdmin','credit','vouchers','redeem',
  'exportKeys','importKeys','discard','policy','publish','backupSave','mfaEnable','mfaDisable','mfaPolicy',
  'mfaReset','mfaRecover','emergency','trialCreate','trialExport','trialEnable','trialDisable','trialDelete','trialTerminate','auditExport','upload','unpublish','pagePublish','pageWithdraw'])
const actions=new Set(['add','password','note','freeze','thaw','delete','restore','ban','unban','activate',
  'unbind','extend','shorten','setTime','addPoints','deductPoints','setPoints','sell','unsell'])
const columns='id,time,actor,identity,app,operation,target,count,result,address,detail,alert'
const legacy=columns.split(','),located=[...legacy,'region','geoSource']
// Pre-migration rows and offline maintenance have no request location.
function mac(key,prev,row){
  const fields=row.region==null&&row.geoSource==null?legacy:located
  return createHmac('sha256',key).update(JSON.stringify([prev,...fields.map(k=>row[k])])).digest('hex')
}
const positive=n=>Number.isSafeInteger(n)&&n>0?n:null
const globalOps=new Set(['access','resetAgent','suspend','removeAdmin','credit','account','redeem','revoke','vouchers'])
const formatTime=t=>t?new Date(t+28800000).toISOString().slice(0,19).replace('T',' '):'无'

// The head and each linked record are checked. Keep external checkpoints for rollback detection.
export function* auditChecks({one,all},key){
  const end=one('SELECT seq,mac FROM audit_head WHERE id=1')
  const last=one('SELECT id FROM audit_events ORDER BY id DESC LIMIT 1')
  if(!end||end.seq!==(last?.id??0)){yield {valid:false};return}
  let seq=0,prev=''
  while(seq<end.seq){
    const batch=all('SELECT * FROM audit_events WHERE id>? AND id<=? ORDER BY id LIMIT 500',seq,end.seq)
    if(!batch.length){yield {valid:false};return}
    for(const row of batch){
      if(row.id!==++seq||mac(key,prev,row)!==row.mac){yield {valid:false,at:seq};return}
      prev=row.mac
    }
    yield null
  }
  yield {valid:prev===end.mac,checked:seq,checkpoint:prev}
}

export function createAudit(store,key,now){
  const {one,all,run,transaction}=store
  const account=name=>one('SELECT a.id,a.name,s.identity FROM admins a JOIN admin_security s ON a.id=s.admin WHERE a.name=?',name)
  function record({user,actor,app,operation,target,count=1,result='ok',location,address='',detail='',alert=false}){
    const head=one('SELECT seq,mac FROM audit_head WHERE id=1')
    if(!head)fail('审计链缺失，请校验备份',503,'AUDIT')
    const row={id:head.seq+1,time:now(),actor:user?.name??actor??'系统',identity:user?.identity??'',
      app:positive(app),operation,target:positive(target),count,result,address,detail,
      alert:Number(alert||sensitive.has(operation.split('.')[0])||operation.endsWith('.delete'))}
    if(location){
      row.address=location.address
      row.region=location.region
      row.geoSource=location.geoSource
    }
    const fields=location?located:legacy
    const digest=mac(key,head.mac,row)
    run('INSERT INTO audit_events('+fields.join(',')+',mac) VALUES('+fields.map(()=>'?').join(',')+',?)',...fields.map(k=>row[k]),digest)
    run('UPDATE audit_head SET seq=?,mac=? WHERE id=1',row.id,digest)
    return row.id
  }
  // Only server-defined actions and numeric identifiers may cross this boundary.
  function event(user,op,b,location,output={},result='ok',previous){
    const action=['card','batch','account'].includes(op)&&actions.has(b.action)?'.'+b.action:''
    const app=globalOps.has(op)?null:positive(output.app)??positive(b.app)
    const target=positive(output.batch)??positive(b.id)??positive(output.plan)??positive(b.plan)
    const count=result==='failed'?0:positive(output.count)??output.keys?.length??(Array.isArray(b.ids)?b.ids.length:1)
    const detail=[]
    if(op==='credit'&&Number.isSafeInteger(b.amount))detail.push('余额变动 '+b.amount/1e8+' 元')
    if(op==='batch'||op==='exportKeys'||op==='trialExport'){
      const ids=Array.isArray(b.ids)?b.ids.slice(0,500).filter(positive):[]
      if(ids.length)detail.push('编号 '+ids.join(','))
    }
    if((op==='issue'||op==='trialCreate')&&output.keys?.length)detail.push('编号 '+output.keys[0].id+'–'+output.keys.at(-1).id)
    if(previous){
      const after=cardState(b.id)
      if(previous.expires!==after.expires)detail.push('到期 '+formatTime(previous.expires)+' → '+formatTime(after.expires))
      if(previous.remaining!==after.remaining)detail.push('点数 '+previous.remaining+' → '+after.remaining)
    }
    for(const [k,label] of [['points','点数'],['seconds','秒'],['days','天']])
      if(['card','batch'].includes(op)&&Number.isSafeInteger(b[k]))detail.push(b[k]+' '+label)
    return record({user,operation:op+action,app,target,location,count,detail:detail.join(' · '),result})
  }
  function cardState(id){
    if(positive(id))return one('SELECT expires,remaining FROM cards WHERE id=?',id)
  }
  function failure(op,user,location,b={}){
    if(!user&&op!=='login')return
    if(!/^[a-zA-Z]{1,28}$/.test(op))return
    transaction(()=>{
      if(op==='login')record({operation:op,user,actor:'未识别账号',location,result:'failed',alert:true})
      else event(user,op,b,location,{},'failed')
    })
  }
  function visibleEvents(user){
    const where=[],args=[]
    const filter=(sql,...values)=>{where.push(sql);args.push(...values)}
    if(user.id!==1){
      filter('identity=?',user.identity)
      filter('(app IS NULL OR NOT EXISTS(SELECT 1 FROM admin_apps WHERE admin=?) OR app IN(SELECT app FROM admin_apps WHERE admin=?))',user.id,user.id)
    }
    return {where,args,filter}
  }
  function query(user,b){
    const {where,args,filter}=visibleEvents(user)
    if(b.app!=null)filter('app=?',num(b.app))
    if(b.region)filter('region=?',str(b.region,64).toUpperCase())
    if(b.actor)filter('actor=?',str(b.actor,32))
    if(b.operation)filter('operation=?',str(b.operation,48))
    if(b.target!=null)filter('target=?',num(b.target))
    if(b.result)filter('result=?',str(b.result,10))
    if(b.alert)filter('alert=1')
    if(b.from!=null)filter('time>=?',num(b.from,0,8640000000000000))
    if(b.to!=null)filter('time<=?',num(b.to,0,8640000000000000))
    if(b.from!=null&&b.to!=null&&b.from>b.to)fail('开始时间不能晚于结束时间')
    if(b.keyword)filter("instr(actor||' '||operation||' '||detail,?)>0",str(b.keyword,48))
    if(b.before)filter('(time,id)<(?,?)',num(b.before.time,0,8640000000000000),num(b.before.id))
    const size=num(b.size??25,1,100)
    const rows=all(`SELECT id,time,actor,app,operation,target,count,result,address,region,geoSource,detail,alert FROM audit_events
      ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY time DESC,id DESC LIMIT ?`,...args,size+1)
    return {rows:rows.slice(0,size),more:rows.length>size}
  }
  function latest(user){
    const {where,args,filter}=visibleEvents(user)
    filter('alert=1 AND id>(SELECT seen FROM admin_security WHERE admin=?)',user.id)
    return one(`SELECT id,time,operation,result FROM audit_events WHERE ${where.join(' AND ')}
      ORDER BY id DESC LIMIT 1`,...args)??null
  }
  async function verify(){
    for(const result of auditChecks(store,key)){
      if(result)return result
      await yieldTurn()
    }
  }
  return {account,record,event,failure,query,latest,verify,cardState}
}
