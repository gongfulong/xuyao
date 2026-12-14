import assert from 'node:assert/strict'
import {createDesk} from '../server.mjs'
import {storage} from '../lib/storage.mjs'
import {trialService} from '../lib/trials.mjs'
import {clientFor} from './protocol.mjs'

let now=Date.now()
const clock=()=>now
const {server,setupKey,signingPin}=createDesk(':memory:',clock)
await new Promise(done=>server.listen(0,'127.0.0.1',done))
function session(){
  let cookie=''
  return async(op,b={},ok=true)=>{
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/admin/'+op,{
      method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify(b)})
    if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
    const data=await res.json()
    assert.ok(res.status<500&&data.ok===ok,op+' '+(data.code||''))
    return data
  }
}
const owner=session(),agent=session(),peer=session()
const sign=()=>clientFor(server,signingPin,clock)
try{
  const password='temporary-test-only'
  await owner('setup',{name:'root',password,setupKey})
  const {app}=await owner('createApp',{name:'demo'})
  const {app:other}=await owner('createApp',{name:'second'})
  const {apps}=await owner('state',{app})
  const code=id=>apps.find(x=>x.id===id).code
  const data={app,name:'batch',count:30,minutes:2,quota:2,perDevice:2,gap:1}
  const add={action:'add',password,allowed:[app]}
  await owner('account',{...add,name:'agent',canAddAdmin:1})
  await owner('account',{...add,name:'peer',canTrialExport:1,canTrialRecords:1,canTrialManage:1})
  await agent('login',{name:'agent',password})
  await peer('login',{name:'peer',password})
  await agent('trialCreate',data,false)
  const grant=extra=>owner('access',{id:2,allowed:[app],...extra})
  await grant({canTrialCreate:1})
  await agent('account',{...add,name:'bad',canTrialExport:1},false)
  await agent('trialCreate',{...data,app:other},false)
  await agent('trialCreate',{...data,count:501},false)
  await agent('trialCreate',{...data,count:1,custom:'=bad-formula'},false)
  const before=await agent('state',{app})
  const {keys}=await agent('trialCreate',data)
  assert.equal(new Set(keys.map(x=>x.key)).size,30)
  const {id,key:trialCode}=keys[0],ids=keys.map(k=>k.id)
  const list=await agent('trialList',{app})
  assert.equal(list.rows.length,25)
  assert.equal((await agent('trialList',{app,page:2})).rows.length,5)
  assert.ok(!JSON.stringify(list).includes(trialCode))
  await agent('trialExport',{app,ids},false)
  await agent('trialDisable',{app,id},false)
  await agent('trialRecords',{app,id},false)
  await grant({canTrialExport:1,canTrialRecords:1,canTrialManage:1})
  assert.ok(JSON.stringify((await agent('trialExport',{app,ids})).keys)===JSON.stringify(keys))
  await agent('trialExport',{app,ids:[id,id]},false)
  await owner('trialExport',{app:other,ids},false)
  await peer('trialExport',{app,ids},false)
  await peer('trialDisable',{app,id},false)
  await peer('trialRecords',{app,id},false)
  const client=sign(),params={app:code(app),version:'1.0.0',device:'dev'}
  const post=(extra={},send=client)=>send('trial',{...params,...extra})
  assert.equal((await post()).code,'TRIAL_DISABLED')
  for(const id of [app,other])await owner('policy',{app:id,trial:2})
  assert.equal((await post()).code,'TRIAL_REQUIRED')
  assert.equal((await post({trialCode,app:code(other)})).code,'TRIAL_INVALID')
  const attempts=await Promise.all(Array.from({length:5},()=>post({trialCode})))
  const {claim,expires}=attempts[0]
  assert.ok(claim&&attempts.every(x=>x.claim===claim&&x.expires===now+120000))
  assert.equal((await post({trialCode},sign())).code,'TRIAL_INVALID')
  assert.equal((await post({claim},sign())).code,'TRIAL_INVALID')
  assert.equal((await post({claim,device:'other'})).code,'TRIAL_INVALID')
  assert.equal((await post({claim,app:code(other)})).code,'TRIAL_INVALID')
  assert.equal((await agent('trialRecords',{app,id})).total,1)
  await agent('trialDisable',{app,id})
  assert.equal((await post({trialCode,device:'new'})).code,'TRIAL_INVALID')
  assert.equal((await post({claim})).expires,expires)
  await agent('trialEnable',{app,id})
  now=expires
  assert.equal((await post({claim})).code,'TRIAL_EXPIRED')
  assert.equal((await post({trialCode})).code,'TRIAL_INVALID')
  now+=3600000
  const second=await post({trialCode})
  assert.ok(second.claim>claim)
  await agent('trialDelete',{app,id})
  await agent('trialExport',{app,ids},false)
  assert.ok((await post({claim:second.claim})).ok)
  await peer('trialTerminate',{app,id:second.claim},false)
  await grant({canTrialRecords:0})
  await agent('trialTerminate',{app,id:second.claim},false)
  await grant({canTrialRecords:1})
  await agent('trialTerminate',{app,id:second.claim})
  assert.equal((await post({claim:second.claim})).code,'TRIAL_EXPIRED')
  const custom={...data,custom:keys[2].key+'A',count:1,starts:now+1000,ends:now+5000,quota:1,perDevice:1}
  const single=(await owner('trialCreate',custom)).keys[0]
  await owner('trialCreate',custom,false)
  assert.equal((await post({trialCode:single.key})).code,'TRIAL_INVALID')
  now+=1000
  const race=await Promise.all(Array.from({length:8},(_,i)=>post({trialCode:single.key,device:'race'+i})))
  assert.equal(race.filter(r=>r.ok).length,1)
  assert.equal((await owner('trialRecords',{app,id:single.id})).total,1)
  const ending=(await owner('trialCreate',{...custom,custom:''})).keys[0]
  now+=4000
  assert.equal((await post({trialCode:ending.key})).code,'TRIAL_INVALID')
  const many=(await owner('trialCreate',{...data,count:1,quota:40,perDevice:1,gap:0})).keys[0]
  const issued=await Promise.all(Array.from({length:26},(_,i)=>post({trialCode:many.key,device:'many'+i})))
  assert.ok(issued.every(x=>x.ok))
  const head=await owner('trialRecords',{app,id:many.id})
  const tail=await owner('trialRecords',{app,id:many.id,page:2})
  assert.equal(head.rows.length,25)
  assert.equal(tail.rows.length,1)
  assert.equal(head.total,26)
  assert.ok(head.rows.every(r=>r.id>tail.rows[0].id&&r.device.length===12&&!r.proof))
  now+=120000
  assert.equal((await post({trialCode:many.key,device:'many0'})).code,'TRIAL_INVALID')
  const after=await agent('state',{app})
  assert.equal(after.wallet.balance,before.wallet.balance)
  assert.deepEqual(after.ledger,before.ledger)
  assert.equal(after.cards.length,0)
  await grant({allowed:[other]})
  await agent('trialRecords',{app,id},false)
  await owner('policy',{app,strict:1})
  assert.equal((await post({trialCode})).code,'UPDATE_REQUIRED')
  await owner('policy',{app,strict:0})
  await owner('rule',{app,kind:'ip',value:'127.0.0.1'})
  assert.equal((await post({trialCode})).code,'BLOCKED')
  assert.ok(!JSON.stringify(await owner('auditQuery')).includes(trialCode))
  assert.ok((await owner('auditVerify')).valid)
  console.log('Trial policy, quotas, device proof, pagination, independent grants, isolation and audit passed')
}finally{server.close()}

