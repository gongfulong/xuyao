import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createDesk} from '../server.mjs'
import {KeyDesk} from '../clients/keydesk.mjs'

const dir=mkdtempSync(join(tmpdir(),'kd-sdk-'))
const {server,setupKey,signingPin}=createDesk()
server.listen(0,'127.0.0.1')
await once(server,'listening')
const base='http://127.0.0.1:'+server.address().port
let cookie=''
async function call(op,args={}){
  const res=await fetch(base+'/api/admin/'+op,{
    method:'POST',headers:{'Content-Type':'application/json',cookie},body:JSON.stringify(args)})
  if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
  const data=await res.json()
  assert.ok(data.ok)
  return data
}
try {
  await call('setup',{name:'test',password:'temporary-password',setupKey})
  const {app}=await call('createApp',{name:'test'})
  await call('plan',{app,name:'永久卡',price:100,days:0,devices:2})
  const {plans,apps}=await call('state',{app})
  const {keys}=await call('issue',{app,plan:plans[0].id,note:'test',count:1})
  const code=apps[0].code,key=keys[0].key
  const client=new KeyDesk(base,code,'js-install',{pin:signingPin,keyFile:join(dir,'js.pem')})
  assert.ok((await client.release()).ok)
  assert.equal((await client.activate(key)).expires,null)
  assert.ok((await client.heartbeat()).ok)
  await client.logout()
  const py=spawn(process.env.PYTHON||'python', ['-B','-c',`
import json, sys
from clients.keydesk import KeyDesk
base, app, key, pin, path = json.load(sys.stdin)
client = KeyDesk(base,app,'py-install',pin=pin,key_file=path)
assert client.release()['ok']
assert client.activate(key)['expires'] is None
assert client.heartbeat()['ok']
assert client.logout()['ok']
again = KeyDesk(base,app,'py-install',pin=pin,key_file=path)
assert again.activate(key)['ok']
assert again.logout()['ok']
`],{stdio:['pipe','inherit','inherit']})
  py.stdin.end(JSON.stringify([base,code,key,signingPin,join(dir,"py.pem")]))
  assert.equal((await once(py,'exit'))[0],0)
  const snapshot=await call('state',{app})
  assert.equal(snapshot.bindings.length,2)
  assert.ok(snapshot.bindings.every(b=>!b.online))
  console.log('Python + JavaScript clients passed')
} finally {server.close();rmSync(dir,{recursive:true})}
