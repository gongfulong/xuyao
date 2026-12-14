import assert from 'node:assert/strict'
import {createHmac,generateKeyPairSync,randomBytes} from 'node:crypto'
import {request} from 'node:http'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createDesk} from '../server.mjs'
import {signedRequest} from '../clients/keydesk.mjs'
import {geolocation,normalizeIP} from '../lib/geo.mjs'
import {storage} from '../lib/storage.mjs'
import {createAudit} from '../lib/audit.mjs'

const dir=mkdtempSync(join(tmpdir(),'xuyao-regions-')),geoFile=join(dir,'地区.csv')
const db=join(dir,'legacy.db')
const fixture='# Only fictional test data\n2001:db8::/48,BB\n192.0.2.8,192.0.2.10,aa\n192.0.2.0/29,CC\n'
const key=generateKeyPairSync('ed25519').privateKey
let server,setupKey,signingPin,cookie='',proxy
const origin='https://example.test'
async function start(forwarded,trust){
  proxy=forwarded
  delete process.env.NODE_ENV
  delete process.env.PUBLIC_ORIGIN
  delete process.env.TRUSTED_PROXY
  if(proxy){
    process.env.PUBLIC_ORIGIN=origin
    process.env.TRUSTED_PROXY='127.0.0.1'
  }
  process.env.TRUST_LOCAL_REGION=trust?'1':'0'
  const desk=createDesk(':memory:',Date.now,{geoFile})
  server=desk.server
  setupKey=desk.setupKey
  signingPin=desk.signingPin
  cookie=''
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
}
async function stop(){
  if(server?.listening)await new Promise(done=>server.close(done))
}
function post(path,body,ip='192.0.2.8',region=''){
  const headers={'content-type':'application/json','x-real-ip':ip,'x-region':region,cookie}
  if(proxy)Object.assign(headers,{origin,host:'example.test','x-forwarded-proto':'https'})
  return new Promise((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port:server.address().port,path:'/api/'+path,method:'POST',headers},res=>{
      if(res.headers['set-cookie'])cookie=res.headers['set-cookie'][0].split(';')[0]
      let text=''
      res.on('data',chunk=>{text+=chunk})
      res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(text)}))
    })
    req.on('error',reject)
    req.end(body)
  })
}
async function admin(op,b={},expected=200){
  const result=await post('admin/'+op,JSON.stringify(b))
  assert.equal(result.status,expected,op+' '+(result.data.code||''))
  return result.data
}
async function setup(){
  await admin('setup',{setupKey,name:'owner',password:'temporary-tests-only'})
  const {app}=await admin('createApp',{name:'example'})
  await admin('rule',{app,kind:'region',value:'aa'})
  await admin('policy',{app,geo:'allow',trial:1})
  const {apps}=await admin('state',{app})
  const trial=async(ip,region)=>{
    const req=signedRequest('trial',{app:apps[0].code,device:'test',version:'1.0.0',region:'AA'},signingPin,key)
    const {data}=await post('v2/trial',req.body,ip,region)
    return req.open(data)
  }
  return {app,trial}
}
try{
  writeFileSync(geoFile,fixture)
  assert.equal(normalizeIP('::FFFF:c000:0208'),'192.0.2.8')
  assert.equal(normalizeIP('2001:0DB8:0000::0001'),'2001:db8::1')
  for(const s of ['fe80::1%eth0','192.0.2.1, 10.0.0.1','192.0.2.1:12','[::1]','bad'])assert.equal(normalizeIP(s),'')
  const geo=geolocation(geoFile)
  for(const [ip,region] of [['192.0.2.0','CC'],['192.0.2.7','CC'],['192.0.2.8','AA'],['192.0.2.10','AA'],
    ['192.0.2.11',''],['2001:db8:0:ffff:ffff:ffff:ffff:ffff','BB'],['2001:db8:1::','']])
    assert.equal(geo.resolve(ip,'XX').region,region)
  for(const ip of ['10.1.1.1','100.64.0.1','172.31.1.1','192.168.1.1','169.254.1.1','fc00::1','fe80::1'])
    assert.equal(geo.resolve(ip).geoSource,'private')
  assert.equal(geo.resolve('::1').geoSource,'loopback')
  assert.equal(geo.resolve('::').geoSource,'reserved')
  assert.equal(geolocation().resolve('192.0.2.8').geoSource,'unknown')

  // A pre-upgrade event must verify without recomputing its stored MAC.
  const old=storage(db),auditKey=randomBytes(32)
  const payload=[1,100,'admin','stable',null,'login',null,1,'ok','127.0.0.1','',0]
  const mac=createHmac('sha256',auditKey).update(JSON.stringify(['',...payload])).digest('hex')
  old.run('DROP INDEX audit_owner_region')
  old.run('DROP INDEX audit_region')
  old.run('ALTER TABLE audit_events DROP COLUMN region')
  old.run('ALTER TABLE audit_events DROP COLUMN geoSource')
  old.run('DROP INDEX rules_ip')
  old.run('ALTER TABLE rules DROP COLUMN ipKey')
  old.run('INSERT INTO audit_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',...payload,mac)
  old.run('UPDATE audit_head SET seq=1,mac=?',mac)
  old.run("INSERT INTO apps(id,name,code) VALUES(1,'old','old')")
  old.run("INSERT INTO rules(app,kind,value) VALUES(1,'ip','2001:0DB8::0001')")
  old.close()
  const store=storage(db)
  try{
    assert.equal(store.one('SELECT ipKey FROM rules').ipKey,'2001:db8::1')
    const audit=createAudit(store,auditKey,Date.now)
    audit.record({operation:'login',location:geo.resolve('192.0.2.8')})
    assert.ok((await audit.verify()).valid)
    store.run("UPDATE audit_events SET region='XX' WHERE id=2")
    assert.equal((await audit.verify()).valid,false)
  }finally{store.close()}

  await start(false,true)
  const direct=await setup()
  assert.equal((await direct.trial('192.0.2.8','AA')).code,'BLOCKED')
  assert.equal((await admin('auditQuery',{operation:'client.trial'})).rows[0].geoSource,'loopback')
  await stop()
  await start(true,false)
  const offline=await setup()
  assert.equal((await offline.trial('192.0.2.1','AA')).code,'BLOCKED')
  assert.ok((await offline.trial('::ffff:192.0.2.8','BB')).ok)
  await stop()
  await start(true,true)
  const {app,trial}=await setup()
  assert.equal((await post('admin/info','{}','192.0.2.8, 192.0.2.9')).status,403)
  assert.equal((await post('admin/info','{}','fe80::1%25')).status,403)
  assert.equal((await admin('geoLookup',{address:'192.0.2.8'})).region,'AA')
  await admin('geoLookup',{address:'bad'},400)
  assert.ok((await trial('192.0.2.1','aa')).ok)
  assert.equal((await trial('192.0.2.8','BB')).code,'BLOCKED')
  assert.equal((await trial('192.0.2.1','AA,BB')).code,'BLOCKED')
  assert.equal((await trial('10.0.0.1','AA')).code,'BLOCKED')
  assert.equal((await trial('192.0.2.11')).code,'BLOCKED')
  assert.ok((await trial('192.0.2.8')).ok)
  const events=await admin('auditQuery',{app,operation:'client.trial',region:'aa'})
  assert.equal(events.rows.length,2)
  assert.deepEqual(events.rows.map(r=>r.geoSource),['offline','proxy'])
  assert.equal((await admin('auditExport',{region:'BB'})).rows[0].address,'192.0.2.*')
  await admin('policy',{app,geo:'block'})
  assert.equal((await trial('192.0.2.8')).code,'BLOCKED')
  assert.ok((await trial('192.0.2.11')).ok)
  await admin('rule',{app,kind:'ip',value:'2001:0DB8::0001'})
  await admin('rule',{app,kind:'ip',value:'2001:db8::1'},409)
  assert.equal((await trial('2001:db8::1')).code,'BLOCKED')
  await admin('rule',{app,kind:'region',value:'BB',expires:Date.now()-1})
  assert.ok((await trial('2001:db8::2')).ok)
  assert.ok((await admin('auditVerify')).valid)
  const agent={name:'agent',password:'fictional-agent'}
  await admin('account',{action:'add',allowed:[app],...agent})
  await admin('login',agent)
  await admin('geoLookup',{address:'192.0.2.8'},403)
  assert.equal((await admin('state')).geoStatus,undefined)
  const mine=(await admin('auditQuery',{region:'AA'})).rows
  assert.ok(mine.length>0&&mine.every(r=>r.actor===agent.name))
  await stop()

  writeFileSync(geoFile,fixture+'192.0.2.9/32,DD\n')
  await start(true,true)
  const broken=await setup()
  assert.equal((await admin('state')).geoStatus.database,'error')
  assert.equal((await broken.trial('192.0.2.8')).code,'BLOCKED')
  assert.ok((await broken.trial('192.0.2.8','AA')).ok)
  await admin('policy',{app:broken.app,geo:'off'})
  assert.ok((await broken.trial('192.0.2.8')).ok)
  console.log('IP source, IPv4/IPv6, offline ranges, trusted proxy, fallback, old rules, audit migration and isolation passed')
}finally{
  await stop()
  rmSync(dir,{recursive:true,force:true})
}
