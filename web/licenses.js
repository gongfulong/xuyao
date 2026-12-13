'use strict'
const licenses=(()=>{
  let f={},advanced=false,sort='id',dir=-1,index=1,size=10,selected=new Set(),items=[],visible=[],pending
  const actions={export:'导出',edit:'编辑',unbind:'解绑',unban:'解封',ban:'封禁',freeze:'冻结',thaw:'解冻',delete:'删除'}
  const shortcut=k=>Object.hasOwn(actions,k)&&Object.hasOwn(desk.rights,k)
  const permitted=key=>owner()||(key==='edit'?s.wallet.rights.length>0:s.wallet.rights.includes(key))
  const selectable=()=>permitted('edit')
  const timeOps=['extend','shorten','setTime']
  const pointOps=['addPoints','deductPoints','setPoints']
  const icons={extend:'addTime',shorten:'removeTime',setTime:'clock',activate:'circleCheck',addPoints:'addPoints',
    deductPoints:'removePoints',setPoints:'edit',note:'log',delete:'trash'}
  function eligible(key,c){
    switch(key){
      case 'ban':return !c.banned
      case 'unban':return !!c.banned
      case 'freeze':return !c.frozen
      case 'thaw':return !!c.frozen
      case 'unbind':return !!(c.bound??(owner()&&bindings.some(b=>b.card===c.id)))
      case 'extend':case 'setTime':return !!c.days
      case 'shorten':return !!c.days&&(!c.expires||c.expires>s.now)
      case 'activate':return !c.activated&&!c.frozen&&!c.banned&&c.remaining!==0&&(!c.expires||c.expires>s.now)
      default:return !pointOps.includes(key)||c.remaining!=null
    }
  }
  function columns(){
    return {
      id:'许可证序号',plan:'类型',state:'状态',
      ...(!owner()&&{sold:'销售状态',price:'单价'}),
      activated:'激活时间',expires:'到期时间',days:'有效期',
      ...(owner()&&{bound:'设备'}),remaining:'剩余点数',note:'备注',
      ...(owner()&&{issuer:'管理员'}),created:'生成时间',...(owner()&&{lastLogin:'最近登录'})
    }
  }
  function toolbar(){
    if(!selectable())return `<div class="toolbar row sales-toolbar"><div class="actions">${sales.header()}</div>${mobileSort()}</div>`
    const buttons=Object.entries(actions).filter(([key])=>permitted(key))
    return `<div class="toolbar row"><div class="selection"></div>
      <div class="actions tools">${owner()?btn('desk:import','导入','','import'):''}${buttons.map(([k,v])=>btn('list:'+k,v,k==='delete'?'danger':k,k==='delete'?'trash':k)).join('')}</div></div>`
  }
  function mobileSort(){
    const options=[['id','最新生成'],['expires','最早到期'],owner()?['lastLogin','最近登录']:['sold','最近售出']]
    return `<select id="mobile-sort" aria-label="排序方式">${options.map(([k,v])=>`<option value="${k}" ${sort===k?'selected':''}>${v}</option>`).join('')}</select>`
  }
  function reset(){
    f={};advanced=false;sort='id';dir=-1;index=1;selected.clear();pending=null
  }
  function field(key,label,choices){
    const options=[['','全部'],...choices].map(([k,v])=>`<option value="${esc(k)}" ${f[key]===k?'selected':''}>${esc(v)}</option>`).join('')
    return `<label>${label}<span class="with-chevron"><select name="${key}">${options}</select>${icon('down')}</span></label>`
  }
  function range(key,label){
    return `<div class="range"><span>${label}</span>${dateRange.control(key,label,f[key+"Start"],f[key+"End"])}</div>`
  }
  function layout(){
    const types=[...new Set([...plans.map(p=>p.name),...cards.map(c=>c.plan)])]
    const mode=(key,label,value)=>`<button type="button" data-act="list:${key}" aria-pressed="${value}">${label}</button>`
    return `<section class="filters">
      <div class="row"><h3>搜索</h3>
        <div class="modes">${mode('normal','普通搜索',!advanced)}${mode('advanced','高级搜索',advanced)}</div></div>
      <form data-op="filter" id="license-search" autocomplete="off">
        <label class="query">许可证序号<textarea id="search" name="q" rows="1" maxlength="4200" placeholder="卡密、编号或备注，支持多行" spellcheck="false">${esc(f.q)}</textarea></label>
        ${field('used','使用状态',[['no','未激活'],['yes','已激活']])}
        ${field('expired','过期状态',[['valid','未到期'],['soon','7 天内到期'],['expired','已到期'],['none','未生效']])}
        ${field('ban','封禁状态',[['no','正常'],['yes','已封禁']])}
        ${range('created','生成时间')}
        <fieldset id="extra-filters" ${advanced?'':'hidden disabled'}>
          ${field('lock','冻结状态',[['no','正常'],['yes','已冻结']])}
          ${owner()?field('issuer','发卡管理员',Array.from(new Set(cards.map(c=>c.issuer).filter(Boolean)),v=>[v,v])):''}
          ${owner()?field('devices','设备状态',[['bound','已绑定'],['free','未绑定'],['online','在线']]):''}
          ${field('sold','销售状态',[['yes','已售出'],['no','未售出']])}
          ${field('days','有效期',Array.from(new Set(cards.map(c=>c.days)),v=>[String(v),duration(v)]))}
          ${range('activated','激活时间')}
        </fieldset>
        <div class="actions filter-buttons">${btn('list:reset','重置','','reset')}<button class="primary">${icon('search')}搜索</button></div>
      </form>
    </section>
    <section class="library${owner()?'':' sales-library'}">
      <div class="row"><h3>许可证列表 <span id="total"></span></h3>
      ${!owner()&&selectable()?`<div class="actions sales-shortcuts">${sales.header()}</div>`:''}
      <div class="actions"><span class="with-chevron"><select id="plan-picker" aria-label="按许可证类型筛选"><option value="">全部许可证</option>
        ${types.map(name=>`<option value="${esc(name)}" ${f.plan===name?'selected':''}>${esc(name)}</option>`).join('')}</select>${icon('down')}</span>
        ${btn('refresh','','plain','refresh')}</div></div>
      ${toolbar()}
      <div id="results"></div></section>`
  }
  function collect(){
    const stats=new Map()
    for(const b of bindings){
      const v=stats.get(b.card)||{bound:0,online:false}
      v.bound++;v.online ||= !!b.online
      stats.set(b.card,v)
    }
    const yes=(k,v)=>!f[k]||(f[k]==='yes')===!!v
    const inRange=(k,v)=>dateRange.includes(v,f[k+'Start'],f[k+'End'])
    const terms=(f.q||'').toLowerCase().split('\n').map(x=>x.trim()).filter(Boolean)
    return cards.map(c=>({bound:0,...c,...stats.get(c.id),state:status(c)[0]})).filter(c=>{
      if(f.plan&&c.plan!==f.plan||f.issuer&&c.issuer!==f.issuer||f.days&&String(c.days)!==f.days)return false
      if(!yes('ban',c.banned)||!yes('lock',c.frozen)||!yes('used',c.activated)||!yes('sold',c.sold))return false
      if(!inRange('created',c.created)||!inRange('activated',c.activated))return false
      if(f.devices==='online'&&!c.online||f.devices==='bound'&&!c.bound||f.devices==='free'&&c.bound)return false
      if(f.expired==='valid'&&(!c.activated&&!c.expires||c.expires&&c.expires<=s.now)||
         f.expired==='expired'&&(!c.expires||c.expires>s.now)||
         f.expired==='none'&&(c.activated||c.expires)||
         f.expired==='soon'&&!(c.expires>s.now&&c.expires<=s.now+604800000))return false
      return (!terms.length&&!f.lookups)||f.lookups?.includes(c.id)||
        terms.some(q=>q.startsWith('#')?q==='#'+c.id:
          [c.id,c.label,c.note,c.plan,c.state].some(x=>String(x).toLowerCase().includes(q)))
    }).sort((x,y)=>{
      const l=x[sort],r=y[sort]
      if(l==null||r==null)return (l==null)-(r==null)||y.id-x.id
      return dir*(typeof l==='string'?l.localeCompare(r,'zh-CN'):l-r)||y.id-x.id
    })
  }
  function time(t,placeholder='—'){
    return t?`<time>${date(t).slice(0,10)} <small>${date(t).slice(11)}</small></time>`:`<span class="muted pending-time">${placeholder==='—'?'':icon('inactive')}${placeholder}</span>`
  }
  function row(c,cols){
    const detail=owner()?'detail:'+c.id:'sales:detail-'+c.id
    const controls=owner()?link(detail,'管理'):
      link(detail,selectable()?'管理':'详情')+link((c.sold?'unsell:':'sell:')+c.id,c.sold?'撤销售出':'登记售出')
    const [state,tone]=status(c)
    const symbol=c.banned?'ban':c.frozen?'freeze':c.expires&&c.expires<=s.now?'expired':'unban'
    const values={
      id:`<button type="button" class="serial" data-act="${detail}"><code>${c.label}</code><small>#${c.id}</small></button>`,
      ...(!owner()&&{sold:c.sold?badge('已售出','green'):badge('未售出','gray'),price:price(c.price)}),
      plan:esc(c.plan),state:badge(icon(symbol)+state,tone),activated:time(c.activated,'未激活'),
      expires:c.days?time(c.expires,'未生效'):'永久',days:duration(c.days),
      bound:`${c.online?'<i class="online" title="有设备在线"></i>':''}${c.bound} / ${c.devices}`,
      remaining:c.remaining??'—',note:esc(c.note)||'—',issuer:esc(c.issuer)||'—',created:time(c.created),lastLogin:time(c.lastLogin)
    }
    return `<tr class="${selected.has(c.id)?'picked':''}">${selectable()?`<td class="col-pick"><input type="checkbox" data-card="${c.id}" aria-label="选择 #${c.id}" ${selected.has(c.id)?'checked':''}></td>`:''}
      ${Object.entries(cols).map(([k,label])=>`<td class="col-${k}" data-title="${label}"><div title="${esc(k==='note'?c.note:k==='plan'?c.plan:'')}">${values[k]}</div></td>`).join('')}
      <td>${controls}</td></tr>`
  }
  function sync(){
    if(!selectable()){
      $('#mobile-sort').value=sort
      return
    }
    const chosen=items.filter(c=>selected.has(c.id))
    const n=chosen.length
    $('.selection').innerHTML=(n?link('list:clear','取消选择'):items.length?link('list:all','选择所有'):'')+
      `<span>${icon('checkBox')}${n?'已选择 '+n+' 条':'未选择'}</span>`+
      (n&&items.length>n?link('list:all','全选 '+items.length+' 条'):'')+
      mobileSort()
    for(const b of document.querySelectorAll('.tools [data-act^="list:"]')){
      const key=b.dataset.act.split(':')[1]
      b.disabled=!chosen.some(c=>eligible(key,c))
    }
    const master=$('#pick-page')
    if(master){
      const count=visible.filter(c=>selected.has(c.id)).length
      master.checked=count===visible.length
      master.indeterminate=count>0&&!master.checked
    }
    for(const el of document.querySelectorAll('[data-card]')){
      el.checked=selected.has(Number(el.dataset.card))
      el.closest('tr').classList.toggle('picked',el.checked)
    }
  }
  function draw(){
    const cols=columns()
    items=collect()
    selected=new Set(selectable()?items.filter(c=>selected.has(c.id)).map(c=>c.id):[])
    const total=items.length,pages=Math.ceil(total/size)
    index=Math.max(1,Math.min(index,pages))
    visible=items.slice((index-1)*size,index*size)
    $('#total').textContent=total
    const pager=(n,t,label=t)=>`<button type="button" aria-label="${label}" data-act="list:page-${n}" ${n===index?'aria-current="page"':''} ${n<1||n>pages?'disabled':''}>${t}</button>`
    const nums=Array.from({length:Math.min(5,pages)},(_,i)=>Math.max(1,Math.min(index-2,pages-4))+i)
    const left=$('#results .scroll')?.scrollLeft||0
    $('#results').innerHTML=total?`<div class="scroll"><table><thead><tr>
      ${selectable()?'<th><input id="pick-page" aria-label="选择本页" type="checkbox"></th>':''}
      ${Object.entries(cols).map(([k,v])=>`<th class="col-${k}" aria-sort="${sort===k?dir>0?'ascending':'descending':'none'}"><button type="button" data-act="list:sort-${k}">${v}${icon(sort===k&&dir>0?'sortUp':'sortDown')}</button></th>`).join('')}
      <th>操作</th></tr></thead><tbody>${visible.map(c=>row(c,cols)).join('')}</tbody></table></div>
      <div class="row pagination"><div>共 ${total} 条 <select id="page-size" aria-label="每页条数">${[10,20,50,100].map(n=>`<option ${size===n?'selected':''} value="${n}">${n} 条 / 页</option>`).join('')}</select></div>
      <div>${pager(index-1,icon('prev'),'上一页')}${nums.map(n=>pager(n,n)).join('')}${pager(index+1,icon('next'),'下一页')}</div></div>`:
      empty(cards.length?'没有符合条件的许可证':'还没有许可证')+
      (cards.length?link('list:reset','清空筛选'):owner()||a.enabled&&plans.length?link('go:key','生成第一张卡密'):'')
    if(total)$('#results .scroll').scrollLeft=left
    sync()
  }
  async function search(form){
    const q=Object.fromEntries(new FormData(form))
    for(const k of ['created','activated']){
      if(q[k+'Start']&&q[k+'End']&&q[k+'Start']>q[k+'End'])throw Error('开始时间不能晚于结束时间')
    }
    const terms=q.q.split('\n').map(t=>t.trim()).filter(Boolean)
    const keys=terms.filter(t=>/^[0-9a-z]{16,64}$/i.test(t.replaceAll('-','')))
    if(keys.length){
      const result=await api('lookup',{app:a.id,keys})
      if(!form.isConnected)return
      q.lookups=result.ids
      q.q=terms.filter(t=>!keys.includes(t)).join('\n')
      form.elements.q.value=q.q
    }
    f={...q,plan:$('#plan-picker').value}
    selected.clear();index=1;draw()
    if(keys.length){
      // Retain only the matching record IDs after submitting a full license.
      f.q=[...q.q.split('\n').filter(Boolean),...q.lookups.map(id=>'#'+id)].join('\n')
      form.elements.q.value=f.q
      form.elements.q.placeholder=q.lookups.length?'卡密、编号或备注，支持多行':'卡密无匹配，重置可查看全部'
    }
    toast('搜索完成，共 '+items.length+' 条')
  }
  function download(chosen){
    const lines=[['编号','卡密（脱敏）','类型','状态','激活时间','到期时间','有效期','绑定数','剩余点数','备注','管理员','生成时间','最近登录']]
    for(const c of chosen)lines.push([c.id,c.label,c.plan,c.state,date(c.activated),c.days?date(c.expires):'永久',duration(c.days),c.bound,c.remaining,c.note,c.issuer,date(c.created),date(c.lastLogin)])
    const csv=lines.map(r=>r.map(value=>{
      let t=String(value??'')
      if(/^\s*[=+\-@]/.test(t))t="'"+t
      return '"'+t.replaceAll('"','""')+'"'
    }).join(',')).join('\r\n')
    const el=document.createElement('a')
    el.href=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}))
    el.download='许可证明细-脱敏-'+a.code+'.csv'
    el.click()
    setTimeout(()=>URL.revokeObjectURL(el.href),5000)
  }
  async function action(key){
    if(key==='reset'){reset();render();return}
    if(key==='normal'||key==='advanced'){
      advanced=key==='advanced'
      const group=$('#extra-filters')
      group.hidden=group.disabled=!advanced
      for(const b of document.querySelectorAll('.modes button'))b.setAttribute('aria-pressed',b.dataset.act==='list:'+key)
      if(!advanced)await search($('#license-search'))
      return
    }
    if(key.startsWith('sort-')){
      const k=key.slice(5)
      dir=sort===k?-dir:1
      sort=k;index=1;draw();return
    }
    if(key.startsWith('page-')){index=Number(key.slice(5));draw();return}
    if(!selectable())return
    if(key==='all'||key==='clear'){
      selected=new Set(key==='all'?items.map(x=>x.id):[])
      sync();return
    }
    if(!Object.hasOwn(actions,key)||!permitted(key))return
    const chosen=items.filter(c=>selected.has(c.id)&&eligible(key,c))
    if(!chosen.length)return
    if(key==='export')return licenseIO.preview(chosen,download)
    return operate(key,chosen)
  }
  function operate(key,chosen,single=false){
    if(!permitted(key)||!chosen.length)return
    if(chosen.length>500)throw Error('请分批处理，每批最多 500 条')
    pending={action:key,ids:chosen.map(c=>c.id),app:a.id,single}
    if(key!=='edit'){
      return show('确认操作',`<form data-op="batch" class="op-confirm">
        <p>确认${actions[key]}已选定的 ${chosen.length} 条许可证？</p>
        <div class="actions">${btn('close','取消')}<button class="primary">确认</button></div></form>`)
    }
    const options=Object.keys(desk.rights).filter(permitted)
    const available=k=>chosen.every(c=>eligible(k,c))
    const first=options.find(available)
    const units=['天','小时','分钟','秒']
    const fields=['days','hours','minutes','seconds'].map((key,i)=>
      input(key,units[i],'','number',`min="0" max="${[36500,23,59,59][i]}" placeholder="0" inputmode="numeric"`)).join('')
    const card=chosen.length===1?chosen[0]:null
    const fixed=chosen.every(c=>c.expires)
    show('编辑许可证',`<form data-op="batch" class="op-edit">
      <div class="op-count">许可证　<b>${chosen.length} 条</b></div>
      <label>操作选项<select name="operation">
        <button type="button"><selectedcontent></selectedcontent></button>
        ${first?'':'<option value="" disabled selected>暂无可用操作</option>'}
        ${options.map(k=>`<option value="${k}" ${k===first?'selected':''} ${available(k)?'':'disabled'}>${icon(icons[k]||k)}${desk.rights[k]}</option>`).join('')}
      </select></label>
      <div class="edit-fields">
        ${fixed?'<label class="tick" hidden><input type="checkbox" name="fixed">指定到期时间（北京时间）</label>':''}
        <fieldset class="duration" data-field="duration">${fields}</fieldset>
        <fieldset data-field="expiry">${fixed?dateRange.expiry('到期时间',card?date(card.expires).replace(' ','T'):''):''}</fieldset>
        <fieldset class="note-edit" data-field="points">${input('points','点数','','number','required min="1" max="2147483647" step="1" inputmode="numeric" placeholder="请输入点数"')}</fieldset>
        <fieldset class="note-edit" data-field="note">${input('note','备注',card?.note,'text','maxlength="100" placeholder="留空清除备注"')}</fieldset>
        <p class="muted" role="status"></p>
      </div>
      <div class="op-foot"><button class="primary">确认</button></div></form>`)
    const form=modal.querySelector('.op-edit')
    const {operation,points,fixed:toggle}=form.elements
    function update(){
      const k=operation.value
      const absolute=k==='setTime'&&toggle?.checked
      if(toggle)toggle.parentElement.hidden=k!=='setTime'
      const field=absolute?'expiry':timeOps.includes(k)?'duration':pointOps.includes(k)?'points':k
      for(const box of form.querySelectorAll('fieldset'))box.hidden=box.disabled=box.dataset.field!==field
      points.min=k==='setPoints'?0:1
      points.placeholder=k==='setPoints'?'新的剩余点数':'请输入'+desk.rights[k]+'数量'
      const tips={
        activate:'立即激活，不绑定设备。未计时的时长卡从现在起计时，已有到期时间保持不变。激活后不能再用此卡注册客户端账号。',
        setTime:absolute?'': '未计时的许可证设置有效时长，已计时的从现在起重新计算剩余时长。',
        shorten:'扣除后须保留有效时长。',
        setPoints:'以输入值替换剩余点数。设为 0 将结束在线会话。',
        deductPoints:'扣除数量不能超过剩余点数。扣至 0 将结束在线会话。'
      }
      const tip=form.querySelector('.edit-fields p')
      tip.textContent=!k?'所选许可证没有共同适用的操作，请重新选择。':shortcut(k)?'下一步将确认'+desk.rights[k]+'操作。':tips[k]||''
      tip.hidden=!tip.textContent
      form.querySelector('.primary').disabled=!k
    }
    operation.onchange=update
    if(toggle)toggle.onchange=update
    update()
  }
  async function commit(form){
    const {single,app,ids,action}=pending
    const fields=new FormData(form)
    const key=action==='edit'?fields.get('operation'):action
    if(!Object.hasOwn(desk.rights,key)||!permitted(key))throw Error('未获授权执行此操作')
    if(action==='edit'&&shortcut(key)){
      const chosen=ids.map(id=>cards.find(c=>c.id===id))
      return operate(key,chosen,single)
    }
    const data={app,action:key,...(single?{id:ids[0]}:{ids})}
    if(key==='setTime'&&fields.has('expires')){
      if(!fields.get('expires'))throw Error('请选择到期时间')
      data.expires=desk.beijing(fields.get('expires'))
    }else if(timeOps.includes(key)){
      data.seconds=['days','hours','minutes','seconds'].reduce((n,k,i)=>n+Number(fields.get(k))*[86400,3600,60,1][i],0)
      if(!data.seconds||data.seconds>36500*86400)throw Error('时长须在 1 秒到 36500 天之间')
    }
    if(pointOps.includes(key))data.points=Number(fields.get('points'))
    if(key==='note')data.note=fields.get('note')
    await api(single?'card':'batch',data)
    if(form.isConnected)closeModal()
    selected.clear()
    await load()
    toast('已更新 '+ids.length+' 条许可证')
  }
  document.addEventListener('change',e=>{
    const el=e.target
    if(el.id==='pick-page'||el.dataset.card){
      const ids=el.dataset.card?[Number(el.dataset.card)]:visible.map(c=>c.id)
      for(const id of ids)el.checked?selected.add(id):selected.delete(id)
      sync()
    }else if(el.id==='mobile-sort'){sort=el.value;dir=sort==='expires'?1:-1;index=1;draw()}
    else if(el.id==='page-size'){size=Number(el.value);index=1;draw()}
    else if(el.id==='plan-picker'){f.plan=el.value;index=1;selected.clear();draw()}
  })
  document.addEventListener('keydown',e=>{
    if(e.target.id==='search'&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing){
      e.preventDefault();e.target.form.requestSubmit()
    }
  })
  return {layout,draw,action,reset,search,commit,operate,eligible,shortcut}
})()
