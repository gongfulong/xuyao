const assert=require('node:assert/strict')
const {mkdtempSync,rmSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const {chromium}=require('playwright')
async function test(){
  const {createDesk}=await import('../server.mjs')
  const {storage}=await import('../lib/storage.mjs')
  const {statistics}=await import('../lib/statistics.mjs')
  const dir=mkdtempSync(join(tmpdir(),'xuyao-usage-')),path=join(dir,'fixture.db')
  const t=Date.parse('2026-12-14T12:00:00+08:00'),day=Math.floor((t+28800000)/86400000)
  const who={role:'owner',id:1},login={name:'example',password:'test-only-password'}
  const browser=await chromium.launch({channel:'chrome',headless:true})
  let server,base
  async function start(){
    const desk=createDesk(path,()=>t)
    server=desk.server
    await new Promise(done=>server.listen(0,'127.0.0.1',done))
    base='http://127.0.0.1:'+server.address().port
    return desk.setupKey
  }
  async function stop(){
    if(server?.listening)await new Promise(done=>server.close(done))
  }
  try{
    const setupKey=await start()
    const p=await browser.newPage({viewport:{width:1360,height:900}})
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    async function call(op,data){
      const res=await p.request.post(base+'/api/admin/'+op,{data})
      assert.ok(res.ok(),op)
      return res.body()
    }
    await call('setup',{...login,setupKey})
    await call('createApp',{name:'sample'})
    await call('account',{name:'seller',action:'add',password:login.password,allowed:[1]})
    await call('plan',{app:1,name:'sample',days:30,price:1,devices:1})
    await stop()

    const store=storage(path),{run,all,transaction}=store
    try{
      const series=n=>'WITH RECURSIVE seq(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM seq WHERE x<'+n+') '
      transaction(()=>{
        run('UPDATE usage_start SET started=?',t-30*86400000)
        run(series(10000)+`INSERT INTO cards(id,plan,digest,label,note,created,activated)
          SELECT x,1,'sample'||x,'test','',?,? FROM seq`,t,t)
        run("UPDATE admin_security SET identity='test' WHERE admin=2")
        run('INSERT INTO agent_cards SELECT id,2 FROM cards WHERE id<=5000')
        run(series(10000)+"INSERT INTO bindings(card,device,seen) SELECT x,'d'||x,? FROM seq",t)
        run(series(500)+"INSERT INTO instances SELECT 'test'||x,x,'d'||x,'default',? FROM seq",t)
        run(series(1000)+"INSERT INTO customers SELECT 1,'customer'||x,'no-login',x FROM seq")
        run(series(20000)+"INSERT INTO logs(app,time,actor,event) SELECT 1,?-(x%10)*86400000,'test','sample' FROM seq",t)
        run(series(100000)+`INSERT INTO usage_daily(app,day,issuer,kind,subject,region)
          SELECT 1,?-(x%30),'test','devices','d'||x,'R'||(x%31) FROM seq`,day)
        run("INSERT INTO usage_daily SELECT app,day,issuer,kind,subject,'AA' FROM usage_daily WHERE day=? AND subject='d30'",day)
      })
      const stats=statistics(store,()=>t,()=>({online:1}),row=>row)
      const query=(view,extra={})=>stats.query({app:1,view,start:t-29*86400000,...extra},who)
      const personal={id:2,role:'agent',identity:'test'}
      for(const [name,clause,params] of [
        ['usage_agent','app=? AND issuer=? AND day BETWEEN ? AND ?',[1,personal.identity,day-7,day]],
        ['usage_region',"app=? AND kind='devices' AND day BETWEEN ? AND ?",[1,day-7,day]],
        ['usage_agent_region',"app=? AND issuer=? AND kind='devices' AND day BETWEEN ? AND ?",[1,personal.identity,day-7,day]]]){
        const cols=name.includes('region')?'day,region':'day,kind'
        const plan=all('EXPLAIN QUERY PLAN SELECT '+cols+',COUNT(DISTINCT subject) FROM usage_daily WHERE '+clause+' GROUP BY '+cols,...params)
        assert.ok(plan.some(r=>r.detail.includes(name)),JSON.stringify(plan))
      }
      assert.equal(query('daily').rows[0].devices,3333)
      assert.equal(query('daily').inventory.accounts,1000)
      assert.equal(query('daily').online.instances,500)
      const seen=new Set()
      for(const view of ['online','regions']){
        let before=null
        seen.clear()
        do{
          const page=query(view,{before})
          assert.ok(page.rows.length<=25)
          for(const row of page.rows){
            const id=row.id??row.day+'-'+row.region
            assert.ok(!seen.has(id))
            seen.add(id)
          }
          before=page.next
        }while(before!=null)
        assert.equal(seen.size,view==='online'?500:931)
      }
      const samples=[]
      for(let i=0;i<50;i++){
        const begin=performance.now()
        const data=stats.query({app:1,view:'daily'},i%2?who:personal)
        samples.push(performance.now()-begin)
        assert.equal(data.rows[0].devices,3333)
      }
      console.log('DB daily P95 ms, 50 mixed-scope queries:',samples.sort((a,b)=>a-b)[47].toFixed(2))
    }finally{store.close()}
    await start()
    await call('login',login)
    await p.goto(base)
    await p.waitForSelector('.home-grid')
    for(const [name,op,data] of [
      ['licenses','state',{app:1}],['logs','logQuery',{app:1,start:t-43200000,end:t+43199999}],
      ['daily','usageQuery',{app:1,view:'daily'}],['regions','usageQuery',{app:1,view:'regions'}],
      ['online','usageQuery',{app:1,view:'online'}]]){
      const samples=[]
      let bytes=0
      for(let i=0;i<5;i++){
        const begin=performance.now()
        const response=await call(op,data)
        samples.push(performance.now()-begin)
        bytes=response.length
      }
      const render=await p.evaluate(async name=>{
        const frame=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
        const original=api
        let returned
        api=async(...args)=>{
          const response=await original(...args)
          returned=performance.now()
          return response
        }
        const times=[]
        try{
          for(let i=0;i<3;i++){
            if(name==='licenses'){page='card';await load(1)}
            else if(name==='logs'){page='log';await desk.action('logs-2026-12-14')}
            else await usageUI.action(name==='daily'?'open':name)
            await frame()
            times.push(performance.now()-returned)
          }
          const ready=name==='licenses'?document.querySelector('#license-search'):name==='logs'?document.querySelector('.log-page'):document.querySelector('.usage-'+name)
          if(!ready)throw Error('Missing render '+name)
          return times.sort((a,b)=>a-b)[1]
        }finally{api=original}
      },name)
      assert.ok(Number.isFinite(render))
      console.log(name,{bytes,loopbackMedianMs:samples.sort((a,b)=>a-b)[2].toFixed(2),renderMedianMs:render.toFixed(2)})
    }
    assert.deepEqual(errors,[])
  }finally{await browser.close();await stop();rmSync(dir,{recursive:true,force:true,maxRetries:5})}
}
test().catch(e=>{console.error(e);process.exitCode=1})
