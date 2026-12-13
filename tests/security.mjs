import {request as send} from 'node:http'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {generateKeyPairSync} from 'node:crypto'
import {mkdtempSync,rmSync,renameSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createDesk} from '../server.mjs'
import {snapshot} from '../scripts/snapshot.mjs'
import {signedRequest,KeyDesk} from '../clients/keydesk.mjs'

const dir=mkdtempSync(join(tmpdir(),'kd-v2-')),file=join(dir,'keydesk.db')
let server,base,cookie='',clock=Date.now(),pin
const key=generateKeyPairSync('ed25519').privateKey
const other=generateKeyPairSync('ed25519').privateKey
async function start(path){
  const desk=createDesk(path,()=>clock)
  server=desk.server
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  base='http://127.0.0.1:'+server.address().port+'/api/'
  cookie=''
  if(pin)assert.equal(desk.signingPin,pin)
  pin=desk.signingPin
  return desk.setupKey
}
const stop=()=>new Promise(done=>server.close(done))
async function post(path,body,headers={}){
  const res=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',cookie,...headers},body})
  if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
  return {status:res.status,data:await res.json(),cookie:res.headers.get('set-cookie')}
}
async function admin(op,body={}){
  const {data}=await post('admin/'+op,JSON.stringify(body))
  assert.ok(data.ok,data.message)
  return data
}
try{
  const setupKey=await start(file)
  const login={name:'owner',password:'private-test-password'}
  await admin('setup',{setupKey,...login})
  assert.equal((await post('admin/createApp',JSON.stringify({name:'a\0b'}))).status,400)
  assert.equal((await post('admin/plan',JSON.stringify({app:[],name:'bad'}))).status,400)
  const {app}=await admin('createApp',{name:"O'Brien"})
  const {plan}=await admin('plan',{app,days:1,name:'24 hours',devices:1,price:1})
  const state=await admin('state',{app})
  assert.equal(state.signingPin,pin)
  assert.equal(state.apps[0].name,"O'Brien")
  const {keys}=await admin('issue',{app,plan,count:1})
  const data={app:state.apps[0].code,device:'device',key:keys[0].key}
  const request=(op,params=data,identity=key,t=clock)=>signedRequest(op,params,pin,identity,t)
  assert.throws(()=>new KeyDesk('http://example.com',data.app,data.device,{pin}),/HTTPS/)
  assert.equal((await post('admin/state','{}',{origin:'https://example.org'})).status,403)
  assert.equal((await post('admin/state','{"constructor":null}')).status,400)
  assert.equal((await post('v1/activate','{}')).status,426)
  assert.equal((await post('v2/activate',request('activate',data,key,clock-91000).body)).data.code,'CLOCK')
  const original=request('activate')
  assert.equal((await post('v2/login',original.body)).data.code,'BAD_SIGNATURE')
  const changed={...JSON.parse(original.body),payload:Buffer.from('{}').toString('base64url')}
  assert.equal((await post('v2/activate',JSON.stringify(changed))).data.code,'BAD_SIGNATURE')
  const replies=await Promise.all([post('v2/activate',original.body),post('v2/activate',original.body)])
  assert.deepEqual(replies.map(x=>x.status).sort(),[200,409])
  const reply=replies.find(r=>r.status===200).data
  const result=original.open(reply)
  assert.ok(result.token)
  assert.throws(()=>request('activate').open(reply))
  assert.throws(()=>original.open({...reply,payload:Buffer.from('{"ok":true}').toString('base64url')}))
  await snapshot(dir,join(dir,'snapshot'))
  await assert.rejects(snapshot(dir,join(dir,'snapshot')),/EEXIST/)
  await stop()
  const restored=join(dir,'restored')
  await snapshot(join(dir,'snapshot'),restored)
  await start(join(restored,'keydesk.db'))
  assert.equal((await post('v2/activate',original.body)).data.code,'REPLAY')
  for(const op of ['heartbeat','logout','activate']){
    const req=request(op,{...data,token:result.token},other)
    assert.equal(req.open((await post('v2/'+op,req.body)).data).code,'DEVICE_KEY')
  }
  const beat=request('heartbeat',{...data,token:result.token})
  assert.ok(beat.open((await post('v2/heartbeat',beat.body)).data).ok)
  await admin('login',login)
  assert.equal((await admin('exportKeys',{app,ids:[keys[0].id]})).keys[0].key,data.key)
  await admin('card',{app,id:keys[0].id,action:'unbind'})
  const fresh=request('activate',data,other)
  assert.ok(fresh.open((await post('v2/activate',fresh.body)).data).ok)
  await stop()
  renameSync(file+'.signing.pem',file+'.moved')
  assert.throws(()=>createDesk(file),/签名私钥/)
  process.env.NODE_ENV='production'
  assert.throws(()=>createDesk(),/PUBLIC_ORIGIN/)
  process.env.PUBLIC_ORIGIN='https://127.0.0.1:8787'
  process.env.TRUSTED_PROXY='127.0.0.1'
  pin=null
  const productionSetup=await start(':memory:')
  assert.equal((await post('admin/info','{}')).status,403)
  const throughProxy=(source,headers={})=>new Promise((resolve,reject)=>{
    const req=send(base+'admin/setup',{method:'POST',headers:{
      host:'127.0.0.1:8787','Content-Type':'application/json',origin:source,
      'x-real-ip':'127.0.0.1','x-forwarded-proto':'https',...headers}},res=>{
      res.resume()
      resolve(res)
    })
    req.on('error',reject)
    req.end(JSON.stringify({...login,setupKey:productionSetup}))
  })
  assert.equal((await throughProxy('https://example.org')).statusCode,403)
  assert.equal((await throughProxy(process.env.PUBLIC_ORIGIN,{'x-forwarded-proto':'http'})).statusCode,403)
  const response=await throughProxy(process.env.PUBLIC_ORIGIN)
  assert.equal(response.statusCode,200)
  assert.match(response.headers['set-cookie'][0],/HttpOnly; SameSite=Strict; Secure/)
  await stop()
  pin=null
  console.log('Signed protocol, device binding, replay, snapshot and origin checks passed')
} finally {
  if(server?.listening)await stop()
  rmSync(dir,{recursive:true})
}
