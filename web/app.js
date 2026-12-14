'use strict'
const $=s=>document.querySelector(s)
const projectInfo=$('#project-info')
if(projectInfo)console.info(projectInfo.content.textContent.trim())

const root=$('#root'),modal=$('#modal')
function icon(name){
  return `<svg class="icon" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true" focusable="false"><use href="/icons.svg#${name}"/></svg>`
}
const brand=`<div class="brand"><img src="/logo.svg" alt="">序钥</div>`
const groups=[['',['home','首页'],['policy','策略配置'],['versions','客户端版本'],['send','客户端分发'],['tag','许可证类型'],['card','许可证列表'],['bin','许可证回收站'],['key','许可证生成'],['user','管理员列表'],['sale','销售统计'],['block','黑名单'],['log','日志']],['',['app','软件管理'],['code','接入指南']]]
const art='<img class="art" src="/logo.svg" alt="">'
const titles=Object.fromEntries(groups.flatMap(g=>g.slice(1)))
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`)
const date=t=>t?new Date(t+28800000).toISOString().slice(0,19).replace('T',' '):'—'
const price=p=>desk.units(Math.round(p*1e6))
function duration(d){
  const t=Math.round(d*86400)
  return [Math.floor(t/86400),Math.floor(t/3600)%24,Math.floor(t/60)%60,t%60].map((n,i)=>n?n+[' 天',' 小时',' 分',' 秒'][i]:'').filter(Boolean).join(' ')||'永久'
}
let s,a,cards,bindings,plans,page='home',timer,serial=0
const btn=(act,text,cls='',i='')=>`<button type="button" data-act="${act}" class="${cls}" ${!text?`aria-label="${({logout:'退出',close:'关闭',refresh:'刷新',menu:'导航',copy:'复制'})[act]||'操作'}"`:''}>${i?icon(i):''}${text}</button>`
const plus=(op,t)=>btn(op,t,'primary','plus')
const link=(op,t)=>btn(op,t,'link')
const hint=t=>`<p class="muted">${t}</p>`
const badge=(t,color='')=>`<span class="badge ${color}">${t}</span>`
const input=(name,title,value='',type='text',attrs='required')=>`<label>${title}<input type="${type}" name="${name}" value="${esc(value)}" ${attrs}></label>`
const number=(n,t,v,max,min=1)=>input(n,t,v,'number',`required min="${min}" max="${max}"`)
const select=(n,t,options)=>`<label>${t}<select name="${n}">${options}</select></label>`
const panel=(title,body,extra='')=>`<section><div class="row"><h3>${title}</h3>${extra}</div>${body}</section>`
const empty=(t='暂无记录')=>`<div class="empty">${icon('empty')}${t}</div>`
function table(head,rows){
  return rows.length?`<div class="scroll"><table><thead><tr>${head.split('|').map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(v=>`<td>${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`:empty()
}
function toast(t,error=false){
  clearTimeout(timer)
  $('#toast').classList.toggle('error',error)
  $('#toast').innerHTML=icon(error?'close':'check')+esc(t)
  $('#toast').showPopover?.()
  timer=setTimeout(()=>{
    $('#toast').hidePopover?.()
    $('#toast').textContent=''
  },2500)
}
async function api(op,data={}){
  const r=await fetch('/api/admin/'+op,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
  const v=await r.json()
  if(v.code==='LOGIN') location.reload()
  if(!v.ok) throw Error(v.message)
  return v
}
function auth(setup){
  history.replaceState(null,'')
  dateRange.close()
  const lines=Array.from({length:40},(_,i)=>{
    const r=110+i*16
    const coords=Array.from({length:160},(_,j)=>{
      const t=2*Math.PI*j/160, d=r*(1+.15*Math.sin(3*t+i*.024)+.069*Math.cos(5*t)+.056*Math.sin(7*t))
      return [(323+d*Math.cos(t)+d*.32*Math.sin(t)-i*3).toFixed(1),(472+d*.82*Math.sin(t)-i*1.6).toFixed(1)].join(',')
    })
    return `<path d="M${coords.join(' ')}Z"/>`
  }).join('')
  root.innerHTML=`<div class="entry"><div class="contour">
    <svg viewBox="0 0 800 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${lines}</svg>
    <div><img src="/logo.svg" alt=""><h1>序钥</h1><p>软件许可与分发</p></div></div>
  <form data-op="${setup?'setup':'login'}"><h2>${setup?'创建超级管理员':'登录'}</h2>
  ${setup?hint('首次使用，请输入启动窗口中的 24 位初始化码。')+input('setupKey','初始化码','','text','required maxlength="24" autocomplete="off"'):''}
  ${input('name','账号',setup?'admin':localStorage.kdName||'','text','required maxlength="32" placeholder="请输入账号" autocomplete="username"')}
  <div class="reveal-pass">${input('password',setup?'设置密码（至少 12 位）':'密码','','password',`required maxlength="128" minlength="12" placeholder="请输入密码" autocomplete="${setup?'new':'current'}-password"`)}
  <button type="button" data-act="desk:eye" aria-label="显示密码" aria-pressed="false">${icon('eyeOff')}</button></div>
  ${setup?'':`<label class="tick"><input type="checkbox" name="remember" ${localStorage.kdName?'checked':''}>记住账号 <small>请勿在公共电脑上勾选</small></label>`}
  <button class="primary">${setup?'创建并进入后台':'登录'}</button></form></div>`
}
async function load(id=s?.app??Number(localStorage.app)){
  const req=++serial
  const state=await api('state',{app:id})
  if(req!==serial)return
  if(!s&&history.state?.userId===state.user.id&&typeof history.state.page==='string')page=history.state.page
  if((s&&s.user.id!==state.user.id)||(id&&id!==state.app))page='home'
  if(s?.app!==state.app||s?.user.id!==state.user.id){licenses.reset();sales.reset();desk.reset()}
  s=state
  a=s.apps.find(x=>x.id===s.app)
  if(a)localStorage.app=a.id
  cards=s.cards?.filter(c=>!c.deleted)||[]
  plans=s.plans||[]
  bindings=s.bindings||[]
  render()
}
function accountBar(){
  const name=esc(s.user.name)
  const alternatives=s.apps.filter(x=>x.id!==s.app)
  const switcher=owner()||alternatives.length?`<div class="header-menu">
    <button type="button" id="switch" class="plain" aria-controls="switch-panel" aria-expanded="false" aria-label="切换软件${a?'，当前软件 '+esc(a.name):''}">${icon('server')}切换软件</button>
    <div id="switch-panel" class="header-panel" hidden>
      ${alternatives.length?`<div class="software-options">${alternatives.map(x=>btn('chooseApp:'+x.id,esc(x.name),'plain')).join('')}</div>`:'<div class="switch-empty">暂无可切换软件</div>'}
    </div></div>`:''
  return `<div class="account-bar">${switcher}
    <div class="header-menu">
      <button type="button" class="plain account-toggle" aria-controls="account-panel" aria-expanded="false" title="${owner()?'超级管理员':'管理员'} · ${name}">${icon('person')}<span>${name}</span></button>
      <div id="account-panel" class="header-panel" hidden>
        <div class="account-balance">${icon('wallet')}余额：${owner()?'不限':desk.units(s.wallet.balance)}</div>
        ${btn('password','修改密码','plain','lock')}
        ${btn('security:settings','账号安全','plain','key')}
        ${owner()?btn('backup:open','备份与恢复','plain','server'):''}
        ${btn('logout','退出登录','plain','exit')}
      </div>
    </div></div>`
}
function closeHeaderMenu(box=document){
  const toggle=box.querySelector('.header-menu > [aria-expanded=true]')
  if(!toggle)return
  toggle.setAttribute('aria-expanded','false')
  document.getElementById(toggle.getAttribute('aria-controls')).hidden=true
}
document.addEventListener('pointerdown',e=>{
  if(!e.target.closest('.header-menu'))closeHeaderMenu()
})
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
    const toggle=$('.header-menu:focus-within > [aria-expanded=true]')
    closeHeaderMenu()
    toggle?.focus()
  }
})
function bindHeaderMenu(box){
  const toggle=box.querySelector('button'),panel=box.querySelector('.header-panel')
  let preview=false
  function openMenu(hover=false){
    if(panel.hidden)closeHeaderMenu()
    preview=hover
    panel.hidden=false
    toggle.setAttribute('aria-expanded','true')
  }
  box.onpointerenter=e=>{
    if(e.pointerType==='mouse'&&panel.hidden)openMenu(true)
  }
  box.onpointerleave=e=>{
    if(e.pointerType==='mouse'&&!box.matches(':has(:focus-visible)'))closeHeaderMenu(box)
  }
  toggle.onclick=()=>panel.hidden||preview?openMenu():closeHeaderMenu(box)
  box.onfocusout=e=>{if(!box.contains(e.relatedTarget))closeHeaderMenu(box)}
}
function render(){
  trendObserver.disconnect()
  dateRange.close()
  const menu=owner()?groups:sales.menu()
  const labels=owner()?titles:sales.titles
  if(!owner()&&!sales.visible(page)||!Object.hasOwn(labels,page))page='home'
  // Keep only the authorized navigation target in this tab's current entry.
  const saved=history.state
  if(saved?.page!==page||saved.userId!==s.user.id||saved.app!==s.app)
    history.replaceState({page,userId:s.user.id,app:s.app},'')
  root.innerHTML=`<aside>${brand}<nav>${menu.map(([title,...items])=>`<small>${title}</small>${items.map(([i,t])=>btn('go:'+i,t,page===i?'active':'',i)).join('')}`).join('')}</nav>
  </aside>
  <main><header><div>${btn('menu','','plain mobile','menu')}<button type="button" class="plain fold" data-act="fold" aria-label="折叠或展开侧栏">${icon('fold')}</button></div>
  ${accountBar()}</header>
  <div id="security-notice" role="status">${securityUI.notice(s.securityNotice)}</div>
  ${owner()&&s.backupAlert?backupUI.alertButton(s.backupAlert):''}
  <article data-page="${page}" class="${page==='card'&&a?'license-page':''}"><div class="row head"><h1>${labels[page]}</h1><div class="actions">${headerAction()}</div></div>
  ${!owner()?sales.content():!a&&!['app','user','home'].includes(page)?guide():content()}</article></main>`
  document.querySelectorAll('.header-menu').forEach(bindHeaderMenu)
  const trend=$('.trend')
  if(trend)trendObserver.observe(trend)
  if(page==='card'&&a)licenses.draw()
  if(page==='key')desk.estimate()
}
function owner(){return s.user.role==='owner'}
function headerAction(){return page==='card'?'':owner()||page==='user'?desk.heading():sales.header()}
function guide(){
  return `<section class="guide"><div><h2>${!a?'添加你的第一款软件':'为 '+esc(a.name)+' 创建许可证类型'}</h2>
  ${hint(!a?'每款软件都有独立的应用 ID、卡密和授权策略。':'设置卡密有效期和设备上限，随后即可批量发卡。')}
  ${!a?plus('createApp','添加软件'):plus('plan','新建类型')}</div>${art}</section>`
}
function status(c){
  if(c.banned)return ['已封禁','red']
  if(c.frozen)return ['已冻结','orange']
  if(c.expires&&c.expires<=s.now)return ['已到期','red']
  if(!c.activated)return ['未激活','gray']
  return ['已激活','green']
}
function metric(label,value,i,tone='',extra=''){
  return `<section class="metric"><div><span>${label}</span><strong>${value}</strong>${extra}</div><b class="${tone}">${icon(i)}</b></section>`
}
function activationChart(){
  const today=date(s.now).slice(0,10)
  const values=Array(24).fill(0)
  for(const c of cards){
    if(!c.activated)continue
    const time=date(c.activated)
    if(time.startsWith(today))values[Number(time.slice(11,13))]++
  }
  return `<svg class="trend" viewBox="0 0 594 222" data-counts="${values.join(',')}" role="img" aria-label="今日每小时首次激活量"></svg>
    <center>今日总激活量　${values.reduce((sum,n)=>sum+n,0)}</center>`
}
const trendObserver=new ResizeObserver(([{target:svg,contentRect}])=>{
  // Match the horizontal coordinate system to the card without stretching labels or dots.
  const width=Math.max(594,contentRect.width)
  const values=svg.dataset.counts.split(',').map(Number)
  const unit=Math.max(1,Math.ceil(Math.max(...values)/4))
  const digits=String(unit*4).length
  const left=Math.max(26,digits*10+10),right=width-Math.max(14,digits*5+3)
  const points=values.map((n,i)=>[left+i*(right-left)/23,182-n*40/unit])
  svg.setAttribute('viewBox',`0 0 ${width} 222`)
  svg.innerHTML=`<defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="#3978ff" stop-opacity=".25"/><stop offset="1" stop-color="#3978ff" stop-opacity=".02"/></linearGradient></defs>
  ${[0,1,2,3,4].map(n=>`<text x="0" y="${186-n*40}">${unit*n}</text><path d="M${left} ${182-n*40}H${right}" stroke="#e5ebf4" stroke-dasharray="4 3"/>`).join('')}
  <polygon fill="url(#fade)" points="${left},182 ${points.join(' ')} ${right},182"/>
  <polyline points="${points.join(' ')}" fill="none" stroke="#366cf8" stroke-width="3" stroke-linejoin="round"/>
  ${points.map(([x,y],i)=>`<circle cx="${x}" cy="${y}" r="4" fill="white" stroke="#366cf8" stroke-width="2"><title>${i+'时 · '+values[i]} 张</title></circle>
    <text x="${x}" y="211" text-anchor="middle">${i%3===0?i+'时':''}</text>${values[i]?`<text x="${x}" y="${y-10}" text-anchor="middle">${values[i]}</text>`:''}`).join('')}`
})
function distribution(){
  let offset=0
  const groups=[['已激活','#376fff'],['未激活','#a8b7d0'],['已冻结','#ffaf36'],['已到期','#f16b77'],['已封禁','#ad3653']].map(([name,color])=>{
    const n=cards.filter(c=>status(c)[0]===name).length
    const start=offset,length=100*n/(cards.length||1)
    offset+=length
    return {name,color,n,start,length}
  })
  return `<div class="dist"><svg viewBox="0 0 120 120"><g transform="rotate(-90 60 60)" fill="none" stroke-width="12">
  <circle cx="60" cy="60" r="50" stroke="#eef2fa"/>${groups.map(g=>`<circle cx="60" cy="60" r="50" pathLength="100" stroke="${g.color}" stroke-dasharray="${g.length} 100" stroke-dashoffset="${-g.start}"/>`).join('')}</g>
  <text text-anchor="middle" x="60" y="60">${cards.length}</text><text text-anchor="middle" x="60" y="76">全部卡密</text></svg>
  <div>${groups.map(g=>`<p><svg width="9" height="9"><circle cx="4.5" cy="4.5" r="4.5" fill="${g.color}"/></svg>${g.name}<b>${g.n}</b></p>`).join('')}</div></div>`
}
function logs(n=200){return table('时间（北京时间）|操作人|操作内容',(s.logs||[]).slice(0,n).map(l=>[date(l.time),esc(l.actor),esc(l.event)]))}
function form(op,fields,submit='保存设置'){
  return `<form data-op="${op}">${fields}<button class="primary">${submit}</button></form>`
}
const codeBox=value=>`<div class="code"><code>${esc(value)}</code>${btn('copy','','plain','copy')}</div>`
function accessFields(allowed){
  const full=owner()&&!allowed.length
  return `<fieldset class="access"><legend>软件权限</legend>
    ${owner()?`<label><input type="checkbox" name="allApps" ${full?'checked':''} ${s.apps.length?'':'disabled'}>全部软件（含以后新增）</label>`:''}
    <div>${s.apps.map(x=>`<label><input type="checkbox" name="allowed" value="${x.id}" ${allowed.includes(x.id)?'checked':''} ${full?'disabled':''}>${esc(x.name)}</label>`).join('')}</div>
    ${hint('管理员只能按已有类型发卡，查看和登记自己发出的卡密。仅选一款软件时自动隐藏切换入口。')}</fieldset>`
}
function content(){
  if(page==='key'&&!plans.length)return trialUI.entry()+guide()
  if(desk.pages[page])return desk.pages[page]()
  switch(page){
    case 'app':return a?panel('全部软件',table('软件名称|应用 ID|授权状态|操作',s.apps.map(x=>[esc(x.name),codeBox(x.code),x.enabled?badge('已启用','green'):badge('已暂停','orange'),x.id===a.id?link('go:policy','当前软件 · 配置'):link('switch:'+x.id,'切换软件')]))):guide()
    case 'card':return licenses.layout()
    case 'code':return panel('客户端接入 · 签名协议 v2',
      '<h4>1. 应用 ID</h4>'+codeBox(a.code)+
      '<h4>2. 服务端验签公钥（Ed25519）</h4>'+codeBox(s.signingPin)+
      hint('请通过可信渠道将此公钥固定在客户端。每个安装实例独立生成并保存设备私钥。切勿分发服务端私钥。')+
      '<h4>3. 授权接口</h4>'+codeBox(location.origin+'/api/v2/')+
      hint('按设备试用调用 trial()。口令试用调用 trial(口令)，随后用返回的 claim 定期调用 trialStatus（Python 为 trial_status）。拒绝或超时后停止试用。')+
      hint('正式部署使用 HTTPS。参照 clients/keydesk.mjs 或 clients/keydesk.py 调用 activate，按 heartbeat 返回的间隔发送心跳，退出时调用 logout。验签失败或心跳超时须停止授权。旧版 v1 已停用。'))
  }
}
function show(title,body){
  dateRange.close()
  modal.setAttribute('aria-label',title)
  modal.scrollTop=0
  modal.innerHTML=`<div class="row"><h2>${title}</h2>${btn('close','','plain','close')}</div>${body}`
  if(!modal.open)modal.showModal()
}
function detail(id){
  const c=cards.find(c=>c.id===id)
  show('许可证 #'+id,`<p>${c.label}　${esc(c.plan)}　${badge(...status(c))}</p>
  ${hint(`生成于 ${date(c.created)} · ${esc(c.issuer||'未记录')}<br>激活于 ${date(c.activated)}<br>到期时间 ${c.days?date(c.expires):'永久'}<br>最近登录 ${date(c.lastLogin)}<br>销售登记 ${date(c.sold)}<br>剩余点数 ${c.remaining??"—"}<br>备注 ${esc(c.note||'—')}`)}
  <h4>绑定设备</h4>${table('设备摘要|状态|操作',bindings.filter(x=>x.card===id).map(b=>[b.device.slice(0,12),b.online?badge('在线','green'):'离线',link('ban:'+b.device,'拉黑')]))}
  <div class="actions wrap">${btn(c.banned?'unban:'+id:'banKey:'+id,c.banned?'解封':'封禁')}${btn(c.frozen?'thaw:'+id:'freeze:'+id,c.frozen?'解冻':'冻结')}${btn('unbind:'+id,'全部解绑')}${btn('editCard:'+id,'编辑','','edit')}${btn(c.sold?'unsell:'+id:'sell:'+id,c.sold?'撤销售出':'登记售出')}${btn('delete:'+id,'移入回收站','danger')}</div>`)
}
function reveal(keys,voucher=false){
  show('已生成 '+keys.length+(voucher?' 张余额卡':' 张卡密'),hint(!voucher&&owner()?'可在许可证列表中重新导出完整卡密。':'请先复制或导出，关闭后此账号无法再次查看完整卡号。')+
    `<textarea readonly rows="7">${keys.map(k=>k.key).join('\n')}</textarea><div class="actions">${btn('copyKeys','复制全部')}${btn('download','导出 CSV','primary')}</div>`)
  if(voucher||!owner())modal.dataset.keys='1'
  modal.querySelector('[data-act=download]').onclick=()=>{
    const url=URL.createObjectURL(new Blob(['\uFEFF编号,卡密\r\n'+keys.map(k=>k.id+','+k.key).join('\r\n')],{type:'text/csv;charset=utf-8'}))
    const el=document.createElement('a')
    el.download='序钥-'+(voucher?'balance':a.code||a.id)+'-'+keys[0].id+'.csv'
    el.href=url;el.click();setTimeout(()=>URL.revokeObjectURL(url),5000)
  }
}
function closeModal(){
  if(modal.dataset.recovery){
    if(!confirm('已离线保存恢复信息？关闭后将无法再次查看。'))return
    delete modal.dataset.recovery
    location.reload()
    return
  }
  if(modal.dataset.keys&&!confirm(modal.dataset.keys==='trial'?'已保存本次口令？再次查看需要导出权限。':'确认已保存卡密？关闭后无法再次查看。'))return
  dateRange.close()
  usageUI.clear()
  delete modal.dataset.keys
  licenseIO.clear()
  modal.close()
  modal.replaceChildren()
}
modal.oncancel=e=>{e.preventDefault();closeModal()}
window.onbeforeunload=e=>{if(modal.dataset.keys||modal.dataset.recovery){e.preventDefault();e.returnValue=true}}
async function act(button){
  const [op,arg]=button.dataset.act.split(':'),id=Number(arg)
  switch(op){
    case 'close':return closeModal()
    case 'menu':return $('aside').classList.toggle('open')
    case 'fold':return document.body.classList.toggle('folded')
    case 'desk':return desk.action(arg,button)
    case 'downloads':return downloadUI.action(arg)
    case 'usage':return usageUI.action(arg)
    case 'trials':return trialUI.action(arg)
    case 'backup':closeHeaderMenu();return backupUI.action(arg)
    case 'security':closeHeaderMenu();return securityUI.action(arg)
    case 'go':desk.reset();if(page==='card')licenses.reset();if(!owner()&&page!==arg)sales.reset();page=arg;render();window.scrollTo(0,0);return
    case 'sales':return sales.action(arg)
    case 'io':return licenseIO.action(arg)
    case 'list':return licenses.action(arg,button)
    case 'refresh':desk.clearLog();await load();toast('已刷新');return
    case 'chooseApp':closeHeaderMenu();return load(id)
    case 'switch':page='home';return load(id)
    case 'logout':await api('logout');location.reload();return
    case 'copy':case 'copyKeys':{
      const text=op==='copy'?button.previousElementSibling.textContent:$('#modal textarea').value
      if(navigator.clipboard)await navigator.clipboard.writeText(text)
      else {const el=document.createElement('textarea');el.value=text;button.parentNode.append(el);el.select();document.execCommand('copy');el.remove()}
      return toast('已复制')
    }
    case 'download':return
    case 'createApp':return show('添加软件',form(op,input('name','软件名称','','text','required maxlength="36"'),'创建软件'))
    case 'plan':return desk.planForm()
    case 'issue':page='key';render();$('input[name=plan][value="'+id+'"]').click();return
    case 'detail':return owner()?detail(id):sales.action('detail-'+id)
    case 'editCard':return licenses.operate('edit',[cards.find(c=>c.id===id)],true)
    case 'banKey':case 'unban':case 'unbind':case 'freeze':case 'thaw':case 'delete':
      return licenses.operate(op==='banKey'?'ban':op,[cards.find(c=>c.id===id)],true)
    case 'block':case 'ban':return show('创建黑名单',form('block',(arg?input('digest','',arg,'hidden'):select('kind','规则类型','<option value="device">设备码</option><option value="ip">IP</option><option value="region">地理位置</option>')+input('device','拦截规则')+hint('地区使用代码（如 CN），IP 使用完整的 IPv4 或 IPv6 地址。'))+dateRange.expiry('到期时间（北京时间，留空永久）')+input('note','备注（选填）','','text','maxlength="100"'),'确认添加'))
    case 'access':{
      const target=s.admins.find(x=>x.id===id)
      if(!target)throw Error('管理员列表已变化，请刷新')
      return desk.profileForm(target)
    }
    case 'add':return desk.profileForm()
    case 'password':return show('修改密码',form('account',input('action','',op,'hidden')+input('name','',s.user.name,'hidden')+input('current','你的当前密码','','password')+input('password','新密码（至少 12 位）','','password','required minlength="12" maxlength="128" autocomplete="new-password"')))
    default:{
      const name={restore:'恢复',sell:'登记售出',unsell:'撤销销售',unblock:'解除禁用',removeAdmin:'移除管理员'}[op]
      if(!name||!confirm(`确认${name} #${id}？`))return
      await api(['unblock','removeAdmin'].includes(op)?op:'card',{app:a?.id,id,action:op})
      closeModal();await load();toast('操作成功')
    }
  }
}
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-act]')
  if(!b)return
  b.disabled=true
  try{await act(b)}catch(err){toast(err.message,true)}finally{b.disabled=false}
})
document.addEventListener('change',e=>{
  if(e.target.name==='allApps'){
    for(const box of e.target.form.querySelectorAll('[name=allowed]')) box.disabled=e.target.checked
  }
})
document.addEventListener('submit',async e=>{
  e.preventDefault()
  const f=e.target,submit=f.querySelector('button.primary')
  if(submit.disabled)return
  submit.disabled=true
  try{
    let op=f.dataset.op
    if(op.startsWith('mfa')||op==='auditQuery')return await securityUI.submit(f)
    if(op==='pageSave')return await downloadUI.action('pageSave')
    if(op==='usageQuery')return await usageUI.submit(f)
    if(op==='geoLookup')return await desk.geoLookup(f)
    if(op==='trialCreate')return await trialUI.create(f)
    if(op==='backupSave')return await backupUI.save(f)
    if(op==='filter')return await licenses.search(f)
    if(op==='importWizard')return await licenseIO.check(f)
    if(op==='batch')return await licenses.commit(f)
    const data=new FormData(f)
    const b={app:a?.id,...Object.fromEntries(data)}
    if(op==='upload')return await desk.upload(b.title)
    op=desk.prepare(op,b,f,data)
    if(f.elements.allApps||f.elements.allowed){
      b.allowed=f.elements.allApps?.checked?'all':data.getAll('allowed').map(Number)
      if(!b.allowed.length)throw Error('请至少选择一款软件')
      delete b.allApps
    }
    for(const k of ['count','devices','days','plan','ttl','enabled','id'])if(k in b)b[k]=Number(b[k])
    if('price' in b)b.price=Math.round(Number(b.price)*1e8)/1e6
    if(op==='publish'&&!confirm('发布后所有客户端需要重新激活，确认继续？'))return
    const result=await api(op,b)
    if(op==='login'&&result.needsCode){
      if(!f.elements.code)submit.insertAdjacentHTML('beforebegin',securityUI.codeField())
      f.elements.code.focus()
      return
    }
    if(op==='login'&&result.enroll)return securityUI.enroll()
    closeModal()
    if(op==='login')localStorage.kdName=b.remember?b.name:''
    if(op==='vouchers')reveal(result.keys,true)
    if(op==='createApp')page='home'
    if(op==='issue'){licenses.reset();sales.reset();page='card';reveal(result.keys)}
    await load(result.app)
    if(!result.keys)toast('操作成功')
  }catch(err){toast(err.message,true)}finally{submit.disabled=false;desk.estimate()}
})
async function init(){
  const info=await api('info')
  if(!info.logged)auth(info.setup)
  else if(info.enroll)securityUI.enroll()
  else await load(history.state?.app)
}
init().catch(err=>toast(err.message))
