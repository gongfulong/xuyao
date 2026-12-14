import assert from 'node:assert/strict'
import {generateKeyPairSync,randomBytes} from 'node:crypto'
import {existsSync,readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync,unlinkSync,readdirSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as pause} from 'node:timers/promises'
import {DatabaseSync} from 'node:sqlite'
import {nextBackup} from '../lib/backup.mjs'
import {recover} from '../lib/archive.mjs'
import {snapshot} from '../scripts/snapshot.mjs'
import {createDesk} from '../server.mjs'
import {clientFor} from './protocol.mjs'

const plan={frequency:'daily',hour:3,minute:0,weekday:1,remote:1,keep:2}
const monday=Date.parse('2026-12-14T03:00:00+08:00')
for(const [frequency,hours] of [['daily',24],['hourly',1],['weekly',168]]){
  const cfg={...plan,frequency}
  assert.equal(nextBackup(cfg,monday-1),monday)
  assert.equal(nextBackup(cfg,monday),monday+hours*3600000)
}
assert.equal(nextBackup({...plan,frequency:'off'},monday),null)
const root=mkdtempSync(join(tmpdir(),'xuyao-backup-'))
const dir=join(root,'测试 数据'),remoteDir=join(root,'remote'),restored=join(root,'restored')
const keyFile=join(dir,'keydesk.db.backup.key'),marker=join(remoteDir,'.xuyao-target')
const local=file=>join(dir,'backups',file)
const owner={name:'owner',password:'fictional-owner'}
const agent={name:'agent',password:'fictional-agent'}
const device=generateKeyPairSync('ed25519').privateKey
let now=monday-10000,server,client,cookie,base
async function start(source=dir){
  const desk=createDesk(join(source,'keydesk.db'),()=>now,{remoteDir})
  server=desk.server
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  base='http://127.0.0.1:'+server.address().port+'/api/admin/'
  client=clientFor(server,desk.signingPin,()=>now,device)
  cookie=''
  return desk
}
async function stop(){
  if(server?.listening)await new Promise(done=>server.close(done))
}
async function post(op,b={},status=200){
  const res=await fetch(base+op,{method:'POST',body:JSON.stringify(b),headers:{'Content-Type':'application/json',cookie}})
  const data=await res.json()
  assert.equal(res.status,status,op+' '+(data.message||''))
  if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
  return data
}
async function wait(){
  for(let i=0;i<300;i++){
    const result=await post('backupStatus')
    if(!result.busy)return result.jobs[0]
    await pause(40)
  }
  throw Error('Backup timeout')
}
function editDatabase(sql){
  const db=new DatabaseSync(join(dir,'keydesk.db'))
  try{db.exec(sql)}finally{db.close()}
}
try{
  mkdirSync(dir)
  mkdirSync(remoteDir)
  writeFileSync(marker,'')
  const {setupKey,signingPin}=await start()
  await post('backupStatus',{},401)
  await post('setup',{...owner,setupKey})
  const {app}=await post('createApp',{name:'Sample'})
  const {plan:kind}=await post('plan',{app,name:'test',days:30,price:1,devices:1})
  await post('account',{action:'add',...agent,allowed:[app],initial:5000})
  const trial=(await post('trialCreate',{app,name:'test',minutes:1,quota:1,perDevice:1,gap:0,count:1})).keys[0]
  const {keys}=await post('issue',{app,plan:kind,note:'',count:1})
  const state=await post('state',{app})
  const params={app:state.apps[0].code,device:'test-device',key:keys[0].key}
  const first=await client('activate',params)
  assert.ok(first.ok)
  await post('login',agent)
  for(const op of ['backupStatus','backupRun','backupSave'])await post(op,{},403)
  assert.equal((await post('state',{app})).backupAlert,undefined)
  await stop()
  // Simulate an installation predating both backup tables.
  editDatabase('DROP TABLE backup_settings; DROP TABLE backup_jobs')
  assert.equal((await start()).signingPin,signingPin)
  await post('login',owner)
  const defaults=await post('backupStatus')
  assert.equal(defaults.settings.due,monday)
  assert.equal(defaults.settings.keep,14)
  assert.equal(defaults.settings.keyHash,undefined)
  for(const invalid of [{hour:24},{minute:-1},{keep:0},{frequency:'other'},{remote:'1'}])
    await post('backupSave',{...plan,...invalid},400)
  await post('backupSave',plan)
  await post('backupRun')
  await post('backupRun',{},409)
  const one=await wait()
  assert.equal(one.status,'success',one.reason)
  const archive=local(one.file)
  assert.deepEqual(readFileSync(archive),readFileSync(join(remoteDir,one.file)))
  assert.deepEqual(readdirSync(remoteDir).sort(),['.xuyao-target',one.file])
  for(const secret of ['SQLite format 3',readFileSync(keyFile),readFileSync(join(dir,'keydesk.db.key')),readFileSync(join(dir,'keydesk.db.signing.pem'))])
    assert.ok(!readFileSync(archive).includes(secret))
  const key=readFileSync(keyFile)
  const plain=join(root,'plain')
  await snapshot(dir,plain)
  assert.ok(readFileSync(join(plain,'keydesk.db.backup.key')).equals(key))
  const invalid=join(root,'bad.xyb'),wrong=join(root,'wrong.key')
  writeFileSync(wrong,randomBytes(32))
  assert.throws(()=>recover(archive,wrong,restored))
  assert.throws(()=>recover(archive,keyFile,dir))
  for(const offset of [0,9,55,-1]){
    const altered=readFileSync(archive)
    altered[offset<0?altered.length+offset:offset]^=1
    writeFileSync(invalid,altered)
    assert.throws(()=>recover(invalid,keyFile,restored))
    assert.ok(!existsSync(restored))
  }
  const cli=fileURLToPath(new URL('../scripts/restore.mjs',import.meta.url))
  execFileSync(process.execPath,[cli,'verify',archive,keyFile])
  execFileSync(process.execPath,[cli,'restore',archive,keyFile,restored])
  assert.equal((await client('heartbeat',{...params,token:first.token})).ok,true)
  await stop()
  assert.equal((await start(restored)).signingPin,signingPin)
  await post('login',owner)
  assert.equal((await post('backupStatus')).settings.frequency,'off')
  const after=await post('state',{app})
  assert.equal(after.bindings.length,1)
  assert.equal(after.admins[0].balance,5000)
  assert.deepEqual(after.ledger,state.ledger)
  assert.ok((await post('trialExport',{app,ids:[trial.id]})).keys[0].key===trial.key)
  assert.ok((await post('exportKeys',{app,ids:[keys[0].id]})).keys[0].key===keys[0].key)
  const login=await client('activate',params)
  assert.equal(login.expires,first.expires)
  assert.ok((await client('heartbeat',{...params,token:login.token})).ok)
  await stop()
  now=monday+1
  await start()
  await post('login',owner)
  const two=await wait()
  assert.equal(two.source,'scheduled')
  assert.equal(two.status,'success')
  assert.equal((await post('backupStatus')).settings.due,monday+86400000)
  writeFileSync(local('unmanaged.xyb'),'unmanaged')
  unlinkSync(marker)
  await post('backupRun')
  const warning=await wait()
  assert.equal(warning.status,'warning')
  assert.ok(existsSync(local(warning.file))&&existsSync(archive))
  assert.ok((await post('state',{app})).backupAlert)
  assert.match((await post('backupStatus',{alertOnly:true})).alert,/异地/)
  writeFileSync(marker,'')
  await post('backupRun')
  const latest=await wait()
  assert.equal(latest.status,'success')
  assert.ok(!existsSync(archive)&&!existsSync(local(two.file)))
  assert.ok(existsSync(join(remoteDir,one.file))&&existsSync(local('unmanaged.xyb')))
  assert.equal((await post('backupStatus',{before:latest.id})).jobs[0].id,warning.id)
  await post('backupSave',{...plan,frequency:'off',maxDays:1,keep:14})
  now+=86400001
  await post('login',owner)
  await post('backupRun')
  const retained=await wait()
  assert.ok(existsSync(local(retained.file))&&!existsSync(local(latest.file)))
  unlinkSync(keyFile)
  await post('backupRun')
  assert.equal((await wait()).status,'failed')
  assert.ok(!existsSync(keyFile))
  writeFileSync(keyFile,key)
  await stop()
  const token=randomBytes(16).toString('hex')
  const abandoned=join(dir,'.xuyao-backup-'+token)
  mkdirSync(abandoned)
  writeFileSync(join(abandoned,'partial'),'incomplete')
  editDatabase(`INSERT INTO backup_jobs(started,source,status,remote,scratch) VALUES(1,'manual','running',0,'${token}')`)
  await start()
  await post('login',owner)
  assert.equal((await wait()).status,'interrupted')
  assert.ok(!readdirSync(dir).some(name=>name.startsWith('.xuyao-')))
  await post('backupSave',{...plan,frequency:'off',keep:1})
  await stop()
  editDatabase('UPDATE wallets SET balance=balance+1 WHERE id=2')
  await start()
  await post('login',owner)
  await post('backupRun')
  assert.match((await wait()).reason,/流水/)
  await stop()
  editDatabase('UPDATE wallets SET balance=balance-1 WHERE id=2')
  // A missing ledger must not pass validation and displace the last good backup.
  for(const sql of ['UPDATE ledger SET balance=NULL WHERE agent=2','DELETE FROM ledger WHERE agent=2']){
    editDatabase(sql)
    await start()
    await post('login',owner)
    await post('backupRun')
    const rejected=await wait()
    assert.equal(rejected.status,'failed')
    assert.match(rejected.reason,/流水/)
    assert.ok(existsSync(local(retained.file)))
    await stop()
  }
  recover(local(retained.file),keyFile)
  editDatabase("INSERT INTO ledger(agent,delta,balance) VALUES(2,5000,5000); UPDATE cards SET sealed=zeroblob(length(sealed))")
  await start()
  await post('login',owner)
  await post('backupRun')
  const damaged=await wait()
  assert.equal(damaged.status,'failed')
  assert.doesNotMatch(damaged.reason,/流水/)
  assert.ok(existsSync(local(retained.file)))
  assert.ok(!readdirSync(dir).some(name=>name.startsWith('.xuyao-')))
  console.log('Backup migration, schedule, permissions, encryption, retention, alerts, recovery and v2 passed')
}finally{
  await stop()
  rmSync(root,{recursive:true,force:true,maxRetries:5})
}
