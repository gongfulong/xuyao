import {clientFor} from './protocol.mjs'
import {generateKeyPairSync} from 'node:crypto'
const identity=generateKeyPairSync('ed25519').privateKey
let client
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {unlinkSync,existsSync} from 'node:fs'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {createDesk} from '../server.mjs'

const file=join(tmpdir(),'keydesk-'+randomUUID()+'.db')
const credentials={name:'test',password:'test-credentials'}
let cookie='',base,server
async function start(){
  const desk=createDesk(file)
  server=desk.server
  client=clientFor(server,desk.signingPin,Date.now,identity)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  base='http://127.0.0.1:'+server.address().port+'/api/'
  return desk.setupKey
}
async function post(op,data={}){
  const res=await fetch(base+op,{method:'POST',body:JSON.stringify(data),
      headers:{'content-type':'application/json',cookie}})
  if(res.headers.has('set-cookie')) cookie=res.headers.get('set-cookie').split(';')[0]
  const result=await res.json()
  assert.ok(result.ok,result.message)
  return result
}
async function stop(){
  await new Promise(resolve=>server.close(resolve))
}
try {
  // Start from the tables used before wallets, point cards and instance limits.
  const legacy=new DatabaseSync(file)
  legacy.exec(readFileSync(new URL('../db.sql',import.meta.url),'utf8').split('CREATE TABLE IF NOT EXISTS wallets')[0])
  legacy.exec("INSERT INTO admins VALUES(1,'main','unused'),(2,'agent','unused'); INSERT INTO apps(id,name,code) VALUES(1,'old','old'); INSERT INTO plans VALUES(1,1,'old',1,1,0); INSERT INTO cards(id,plan,digest,label,note,created) VALUES(1,1,'digest','masked','',1)")
  legacy.close()
  assert.equal(await start(),null)
  await stop()
  const upgraded=new DatabaseSync(file)
  assert.equal(upgraded.prepare('SELECT balance FROM wallets WHERE id=2').get().balance,0)
  assert.equal(upgraded.prepare('SELECT parentId FROM wallets WHERE id=2').get().parentId,1)
  assert.equal(upgraded.prepare('SELECT canAddAdmin+canBanAdmin AS grants FROM wallets WHERE id=2').get().grants,0)
  assert.equal(upgraded.prepare('SELECT canTrialCreate+canTrialExport+canTrialManage+canTrialRecords AS grants FROM wallets WHERE id=2').get().grants,0)
  assert.equal(upgraded.prepare('SELECT canBlacklist FROM wallets WHERE id=2').get().canBlacklist,1)
  assert.equal(upgraded.prepare('SELECT instances FROM plans').get().instances,1)
  assert.equal(upgraded.prepare('SELECT digest FROM cards').get().digest,'digest')
  assert.deepEqual(upgraded.prepare('PRAGMA foreign_key_check').all(),[])
  upgraded.close()
  unlinkSync(file)
  const setupKey=await start()
  await post('admin/setup',{...credentials,setupKey})
  const {app}=await post('admin/createApp',{name:'test'})
  await post('admin/account',{action:'add',name:'parent',current:credentials.password,password:credentials.password,allowed:[app],canAddAdmin:1,canBanAdmin:1})
  await post('admin/login',{...credentials,name:'parent'})
  await post('admin/account',{action:'add',name:'child',password:credentials.password,allowed:[app],canBanAdmin:1})
  await post('admin/suspend',{id:3,disabled:1})
  await post('admin/login',credentials)
  await post('admin/plan',{app,name:'test',devices:1,price:0,days:10})
  const {plans,apps}=await post('admin/state',{app})
  const {keys}=await post('admin/issue',{app,plan:plans[0].id,note:'',count:1})
  const params={app:apps[0].code,device:'device',key:keys[0].key}
  const first=await client('activate',params)
  await stop()
  const db=new DatabaseSync(file)
  const record=db.prepare('SELECT sealed FROM cards WHERE id=?').get(keys[0].id)
  assert.ok(record.sealed && !Buffer.from(record.sealed).includes(params.key))
  db.exec("INSERT INTO cards(id,plan,digest,label,note,created) VALUES(2,1,'legacy','masked','',1)")
  db.close()
  assert.equal(await start(),null)
  assert.equal((await post('admin/info')).logged,false)
  await post('admin/login',credentials)
  const state=await post('admin/state',{app})
  assert.deepEqual(state.admins.map(a=>[a.name,a.parentId,a.canAddAdmin,a.canBanAdmin,a.disabledBy]),[['parent',1,1,1,null],['child',2,0,1,2]])
  assert.equal((await post('admin/exportKeys',{app,ids:[keys[0].id]})).keys[0].key,params.key)
  assert.equal((await post('admin/exportKeys',{app,ids:[2]})).keys[0].key,null)
  assert.equal(state.cards.length,2)
  assert.equal(state.bindings.length,1)
  assert.equal((await client('activate',params)).expires,first.expires)
  console.log('Legacy migration and SQLite restart passed')
} finally {
  if(server?.listening)await stop()
  if(existsSync(file+'.signing.pem'))unlinkSync(file+'.signing.pem')
  if(existsSync(file+'.key'))unlinkSync(file+'.key')
  unlinkSync(file)
}
