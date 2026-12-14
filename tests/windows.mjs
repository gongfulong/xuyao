import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {generateKeyPairSync,sign} from 'node:crypto'
import {once} from 'node:events'
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {signedRequest} from '../clients/keydesk.mjs'
import {DatabaseSync} from 'node:sqlite'
import {setTimeout as delay} from 'node:timers/promises'
import {bundle,collect,stage,unpack} from '../scripts/windows-package.mjs'

if(process.platform!=='win32'){
  console.log('Windows integration requires Windows')
  process.exit(0)
}
const repo=resolve(import.meta.dirname,'..')
const temp=mkdtempSync(join(tmpdir(),'xuyao-windows-'))
const source=join(temp,'测试 source'),root=join(temp,'XuYao'),data=join(root,'data')
const entry=join(source,'scripts','windows.mjs')
const env={...process.env,LOCALAPPDATA:temp}
for(const key of ['PUBLIC_ORIGIN','NODE_ENV','DATA_DIR','PORT','HOST','TRUSTED_PROXY','TRUST_LOCAL_REGION',
  'SECURE_COOKIE','BACKUP_REMOTE_DIR','GEO_IP_FILE','NODE_OPTIONS','LOCAL_CONTAINER'])delete env[key]
const options={env,encoding:'utf8',windowsHide:true,cwd:source,timeout:50000}
const {privateKey,publicKey}=generateKeyPairSync('ed25519')
const pem=publicKey.export({type:'spki',format:'pem'})
const key=join(temp,'release.pub'),pkg=join(root,'update.xyu')
const location=dir=>['--root',dir]
const cmd=(args,success=true,dir=root)=>{
  const result=spawnSync(process.execPath,[entry,...args,...location(dir)],options)
  assert.ok(!result.error&&result.status!==null,'命令未正常退出 '+args[0])
  assert.equal(result.status===0,success,args[0]+' '+(result.stderr||'unexpected result'))
  return result.stdout
}
const status=()=>JSON.parse(cmd(['status']))
const test=createServer()
test.listen(0,'127.0.0.1')
await once(test,'listening')
const port=test.address().port
const base='http://127.0.0.1:'+port
let child,output='',cookie=''
function start(args,dir=root,batch=false){
  output=''
  child=spawn(batch?process.env.ComSpec:process.execPath,batch?['/d','/c','.\\'+args[0]]:[entry,...args,...location(dir)],
    {...options,timeout:0,cwd:batch?dir:source,env:batch?{...env,PORT:String(port)}:env})
  child.stdout.on('data',chunk=>{output+=chunk.toString()})
  child.stderr.on('data',chunk=>{output+=chunk.toString()})
}
async function waitFor(condition,label){
  for(let n=0;n<240;n++){
    if(condition())return
    assert.equal(child.exitCode,null,label+' 启动失败 '+output.replace(/Setup code.*|[a-f0-9]{24,}/gi,'[redacted]').slice(-500))
    await delay(100)
  }
  throw Error(label+' 等待超时')
}
async function stop(){
  cmd(['stop'])
  if(child.exitCode===null)await once(child,'exit')
  assert.equal(child.exitCode,0)
}
async function post(op,b={}){
  const res=await fetch(base+'/api/admin/'+op,{method:'POST',headers:{connection:'close',cookie,'content-type':'application/json'},body:JSON.stringify(b)})
  if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
  const result=await res.json()
  assert.ok(result.ok,op)
  return result
}
const user={name:'owner',password:'synthetic-only-password'}
let heartbeat
async function verify(){
  await post('login',user)
  const st=await post('state')
  assert.equal(st.apps[0].name,'Test')
  assert.equal(st.admins[0].balance,10000)
  assert.equal(st.ledger.length,1)
  assert.ok((await post('auditVerify')).valid)
  assert.ok((await heartbeat()).ok)
}
try{
  const original=collect(repo)
  stage(source,original)
  for(const f of ['windows','windows-manager','windows-store','windows-worker','windows-package','sign-update']){
    const file='scripts/'+f+'.mjs'
    copyFileSync(join(repo,file),join(source,file))
  }
  copyFileSync(join(repo,'install.cmd'),join(source,'install.cmd'))
  writeFileSync(key,pem)
  const old=original.version,newer=(Number(old.split('.')[0])+1)+'.0.0'
  const meta=join(source,'package.json')
  const version=v=>writeFileSync(meta,JSON.stringify({...JSON.parse(readFileSync(meta)),version:v}))
  const files=bundle(source,privateKey)
  const broken=Buffer.from(files)
  broken[broken.length-1]^=1
  assert.throws(()=>unpack(broken,pem,'0.0.0'),/签名/)
  assert.throws(()=>unpack(files,generateKeyPairSync('ed25519').publicKey, '0.0.0'),/签名/)
  assert.throws(()=>unpack(files,pem,old),/降级/)
  for(const [field,value] of [['name','../bad'],['sha256','0'.repeat(64)]]){
    const copy=structuredClone(original)
    copy.entries[0][field]=value
    const body=Buffer.from('XUYAO-WIN-1\n'+JSON.stringify(copy))
    assert.throws(()=>unpack(Buffer.concat([sign(null,body,privateKey),body]),pem,'0.0.0'),/路径|校验/)
  }
  cmd(['install','--port',String(port)],false)
  assert.ok(!existsSync(root))
  test.close()
  start(['install.cmd'],source,true)
  await waitFor(()=>output.includes('Setup code')&&output.includes('序钥服务已启动'),'安装')
  const setupKey=output.match(/  ([a-f0-9]{24})\s/)?.[1]
  assert.ok(setupKey)
  await post('setup',{...user,setupKey})
  const {app}=await post('createApp',{name:'Test'})
  await post('account',{action:'add',name:'agent',password:user.password,initial:10000,allowed:[app]})
  const {plan}=await post('plan',{app,name:'monthly',price:1,days:30,devices:1})
  const {keys}=await post('issue',{app,plan,count:1,note:''})
  const {signingPin:pin,apps}=await post('state')
  const device=generateKeyPairSync('ed25519').privateKey
  async function call(op,b){
    const signed=signedRequest(op,{app:apps[0].code,version:'1.0.0',device:'sample',...b},pin,device,Date.now())
    const res=await fetch(base+'/api/v2/'+op,{method:'POST',body:signed.body,headers:{connection:'close','Content-Type':'application/json'}})
    return signed.open(await res.json())
  }
  const active=await call('activate',{key:keys[0].key})
  assert.ok(active.ok)
  heartbeat=()=>call('heartbeat',{token:active.token})
  await post('backupRun')
  for(let i=0;i<200;i++){
    const {jobs,busy}=await post('backupStatus')
    if(!busy){assert.equal(jobs[0].status,'success');break}
    await delay(50)
  }
  const keyBefore=readFileSync(join(data,'keydesk.db.backup.key'))
  assert.ok(status().running)
  cmd(['start'],false)
  cmd(['trust','--key',key],false)
  await stop()
  console.log('Initial setup and clean stop passed')
  cmd(['install','--port',String(port)])
  cmd(['install','--port',String(port+1)],false)
  writeFileSync(pkg,files)
  cmd(['update'],false)
  cmd(['trust','--key',key])
  cmd(['trust','--key',key],false)
  writeFileSync(pkg,broken)
  cmd(['update'],false)
  assert.equal(status().version,old)
  version(newer)
  const priv=join(temp,'synthetic.pem')
  writeFileSync(priv,privateKey.export({type:'pkcs8',format:'pem'}))
  const out=join(temp,'test.xyu')
  assert.equal(spawnSync(process.execPath,['scripts/sign-update.mjs',priv,out],options).status,0)
  copyFileSync(out,pkg)
  start(['start.cmd'],root,true)
  await waitFor(()=>output.includes('序钥服务已启动'),'启动')
  await verify()
  console.log('Installed launcher and login passed')
  const result=spawnSync(process.env.ComSpec,['/d','/c','.\\update.cmd'],{...options,cwd:root})
  assert.equal(result.status,0,result.stderr)
  assert.equal(status().version,newer)
  console.log('Live update returned success')
  await verify()
  assert.ok((await post('state')).signingPin===pin)
  cmd(['update'],false)
  const main=join(source,'server.mjs')
  const code=readFileSync(main,'utf8')
  version(newer.slice(0,-1)+'1')
  const injection="const testDB=new DatabaseSync(path);testDB.exec(\"UPDATE apps SET name='BROKEN'\");testDB.close();"
  function failure(end){
    writeFileSync(main,"import {DatabaseSync} from 'node:sqlite'\n"+code.replace('  const store=storage(path)',injection+end+'\n  const store=storage(path)'))
    writeFileSync(pkg,bundle(source,privateKey))
  }
  failure("throw Error('test')")
  cmd(['update'],false)
  await waitFor(()=>output.split('序钥服务已启动').length>=4,'回滚')
  await verify()
  assert.equal(status().version,newer)
  await stop()
  console.log('Windows install.cmd, start.cmd, trusted updates, live rollback, port and lease checks passed')
  // A failure after the HTTP probe must also roll back before activation.
  writeFileSync(main,code.replace('startJobs:backup.schedule',"startJobs:()=>{throw Error('jobs')}"))
  writeFileSync(pkg,bundle(source,privateKey))
  cmd(['update'],false)
  assert.equal(status().version,newer)
  const marker=join(temp,'interrupted')
  failure("writeFileSync("+JSON.stringify(marker)+",'1');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,45000);")
  writeFileSync(main,"import {writeFileSync} from 'node:fs'\n"+readFileSync(main,'utf8'))
  writeFileSync(pkg,bundle(source,privateKey))
  start(['update'])
  await waitFor(()=>existsSync(marker),'中断模拟')
  child.kill()
  await once(child,'exit')
  assert.ok(status().pending)
  const manager=new DatabaseSync(join(root,'manager.db'),{readOnly:true})
  const record=JSON.parse(manager.prepare('SELECT state FROM installation').get().state)
  manager.close()
  const snap=join(root,'snapshots',record.pending.id,'keydesk.db')
  const contents=readFileSync(snap)
  writeFileSync(snap,'damaged')
  cmd(['start'],false)
  assert.ok(status().pending)
  writeFileSync(snap,contents)
  start(['start'])
  await waitFor(()=>output.includes('序钥服务已启动'),'恢复')
  assert.ok(!status().pending)
  await verify()
  await stop()
  assert.ok(readFileSync(join(data,'keydesk.db.backup.key')).equals(keyBefore))
  const installed=join(root,'releases',record.active.id,'server.mjs')
  const intact=readFileSync(installed)
  writeFileSync(installed,'changed')
  cmd(['start'],false)
  writeFileSync(installed,intact)
  const dbFile=join(data,'keydesk.db')
  renameSync(dbFile,dbFile+'.test')
  cmd(['start'],false)
  assert.ok(!existsSync(dbFile))
  renameSync(dbFile+'.test',dbFile)
  writeFileSync(main,code)
  const external=join(temp,'legacy'),adopt=join(temp,'adopt')
  mkdirSync(external)
  const legacy=new DatabaseSync(join(external,'keydesk.db'))
  legacy.exec(readFileSync(join(repo,'db.sql'),'utf8').split('CREATE TABLE IF NOT EXISTS wallets')[0])
  legacy.exec("INSERT INTO admins VALUES(1,'owner','unused');INSERT INTO apps(id,name,code) VALUES(1,'old','old')")
  const args=['install','--port',String(port),'--data',external,'--key',key]
  cmd(args,false,adopt)
  legacy.close()
  Object.assign(env,{NODE_ENV:'production',PUBLIC_ORIGIN:'https://example.test',TRUSTED_PROXY:'127.0.0.1'})
  cmd(args,true,adopt)
  const migrated=new DatabaseSync(join(external,'keydesk.db'),{readOnly:true})
  assert.equal(migrated.prepare('SELECT name FROM apps').get().name,'old')
  assert.equal(migrated.prepare('SELECT COUNT(*) n FROM wallets').get().n,1)
  migrated.close()
  start(['start'],adopt)
  await waitFor(()=>output.includes('序钥服务已启动'),'正式代理模式')
  assert.equal((await fetch(base)).status,403)
  assert.equal((await fetch(base,{headers:{'x-forwarded-proto':'https','x-real-ip':'127.0.0.1'}})).status,403)
  cmd(['stop'],true,adopt)
  if(child.exitCode===null)await once(child,'exit')
  console.log('Integrity, scheduler rollback and HTTPS proxy configuration passed')
  console.log('Interrupted migration recovery, missing original DB, occupied data and legacy upgrade passed')
}finally{
  test.close()
  if(child&&child.exitCode===null&&child.signalCode===null){
    try{cmd(['stop'])}catch{child.kill()}
  }
  rmSync(temp,{recursive:true,force:true,maxRetries:5})
}
