'use strict'
const securityUI=(()=>{
  const names={
    setup:'首次初始化',login:'后台登录',logout:'退出登录',enrollment:'等待绑定',emergency:'本机应急恢复',
    mfaBegin:'申请绑定',mfaEnable:'绑定验证器',mfaRecover:'恢复码登录',mfaDisable:'关闭双因素认证',
    mfaPolicy:'强制绑定策略',mfaReset:'重置双因素认证',auditExport:'导出审计',
    account:'管理员账号',access:'调整权限',resetAgent:'重置密码',removeAdmin:'移除管理员',suspend:'封禁管理',
    credit:'调整余额',vouchers:'生成余额卡',redeem:'兑换余额卡',revoke:'撤销余额卡',
    pagePreview:'预览下载页面',pageSave:'保存下载页面',pagePublish:'发布下载页面',pageWithdraw:'撤回下载页面',
    usageQuery:'查询用户统计',trialCreate:'生成试用口令',trialExport:'导出试用口令',trialEnable:'启用试用口令',trialDisable:'停用试用口令',
    trialTerminate:'终止试用',trialDelete:'删除试用口令',trialRecords:'查询领取记录',trialList:'查询试用口令',
    issue:'发卡',exportKeys:'完整卡密预览',importKeys:'导入许可证',card:'许可证',batch:'批量操作',
    block:'拉黑设备',unblock:'解除设备黑名单',rule:'拦截规则',unrule:'移除规则',restoreBatch:'恢复批次',discard:'清空回收站',
    createApp:'创建软件',policy:'授权策略',publish:'版本发布',upload:'上传分发包',unpublish:'撤回分发包',
    plan:'保存卡种',retire:'下架卡种',versionSave:'保存版本',versionRemove:'删除版本',
    backupSave:'备份设置',backupRun:'开始备份',backupFinish:'备份完成',client:'客户端'
  }
  const labels={add:'新增',password:'改密',note:'备注',activate:'激活',trial:'试用',login:'登录',logout:'退出',
    register:'注册',unbind:'解绑',extend:'加时',shorten:'扣时',setTime:'设置时间',ban:'封禁',unban:'解封',freeze:'冻结',
    thaw:'解冻',delete:'移入回收站',restore:'恢复',addPoints:'加点',deductPoints:'扣点',setPoints:'设置点数',sell:'登记售出',unsell:'撤销售出'}
  function title(op){
    const [base,action]=op.split('.')
    return (Object.hasOwn(names,base)?names[base]:base)+(action?' · '+(Object.hasOwn(labels,action)?labels[action]:action):'')
  }
  const codeField=()=>input('code','动态验证码或一次性恢复码','','text','required autocomplete="one-time-code" maxlength="40"')
  const current=()=>input('current','当前密码','','password','required autocomplete="current-password" maxlength="128"')
  function notice(event){
    if(!event)return ''
    return `<div class="row">${btn('security:alerts','安全提醒 · '+esc(title(event.operation))+(event.result==='failed'?'失败':'')+' · '+date(event.time),'plain','info')}${link('security:seen-'+event.id,'已读')}</div>`
  }
  function setNotice(event){
    if(s&&$('#security-notice')){
      s.securityNotice=event
      $('#security-notice').innerHTML=notice(event)
    }
  }
  setInterval(async()=>{
    if(!s||document.hidden)return
    const state=s
    try{
      const data=await api('auditNotice')
      if(s===state)setNotice(data.notice)
    }catch{ /* Preserve the previous notice until the next successful refresh. */ }
  },60000)
  function enroll(){
    history.replaceState(null,'')
    root.innerHTML=`<div class="entry"><div>${brand}</div><section><h2>请绑定双因素认证</h2>
      ${hint('当前账号必须完成绑定。请在 5 分钟内验证密码并添加验证器。')}
      ${btn('security:begin','绑定验证器','primary')}${btn('logout','退出登录','plain')}</section></div>`
  }
  async function settings(){
    const data=await api('mfaInfo')
    show('账号安全',`<div class="row"><h3>双因素认证</h3>${data.enabled?badge('已启用','green'):badge('未启用','gray')}</div>`+
      hint(data.enabled?'剩余 '+data.remaining+' 个一次性恢复码。更换验证器会作废旧恢复码。':'通过验证器生成 6 位动态验证码，保护后台登录。')+
      `<div class="actions wrap">${btn('security:begin',data.enabled?'更换验证器':'绑定验证器','primary')}
       ${data.enabled&&!data.required?btn('security:disable','关闭认证','danger'):''}${btn('security:audit','操作审计')}</div>`+
      (owner()?'<h4>管理员登录策略</h4>'+hint('当前'+(data.forceAgents?'要求':'不强制')+'管理员绑定验证器。变更后下级需重新登录。')+
       btn('security:policy-'+Number(!data.forceAgents),data.forceAgents?'取消强制绑定':'强制管理员绑定'):''))
  }
  function bind(data){
    const uri='otpauth://totp/XuYao:admin-'+data.id+'?secret='+data.secret+'&issuer=XuYao'
    show('绑定验证器',hint('使用验证器扫码或手动输入密钥。请在 5 分钟内验证，勿将此页截图发给他人。')+
      '<canvas id="factor-qr" width="225" height="225" aria-label="验证器绑定二维码"></canvas>'+
      codeBox(data.secret)+form('mfaEnable',input('code','6 位动态验证码','','text','required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}"'),'确认绑定'))
    const ctx=$('#factor-qr').getContext('2d')
    ctx.fillStyle='white';ctx.fillRect(0,0,225,225);ctx.fillStyle='black'
    enrollmentQR(uri).forEach((row,y)=>row.forEach((bit,x)=>{if(bit)ctx.fillRect((x+4)*5,(y+4)*5,5,5)}))
  }
  function recovery(data){
    s=null
    root.replaceChildren()
    show('请离线保存恢复信息',hint('以下恢复码仅显示一次，每个只能使用一次。登录时可代替动态验证码。')+
      `<textarea readonly rows="10" aria-label="一次性恢复码">${esc(data.codes.join('\n'))}</textarea>`+
      (data.emergency?'<h4>超级管理员离线应急码</h4>'+hint('单独保管。仅用于停服后的本机应急恢复，仍需原密码。')+codeBox(data.emergency):'')+
      btn('close','已保存，重新登录','primary'))
    modal.dataset.recovery='1'
  }
  let filter={},stack=[],rows=[],generation=0
  const fromForm=f=>{
    const data=Object.fromEntries(new FormData(f))
    const stamp=v=>Date.parse(v.replace(' ','T')+'+08:00')
    return {keyword:data.keyword,region:data.region,actor:data.actor,operation:data.operation,result:data.result,
      app:Number(data.app)||undefined,target:Number(data.target)||undefined,alert:!!data.alert,
      from:data.auditStart?stamp(data.auditStart):undefined,to:data.auditEnd?stamp(data.auditEnd)+999:undefined}
  }
  const values=r=>[r.id,date(r.time),r.actor,r.app??'—',title(r.operation),r.target??'—',r.count,r.result==='ok'?'成功':'失败',r.address,desk.regionName(r.region),desk.geoSources[r.geoSource]||'—',r.detail]
  const headings='编号|时间（北京时间）|操作人|软件 ID|操作|对象 ID|数量|结果|来源|地区|地区来源|详情'
  function selectOption(value,label,selected){
    return `<option value="${esc(value)}" ${value===selected?'selected':''}>${esc(label)}</option>`
  }
  async function query(){
    const id=++generation
    const data=await api('auditQuery',{...filter,before:stack.at(-1)})
    if(id!==generation)return
    rows=data.rows
    const apps=select('app','软件','<option value="">全部</option>'+s.apps.map(x=>selectOption(x.id,x.name,filter.app)).join(''))
    const result=select('result','结果','<option value="">全部</option>'+selectOption('ok','成功',filter.result)+selectOption('failed','失败',filter.result))
    const ops=[...Object.keys(names),...Object.keys(labels).filter(k=>!['trial','login','logout','register','add','password'].includes(k)).flatMap(k=>['card.'+k,'batch.'+k]),
      'account.add','account.password','client.login','client.logout','client.register','client.trial','client.activate']
    const actions=select('operation','操作','<option value="">全部</option>'+ops.filter(k=>!['client','account','batch','card'].includes(k)).map(k=>selectOption(k,title(k),filter.operation)).join(''))
    const inputs=apps+actions+result+input('target','对象 ID',filter.target,'number','min="1"')+
      input('actor','操作人',filter.actor,'text','maxlength="32"')+input('keyword','关键词',filter.keyword,'text','maxlength="48"')+
      input('region','地区代码',filter.region,'text','maxlength="64" placeholder="如 CN"')+
      dateRange.control('audit','操作时间',filter.from?date(filter.from):'',filter.to?date(filter.to):'')+
      `<label class="tick"><input type="checkbox" name="alert" ${filter.alert?'checked':''}>只看安全提醒</label>`
    const list=rows.map(row=>{
      const cells=values(row).map(esc)
      cells[0]=link('security:detail-'+row.id,'#'+row.id)
      cells[7]=row.result==='ok'?badge('成功','green'):badge('失败','red')
      if(row.region)cells[7]+='<small class="audit-region">'+esc(row.region)+'</small>'
      return cells.slice(0,8)
    })
    show('操作审计',form('auditQuery',inputs,'查询')+
      `<div class="actions wrap">${btn('security:audit','重置')}${owner()?btn('security:verify','校验审计链'):''}
       ${rows.length?btn('security:export','导出本页 CSV'):''}</div><p role="status" id="audit-check"></p>`+
      table(headings.split('|').slice(0,8).join('|'),list)+
      `<div class="actions wrap">${stack.length?btn('security:prev','上一页'):''}第 ${stack.length+1} 页${data.more?btn('security:next','下一页'):''}</div>`)
  }
  async function exportPage(){
    const result=await api('auditExport',{...filter,before:rows[0]?{time:rows[0].time,id:rows[0].id+1}:undefined,size:rows.length})
    const csv=[headings.split('|'),...result.rows.map(values)].map(row=>row.map(v=>{
      const text=String(v??'').replace(/^([\s]*[=+@-])/,"'$1")
      return '"'+text.replaceAll('"','""')+'"'
    }).join(',')).join('\r\n')
    const el=document.createElement('a')
    el.href=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}))
    el.download='序钥-操作审计.csv';el.click()
    setTimeout(()=>URL.revokeObjectURL(el.href),1000)
  }
  async function action(arg){
    const [op,id]=arg.split('-')
    if(op==='settings')return settings()
    if(op==='seen'){await api('auditSeen',{id:Number(id)});return setNotice(null)}
    if(op==='audit'||op==='alerts'){filter={alert:op==='alerts'};stack=[];return query()}
    if(op==='next'){const last=rows.at(-1);stack.push({time:last.time,id:last.id});return query()}
    if(op==='prev'){stack.pop();return query()}
    if(op==='back')return query()
    if(op==='detail'){
      const row=rows.find(r=>r.id===Number(id))
      const data=values(row)
      return show('审计详情',headings.split('|').map((k,i)=>hint(esc(k)+'　'+esc(data[i]||'—'))).join('')+btn('security:back','返回列表'))
    }
    if(op==='export')return exportPage()
    if(op==='verify'){
      const output=$('#audit-check')
      output.textContent='校验中…'
      const result=await api('auditVerify')
      output.textContent=result.valid?'已校验 '+result.checked+' 条记录。校验值 '+(result.checkpoint||'—'):'校验失败，请核对独立保存的备份及校验值。'
      return
    }
    const data=await api('mfaInfo')
    if(op!=='begin'&&!data.enabled)throw Error('请先绑定自己的验证器')
    const fields=current()+(data.enabled?codeField():'')
    if(op==='begin')return show('验证当前身份',form('mfaBegin',fields,'下一步'))
    if(op==='disable')return show('关闭双因素认证',form('mfaDisable',fields+hint('现有登录会话及恢复码将失效。'),'确认关闭'))
    if(op==='reset')return show('重置管理员 #'+Number(id)+' 的双因素认证',form('mfaReset',fields+input('id','',id,'hidden')+hint('此管理员将退出登录，原动态验证码和恢复码失效。'),'确认重置'))
    if(op==='policy')return show(Number(id)?'强制管理员绑定':'取消强制绑定',form('mfaPolicy',fields+input('required','',id,'hidden')+hint('所有管理员需重新登录。'),'确认修改'))
  }
  async function submit(f){
    const op=f.dataset.op
    if(op==='auditQuery'){filter=fromForm(f);stack=[];return query()}
    const b=Object.fromEntries(new FormData(f))
    for(const key of ['required','id'])if(key in b)b[key]=Number(b[key])
    const result=await api(op,b)
    if(op==='mfaEnable')return recovery(result)
    if(op==='mfaDisable')return location.reload()
    if(!modal.contains(f))return
    if(op==='mfaBegin')return bind(result)
    closeModal();toast('已更新账号安全设置')
  }
  return {action,submit,codeField,notice,enroll}
})()