// Inject failures after the first insert and after the quota increment.
const store=storage(':memory:')
try{
  const {one,run,all,transaction}=store
  run("INSERT INTO apps(name,code) VALUES('demo','app')")
  const admin={role:'agent',id:2,identity:'test'}
  const service=trialService(store,clock,()=>({canTrialCreate:1,canTrialRecords:1}),row=>{assert.ok(row);return row})
  const create=()=>service.admin('trialCreate',{app:1,name:'sample',minutes:1,quota:25000,perDevice:1,gap:0,count:2},admin)
  run("CREATE TEMP TRIGGER break_batch BEFORE INSERT ON trial_codes WHEN (SELECT count(*) FROM trial_codes)=1 BEGIN SELECT RAISE(ABORT,'batch'); END")
  assert.throws(()=>transaction(create),/batch/)
  assert.equal(one('SELECT count(*) AS n FROM trial_codes').n,0)
  run('DROP TRIGGER break_batch')
  const [{id,key}]=transaction(create).keys
  run("CREATE TEMP TRIGGER break_claim BEFORE INSERT ON trial_claims BEGIN SELECT RAISE(ABORT,'claim'); END")
  assert.throws(()=>transaction(()=>service.client({trialCode:key},1,'device','proof',now)),/claim/)
  assert.equal(one('SELECT used FROM trial_codes WHERE id=?',id).used,0)
  run('DROP TRIGGER break_claim')
  transaction(()=>{
    run(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<20000)
      INSERT INTO trial_claims(code,device,proof,started,expires) SELECT ?,i,'test',?,? FROM n`,id,now,now+60000)
    run('UPDATE trial_codes SET used=20000 WHERE id=?',id)
  })
  const plan=all('EXPLAIN QUERY PLAN SELECT * FROM trial_claims WHERE code=? ORDER BY id DESC LIMIT 25 OFFSET 19000',id)
  assert.ok(plan.some(r=>r.detail.includes('claim_by_code')))
  const samples=[]
  let bytes=0
  for(let i=0;i<100;i++){
    const page=1+i*8,begin=performance.now()
    const result=transaction(()=>service.admin('trialRecords',{app:1,id,page},admin))
    samples.push(performance.now()-begin)
    assert.equal(result.rows[0].id,20000-(page-1)*25)
    bytes=Math.max(bytes,Buffer.byteLength(JSON.stringify(result)))
  }
  const reused={...admin,identity:'replacement'}
  assert.equal(service.admin('trialList',{app:1},reused).total,0)
  console.log('Trial rollback, issuer reuse and indexed 20k claims passed. P95 ms',samples.sort((a,b)=>a-b)[94].toFixed(3),'max bytes',bytes)
}finally{store.close()}
