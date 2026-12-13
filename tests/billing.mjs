import {clientFor} from './protocol.mjs'
import assert from 'node:assert/strict'
import {createDesk} from '../server.mjs'
let time=Date.now()
const {server,setupKey,signingPin}=createDesk(':memory:',()=>time)
await new Promise(done=>server.listen(0,'127.0.0.1',done))
const url='http://127.0.0.1:'+server.address().port+'/api/'
function session(type='admin'){
  let cookie=''
  return async(op,b={})=>{
    const r=await fetch(url+type+'/'+op,{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify(b)})
    if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0]
    const response=await r.json()
    assert.notEqual(response.code,'SERVER')
    return response
  }
}
const owner=session(),agent=session(),client=clientFor(server,signingPin,()=>time)
const check=r=>{assert.ok(r.ok,JSON.stringify(r));return r}
try{
  const current='test-password-A'
  check(await owner('setup',{name:'main',password:current,setupKey}))
  const {app}=check(await owner('createApp',{name:'test'}))
  const terms={app,days:65/86400,devices:1,price:123.456789,instances:2,format:'mixed',prefix:'Quick',name:'短时卡',points:9,loginCost:1,interval:10}
  const {plan}=check(await owner('plan',terms))
  const free=check(await owner('plan',{...terms,name:'免费',price:0})).plan
  const secret=check(await owner('plan',{...terms,name:'自用'})).plan
  const credentials={name:'sales',password:'agent-password-A'}
  check(await owner('account',{...credentials,current,action:'add',allowed:[app],rate:9000,selection:[{id:plan,rate:5000},{id:free,rate:0}],rights:['ban']}))
  check(await agent('login',credentials))
  const state=()=>agent('state',{app})
  const scoped=check(await state())
  const counts=s=>[s.onlineLicenses,s.onlineDevices,s.online]
  assert.deepEqual(counts(scoped),[0,0,0])
  assert.deepEqual(scoped.plans.map(p=>p.id),[plan,free])
  assert.equal(scoped.wallet.balance,0)
  const quote=61728395
  assert.equal(scoped.plans[0].cost,quote)
  const issue={app,plan,count:1,note:'test',quote}
  assert.equal((await agent('issue',issue)).code,'INSUFFICIENT_BALANCE')
  assert.equal((await agent('issue',{...issue,plan:free})).code,'UNPRICED')
  assert.equal((await agent('issue',{...issue,plan:secret})).code,'PLAN_FORBIDDEN')
  assert.equal((await agent('credit',{id:2,amount:quote})).ok,false)
  const vouchers=check(await owner('vouchers',{amount:quote,count:2})).keys
  check(await owner('revoke',{id:vouchers[1].id}))
  const redeem=i=>agent('redeem',{code:vouchers[i].key})
  assert.equal((await redeem(1)).ok,false)
  assert.equal((await Promise.all([redeem(0),redeem(0)])).filter(x=>x.ok).length,1)
  assert.equal((await owner('removeAdmin',{id:2})).ok,false)
  assert.equal((await agent('issue',{...issue,quote:1})).ok,false)
  assert.equal((await agent('issue',{...issue,note:'x'.repeat(101)})).ok,false)
  assert.equal((await state()).wallet.balance,quote)
  const attempts=await Promise.all([agent('issue',issue),agent('issue',issue)])
  assert.equal(attempts.filter(r=>r.code==='INSUFFICIENT_BALANCE').length,1)
  const [{id,key}]=attempts.find(r=>r.ok).keys
  assert.ok(key.startsWith('Quick'))
  const after=await state()
  assert.equal(after.wallet.balance,0)
  assert.equal(after.wallet.spent,quote)
  assert.equal(after.ledger.length,2)
  const code=(await owner('state',{app})).apps[0].code
  const login={app:code,device:'test-device',key}
  const first=check(await client('activate',login))
  assert.equal(first.expires,time+65000)
  assert.equal(first.remaining,8)
  check(await client('activate',{...login,instance:'2'}))
  const ownKey=check(await owner('issue',{app,plan:secret,count:1})).keys[0].key
  check(await client('activate',{...login,key:ownKey,device:'owner-device'}))
  assert.deepEqual(counts(check(await state())),[1,1,2])
  check(await owner('policy',{app,online:0}))
  assert.deepEqual(counts(check(await state())),[undefined,undefined,undefined])
  check(await owner('policy',{app,online:1}))
  const live=check(await state())
  assert.deepEqual(counts(live),[1,1,2])
  assert.ok(!('bindings' in live))
  assert.equal((await client('activate',{...login,instance:'3'})).code,'INSTANCE_LIMIT')
  time+=11000
  assert.equal(check(await client('heartbeat',{...login,token:first.token})).remaining,6)
  check(await agent('card',{app,id,action:'ban'}))
  assert.deepEqual(counts(check(await state())),[0,0,0])
  assert.equal((await client('activate',login)).code,'BANNED')
  assert.equal((await agent('card',{app,id,action:'unban'})).ok,false)
  check(await owner('card',{app,id,action:'unban'}))
  const update=check(await owner('plan',{...terms,id:plan,price:500}))
  const changed=await state()
  assert.equal(changed.plans.find(p=>p.id===update.plan).cost,250000000)
  assert.equal(changed.cards[0].price,terms.price)
  assert.equal((await agent('issue',issue)).ok,false)
  time+=55000
  assert.equal((await client('activate',login)).code,'EXPIRED')
  const rows=[{key:'XY-AaBb-1234-CcDd-5678',expires:time+90000},{key:'XY-AaBb-1234-CcDd-5679',expires:time+81000}]
  const request={app,plan:free,rows}
  assert.deepEqual(check(await owner('checkImport',request)).errors,['',''])
  const invalid={...request,rows:[rows[0],rows[0],{...rows[1],expires:time-1}]}
  assert.deepEqual(check(await owner('checkImport',invalid)).errors.map(Boolean),[false,true,true])
  assert.equal((await owner('importKeys',invalid)).ok,false)
  assert.equal(check(await owner('importKeys',request)).count,2)
  assert.equal((await owner('importKeys',request)).ok,false)
  const ids=check(await owner('lookup',{app,keys:rows.map(r=>r.key)})).ids
  assert.deepEqual(check(await owner('exportKeys',{app,ids})).keys.map(k=>k.key),rows.map(r=>r.key))
  assert.ok(!JSON.stringify(await owner('state',{app})).includes(rows[0].key))
  const extra=check(await owner('issue',{...issue,plan:free})).keys[0]
  check(await owner('batch',{app,ids:[extra.id,ids[0]],action:'extend',seconds:7}))
  time+=10000
  assert.equal(check(await client('activate',{...login,key:extra.key})).expires,time+72000)
  assert.equal(check(await client('activate',{...login,key:rows[0].key})).expires,rows[0].expires+7000)
  time+=72000
  assert.equal((await client('activate',{...login,key:rows[1].key})).code,'EXPIRED')
  check(await owner('versionSave',{app,number:'1.0.0.0',enabled:1}))
  check(await owner('policy',{app,trial:1,noRegister:0,noAccounts:0,noKeys:1,strict:1}))
  assert.equal((await client('trial',login)).code,'UPDATE_REQUIRED')
  const account={app:code,device:'second-device',name:'customer',password:'test-customer-password',version:'1.0.0'}
  check(await client('trial',account))
  const another=check(await owner('issue',{...issue,plan:free})).keys[0]
  check(await client('register',{...account,key:another.key}))
  assert.equal((await client('login',{...account,password:'incorrect-credentials'})).ok,false)
  check(await client('login',account))
  // The current grant, app scope and ownership apply to every card in a batch.
  const batch=(action,ids=[id],fields={})=>agent('batch',{app,ids,action,...fields})
  for(const op of ['unban','freeze','delete','restore','note','sell','extend','shorten','setTime','activate','addPoints','deductPoints','setPoints'])
    assert.equal((await batch(op)).code,'OWNER_ONLY')
  assert.equal((await batch('ban',[id,extra.id])).code,'CARD_FORBIDDEN')
  assert.equal((await state()).cards[0].banned,0)
  assert.equal((await batch('ban',[id],{app:app+1})).code,'APP_FORBIDDEN')
  assert.equal(check(await batch('ban',[id,id])).count,1)
  assert.equal((await state()).cards[0].banned,1)
  const grant=rights=>owner('access',{id:2,allowed:[app],rate:9000,rights})
  check(await grant(['unban','unbind','delete']))
  assert.equal((await batch('ban')).code,'OWNER_ONLY')
  check(await batch('unban'))
  const bound=check(await state())
  assert.equal(bound.cards[0].bound,1)
  assert.ok(!('bindings' in bound))
  check(await batch('unbind'))
  assert.equal((await state()).cards[0].bound,0)
  const before=check(await owner('state',{app})).batches.length
  assert.equal((await batch('delete',[id,extra.id])).code,'CARD_FORBIDDEN')
  assert.equal((await owner('state',{app})).batches.length,before)
  check(await batch('delete'))
  assert.equal((await state()).cards.length,0)
  assert.equal((await batch('unban')).code,'CARD_FORBIDDEN')
  assert.equal((await owner('state',{app})).batches.length,before+1)

  // The same edit permissions apply to individual cards and to whole batches.
  const timed=check(await owner('plan',{app,name:'时长',devices:1,price:1,days:1})).plan
  const edits=['shorten','setTime','activate','addPoints','deductPoints','setPoints','note']
  check(await owner('access',{id:2,allowed:[app],rate:9000,selection:'all',rights:edits}))
  check(await owner('credit',{id:2,amount:1e9}))
  const issueOne=async plan=>{
    const quote=check(await state()).plans.find(p=>p.id===plan).cost
    return check(await agent('issue',{app,plan,count:1,quote})).keys[0]
  }
  const pointCard=await issueOne(secret),plain=await issueOne(timed)
  const pair=[pointCard.id,plain.id]
  const readCard=async id=>check(await state()).cards.find(c=>c.id===id)
  const edit=(action,fields={})=>agent('card',{app,id:pointCard.id,action,...fields})
  const balance=(await state()).wallet.balance
  assert.equal((await edit('extend',{seconds:1})).code,'OWNER_ONLY')
  assert.equal((await batch('addPoints',pair,{points:2})).ok,false)
  assert.equal((await readCard(pointCard.id)).remaining,9)
  assert.equal((await batch('setPoints',[pointCard.id,extra.id],{points:1})).code,'CARD_FORBIDDEN')
  check(await edit('addPoints',{points:4}))
  assert.equal((await readCard(pointCard.id)).remaining,13)
  check(await batch('deductPoints',[pointCard.id],{points:3}))
  assert.equal((await readCard(pointCard.id)).remaining,10)
  for(const points of [-1,0,1.5,11])assert.equal((await edit('deductPoints',{points})).ok,false)
  assert.equal((await edit('addPoints',{points:2147483647})).ok,false)
  check(await edit('setPoints',{points:0}))
  assert.equal((await batch('activate',[plain.id,pointCard.id])).ok,false)
  assert.equal((await readCard(plain.id)).activated,null)
  check(await edit('setPoints',{points:20}))
  check(await batch('note',pair,{note:'已核实'}))
  check(await batch('setTime',pair,{seconds:180}))
  assert.equal((await edit('setTime',{expires:time+10000})).ok,false)
  assert.equal((await edit('shorten',{seconds:180})).ok,false)
  check(await batch('shorten',pair,{seconds:30}))
  assert.equal((await readCard(plain.id)).expires,null)
  check(await batch('activate',pair))
  for(const card of (await state()).cards){
    assert.equal(card.note,'已核实')
    assert.equal(card.activated,time)
    assert.equal(card.expires,time+150000)
  }
  assert.deepEqual(counts(await state()),[0,0,0])
  assert.equal((await edit('activate')).ok,false)
  time+=10000
  assert.equal((await edit('shorten',{seconds:140})).ok,false)
  check(await edit('shorten',{seconds:20}))
  assert.equal((await readCard(pointCard.id)).expires,time+120000)
  check(await edit('setTime',{seconds:30}))
  assert.equal((await readCard(pointCard.id)).expires,time+30000)
  check(await batch('setTime',pair,{expires:time+45000}))
  assert.equal((await readCard(pointCard.id)).expires,time+45000)
  check(await owner('policy',{app,noKeys:0,strict:0}))
  const logged=check(await client('activate',{...login,key:pointCard.key,version:'1.0.0'}))
  assert.equal(logged.expires,time+45000)
  assert.equal(logged.remaining,19)
  check(await edit('deductPoints',{points:19}))
  assert.equal((await client('heartbeat',{...login,token:logged.token,version:'1.0.0'})).code,'SESSION_EXPIRED')
  assert.deepEqual(counts(await state()),[0,0,0])
  assert.equal((await state()).wallet.balance,balance)
  check(await grant([]))
  for(const op of edits){
    assert.equal((await batch(op,pair)).code,'OWNER_ONLY')
    assert.equal((await edit(op)).code,'OWNER_ONLY')
  }
  check(await owner('suspend',{id:2,disabled:1}))
  assert.equal((await state()).code,'LOGIN')
  assert.equal((await agent('login',credentials)).ok,false)
  console.log('Billing, agent access and client policy checks passed')
}finally{server.close()}
