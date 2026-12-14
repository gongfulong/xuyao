'use strict'
const desk=(()=>{
  const units=x=>'¥'+(Number(x||0)/1e8).toFixed(8).replace(/(\.\d{2})0+$|(\.\d{2,}?)0+$/,'$1$2')
  const stepper=(key,title,value,max)=>`<div class="stepper">${number(key,title,value,max)}
    <div><button type="button" data-step="-1" aria-label="减少${title}">${icon('minus')}</button><button type="button" data-step="1" aria-label="增加${title}">${icon('plus')}</button></div></div>`
  const tabs=(list,key,prefix)=>`<div class="modes">${list.map(([id,label])=>`<button type="button" data-act="desk:${prefix}-${id}" aria-pressed="${key===id}">${esc(label)}</button>`).join('')}</div>`
  const tool=(act,t,i,cls='plain')=>`<button class="${cls}" type="button" data-act="desk:${act}" title="${esc(t)}" aria-label="${esc(t)}">${icon(i)}</button>`
  const textField=(key,label,v='',attrs='')=>input(key,label,v,'text',attrs)
  const hidden=(k,v)=>`<input type="hidden" name="${k}" value="${esc(v)}">`
  const tick=(k,t,on=false,v=1)=>`<label class="tick"><input type="checkbox" name="${k}" value="${v}" ${on?'checked':''}>${t}</label>`
  const cash=(n,label,v=0,min='0')=>input(n,label,v,'number',`required min="${min}" step="0.00000001" max="90000000"`)
  const options=(values,current)=>values.map(([v,t])=>`<option value="${esc(v)}" ${String(current)===String(v)?'selected':''}>${esc(t)}</option>`).join('')
  const ask=(op,fields,label='确认')=>`<form data-op="${op}" class="sheet">${fields}<div class="bottom">${btn('close','取消')}<button class="primary">${label}</button></div></form>`
  const search=(placeholder='搜索')=>`<label class="quick">${icon('filter')}<input type="search" aria-label="${placeholder}" placeholder="${placeholder}" data-find></label>`
  const refresh=()=>btn('refresh','刷新','plain','refresh')
  const stamp=t=>date(t)
  const expiry=t=>t?stamp(t):'长期有效'
  const dayOf=t=>date(t).slice(0,10)
  const beijing=v=>Date.parse(v.replace(' ','T')+'+08:00')
  const rights={extend:'加时',shorten:'扣时',setTime:'修改时间',activate:'激活',addPoints:'加点',deductPoints:'扣点',setPoints:'修改点数',note:'修改备注',
    unbind:'解绑',unban:'解封',ban:'封禁',freeze:'冻结',thaw:'解冻',delete:'删除'}
  let binPage=1,binSize=20,tab='server',versionFilter='all',rules='all',hide=false,period='today',classic=false,actor='',from='',to='',binPeriod='all',files=[],dist='new'
  function reset(){
    period='today';classic=false;binPage=1;logCategory='all';logLevel=''
    tab='server';versionFilter=rules='all';files=[];dist='new';actor=from=to='';clearLog();binPeriod='all'
  }
  function permissionFields(x){
    const granted=JSON.parse(x?.rights||'[]')
    const can=k=>owner()||s.wallet.rights.includes(k)
    const help=t=>`<span title="${t}">${icon('help')}</span>`
    const box=(name,value,label,checked,enabled,tip='')=>`<label class="tick">
      <input type="checkbox" name="${name}" value="${value}" ${checked?'checked':''} ${enabled?'':'disabled'}>
      ${label}${help(enabled?tip:'你没有此项权限，无法授予下级')}</label>`
    const permit=k=>box('rights',k,rights[k],granted.includes(k),can(k),`允许${rights[k]}本人发出的许可证`)
    const flag=(k,label,tip)=>box(k,1,label,x?.[k],owner()||s.wallet[k],tip)
    const detail=Object.keys(rights).filter(k=>!licenses.shortcut(k))
    const edit=box('editAll',1,'编辑',false,detail.some(can),'勾选全部可授予的编辑操作，点右侧箭头可单独设置')
    return `<div class="form-box permissions"><h3>权限配置</h3>
      <div class="admin-rights"><h4>${icon('log')}许可证管理</h4>
        <div class="actions">${permit('ban')}${permit('unban')}${permit('unbind')}
          <div class="edit-grant">${edit}<button type="button" class="plain" data-edit-toggle aria-label="编辑权限明细" aria-expanded="false">${icon('down')}</button></div>
          ${permit('freeze')}${permit('thaw')}${permit('delete')}</div>
        <div class="edit-grants" hidden>${detail.map(permit).join('')}</div>
      </div>
      <div class="admin-rights"><h4>${icon('users')}管理员管理</h4><div class="actions">
        ${flag('canBanAdmin','封禁','可封禁和解封直属下级，不能解除超级管理员的封禁')}
        ${flag('canAddAdmin','新增','可添加直属下级，并在本人权限范围内编辑下级权限')}</div></div>
      <div class="admin-rights"><h4>${icon('trial')}试用口令</h4><div class="actions">
        ${flag('canTrialCreate','生成','可生成并查看本次口令')}
        ${flag('canTrialExport','导出','可导出本人生成的口令')}
        ${flag('canTrialRecords','领取记录','可查询本人口令的领取记录')}
        ${flag('canTrialManage','管理','可启停、删除本人口令，配合领取记录权限可终止试用')}</div></div>
      <div class="admin-rights"><h4>${icon('lock')}安全管理</h4><div class="actions">
        ${flag('canBlacklist','黑名单','查看本人发出的已封禁许可证，解封需另行授权')}</div></div></div>`
  }
  function planFields(x){
    const grants=x?.selection&&x.selection!=='all'?JSON.parse(x.selection):null
    const sources=s.catalog||[]
    const full=owner()&&!grants
    return `<div class="form-box grant-plans"><h3>许可证类型配置</h3>
      <div class="row">${tick('allPlans',owner()?'全部卡种（含新增）':'全选 <span class="grant-count"></span>',full)}
        <small>默认比例 <b class="default-rate"></b></small>${search('搜索类型或软件')}</div>
      ${sources.map(p=>{
        const g=grants?.find(v=>v.id===p.id)
        const app=esc(s.apps.find(a=>a.id===p.app)?.name)
        return `<div class="grant-plan" data-app="${p.app}">
          ${tick('grant',`<span>${esc(p.name)}<small>${app} · ${p.days!=null?duration(p.days)+' · ':''}${price(p.price)}</small></span>`,!!g,p.id)}
          <button class="plain" type="button" data-ratio title="单独设置价格比例" aria-label="${esc(p.name)}价格比例" aria-expanded="${!!g?.rate}"><small></small>${icon('policy')}</button>
          <label class="custom-rate" ${g?.rate?'':'hidden'}>单独比例（%）
            <input type="number" class="ratio" min="${(p.rate||1)/100}" max="1000" step="0.01" name="ratio${p.id}" placeholder="跟随默认" value="${g?.rate?g.rate/100:''}">
            ${owner()?'':`<small>最低 ${p.rate/100}%</small>`}</label></div>`
      }).join('')||hint('暂无可分配的许可证类型')}</div>`
  }
  function profileForm(x){
    if(!owner()&&!s.wallet.canAddAdmin)return
    if(!owner()&&x){
      show('编辑管理员 · '+esc(x.name),ask('access',hidden('id',x.id)+permissionFields(x)+
        hint('只能调整本人拥有的权限。灰色选项由上级管理，保存时保持不变。'),'保存设置'))
      bindPermissions(modal.querySelector('form'))
      return
    }
    const add=!x
    const rate=((x?.rate??s.wallet?.rate??10000)/100).toFixed(2)
    const available=owner()?'':`<span class="available">当前可用 <b>${units(s.wallet.balance)}</b></span>`
    const fields=`<div class="form-box admin-basic"><h3>基本信息</h3><div class="pair">
    ${add?`${hidden('action','add')}${input('name','管理员账号','','text','required maxlength="32" placeholder="请输入管理员登录账号" autocomplete="off" autofocus')}
      <div><div class="reveal-pass">${input('password','登录密码','','password','required minlength="12" maxlength="128" placeholder="请输入登录密码" autocomplete="new-password"')}
        <button type="button" data-act="desk:eye" aria-label="显示密码" aria-pressed="false">${icon('eyeOff')}</button></div><small>至少 12 位</small></div>
      ${input('initial',`<span class="row">初始余额（元）${available}</span>`,0,'number',`required min="0" step="0.00000001" max="${owner()?90000000:s.wallet.balance/1e8}"`)}`:hidden('id',x.id)}
    <div class="stepper">${input('rate','价格比例',rate,'number','min="0.01" max="1000" step="0.01" required')}
      <div>%<button type="button" data-step="-100" aria-label="降低比例">${icon('minus')}</button><button type="button" data-step="100" aria-label="提高比例">${icon('plus')}</button></div></div>
    ${textField('memo','备注说明',x?.note,'maxlength="120" placeholder="选填，记录管理员备注"')}</div></div>
    ${permissionFields(x)}
    ${!owner()&&s.apps.length===1?hidden('allowed',s.apps[0].id):accessFields(add?(a?[a.id]:[]):x.allowed)}
    ${planFields(x)}`
    show(add?'创建管理员':'编辑管理员 · '+esc(x.name),ask(add?'account':'access',fields,add?icon('check')+'确认创建':'保存设置'))
    if(add){
      const tag=document.createElement('small')
      tag.className='parent-name'
      tag.innerHTML='上级账号 <b>'+esc(s.user.name)+'</b>'
      modal.querySelector('h2').after(tag)
    }
    const form=modal.querySelector('form')
    bindPermissions(form)
    bindPlanFields(form)
  }
  function bindPermissions(form){
    const edit=form.elements.editAll
    const details=form.querySelector('.edit-grants')
    const options=[...details.querySelectorAll('input:enabled')]
    const toggle=form.querySelector('[data-edit-toggle]')
    toggle.onclick=()=>{
      details.hidden=!details.hidden
      toggle.setAttribute('aria-expanded',String(!details.hidden))
    }
    edit.onchange=()=>{for(const el of options)el.checked=edit.checked}
    function syncEdit(){
      const n=options.filter(el=>el.checked).length
      edit.checked=n>0&&n===options.length
      edit.indeterminate=n>0&&n<options.length
    }
    details.onchange=syncEdit
    syncEdit()
    if(edit.indeterminate)toggle.click()
  }
  function bindPlanFields(form){
    form.oninput=e=>{
      if(e.target.name==='rate'||e.target.matches('.ratio'))updateGrants(form)
    }
    form.onchange=e=>{
      if(['allPlans','grant','allowed','allApps'].includes(e.target.name))updateGrants(form,e.target)
    }
    form.querySelectorAll('[data-ratio]').forEach(button=>button.onclick=()=>{
      const label=button.nextElementSibling
      if(!label.hidden&&!label.querySelector('input').reportValidity())return
      label.hidden=!label.hidden
      button.setAttribute('aria-expanded',String(!label.hidden))
      if(!label.hidden)label.querySelector('input').focus()
    })
    updateGrants(form)
  }
  function updateGrants(form,target){
    const full=form.elements.allPlans
    const rate=form.elements.rate.value
    form.querySelector('.default-rate').textContent=(rate||'—')+'%'
    const apps=new Set([...form.querySelectorAll('[name=allowed]')].filter(el=>el.checked||el.type==='hidden').map(el=>el.value))
    let count=0,n=0
    for(const row of form.querySelectorAll('.grant-plan')){
      const el=row.querySelector('[name=grant]')
      const active=owner()||apps.has(row.dataset.app)
      row.hidden=!active
      el.disabled=!active||owner()&&full.checked
      if(!owner()&&target===full&&active)el.checked=full.checked
      const custom=row.querySelector('.ratio')
      const toggle=row.querySelector('[data-ratio]')
      custom.disabled=toggle.disabled=el.disabled||!el.checked
      toggle.querySelector('small').textContent=!custom.disabled&&custom.value?custom.value+'%':''
      if(!custom.disabled&&!custom.value&&Number(rate)<Number(custom.min)){
        custom.parentElement.hidden=false
        toggle.setAttribute('aria-expanded','true')
      }
      custom.oninvalid=()=>{
        form.querySelector('[data-find]').value=''
        filter(form.querySelector('[data-find]'))
        custom.parentElement.hidden=false
        toggle.setAttribute('aria-expanded','true')
      }
      if(active){
        count++
        if(el.checked)n++
      }
    }
    if(!owner()){
      full.checked=count>0&&n===count
      full.indeterminate=n>0&&n<count
      full.disabled=!count
      form.querySelector('.grant-count').textContent=`(${n} / ${count})`
    }
  }
  function banButton(x){
    if(!owner()&&x.ownerBan)return badge('由超级管理员封禁','gray')
    return btn('desk:suspend-'+x.id,x.disabled?'解封':'封禁',x.disabled?'':'danger',x.disabled?'unban':'ban')
  }
  function admins(){
    const top=owner(),canAdd=top||s.wallet.canAddAdmin,canBan=top||s.wallet.canBanAdmin
    const masked=t=>hide?'••••':t
    const head=top?'账号|角色|软件范围|余额|总消费|价格比例|状态|操作':'账号|角色|状态|操作'
    const rows=s.admins.map(x=>{
      const account=`<strong>${esc(masked(x.name))}</strong><small class="sub">${esc(masked(x.note))}</small>`
      const role=badge('管理员','gray')+(top&&x.parentId!==1?`<small class="sub">上级 ${esc(masked(x.parentName))}</small>`:'')
      const status=x.disabled?badge('已封禁','red'):badge('正常','green')
      if(!top)return [account,role,status,`<div class="actions tight">
        ${canAdd?btn('access:'+x.id,'编辑','plain','edit'):''}${canBan?banButton(x):''}</div>`]
      const apps=x.allowed.length?s.apps.filter(app=>x.allowed.includes(app.id)).map(app=>esc(app.name)).join('、'):'全部软件'
      return [account,role,apps,`<b>${masked(units(x.balance))}</b>`,masked(units(x.spent)),x.rate/100+'%',status,
        `<div class="actions tight">${link('desk:credit-'+x.id,'充值')} ${btn('access:'+x.id,'编辑','plain','edit')}${tool('manage-'+x.id,'更多操作','more')}</div>`]
    })
    const balance=top&&!hide?'　 合计余额 '+units(s.admins.reduce((sum,x)=>sum+x.balance,0)):''
    return `<section class="directory"><div class="row">${search('查询管理员账号或备注')}<div class="actions">
      ${top?btn('desk:vouchers','余额卡','','card'):''}${canAdd?plus('add','添加管理员'):''}</div></div>
      ${rows.length?table(head,rows):empty('暂无下级管理员')}
      <div class="directory-foot">管理员 ${rows.length} 位${balance}</div></section>`
  }
  function walletHistory(id){
    const x=s.admins?.find(x=>x.id===id)
    show(x?'资金明细 · '+esc(x.name):'余额明细',table('时间|账号|变动|余额|说明',s.ledger.filter(e=>!id||e.agent===id).map(e=>[stamp(e.time),esc(e.name),badge(units(e.delta),e.delta>0?'green':'red'),units(e.balance),esc(e.note)])))
  }
  function vouchers(list){
    const redeem=form('redeem',input('code','兑换余额卡','','text','required placeholder="输入超级管理员提供的完整卡号"'),'兑换')
    if(!owner())return show('余额卡 · '+units(s.wallet.balance),redeem)
    show('余额卡',tabs([['new','生成余额卡'],['list',`余额卡管理（${s.vouchers.length}）`]],list?'list':'new','voucher')+
      (list?table('余额卡|面值|备注|状态|操作',s.vouchers.map(v=>[v.label,units(v.amount),esc(v.note),v.redeemed?'已兑换 · '+esc(v.who):v.revoked?'已作废':'未使用',v.redeemed||v.revoked?'—':link('desk:revoke-'+v.id,'作废')])):
       ask('vouchers',`<div class="pair">${cash('amount','单张金额（元）',1,0.00000001)}${stepper('count','生成数量',1,100)}</div>${textField('note','备注','','maxlength="100"')}<output class="bill"></output>`,'生成余额卡')))
    estimate()
  }
  function plansPage(){
    return `<section class="directory"><div class="row"><h3>许可证类型</h3>${refresh()}</div><div class="row wrap">${search('查询许可证类型')}${plus('plan','创建许可证类型')}</div>
    ${table('许可证类型|前缀|价格|有效期|点数|扣点间隔|登录扣点|备注|绑定设备|应用多开|操作',plans.map(p=>[
      `<strong>${esc(p.name)}</strong>`,esc(p.prefix)||'—',p.price?price(p.price):badge('仅超级管理员发卡','orange'),duration(p.days),p.points||'—',p.interval?p.interval+' 秒':'—',p.loginCost||'—',esc(p.memo)||'—',p.devices,p.instances,
      `<div class="actions tight">${tool('editPlan-'+p.id,'编辑','edit')}${tool('retire-'+p.id,'下架','trash')}${link('issue:'+p.id,'发卡')}</div>`]))}</section>`
  }
  function planForm(p={}){
    const secs=Math.round((p.days??30)*86400)
    show(p.id?'编辑许可证类型':'创建许可证类型',ask('plan',`${p.id?hidden('id',p.id)+hint('修改仅适用于之后生成的卡密。'):''}<div class="pair terms"><div>
    ${input('name','许可证类型',p.name??'月卡','text','required maxlength="30"')}
    ${select('format','格式',options([['mixed','大写字母 + 小写字母 + 数字'],['upper','大写字母 + 数字'],['digit','纯数字'],['hex','分组十六进制']],p.format))}
    <div class="prefix">${textField('prefix','前缀',p.prefix,'maxlength="8" pattern="[a-zA-Z0-9]*" placeholder="选填，字母或数字"')}<small>${(p.prefix||'').length} / 8</small></div>
    ${input('price','价格（元）',Number(((p.price||0)/100).toFixed(8)),'number','required step="0.00000001" min="0" max="1000000"')}
    <div class="validity">有效期<div class="duration">${['days','hours','minutes','seconds'].map((k,i)=>number(k,['天','小时','分钟','秒'][i],[Math.floor(secs/86400),Math.floor(secs/3600)%24,Math.floor(secs/60)%60,secs%60][i],[36500,23,59,59][i],0)).join('')}</div></div>
    <small>有效期全部填 0 表示永久，首次激活开始计时。</small>
    <label>备注<textarea name="memo" maxlength="200" rows="3">${esc(p.memo)}</textarea></label></div><div>
    ${select('swap','换机策略',options([['default','默认策略'],['manual','仅手动解绑'],['auto','自动更换最早使用设备']],p.swap))}
    ${stepper('devices','绑定设备数量',p.devices||1,100)}
    ${stepper('instances','单设备多开数量',p.instances||1,100)}
    <div class="form-box">${tick('usePoints','点数模式',!!p.points)}
    <div class="point-options">${number('points','初始点数',p.points||100,2147483647)}
    ${number('loginCost','每次登录扣点',p.loginCost??1,2147483647,0)}
    ${number('interval','每扣 1 点的间隔（秒，0 关闭）',p.interval||0,2147483647,0)}</div></div>
    </div></div>`,'确认'))
    for(const field of modal.querySelectorAll('.point-options input'))field.disabled=!p.points
  }
  function issue(){
    return `<section class="issue"><div class="row"><h3>许可证生成</h3><div class="actions">${trialUI.entry()}${refresh()}</div></div>
      <form data-op="issue">${table('选择|许可证类型|有效期|点数|'+(owner()?'价格':'进货价'),plans.map((p,i)=>[
        `<input type="radio" name="plan" aria-label="${esc(p.name)}" value="${p.id}" ${!i?'checked':''}>`,
        `<strong>${esc(p.name)}</strong>`,duration(p.days),p.points||'—',`<b class="cost">${owner()?price(p.price):units(p.cost)}</b>`]))}
        ${stepper('count','数量',1,s.quota||500)}<label>备注<textarea name="note" placeholder="选填，方便按批次查找" maxlength="100" rows="2"></textarea></label>
        <small>${owner()?'完整卡密也可在许可证列表中导出。':'本账号仅能在生成后查看一次，请及时复制或导出。'}</small><div class="row checkout"><output class="bill"></output><button class="primary">${icon('key')}确认生成</button></div>
      </form></section>`
  }
  function estimate(){
    const issueForm=$('form[data-op=issue]'),v=$('form[data-op=vouchers]')
    if(v)v.querySelector('output').textContent='生成合计　'+units(Math.round(v.elements.amount.value*1e8)*v.elements.count.value)
    if(!issueForm)return
    const p=plans.find(x=>x.id===Number(issueForm.elements.plan.value))
    if(!p)return
    const n=Number(issueForm.elements.count.value)
    const due=n*(owner()?Math.round(p.price*1e6):p.cost)
    const bad=!owner()&&(!p.cost||due>s.wallet.balance)
    issueForm.querySelector('.primary').disabled=bad
    issueForm.querySelector('output').innerHTML=owner()?`超级管理员发卡 · 不扣余额<br>合计面值　<b>${units(due)}</b>`:
      `当前余额　<b>${units(s.wallet.balance)}</b><br>本次扣款　<strong>${units(due)}</strong> ${bad?badge(!p.cost?'未设置进货价':'余额不足','red'):''}`
  }
  const policies=[['server','服务端','登录与客户端版本','server'],['device','设备更换','绑定方式与更换规则','laptop'],['trial','试用','试用时长与间隔','trial'],['license','许可证管理','使用与发卡限制','card'],['safe','请求安全','请求频率与区域规则','block']]
  const geoSources={proxy:'可信代理',offline:'离线库',loopback:'本机回环',private:'内网或共享地址',reserved:'保留地址',unknown:'未知地区',error:'离线库不可用'}
  function regionName(code){
    if(!code)return '—'
    if(!/^[A-Z]{2}$/.test(code)||!Intl.DisplayNames)return code
    const name=new Intl.DisplayNames(['zh-CN'],{type:'region',fallback:'none'}).of(code)
    return name?name+'（'+code+'）':code
  }
  function geoInfo(){
    const g=s.geoStatus
    const database=g.database==='ready'?'离线库已加载 · IPv4 '+g.ipv4+' 段 · IPv6 '+g.ipv6+' 段':
      g.database==='error'?'离线库加载失败，请检查配置':'未配置离线库'
    return hint(database+'<br>可信代理地区代码'+(g.proxy?'已开启':'未开启'))+
      hint('在黑名单中添加地区代码，按完整代码匹配。白名单会拒绝所有未识别的地址，包括内网和本机。')+
      btn('desk:geoLookup','测试离线识别','','filter')
  }
  async function geoLookup(f){
    const output=f.querySelector('output')
    output.textContent=''
    const row=await api('geoLookup',{address:f.elements.address.value})
    output.textContent=[row.address,geoSources[row.geoSource],row.region?regionName(row.region):''].filter(Boolean).join(' · ')
  }
  function policy(){
    const cfg=s.settings
    const toggle=(key,label,on=cfg[key])=>`<label class="setting">${label}<input type="checkbox" name="${key}" ${on?'checked':''}></label>`
    const n=(k,t,max,min=0)=>number(k,t,cfg[k],max,min)
    const fields={
      server:toggle('disabled','禁止客户端登录',!a.enabled)+toggle('noKeys','禁止许可证登录')+toggle('noAccounts','禁止用户模式登录')+toggle('noRegister','禁止注册')+hint('开放用户模式和注册后，可用未激活的卡密注册客户端账号。每张卡限绑定一个账号。')+'<h4>客户端版本</h4>'+
        n('expireVersion','已使用版本闲置过期时间（秒，0 关闭）',315360000)+toggle('strict','启用严格客户端版本检查')+
        hint('启用后，仅允许已登记、启用且未过期的客户端版本。')+'<h4>软件信息</h4>'+input('name','软件名称',a.name)+'<h4>管理员权限</h4>'+toggle('online','允许管理员查看本人发卡的在线许可证、设备和实例数量'),
      device:toggle('swap','设备满额时自动更换最早使用的设备')+n('cooldown','首次激活或上次换机后的等待时间（小时）',8760)+n('maxSwaps','每张卡最多换机次数（0 不限）',10000)+n('penalty','换机扣除时长（分钟）',525600),
      trial:select('trial','试用模式',options([[0,'关闭'],[1,'按设备试用'],[2,'口令试用']],cfg.trial))+
        hint('口令试用按各口令的领取规则计时。切换模式后，原模式暂停验证，计时继续。')+
        btn('trials:open','试用口令','','trial')+'<h4>按设备试用设置</h4>'+n('trialMinutes','每次试用时长（分钟）',525600,1)+n('trialGap','试用结束后等待（小时，0 仅允许一次）',87600),
      license:number('ttl','会话超时（秒）',a.ttl,3600,60)+n('quota','管理员单批发卡上限',500,1)+hint('所有管理员必须预付。修改会话超时会结束当前软件的在线会话。'),
      safe:n('rate','每个来源地址每分钟允许激活请求数',600,1)+select('geo','地理位置规则',options([['off','关闭'],['block','拦截名单中的地区'],['allow','只允许名单中的地区']],cfg.geo))+geoInfo()
    }
    return `<div class="policies"><section><h4>策略类别</h4>${policies.map(([k,t,d,i])=>btn('desk:tab-'+k,`<span>${t}<small>${d}</small></span>`,tab===k?'chosen':'',i)).join('')}</section>
    ${panel(policies.find(x=>x[0]===tab)[1]+'策略',form('policy',fields[tab]),refresh())}</div>`
  }
  function versions(){
    const rows=s.versions.filter(x=>versionFilter==='all'||x.enabled===Number(versionFilter))
    const active=s.versions.filter(x=>x.enabled).length
    return `<section class="directory"><div class="row"><div class="actions">${search('搜索版本号或公告')}${tabs([['all','全部 '+s.versions.length],['1','启用 '+active],['0','停用 '+(s.versions.length-active)]],versionFilter,'vf')}</div>${plus('desk:version','创建客户端版本')}</div>
    ${table('版本号|状态|最后使用|到期时间|版本公告|操作',rows.map(v=>[
      `<code>${esc(v.number)}</code>`,v.enabled?badge('启用','green'):badge('停用','gray'),v.seen?stamp(v.seen):'未使用',expiry(v.expires),esc(v.notice),
      tool('toggle-'+v.id,v.enabled?'停用':'启用',v.enabled?'freeze':'thaw')+tool('version-'+v.id,'编辑','edit')+tool('versionRemove-'+v.id,'删除','trash')]))}</section>`+
      panel('更新地址',form('publish',`<div class="pair">${input('version','最新版本',a.version||'1.0.0.0')}${input('minimum','最低版本',a.minimum||'0.0.0.0')}</div>`+
      input('url','安装包 HTTPS 地址',a.url,'url')+textField('notice','更新说明',a.notice,'maxlength="500"'),'发布更新'))
  }
  function deliveryPage(){
    const nav=tabs([['new','应用发布'],['list','应用列表'],['page','下载页面']],dist,'dist')
    if(dist==='page')return nav+downloadUI.editor()
    if(dist==='list')return nav+panel('已发布应用',table('名称|文件数|大小|发布时间|操作',s.deliveries.map(x=>[
      esc(x.title),x.files,(x.size/1048576).toFixed(2)+' MB',stamp(x.created),
      `<a download href="/download/${x.token}">下载</a>　`+link('desk:url-'+x.id,'复制地址')+'　'+link('desk:unpublish-'+x.id,'撤回')])))
    return nav+`<div class="uploader"><h3>静态分发</h3><div class="steps"><b>1　选择文件</b><hr><span>2　发布应用</span></div>
    <section><div class="actions"><label class="file primary">${icon('upload')}添加文件<input type="file" multiple hidden></label>
    <label class="file">${icon('upload')}添加文件夹<input type="file" multiple webkitdirectory hidden></label></div>
    <div id="files">${fileTable()}</div>${hint('文件将打包为 ZIP，最大 64 MB。发布后，持有链接的人可以下载，撤回后链接失效。')}</section>
    <div class="row">${btn('desk:clearFiles','清空')}${btn('desk:prepare','下一步','primary','arrow')}</div></div>`
  }
  const fileTable=()=>files.length?table('文件|大小|操作',files.map((x,i)=>[esc(x.webkitRelativePath||x.name),Math.ceil(x.size/1024)+' KB',tool('drop-'+i,'移除','trash')])):empty('暂无文件')
  async function upload(title){
    const target=a.id, pack=files.slice()
    if(!pack.length||pack.length>5000||pack.reduce((t,x)=>t+x.size,0)>64*1024*1024)throw Error('请选择最多 5000 个文件，合计不超过 64 MB')
    const zip=await archive(pack)
    const response=await fetch('/api/admin/upload',{method:'POST',body:zip,headers:{'X-Title':encodeURIComponent(title),'X-App':String(target),'X-Files':String(pack.length)}})
    const result=await response.json()
    if(!result.ok)throw Error(result.message)
    files=[];dist='list';closeModal();await load();toast('已发布，可复制下载地址')
  }
  // ZIP32 with uncompressed UTF-8 entries. Keep directory structure without a server-side extraction step.
  async function archive(pack){
    const crcTable=Array.from({length:256},(_,x)=>{
      for(let i=0;i<8;i++)x=x&1?0xedb88320^(x>>>1):x>>>1
      return x
    })
    const local=[],central=[],names=new Set()
    let offset=0,dirSize=0
    for(const file of pack){
      const path=file.webkitRelativePath||file.name
      if(names.has(path)||path.split('/').some(x=>!x||x==='..'||/[\\:]/.test(x)))throw Error('文件重名或路径无效')
      names.add(path)
      const name=new TextEncoder().encode(path)
      const bytes=new Uint8Array(await file.arrayBuffer())
      let crc=-1
      for(const x of bytes)crc=crcTable[(crc^x)&255]^(crc>>>8)
      const header=new DataView(new ArrayBuffer(30))
      header.setUint32(0,0x04034b50,true);header.setUint16(4,20,true);header.setUint16(6,2048,true)
      header.setUint16(12,33,true);header.setUint32(14,~crc,true)
      header.setUint32(18,file.size,true);header.setUint32(22,file.size,true);header.setUint16(26,name.length,true)
      const entry=new DataView(new ArrayBuffer(46))
      entry.setUint32(0,0x02014b50,true);entry.setUint16(4,20,true)
      new Uint8Array(entry.buffer,6,26).set(new Uint8Array(header.buffer,4))
      entry.setUint32(42,offset,true)
      local.push(header,name,bytes);central.push(entry,name)
      offset+=30+name.length+file.size;dirSize+=46+name.length
    }
    const end=new DataView(new ArrayBuffer(22))
    end.setUint32(0,0x06054b50,true);end.setUint16(8,pack.length,true);end.setUint16(10,pack.length,true)
    end.setUint32(12,dirSize,true);end.setUint32(16,offset,true)
    return new Blob([...local,...central,end],{type:'application/zip'})
  }
  const ruleNames={device:'设备码',ip:'IP',region:'地理位置'}
  function blacklist(){
    const list=[...s.blocked.map(x=>({...x,kind:'device',value:x.device.slice(0,16)+'…'})),...s.rules]
    return `<section class="directory"><div class="row"><div class="actions">${search('搜索规则或备注')}${tabs([['all','全部'],...Object.entries(ruleNames)],rules,'rules')}</div>${plus('block','创建黑名单')}</div>
    ${table('拦截规则|类型|创建时间|到期状态|备注|操作',list.filter(x=>rules==='all'||x.kind===rules).map(x=>[
      esc(x.kind==='region'?regionName(x.value):x.value),ruleNames[x.kind],stamp(x.created),x.expires&&x.expires<=s.now?badge('已过期','gray'):expiry(x.expires),esc(x.note),
      link((x.kind==='device'?'unblock:':'desk:unrule-')+x.id,'移除')]))}</section>`
  }
  function recycle(){
    const batches=new Map()
    for(const c of s.cards.filter(x=>x.deleted)){
      const k=c.batch||-c.id
      if(!batches.has(k))batches.set(k,[])
      batches.get(k).push(c)
    }
    const found=Array.from(batches,([id,rows])=>({id,t:rows[0].deleted,rows})).sort((x,y)=>y.t-x.t).filter(x=>binPeriod==='all'||(binPeriod==='custom'?
      dateRange.includes(x.t,from,to):s.now-x.t<Number(binPeriod)*86400000))
    const last=Math.max(1,Math.ceil(found.length/binSize))
    binPage=Math.min(last,Math.max(binPage,1))
    return panel('删除批次',`<div class="row wrap">${tabs([['all','全部'],['7','近 7 天'],['30','近 30 天'],['90','近 90 天'],['custom','自定义']],binPeriod,'bin')}${btn('desk:discard','清理未售记录','','trash')}</div>`+
      (binPeriod==='custom'?`<div class="actions wrap">${dateRange.control('stat','删除时间',from,to)}</div>`:'')+
      table('批次|操作账号|删除时间|许可证数量|操作',found.slice((binPage-1)*binSize,binPage*binSize).map(({id,t,rows})=>[
        id<0?'旧记录 #'+(-id):'#'+id,esc(s.batches.find(x=>x.id===id)?.actor||'—'),stamp(t),rows.length+' 张',link('desk:batch-'+id,'查看与恢复')]))+
      `<div class="row wrap"><small>共 ${found.length} 个批次</small><div class="actions">
       ${binPage>1?btn('desk:binPage-'+(binPage-1),'上一页'):''}${binPage} / ${last}
       ${binPage<last?btn('desk:binPage-'+(binPage+1),'下一页'):''}<select aria-label="每页批次数" id="bin-size">${options([10,20,50,100].map(i=>[i,i+' / 页']),binSize)}</select></div></div>`)
  }
  let logCategory='all',logLevel='',asTable=true,translate=true
  const fullDay=day=>[day+' 00:00:00',day+' 23:59:59']
  let logRequest=0,logSelection=null
  function clearLog(){logRequest++;logSelection=null}
  async function queryLogs([start,end]){
    const app=a.id,request=++logRequest
    const result=await api('logQuery',{app,start:start?beijing(start):null,end:end?beijing(end)+999:null})
    if(request!==logRequest||app!==a?.id||page!=='log')return
    logSelection={start,end,rows:result.logs}
    render()
  }
  function logPage(){
    const days=s.logDays.map(x=>x.day)
    const [start,end]=logSelection?[logSelection.start,logSelection.end]:days.length?fullDay(days[0]):['','']
    const day=start.slice(0,10)
    const wholeDay=start===fullDay(day)[0]&&end===fullDay(day)[1]
    const entries=logSelection?.rows||s.logs.filter(x=>dayOf(x.time)===day)
    const levels=['信息','警告','错误']
    const level=l=>l.event.startsWith('请求失败')?(/SERVER|ERROR/.test(l.event)?2:1):0
    const counts=levels.map((label,i)=>badge(label+' '+entries.filter(l=>level(l)===i).length,['green','orange','red'][i])).reverse().join(' ')
    const scoped=entries.filter(l=>(!logLevel||levels[level(l)]===logLevel)&&
      (logCategory==='all'||(logCategory==='client'?l.actor==='客户端':logCategory==='admin'?l.actor!=='客户端':/#\d+|许可证|张卡密/.test(l.event))))
    const rows=scoped.map(l=>[wholeDay?stamp(l.time).slice(11):stamp(l.time),badge(levels[level(l)],['green','orange','red'][level(l)]),l.actor==='客户端'?'客户端':'后台操作',esc(l.actor),esc(translate?l.event.replace(/^请求失败 · [A-Z_]+ · /,'请求失败 · '):l.event)])
    return `<div class="log-page"><section>日期<div id="log-date">${dateRange.control('log','日志时间',start,end)}</div>${days.map(d=>btn('desk:logs-'+d,d,wholeDay&&d===day?'chosen':'plain')).join('')}</section>
     <section><div class="row"><div class="actions">${counts}</div><small>共 ${entries.length} 条</small></div>
     <div class="row wrap">${tabs([['all','全部'],['keys','许可证操作'],['client','客户端'],['admin','后台操作']],logCategory,'category')}
     <div class="actions">${tick('asTable','显示表格',asTable)}${tick('translate','简化错误码',translate)}</div></div>
     <div class="actions wrap"><select id="log-kind" aria-label="日志级别">${options([['','全部级别'],...levels.map(t=>[t,t])],logLevel)}</select>${search('输入关键字过滤')}</div>
     ${asTable?table('时间|级别|模块|操作人|信息',rows):rows.length?`<div class="log-lines">${rows.map(r=>`<p>${r.join('　')}</p>`).join('')}</div>`:empty()}</section></div>`
  }
  function statistics(){
    const today=dayOf(s.now)
    const start=period==='custom'?from:period==='month'?today.slice(0,8)+'01':dayOf(s.now-86400000*(period==='week'?(new Date(today).getUTCDay()+6)%7:period==='yesterday'?1:0))
    const end=period==='custom'?to:period==='yesterday'?start:today
    const inside=t=>t&&dateRange.includes(t,start,end)
    const scoped=s.cards.filter(c=>!actor||c.issuer===actor)
    const counts=rows=>[rows.filter(c=>inside(c.created)).length,rows.filter(c=>inside(c.activated)).length,rows.filter(c=>inside(c.created)&&c.banned).length,price(rows.reduce((sum,c)=>sum+(inside(c.sold)?c.price:0),0))]
    const values=counts(scoped)
    const active=scoped.filter(c=>inside(c.activated)&&!c.banned).length
    const range=[['today','今日'],['yesterday','昨日'],['week','本周'],['month','本月'],['custom','自定义']]
    const breakdown=(key,t)=>{
      const groups=new Map()
      for(const c of scoped){
        if(!groups.has(c[key]))groups.set(c[key],[])
        groups.get(c[key]).push(c)
      }
      return table(t+'|生成|激活|已封禁|销售额',Array.from(groups,([v,rows])=>[esc(v||'未记录'),...counts(rows)]))
    }
    return `<div class="row">${tabs([['modern','现代'],['classic','经典']],classic?'classic':'modern','style')}
      <select aria-label="查看账号" id="stat-actor">${options([['','全部账号'],...Array.from(new Set(s.cards.map(x=>x.issuer).filter(Boolean)),v=>[v,v])],actor)}</select></div>
      <div class="actions wrap">${tabs(range,period,'period')}${period==='custom'?dateRange.control('stat','统计时间',from,to):''}</div>
      <div class="stats-info">${icon('info')}所选时段激活的许可证中，当前未封禁 ${active} 张。销售额按登记售出时的卡种标价统计。</div>
      <div class="grid summary">${['总生成量','总激活量','生成后已封禁','已登记销售额'].map((label,i)=>metric(label,values[i],['card','check','ban','sale'][i])).join('')}</div>
      ${classic?panel('销售明细',table('账号|卡密|类型|单价|登记时间',scoped.filter(c=>inside(c.sold)).map(c=>[esc(c.issuer),c.label,esc(c.plan),price(c.price),stamp(c.sold)]))):
        `<div class="split">${panel('类型分布',breakdown('plan','类型'))}${panel('账号统计',breakdown('issuer','发卡账号'))}</div>`}`
  }
  function overview(online,unavailable=''){
    const admin=owner()
    const role=admin?badge('超级管理员','red'):badge('管理员','green')
    const balance=admin?units(s.admins.reduce((v,x)=>v+x.balance,0)):
      `<button class="plain" data-act="desk:vouchers" title="兑换余额卡">${units(s.wallet.balance)}</button>`
    const count=admin?cards.length:`<button class="plain" data-act="go:card" title="查看许可证列表">${cards.length}</button>`
    const tip=admin?'当前软件的有效在线会话':'当前软件中本人发卡的有效在线会话'
    const numbers=online[0]==null?badge('未开放在线统计','gray'):
      `<span class="numbers" title="${tip}">${online.map((v,i)=>
        `<span>${v}<small>${['许可证','设备','实例'][i]}</small></span>`).join('')}</span>`
    const kinds=unavailable||panel('许可证类型',`<div class="kind-list">${plans.map(p=>{
      const cost=admin?'':` · 进货价 ${p.cost?units(p.cost):'未定价'}`
      return `<button type="button" data-act="issue:${p.id}" title="${esc(p.name)} · ${duration(p.days)} · ${p.devices} 台设备${cost}">
        ${badge(p.points?'点数':'时长','gray')}<b>${esc(p.name)}</b><small>${duration(p.days)}</small><em>${price(p.price)}</em></button>`
    }).join('')}</div>`,admin?link('go:tag','全部类型'):'')
    return `<div class="grid home-grid">${metric('用户',esc(s.user.name),'user','',role)}
      ${metric(admin?'管理员余额合计':'余额',balance,'wallet')}
      ${metric('许可证数量',count,'card')}
      ${metric('当前在线',numbers,'pulse')}</div>
      <div class="split">${kinds}${panel('今日激活数量',activationChart(),'<div class="actions wrap">'+badge('北京时间','gray')+link('usage:open','用户统计')+'</div>')}</div>`
  }
  function home(){
    if(!a)return guide()
    if(!plans.length&&!cards.length)return guide()+btn('usage:open','用户统计','','pulse')
    const live=bindings.filter(x=>x.online)
    const values=[new Set(live.map(x=>x.card)).size,new Set(live.map(x=>x.device)).size,live.reduce((n,x)=>n+x.online,0)]
    const unpriced=plans.filter(p=>!p.price)
    const reminder=unpriced.length&&s.admins.length?
      `<section class="pricing-reminder">${icon('tag')}<span>${unpriced.length===1?esc(unpriced[0].name):unpriced.length+' 个卡种'}尚未定价，管理员暂时无法发卡。</span>${link(unpriced.length===1?'desk:editPlan-'+unpriced[0].id:'go:tag','设置价格')}</section>`:''
    return `${reminder}<section class="hero"><div><img src="/logo.svg" alt=""><h2>${esc(a.name)}</h2>${badge(a.enabled?'授权服务已开启':'已暂停',a.enabled?'green':'orange')}</div>
      <div><span>${icon('clock')}授权状态</span><strong>${s.settings.noKeys?'暂停许可证登录':!a.enabled?'暂停登录':'允许许可证登录'}</strong><small>会话超时 ${a.ttl} 秒　${link('go:policy','策略配置')}</small></div>
      <div><span>${icon('versions')}客户端版本</span><strong>${esc(a.version||s.versions.find(x=>x.enabled)?.number||'尚未发布')}</strong><small>静态分发 ${s.deliveries.length} 个应用　${link('desk:goDeliveries','应用列表')}</small></div></section>
      ${overview(values)}
      <div class="columns">${panel('最近动态',logs(5),link('go:log','全部日志'))}${panel('许可证状态',distribution())}</div>`
  }
  const pages={home,user:admins,tag:plansPage,key:issue,policy,versions,send:deliveryPage,block:blacklist,bin:recycle,log:logPage,sale:statistics}
  function heading(){
    if(page==='log'&&owner())return btn('security:audit','操作审计','','log')+refresh()
    if(['card','tag','key','home'].includes(page))return ''
    if(page==='app')return plus('createApp','添加软件')
    if(page==='user')return `<div class="actions">${owner()?btn('desk:history','统计详情','plain','log'):''}${btn('desk:hide',hide?'显示信息':'隐藏信息','plain','eye')}${refresh()}</div>`
    return refresh()
  }
  function versionForm(x={}){
    const parts=(x.number||'1.0.0.0').split('.')
    show(x.id?'编辑客户端版本':'创建客户端版本',ask('versionSave',(x.id?hidden('id',x.id):'')+
    `<div class="duration">${parts.map((n,i)=>number('v'+i,['主版本','次版本','修订号','构建号'][i],n,999999,0)).join('')}</div>`+
      select('enabled','初始状态',options([[1,'启用'],[0,'停用']],x.enabled??1))+dateRange.expiry('到期时间（北京时间，留空长期有效）',x.expires?date(x.expires).replace(' ','T'):'')+
      `<label>版本公告<textarea maxlength="500" name="notice">${esc(x.notice)}</textarea></label>`))
  }
  function batchView(id){
    const rows=s.cards.filter(c=>c.deleted&&(c.batch||-c.id)===id)
    show('查看与恢复 · '+rows.length+' 张',table('编号|卡密|类型|操作',rows.map(c=>[c.id,c.label,esc(c.plan),link('restore:'+c.id,'恢复')]))+
      (id>0?btn('desk:restoreBatch-'+id,'恢复整个批次','primary'):''))
  }
  async function action(arg,element){
    const [op,...parts]=arg.split('-'),v=parts.join('-'),id=Number(v)
    const x=s?.admins?.find(u=>u.id===id)
    const ver=s?.versions?.find(u=>u.id===id)
    async function save(op,data={}){
      await api(op,{id,app:a?.id,...data});closeModal();await load();toast('操作成功')
    }
    switch(op){
      case 'geoLookup':return show('测试离线识别',form('geoLookup',
        input('address','IPv4 或 IPv6 地址','','text','required maxlength="45" autocomplete="off"')+
        hint('只查询本机离线库，不调用外部服务。此测试不包含代理提供的地区。')+
        '<output role="status"></output>','查询'))
      case 'goDeliveries':page='send';dist='list';break
      case 'eye':{
        const pass=$('.reveal-pass input')
        const visible=pass.type==='password'
        pass.type=visible?'text':'password'
        element.innerHTML=icon(visible?'eye':'eyeOff')
        element.setAttribute('aria-pressed',String(visible))
        return
      }
      case 'editPlan':return planForm(plans.find(x=>x.id===id))
      case 'import':return licenseIO.open()
      case 'hide':hide=!hide;break
      case 'password':return show('重置密码 · '+esc(x.name),ask('resetAgent',hidden('id',id)+input('current','你的当前密码','','password')+input('password','管理员新密码','','password','required minlength="12" maxlength="128" autocomplete="new-password"')+hint('重置后，该管理员须重新登录。')))
      case 'manage':return show('管理员 · '+esc(x.name),`<div class="actions wrap">${btn('desk:history-'+id,'余额明细')}${btn('desk:password-'+id,'重置密码')}${btn('security:reset-'+id,'重置双因素认证')}${banButton(x)}${btn('removeAdmin:'+id,'移除管理员','danger')}</div>`)
      case 'credit':return show('调整余额 · '+esc(x.name),ask('credit',hidden('id',id)+hint('当前余额 '+units(x.balance))+cash('amount','调整金额（元，负数为扣减）','',-90000000)+textField('note','备注')))
      case 'history':return walletHistory(id)
      case 'vouchers':case 'voucher':return vouchers(v==='list')
      case 'suspend':return show('确认操作',`<form class="op-confirm" data-op="suspend">${hidden('id',id)}${hidden('disabled',x.disabled?0:1)}
        <p>确认${x.disabled?'解封':'封禁'}管理员「${esc(x.name)}」？${x.disabled?'':'该账号将立即退出登录。'}</p>
        <div class="actions">${btn('close','取消')}<button class="primary">确认</button></div></form>`)
      case 'version':return versionForm(ver)
      case 'toggle':return save('versionSave',{...ver,enabled:ver.enabled?0:1})
      case 'vf':versionFilter=v;break
      case 'rules':rules=v;break
      case 'bin':binPeriod=v;binPage=1;break
      case 'binPage':binPage=id;break
      case 'batch':return batchView(id)
      case 'discard':{
        const count=s.cards.filter(c=>c.deleted&&!c.sold).length
        if(!count)return toast('没有可清理的未售记录')
        if(confirm(`永久删除当前软件回收站内全部 ${count} 张未售卡密？已售记录会保留，此操作无法撤销。`))await save('discard',{confirm:count})
        return
      }
      case 'category':logCategory=v;break
      case 'style':classic=v==='classic';break
      case 'period':period=v;break
      case 'tab':tab=v;break
      case 'dist':dist=v;break
      case 'prepare':
        if(!files.length)return toast('请先添加文件',true)
        return show('发布应用',ask('upload',input('title','分发包名称',a.name)+hint(`共 ${files.length} 个文件，发布后可复制下载链接。`),'发布应用'))
      case 'drop':files.splice(id,1);break
      case 'clearFiles':files=[];break
      case 'url':await navigator.clipboard.writeText(location.origin+'/download/'+s.deliveries.find(x=>x.id===id).token);return toast('下载地址已复制')
      case 'logs':return queryLogs(fullDay(v))
      default:{
        const message={restoreBatch:'恢复这批许可证',unrule:'移除规则',unpublish:'删除该分发包并使直链失效，同时撤回使用它的公开下载页面',retire:'下架此卡种，保留已发卡密',versionRemove:'删除此版本',revoke:'作废这张余额卡'}[op]
        if(message&&confirm('确认'+message+'？'))await save(op,op==='unpublish'?{pack:s.deliveries.find(x=>x.id===id).token}:{})
        return
      }
    }
    render()
  }
  function prepare(op,b,form,data){
    if(op==='suspend')b.disabled=Number(b.disabled)
    if(op==='account'&&b.action==='add'||op==='access'){
      for(const k of trialUI.flags)b[k]=Number(data.has(k))
      b.canBlacklist=Number(data.has('canBlacklist'))
      b.canBanAdmin=Number(data.has('canBanAdmin'))
      b.canAddAdmin=Number(data.has('canAddAdmin'))
      b.rights=data.getAll('rights')
      if(op==='access'&&!owner())return op
      b.rate=Math.round(Number(b.rate)*100)
      if(b.initial)b.initial=Math.round(Number(b.initial)*1e8)
      b.selection=owner()&&b.allPlans?'all':data.getAll('grant').map(id=>({id:Number(id),rate:Math.round(Number(b['ratio'+id]||0)*100)}))
    }
    if(['vouchers','credit'].includes(op))b.amount=Math.round(Number(b.amount)*1e8)
    if(op==='issue'&&!owner())b.quote=plans.find(p=>p.id===Number(b.plan))?.cost
    if(op==='plan'){
      b.days=Number(b.days)+Number(b.hours)/24+Number(b.minutes)/1440+Number(b.seconds)/86400
      b.instances=Number(b.instances)
      for(const k of ['points','loginCost','interval'])b[k]=b.usePoints?Number(b[k]):0
    }
    if(op==='policy'){
      for(const el of form.querySelectorAll('input[type=checkbox]'))b[el.name]=Number(el.checked)
      for(const el of form.querySelectorAll('input[type=number]'))b[el.name]=Number(el.value)
      if('trial' in b)b.trial=Number(b.trial)
      if('disabled' in b)b.enabled=1-b.disabled
    }
    if('expires' in b)b.expires=b.expires?beijing(b.expires):null
    if(op==='versionSave'){
      b.number=[b.v0,b.v1,b.v2,b.v3].join('.')
      if(!b.id&&s.versions.some(x=>x.number===b.number)&&!confirm('该版本已存在，确认覆盖？'))throw Error('已取消覆盖')
    }
    if(op==='block'&&b.kind&&b.kind!=='device'){op='rule';b.value=b.device}
    return op
  }
  function filter(el){
    const area=el.closest('.form-box')||el.closest('section')
    const q=area.querySelector('[data-find]')?.value.toLowerCase()||''
    for(const row of area.querySelectorAll('.grant-plan'))row.classList.toggle('filtered',!row.textContent.toLowerCase().includes(q))
    for(const row of area.querySelectorAll('tbody tr,.log-lines p')){
      const txt=row.textContent.toLowerCase()
      row.hidden=!txt.includes(q)
    }
  }
  document.addEventListener('input',e=>{
    if(e.target.hasAttribute('data-find'))filter(e.target)
    if(e.target.name==='prefix')e.target.closest('.prefix').querySelector('small').textContent=e.target.value.length+' / 8'
    if(e.target.name==='count'||e.target.name==='plan'||e.target.name==='amount')estimate()
  })
  document.addEventListener('click',e=>{
    const step=e.target.closest('[data-step]')
    if(step){
      const control=step.closest('.stepper').querySelector('input')
      control.stepUp(Number(step.dataset.step))
      control.dispatchEvent(new Event('input',{bubbles:true}))
    }
    const radio=e.target.closest('.issue tbody tr')?.querySelector('input')
    if(radio){radio.checked=true;estimate()}
  })
  document.addEventListener('change',e=>{
    const el=e.target
    if(el.name==='usePoints')for(const field of el.form.querySelectorAll('.point-options input'))field.disabled=!el.checked
    if(el.id==='bin-size'){binSize=Number(el.value);binPage=1;render()}
    if(el.id==='stat-actor'){actor=el.value;render()}
    if(el.dataset.range==='stat'){
      [from,to]=dateRange.values(el)
      binPage=1;render()
    }
    if(el.id==='log-kind'){logLevel=el.value;render()}
    if(el.name==='asTable'){asTable=el.checked;render()}
    if(el.name==='translate'){translate=el.checked;render()}
    if(el.dataset.range==='log')queryLogs(dateRange.values(el)).catch(err=>{if(el.isConnected)render();toast(err.message,true)})
    if(el.type==='file'&&el.closest('.uploader')){
      files.push(...el.files);el.value='';$('#files').innerHTML=fileTable()
    }
  })
  return {heading,pages,overview,geoLookup,geoSources,regionName,action,reset,profileForm,planForm,estimate,prepare,upload,units,rights,beijing,
    clearLog,manageDistribution(){dist='list'}}
})()
