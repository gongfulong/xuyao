import assert from 'node:assert/strict'
import {createDesk} from '../server.mjs'
import {clientFor} from './protocol.mjs'

let time=Date.parse('2026-12-14T23:59:40+08:00')
const clock=()=>time
const {server,setupKey,signingPin}=createDesk(':memory:',clock)
await new Promise(done=>server.listen(0,'127.0.0.1',done))
function session(){
  let cookie=''
  return async(op,b={},status=200)=>{
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/admin/'+op,{
      method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(b)})
    if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
    const data=await res.json()
    assert.equal(res.status,status,op+' '+(data.code||''))
    return data
  }
}
const root=session(),agent=session()
const client=clientFor(server,signingPin,clock)
try{
  const password='test-only-password'
  await root('setup',{setupKey,name:'owner',password})
  const {app}=await root('createApp',{name:'stats'})
  const other=(await root('createApp',{name:'other'})).app
  const {plan}=await root('plan',{app,name:'sample',price:1,days:1,devices:2,instances:2})
  await root('policy',{app,trial:2,noAccounts:0,noRegister:0,ttl:60})
  await root('account',{action:'add',name:'agent',password,allowed:[app],initial:100000000,canTrialCreate:1,canTrialRecords:1})
  await agent('login',{name:'agent',password})
  const profile=await agent('state',{app})
  const issue={app,plan,note:'',count:1}
  const [card]=(await agent('issue',{...issue,quote:profile.plans[0].cost})).keys
  const [second,manual]=(await root('issue',{...issue,count:2})).keys
  const [trial]=(await agent('trialCreate',{app,name:'test',count:1,quota:1,minutes:5,perDevice:1,gap:0})).keys
  const code=(await root('state',{app})).apps.find(x=>x.id===app).code
  const params={app:code,device:'shared',version:'1.0.0'}
  async function use(op,extra={}){
    const data=await client(op,{...params,...extra})
    assert.ok(data.ok,op+' '+(data.code||''))
    return data
  }
  const query=(who,view='daily',extra={},status=200)=>who('usageQuery',{app,view,...extra},status)
  await query(agent,'daily',{app:other},403)
  await query(root,'daily',{start:time-91*86400000},400)
  await query(root,'online',{before:'bad'},400)
  await query(root,'invalid',{},400)
  const first=await use('register',{name:'client-private',password,key:card.key})
  await use('login',{name:'client-private',password,instance:'two'})
  await use('activate',{key:second.key})
  await root('batch',{app,ids:[manual.id,999999],action:'activate'},404)
  assert.equal((await query(root)).rows[0].activated,2)
  await root('card',{app,id:manual.id,action:'activate'})
  const {claim}=await use('trial',{trialCode:trial.key})
  await use('trial',{claim})
  await use('heartbeat',{token:first.token})
  await use('heartbeat',{token:first.token})
  assert.equal((await client('activate',{...params,key:'invalid'})).ok,false)
  const owner=await query(root),mine=await query(agent)
  assert.deepEqual(owner.inventory,{accounts:1,licenses:3,devices:1})
  assert.deepEqual(owner.online,{accounts:1,licenses:2,devices:1,instances:3})
  assert.deepEqual(mine.online,{accounts:1,licenses:1,devices:1,instances:2})
  assert.equal(mine.inventory.licenses,1)
  const day=Date.parse('2026-12-14T00:00:00+08:00')
  assert.deepEqual(owner.rows[0],{day,collected:true,registered:1,activated:3,accounts:1,licenses:2,devices:1,trials:1})
  assert.equal(owner.rows[1].collected,false)
  assert.equal(mine.rows[0].activated,1)
  assert.equal(mine.rows[0].trials,1)
  const live=await query(agent,'online')
  assert.equal(live.rows.length,1)
  assert.equal(live.rows[0].id,card.id)
  assert.equal(live.rows[0].instances,2)
  assert.ok(![first.token,card.key,password,'client-private',trial.key].some(secret=>JSON.stringify(live).includes(secret)))
  assert.deepEqual((await query(root,'regions')).rows,[{day,region:'',devices:1}])
  assert.equal((await query(root,'daily',{app:other})).online.instances,0)
  time+=20000
  await use('heartbeat',{token:first.token})
  await use('trial',{claim})
  const next=await query(agent)
  assert.deepEqual(next.rows[0],{day:day+86400000,collected:true,registered:0,activated:0,accounts:1,licenses:1,devices:1,trials:1})
  assert.deepEqual(next.rows[1],mine.rows[0])
  await use('logout',{token:first.token})
  assert.equal((await query(agent)).online.instances,1)
  await root('policy',{app,online:0})
  assert.equal((await query(agent)).online,null)
  await query(agent,'online',{},403)
  await root('access',{id:2,allowed:[app],canTrialRecords:0})
  assert.equal((await query(agent)).rows[0].trials,null)
  await root('access',{id:2,allowed:[other]})
  await query(agent,'regions',{},403)
  await query(agent,'online',{},403)
  time+=40000
  assert.equal((await query(root)).online.instances,0)
  const past=await query(root,'daily',{start:time-29*86400000})
  assert.equal(past.rows.length,14)
  const older=await query(root,'daily',{start:past.start,end:past.end,before:past.next})
  assert.equal(older.rows[0].day,past.rows.at(-1).day-86400000)
  assert.equal((await root('auditVerify')).valid,true)
  console.log('Daily users, Beijing midnight, online scope, expiry, trials and access changes passed')
}finally{server.close()}
