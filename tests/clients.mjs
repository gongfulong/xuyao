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
  assert.ok(data.ok,op+' '+(data.code||''))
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
  await call('policy',{app,trial:2})
  const trial=(await call('trialCreate',{app,name:'test',count:1,quota:2,minutes:15,perDevice:1,gap:0})).keys[0]
  const result=await client.trial(trial.key)
  assert.equal((await client.trialStatus(result.claim)).expires,result.expires)
  const py=spawn(process.env.PYTHON||'python', ['-B','-c',`
import json, sys
from clients.keydesk import KeyDesk, describe, monitor, Rejected
from unittest.mock import patch
from io import StringIO
base, app, key, pin, path, trial = json.load(sys.stdin)
client = KeyDesk(base,app,'py-install',pin=pin,key_file=path)
assert client.release()['ok']
assert '永久' in describe(client.activate(key))
result = client.trial(trial)
assert client.trial_status(result["claim"])["expires"] == result["expires"]
assert "00:14:59" in describe(result, 1)
assert "00:00:00" in describe(result, 901)
assert "剩余点数 3" in describe(dict(expires=None, remaining=3))
def renew():
    yield dict(result, expires=result["expires"] + 3600000, heartbeat=1)
    raise Rejected({"code":"SESSION_EXPIRED"})
responses = renew()
with patch("sys.stdout", new_callable=StringIO) as out, patch("time.sleep"), patch("time.monotonic", side_effect=[0,0,1,1,2,3]):
    try:
        monitor(dict(result, heartbeat=1), lambda: next(responses), True)
        assert False
    except Rejected as exc:
        assert exc.code == "SESSION_EXPIRED"
    text = out.getvalue()
    assert "00:14:59" in text and "01:15:00" in text and trial not in text and key not in text
assert client.heartbeat()['ok']
assert client.logout()['ok']
again = KeyDesk(base,app,'py-install',pin=pin,key_file=path)
assert again.activate(key)['ok']
assert again.logout()['ok']
assert again.activate(key)['ok']
with patch.object(again.transport, "open", side_effect=ConnectionError):
    try:
        again.heartbeat()
        assert False
    except ConnectionError:
        assert again.token is None
assert again.activate(key)['ok']
assert again.logout()['ok']
`],{stdio:['pipe','inherit','inherit']})
  py.stdin.end(JSON.stringify([base,code,key,signingPin,join(dir,"py.pem"),trial.key]))
  assert.equal((await once(py,'exit'))[0],0)
  const snapshot=await call('state',{app})
  assert.equal(snapshot.bindings.length,2)
  assert.ok(snapshot.bindings.every(b=>!b.online))
  const {plan}=await call('plan',{app,name:'timed',price:100,days:1,devices:1})
  const card=(await call('issue',{app,plan,note:'',count:1})).keys[0]
  const edit=(action,fields={})=>call('card',{app,id:card.id,action,...fields})
  const initial=await client.activate(card.key)
  await edit('extend',{seconds:3600})
  assert.equal((await client.heartbeat()).expires,initial.expires+3600000)
  for(const [op,revert] of [['ban','unban'],['freeze','thaw'],['unbind',null]]){
    await edit(op)
    await assert.rejects(client.heartbeat(),{code:'SESSION_EXPIRED'})
    if(revert)await edit(revert)
    await client.activate(card.key)
  }
  await client.logout()
  await assert.rejects(client.heartbeat(),/请先激活/)
  await client.activate(card.key)
  await new Promise(done=>server.close(done))
  await assert.rejects(client.heartbeat(),/fetch failed/)
  await assert.rejects(client.heartbeat(),/请先激活/)
  console.log('Python + JavaScript clients, trial status, countdown, renewal, revocation and disconnect passed')
} finally {if(server.listening)server.close();rmSync(dir,{recursive:true})}
