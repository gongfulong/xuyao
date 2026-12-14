const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {join}=require('node:path')
async function test(){
  const {createDesk}=await import('../server.mjs')
  const {clientFor}=await import('./protocol.mjs')
  let time=Date.parse('2026-12-08T12:00:00+08:00')
  const {server,setupKey,signingPin}=createDesk(':memory:',()=>time)
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    await new Promise(done=>server.listen(0,'127.0.0.1',done))
    const base='http://127.0.0.1:'+server.address().port
    const errors=[]
    const create=async context=>{
      const p=await context.newPage()
      p.on('pageerror',e=>errors.push(e.message))
      p.setDefaultTimeout(5500)
      await p.setViewportSize({width:1400,height:950})
      return p
    }
    const admin=p=>async(op,data)=>{
      const res=await p.request.post(base+'/api/admin/'+op,{data})
      assert.ok(res.ok(),op+' '+res.status())
      return res.json()
    }
    const click=(p,key)=>p.locator('[data-act="'+key+'"]').first().click()
    const shot=async(p,name)=>{
      const box=p.locator('#modal')
      assert.ok(await box.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&[...el.querySelectorAll('.scroll')].every(x=>x.scrollWidth<=x.clientWidth+1)),name)
      if(process.env.SHOTS)await box.screenshot({path:join(process.env.SHOTS,'usage-'+name+'.png')})
    }
    const ctx=await browser.newContext(),owner=await create(ctx),root=admin(owner)
    const password='fictional-ui-password'
    await root('setup',{setupKey,name:'owner',password})
    const {app}=await root('createApp',{name:'体验软件'})
    const {app:other}=await root('createApp',{name:'其他软件'})
    const {plan}=await root('plan',{app,name:'月卡',price:1,days:30,devices:5})
    const {apps}=await root('state',{app})
    const code=apps.find(x=>x.id===app).code
    const agent=await create(await browser.newContext()),sub=admin(agent)
    const client=clientFor(server,signingPin,()=>time)
    for(let i=0;i<7;i++){
      if(i)time+=86400000
      if(i===6){
        await root('login',{name:'owner',password})
        await root('account',{name:'agent',password,allowed:[app],action:'add',initial:100000000,canBanAdmin:1})
        await sub('login',{name:'agent',password})
      }
      if(i&&i<6)await root('login',{name:'owner',password})
      const who=i===6?sub:root
      const {plans}=await who('state',{app})
      const {keys}=await who('issue',{app,plan,count:i===6?1:2,quote:plans[0].cost,note:''})
      for(const k of keys)for(let n=0;n<1+(i*3)%5;n++){
        const result=await client('activate',{app:code,device:'device'+n,version:'1.0.0',key:k.key})
        assert.ok(result.ok)
      }
    }
    for(const [p,role] of [[owner,'owner'],[agent,'agent']]){
      await p.goto(base)
      await p.waitForSelector('article[data-page=home]')
      await click(p,'usage:open')
      await p.waitForSelector('.usage-daily')
      await shot(p,role+'-desktop')
      assert.equal(await p.locator('.usage-counts strong').nth(1).textContent(),role==='agent'?'1':'13')
      await click(p,'usage:metric-licenses')
      assert.equal(await p.locator('.usage-bars rect').count(),7)
      await p.setViewportSize({width:390,height:844})
      await shot(p,role+'-mobile')
      await click(p,'usage:online')
      await p.waitForSelector('.usage-online tbody tr')
      await shot(p,role+'-live')
      assert.equal(await p.locator('.usage-online tbody tr').count(),1)
      await click(p,'usage:regions')
      await p.waitForSelector('.usage-regions tbody tr')
      await shot(p,role+'-regions')
      await click(p,'usage:daily')
      await p.waitForSelector('.usage-daily')
      await click(p,'close')
      await p.setViewportSize({width:1400,height:950})
    }
    await root('policy',{app,online:0})
    await click(agent,'usage:open')
    await agent.waitForSelector('.usage .badge:has-text("未开放在线统计")')
    assert.equal(await agent.locator('[data-act="usage:online"]').count(),0)
    await click(agent,'close')
    await click(agent,'go:user')
    await root('access',{id:2,allowed:[app],canBanAdmin:0})
    await agent.reload()
    await agent.waitForSelector('article[data-page=home]')
    assert.equal(await agent.locator('[data-act="go:user"]').count(),0)
    await click(agent,'go:card')
    await root('access',{id:2,allowed:[other]})
    await agent.reload()
    await agent.waitForSelector('article[data-page=home]')
    assert.equal(await agent.evaluate(()=>s.app),other)
    const tab=await create(ctx)
    await tab.goto(base)
    await tab.waitForSelector('article')
    await tab.evaluate(id=>load(id),other)
    await click(tab,'go:policy')
    for(const menu of ['home','policy','versions','send','tag','card','bin','key','user','sale','block','log','app','code']){
      await click(owner,'go:'+menu)
      await owner.reload()
      await owner.waitForSelector('article[data-page="'+menu+'"]')
      assert.equal(await owner.evaluate(()=>s.app),app)
    }
    await tab.reload()
    await tab.waitForSelector('article[data-page=policy]')
    assert.equal(await tab.evaluate(()=>s.app),other)
    assert.deepEqual(errors,[])
    console.log('User statistics, mobile and desktop, hidden online totals, menu revocation, 14 menus and independent tabs passed')
  }finally{await browser.close();server.close()}
}
test().catch(e=>{console.error(e.message);process.exitCode=1})
