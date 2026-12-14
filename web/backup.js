'use strict'
const backupUI=(()=>{
  let request=0
  const labels={running:'进行中',success:'验证通过',warning:'有提醒',failed:'失败',interrupted:'已中断',archived:'快照记录'}
  const options=(values,current)=>values.map(([k,v])=>`<option value="${k}" ${k===current?'selected':''}>${v}</option>`).join('')
  const periods=[['off','关闭'],['hourly','每小时'],['daily','每天'],['weekly','每周']]
  const weekdays=Array.from('一二三四五六日',(v,i)=>[i+1,'星期'+v])
  function updateAlert(message){
    if(!s||!owner()||s.backupAlert===message)return
    s.backupAlert=message
    document.querySelector('main>.backup-alert')?.remove()
    if(message)document.querySelector('main>header')?.insertAdjacentHTML('afterend',alertButton(message))
  }
  function alertButton(message){
    return btn('backup:open',esc(message),'danger backup-alert','info')
  }
  setInterval(async()=>{
    if(!s||!owner()||document.hidden)return
    const state=s
    try{
      const result=await api('backupStatus',{alertOnly:true})
      if(s===state)updateAlert(result.alert)
    }catch{ /* Retry on the next poll; do not discard an existing warning. */ }
  },60000)
  function settings({settings:c,remoteAvailable}){
    show('备份计划',form('backupSave',
      select('frequency','自动备份',options(periods,c.frequency))+
      select('weekday','每周执行日',options(weekdays,c.weekday))+
      number('hour','小时（北京时间）',c.hour,23,0)+number('minute','分钟',c.minute,59,0)+
      number('keep','本地保留份数（1–365）',c.keep,365)+
      number('maxDays','最长保留天数（0 表示不限）',c.maxDays,3650,0)+
      `<label class="tick"><input name="remote" type="checkbox" ${c.remote?'checked':''} ${remoteAvailable||c.remote?'':'disabled'}>同时复制到异地目录</label>`+
      hint(remoteAvailable?'异地副本由异地存储单独管理。':'异地备份需在服务端配置挂载目录。')+
      hint('新备份验证通过后，超出保留份数或天数的本地旧备份将被清理。')))
    const f=modal.querySelector('form')
    f.onchange=()=>{
      const mode=f.elements.frequency.value
      for(const [name,hidden] of [['weekday',mode!=='weekly'],['hour',['off','hourly'].includes(mode)],['minute',mode==='off']]){
        f.elements[name].closest('label').hidden=hidden
        f.elements[name].disabled=hidden
      }
    }
    f.onchange()
  }
  function render(data,before){
    const {settings:c,busy,available,jobs,more}=data
    const plan=periods.find(([key])=>key===c.frequency)[1]
    const rows=jobs.map(j=>[link('backup:job'+j.id,'#'+j.id),date(j.started).replace(' ','<span> </span>'),
      j.source==='manual'?'手动':'定时',badge(j.removed!==null&&j.file?'已清理':labels[j.status],
        j.status==='success'?'green':j.status==='failed'?'red':'orange')])
    show('备份与恢复',(!available?hint('当前实例未使用持久化标准数据库，备份不可用。'):
      hint(`自动备份 · ${plan}　保留 ${c.keep} 份　异地复制${c.remote?'已启用':'未启用'}<br>下次执行（北京时间）　${date(c.due)}`))+
      (data.alert?`<p role="alert">${esc(data.alert)}</p>`:'')+
      `<div class="actions wrap backup-actions">${available&&!busy?btn('backup:run','立即备份','primary')+btn('backup:settings','修改计划'):''}
      ${btn('backup:open',busy?'备份中 · 刷新':'刷新')}${btn('backup:help','恢复说明')}</div>`+
      hint('备份已加密。首次成功后，请将数据目录的 keydesk.db.backup.key 单独保存在安全位置。')+
      '<div class="backup-jobs">'+table('任务|开始时间|方式|结果',rows)+'</div>'+
      `<div class="actions">${before?link('backup:open','返回最新'):''}${more?link('backup:before'+jobs.at(-1).id,'更早记录'):''}</div>`)
    for(const job of jobs){
      const el=modal.querySelector('[data-act="backup:job'+job.id+'"]')
      el.onclick=e=>{
        e.stopPropagation()
        show('备份任务 #'+job.id,hint(`方式　${job.source==='manual'?'手动':'定时'}<br>开始　${date(job.started)}<br>结束　${date(job.finished)}<br>结果　${labels[job.status]}　${esc(job.reason)}<br>异地复制　${!job.remote?'未启用':!job.file?'未确认':job.status==='warning'?'请查看提醒':'已校验'}`)+
          (job.file?hint((job.removed!==null?'原文件':'本地文件')+' · '+job.bytes+' 字节')+codeBox(job.file)+hint('SHA-256')+codeBox(job.checksum):'')+btn('backup:open','返回'))
      }
    }
  }
  async function action(arg){
    const current=++request
    if(arg==='help')return show('恢复说明',hint('在维护主机上使用 scripts/restore.mjs 和单独保管的恢复密钥验证加密备份。')+
      hint('切换前暂停写入、停服并保存当前快照。仅恢复到新目录，核对授权、余额、交易及签名身份。详见部署手册。')+btn('backup:open','返回'))
    if(arg==='run'){
      if(!confirm('创建并验证加密备份？验证通过后将按当前保留计划清理本地旧备份。'))return
      await api('backupRun')
    }
    const before=arg.startsWith('before')?Number(arg.slice(6)):undefined
    const data=await api('backupStatus',{before})
    if(request!==current||arg!=='open'&&!modal.open)return
    if(arg==='settings')return settings(data)
    render(data,before)
    if(data.busy)setTimeout(()=>{
      if(current===request&&modal.open&&modal.getAttribute('aria-label')==='备份与恢复')
        action('open').catch(err=>toast(err.message,true))
    },2000)
    else updateAlert(data.alert)
  }
  async function save(f){
    const b={frequency:f.elements.frequency.value,remote:Number(f.elements.remote.checked)}
    for(const name of ['weekday','hour','minute','keep','maxDays'])b[name]=Number(f.elements[name].value)
    const data=await api('backupSave',b)
    if(modal.contains(f))render(data)
    toast('备份计划已保存')
  }
  return {action,save,alertButton}
})()
