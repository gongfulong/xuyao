import assert from 'node:assert/strict'
import {generateKeyPairSync,randomBytes} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import {join,resolve} from 'node:path'
import {release,tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {signedRequest} from '../clients/keydesk.mjs'
import {collect,stage} from '../scripts/windows-package.mjs'
import {host,platform,freePort} from './deployment-host.mjs'
import {composeFile,docker} from './deployment-docker.mjs'

const repo=resolve(import.meta.dirname,'..')
const target=process.argv[2]||platform()
const container=target==='docker'
assert.ok(process.argv.length<=3&&['windows','windows-server','linux','docker'].includes(target))
if(!container&&platform()!==target){
  console.error('未验收，平台不匹配。当前',platform(),'目标',target)
  process.exit(2)
}
const env={...process.env}
for(const key of Object.keys(env)){
  if(/^(COMPOSE_|NODE_|XUYAO_)/i.test(key)||['DATA_DIR','PORT','HOST','GEO_IP_FILE','PUBLIC_ORIGIN',
    'TRUSTED_PROXY','TRUST_LOCAL_REGION','LOCAL_CONTAINER','SECURE_COOKIE','BACKUP_REMOTE_DIR'].includes(key.toUpperCase()))delete env[key]
}
const temp=mkdtempSync(join(tmpdir(),'xuyao-deploy-'))
const cwd=join(temp,'service')
let runtime,step='准备隔离程序'
function phase(label){
  step=label
  console.log('['+target+'] '+label)
}
function call(path,body,headers={}){
  return new Promise((done,reject)=>{
    const req=(runtime.ca?https:http).request(runtime.base+path,{
      method:body===undefined?'GET':'POST',agent:false,headers,ca:runtime.ca,timeout:10000
    },res=>{
      const chunks=[]
      res.on('data',b=>chunks.push(b))
      res.on('error',reject)
      res.on('end',()=>done({status:res.statusCode,headers:res.headers,bytes:Buffer.concat(chunks)}))
    })
    req.on('timeout',()=>req.destroy(Error('timeout')))
    req.on('error',reject)
    req.end(body)
  })
}
const json={'content-type':'application/json'}
function session(){
  let cookie=''
  return async(op,body={},status=200)=>{
    const result=await call('/api/admin/'+op,JSON.stringify(body),{...json,origin:runtime.base,cookie})
    assert.equal(result.status,status,op+' 状态 '+result.status)
    const value=JSON.parse(result.bytes)
    assert.equal(value.ok,status===200,op)
    const set=result.headers['set-cookie']?.[0]
    if(set){
      assert.ok(set.includes('HttpOnly')&&set.includes('SameSite=Strict'))
      if(runtime.ca)assert.ok(set.includes('Secure'))
      cookie=set.split(';')[0]
    }
    return value
  }
}
async function acceptance(port){
  phase('首次启动和静态资源')
  const output=await runtime.start()
  const setupKey=output.match(/Setup code[^\r\n]*?\b([a-f0-9]{24})\b/)?.[1]
  assert.ok(setupKey)
  const home=await call('/')
  assert.equal(home.status,200)
  assert.equal(home.headers['cache-control'],'no-store')
  assert.match(home.headers['content-security-policy'],/frame-ancestors 'none'/)
  const assets=[...home.bytes.toString().matchAll(/(?:src|href)="(\/[^"]+)"/g)].map(m=>m[1])
  assert.ok(assets.includes('/downloads.js')&&assets.includes('/app.js'))
  for(const path of assets)assert.equal((await call(path)).status,200,path)
  for(const path of ['/manager.db','/data/keydesk.db','/scripts/windows.mjs','/server.mjs'])
    assert.equal((await call(path)).status,404)
  if(runtime.ca){
    phase('HTTPS 证书、可信代理和来源限制')
    const direct=await fetch('http://127.0.0.1:'+port+'/',{redirect:'error',signal:AbortSignal.timeout(3000)})
    assert.equal(direct.status,403)
    await direct.arrayBuffer()
    assert.equal((await call('/api/admin/info','{}',json)).status,403)
    runtime.restrict(true)
    assert.equal((await call('/')).status,403)
    assert.equal((await call('/api/admin/info','{}',json)).status,403)
    runtime.restrict(false)
  }
  assert.equal((await call('/api/admin/info','{}',{...json,origin:'https://invalid.example'})).status,403)
  const root=session(),agent=session(),guest=session()
  await guest('state',{},401)
  const password=randomBytes(20).toString('hex')
  const owner={name:'owner',password}
  await root('setup',{setupKey,...owner})
  phase('管理员权限、发卡扣款及 v2 授权')
  const {app}=await root('createApp',{name:'Deployment'})
  const {plan}=await root('plan',{app,name:'Monthly',days:30,price:1,devices:1})
  const initial=100000000
  await root('account',{action:'add',name:'agent',password,allowed:[app],initial})
  await agent('login',{name:'agent',password})
  const profile=await agent('state',{app})
  const quote=profile.plans[0].cost
  assert.ok(quote>0)
  const {keys:[card]}=await agent('issue',{app,plan,quote,count:1,note:'fixture'})
  const state=await root('state',{app})
  const balance=initial-quote
  assert.equal(state.admins[0].balance,balance)
  assert.equal(state.ledger.length,2)
  await agent('pagePublish',{app},403)
  const device=generateKeyPairSync('ed25519').privateKey
  const identity={app:state.apps[0].code,device:'fixture',version:'1.0.0'}
  async function client(op,b){
    const req=signedRequest(op,{...identity,...b},state.signingPin,device)
    const res=await call('/api/v2/'+op,req.body,json)
    return req.open(JSON.parse(res.bytes))
  }
  runtime.restrict?.(true)
  const license=await client('activate',{key:card.key})
  assert.ok(license.ok&&license.token)
  const beat=()=>client('heartbeat',{token:license.token})
  assert.ok((await beat()).ok)
  runtime.restrict?.(false)
  phase('加密备份、服务重启和原会话心跳')
  const {id}=await root('backupRun')
  let archive
  for(let i=0;i<150;i++){
    const {jobs,busy}=await root('backupStatus')
    if(!busy){
      const job=jobs.find(x=>x.id===id)
      assert.equal(job?.status,'success')
      archive=job.file
      break
    }
    await delay(200)
  }
  assert.ok(/^xuyao-[0-9a-f-]{36}\.xyb$/.test(archive))
  for(const recovery of [false,true]){
    if(recovery){
      phase('离线验证、恢复到新目录并重新启动')
      await runtime.restore(archive)
    }
    await runtime.start(recovery)
    const info=await root('info')
    assert.ok(!info.setup&&!info.logged)
    await root('login',owner)
    const current=await root('state',{app})
    assert.ok(current.signingPin===state.signingPin)
    assert.equal(current.admins[0].balance,balance)
    assert.equal(current.ledger.length,state.ledger.length)
    assert.ok((await root('exportKeys',{app,ids:[card.id]})).keys[0].key===card.key)
    assert.ok((await root('auditVerify')).valid)
    assert.ok((await beat()).ok)
    if(recovery)assert.equal((await root('backupStatus')).settings.frequency,'off')
  }
  phase('解绑、重新激活、封禁与退出')
  await root('card',{app,id:card.id,action:'unbind'})
  assert.ok(!(await beat()).ok)
  const next=await client('activate',{key:card.key})
  assert.ok(next.ok)
  await root('card',{app,id:card.id,action:'ban'})
  assert.ok(!(await client('heartbeat',{token:next.token})).ok)
  await root('logout')
  await root('state',{},401)
}

try{
  const pkg=collect(repo)
  const digest=stage(cwd,pkg)
  const port=await freePort()
  const compose=readFileSync(join(repo,'compose.yaml'),'utf8')
  for(const recovery of [false,true]){
    const sample=composeFile(compose,port,recovery)
    assert.ok(sample.includes('127.0.0.1:'+port+':8787'))
    assert.equal(sample.includes('DATA_DIR: /srv/keydesk/data/recovered'),recovery)
  }
  console.log('Host',platform(),release(),process.version,'app',pkg.version,'tree',digest)
  runtime=container?docker(repo,cwd,port,env):await host(cwd,port,env)
  await acceptance(port)
}catch(err){
  // No process output, request bodies, signing material or cookies in reports.
  console.error('FAIL',target,step,err.code||err.name,err.stack?.match(/deployment[^\n]*?:\d+:\d+/)?.[0]||'')
  if(container&&err.message.startsWith('Docker '))console.error(err.message)
  process.exitCode=1
}finally{
  try{await runtime?.close()}finally{rmSync(temp,{recursive:true,force:true,maxRetries:5})}
}
if(!process.exitCode)console.log('PASS',target,'isolated deployment')
