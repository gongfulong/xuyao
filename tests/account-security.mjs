import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {setTimeout as wait} from 'node:timers/promises'
import {createDesk} from '../server.mjs'
import {totp} from '../lib/mfa.mjs'
import {recover} from '../lib/archive.mjs'
import {recoverOwner} from '../scripts/recover-owner.mjs'

const dir=mkdtempSync(join(tmpdir(),'xy-factor-'))
let server,url,time=Date.now()
const owner={name:'test-admin',password:'fictional-owner'},agent={name:'test-sales',password:'fictional-agent'}
async function start(folder=dir){
  const d=createDesk(join(folder,'keydesk.db'),()=>time)
  server=d.server
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  url='http://127.0.0.1:'+server.address().port+'/api/admin/'
  return d.setupKey
}
async function stop(){
  if(server?.listening)await new Promise(done=>server.close(done))
}
function session(){
  let cookie=''
  return async(op,b={},status=200)=>{
    const r=await fetch(url+op,{method:'POST',headers:{'Content-Type':'application/json',cookie},body:JSON.stringify(b)})
    const result=await r.json()
    assert.equal(r.status,status,op+' '+(result.code||''))
    if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0]
    return result
  }
}
function decode(secret){
  const bits=[...secret].map(c=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5,'0')).join('')
  return Buffer.from(bits.match(/.{8}/g).map(s=>parseInt(s,2)))
}
const otp=secret=>totp(decode(secret),Math.floor(time/30000))
const advance=()=>{time+=61000}
const dbPath=join(dir,'keydesk.db')
function edit(sql){
  const db=new DatabaseSync(dbPath)
  try{db.exec(sql)}finally{db.close()}
}
assert.equal(totp(Buffer.from('12345678901234567890'),1),'287082')
try{
  const a=session(),b=session(),c=session(),d=session()
  await a('setup',{...owner,setupKey:await start()})
  await b('login',owner)
  const {app}=await a('createApp',{name:'audit-test'})
  await a('account',{...agent,action:'add',allowed:[app]})
  await c('login',agent)
  const {plan}=await a('plan',{app,name:'test',days:10,price:0,devices:1})
  const {keys}=await a('issue',{app,plan,count:2,note:'never-log-me'})
  await a('card',{app,id:keys[0].id,action:'activate'})
  await a('card',{app,id:keys[0].id,action:'extend',seconds:3600})
  assert.match((await a('auditQuery',{operation:'card.extend'})).rows[0].detail,/到期 .* → /)
  await a('batch',{app,ids:[keys[0].id,99999],action:'ban'},404)
  assert.equal((await a('state',{app})).cards.find(x=>x.id===keys[0].id).banned,0)
  assert.equal((await a('auditQuery',{operation:'batch.ban',result:'failed'})).rows.length,1)
  const exported=await a('auditExport',{operation:'batch.ban'})
  assert.ok(exported.rows[0].address.endsWith('.*')&&!exported.rows[0].actor.includes(owner.name))
  assert.equal(exported.rows[0].count,0)
  await c('auditVerify',{},403)
  assert.equal((await c('auditQuery',{actor:owner.name})).rows.length,0)
  const other=(await a('createApp',{name:'other'})).app
  await c('exportKeys',{app,ids:[keys[0].id]},403)
  assert.equal((await c('auditNotice')).notice.operation,'exportKeys')
  await a('access',{id:2,allowed:[other]})
  assert.equal((await c('auditQuery',{app})).rows.length,0)
  assert.equal((await c('auditNotice')).notice,null)
  assert.equal((await c('state',{app:other})).securityNotice,null)
  await a('access',{id:2,allowed:[app]})
  const stale=(await a('mfaBegin',{current:owner.password})).secret
  time+=300001
  await a('mfaEnable',{code:otp(stale)},409)
  const {secret}=await a('mfaBegin',{current:owner.password})
  const {codes,emergency}=await a('mfaEnable',{code:otp(secret)})
  assert.equal(new Set(codes).size,10)
  assert.ok(emergency)
  await b('state',{},401)
  await a('state',{},401)
  assert.ok((await a('login',owner)).needsCode)
  assert.equal((await a('info')).logged,false)
  await a('login',{...owner,code:otp(secret)},401)
  advance()
  await a('login',{...owner,code:otp(secret)})
  await b('login',{...owner,code:otp(secret)},401)
  const notice=(await a('auditNotice')).notice
  assert.equal(notice.operation,'login')
  await a('auditSeen',{id:notice.id})
  assert.equal((await a('auditNotice')).notice,null)
  advance()
  await a('mfaPolicy',{current:owner.password,code:otp(secret),required:1})
  await c('state',{},401)
  assert.ok((await c('login',agent)).enroll)
  await c('state',{},403)
  await c('auditQuery',{},403)
  const agentSecret=(await c('mfaBegin',{current:agent.password})).secret
  const enrolled=await c('mfaEnable',{code:otp(agentSecret)})
  assert.equal(enrolled.emergency,null)
  advance()
  await c('login',{...agent,code:otp(agentSecret)})
  await c('mfaDisable',{current:agent.password,code:enrolled.codes[0]},403)
  await c('mfaReset',{id:2,current:agent.password,code:enrolled.codes[0]},403)
  await a('mfaReset',{id:2,current:owner.password,code:otp(secret)})
  await c('state',{},401)
  advance()
  await a('mfaPolicy',{current:owner.password,code:otp(secret),required:0})
  await c('login',agent)
  await a('removeAdmin',{id:2})
  await a('account',{...agent,action:'add',allowed:[app]})
  await c('login',agent)
  assert.equal((await c('auditQuery',{})).rows.length,1)
  const single=(await c('mfaBegin',{current:agent.password})).secret
  await c('mfaEnable',{code:otp(single)})
  advance()
  await c('login',{...agent,code:otp(single)})
  advance()
  const updated=(await c('mfaBegin',{current:agent.password,code:otp(single)})).secret
  await c('mfaEnable',{code:otp(updated)})
  advance()
  await c('login',{...agent,code:otp(updated)})
  advance()
  await c('mfaDisable',{current:agent.password,code:otp(updated)})
  await c('state',{},401)
  await c('login',agent)
  assert.equal((await c('mfaInfo')).enabled,false)
  const check=await a('auditVerify')
  assert.ok(check.valid&&check.checked>10)
  const rows=(await a('auditQuery',{size:100})).rows
  for(const value of [secret,agentSecret,emergency,codes[0],owner.password,keys[0].key,'never-log-me'])
    assert.ok(!JSON.stringify(rows).includes(value))
  const ids=new Set()
  let before
  for(;;){
    const page=await a('auditQuery',{before,size:4})
    for(const row of page.rows){assert.ok(!ids.has(row.id));ids.add(row.id)}
    if(!page.more)break
    before=page.rows.at(-1)
  }
  assert.equal(ids.size,check.checked)
  await a('backupRun')
  let status
  do{await wait(50);status=await a('backupStatus')}while(status.busy)
  assert.equal(status.jobs[0].status,'success')
  const restored=join(dir,'restored')
  recover(join(dir,'backups',status.jobs[0].file),dbPath+'.backup.key',restored)
  await stop()
  const db=readFileSync(dbPath)
  assert.ok(!db.includes(decode(secret))&&!db.includes(Buffer.from(emergency))&&!db.includes(Buffer.from(codes[0].replaceAll('-',''))))
  advance()
  await start(restored)
  await b('login',{...owner,code:otp(secret)})
  assert.ok((await b('auditVerify')).valid)
  await stop()
  await start()
  const attempts=await Promise.all([a,b].map(async post=>{
    try{await post('login',{...owner,code:codes[0]});return true}
    catch(e){if(e.actual!==401)throw e;return false}
  }))
  assert.equal(attempts.filter(Boolean).length,1)
  await stop()
  await start()
  await d('login',{...owner,code:codes[0]},401)
  await d('login',{...owner,code:codes[1]})
  assert.equal((await d('mfaInfo')).remaining,8)
  await stop()
  await assert.rejects(recoverOwner(dir,owner.password,'wrong'))
  await recoverOwner(dir,owner.password,emergency)
  await assert.rejects(recoverOwner(dir,owner.password,emergency))
  await start()
  await a('login',owner)
  assert.equal((await a('mfaInfo')).enabled,false)
  assert.ok((await a('auditVerify')).valid)
  await stop()
  edit("UPDATE audit_events SET detail='altered' WHERE id=2")
  await start()
  await a('login',owner)
  assert.equal((await a('auditVerify')).valid,false)
  await a('backupRun')
  do{await wait(50);status=await a('backupStatus')}while(status.busy)
  assert.equal(status.jobs[0].status,'failed')
  console.log('MFA, recovery, audit integrity, backup, isolation and transactional rollback passed')
}finally{
  await stop()
  rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
