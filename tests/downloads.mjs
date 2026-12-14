import assert from 'node:assert/strict'
import {createDesk} from '../server.mjs'

const {server,setupKey}=createDesk(':memory:')
await new Promise(done=>server.listen(0,'127.0.0.1',done))
const base='http://127.0.0.1:'+server.address().port
const zip=Buffer.concat([Buffer.from('504b0304','hex'),Buffer.alloc(40)])
function session(){
  let cookie=''
  return async(op,b={},status=200)=>{
    const upload=op==='upload'
    const headers=upload?{'content-type':'application/zip','x-title':encodeURIComponent(b.title),'x-files':'1','x-app':b.app}:{'content-type':'application/json'}
    const res=await fetch(base+'/api/admin/'+op,{method:'POST',headers:{...headers,cookie,origin:base},body:upload?zip:JSON.stringify(b)})
    if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
    const data=await res.json()
    assert.equal(res.status,status,op+' '+(data.code||''))
    return data
  }
}
async function get(path,status=200){
  const res=await fetch(base+path)
  assert.equal(res.status,status)
  assert.equal(res.headers.get('cache-control'),'no-store')
  if(status===404)return
  if(res.headers.get('content-type')==='application/zip'){
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),zip)
    return
  }
  assert.match(res.headers.get('content-security-policy'),/frame-ancestors 'none'/)
  assert.equal(res.headers.get('referrer-policy'),'no-referrer')
  return res.text()
}
const root=session(),agent=session()
try{
  const password='fictional-page-password'
  await root('setup',{setupKey,name:'owner',password})
  const {app}=await root('createApp',{name:'sample'})
  const other=(await root('createApp',{name:'other'})).app
  await root('account',{action:'add',name:'agent',password,allowed:[app],initial:100000000})
  await agent('login',{name:'agent',password})
  const sub=await agent('state',{app})
  assert.ok(!sub.downloadPage&&!sub.deliveries)
  const snapshot=()=>root('state',{app})
  const state=async()=>(await snapshot()).downloadPage
  assert.deepEqual(await state(),{revision:0})
  const upload=async(title)=>{
    const {token}=await root('upload',{app,title})
    const {id}=(await snapshot()).deliveries.find(x=>x.token===token)
    return {id,pack:token}
  }
  const first=await upload('示例<包>')
  const second=await upload('新包')
  const initial=await snapshot()
  const b={app,revision:0,...first,title:'演示<script>',label:'下载',version:'2.0.0',theme:'blue',
    summary:'两行\n说明',notice:'<img src=x onerror=alert(1)>'}
  for(const op of ['pagePreview','pageSave','pagePublish','pageWithdraw']){
    await session()(op,b,401)
    await agent(op,b,403)
  }
  for(const op of ['pagePreview','pageSave','pagePublish']){
    await root(op,{...b,app:other},404)
    await root(op,{...b,id:second.id},404)
  }
  for(const bad of [{title:' '},{summary:[]},{notice:'x'.repeat(1001)},{label:''},{theme:'bad'},{version:'1.2'},{revision:-1}])
    await root('pagePublish',{...b,...bad},400)
  const empty={...b,app:other,id:null,pack:null}
  await root('pagePublish',empty,400)
  assert.match((await root('pagePreview',empty)).html,/尚未选择分发包/)
  const {html}=await root('pagePreview',b)
  assert.match(html,/disabled/)
  assert.doesNotMatch(html,/<img src=x|<script|<a /)
  assert.deepEqual(await state(),{revision:0})
  await root('pageSave',b)
  assert.equal((await state()).live,null)
  await root('pagePublish',b,409)
  await root('pagePublish',{...b,revision:1})
  const path=(await state()).live.path
  const page=await get(path)
  assert.doesNotMatch(page,/<script|<img src=x|<包>|api\/admin/)
  for(const secret of [first.pack,second.pack,initial.apps[0].code])assert.ok(!page.includes(secret))
  assert.match(page,/演示&#60;script&#62;/)
  const file=page.match(/<a download href="([^"]+)"/)[1]
  await get(file)
  await get('/download/'+first.pack)
  const update={...b,...second,revision:2,title:'更新版本',version:'2.1.0'}
  await root('pageSave',update)
  assert.equal(await get(path),page)
  await root('pagePublish',{...update,revision:3})
  assert.equal((await state()).live.path,path)
  assert.match(await get(path),/更新版本/)
  await get(file,404)
  await root('pageWithdraw',{app,revision:3},409)
  await root('pageWithdraw',{app,revision:4})
  await get(path,404)
  await get('/download/'+second.pack)
  await root('pagePublish',{...update,revision:5})
  const fresh=(await state()).live.path
  assert.notEqual(fresh,path)
  await get(path,404)
  await root('unpublish',{app:other,id:second.id},404)
  await root('pageSave',{...b,revision:6})
  await root('unpublish',{app,id:first.id})
  assert.equal((await state()).pack,null)
  await get(fresh)
  await root('unpublish',{app,id:second.id})
  await get(fresh,404)
  await get('/download/'+second.pack,404)
  assert.equal((await state()).live,null)
  assert.equal((await state()).draft.title,b.title)
  const replacement=await upload('替换包')
  assert.equal(replacement.id,first.id)
  await root('unpublish',{app,...first},409)
  await root('pagePublish',{...b,revision:(await state()).revision},404)
  assert.deepEqual((await snapshot()).apps,initial.apps)
  assert.deepEqual((await root('state',{app:other})).downloadPage,{revision:0})
  const events=(await root('auditQuery',{operation:'pagePublish',result:'ok',app})).rows
  assert.equal(events.length,3)
  assert.ok(events.every(x=>x.alert&&!JSON.stringify(x).includes(first.pack)))
  console.log('Download pages: scoped drafts, escaped preview, live revisions, links, withdrawal and audit passed')
}finally{server.close()}
