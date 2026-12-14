'use strict'
const trialUI=(()=>{
  const flags=['canTrialCreate','canTrialExport','canTrialRecords','canTrialManage']
  const can=k=>owner()||s.wallet[k]
  const entry=()=>flags.some(can)?btn('trials:open','试用口令','','trial'):''
  const button=(op,label,cls='')=>btn('trials:'+op,label,cls)
  const wrap=content=>'<div class="actions wrap">'+content+'</div>'
  const back=()=>button('open','返回口令列表')
  let current=1
  function pager(data,action){
    const {page,size,total}=data
    return wrap((page>1?button(action+(page-1),'上一页'):'')+
      hint('第 '+page+' 页 · 共 '+total+' 条')+(page*size<total?button(action+(page+1),'下一页'):''))
  }
  function status(x,now){
    if(x.deleted)return badge('已删除','gray')
    if(!x.enabled)return badge('已停用','gray')
    if(x.ends&&now>=x.ends)return badge('已截止','gray')
    if(now<x.starts)return badge('待生效')
    return x.used>=x.quota?badge('已领完','gray'):badge('可领取','green')
  }
  async function list(page){
    const data=await api('trialList',{app:a.id,page})
    current=page
    const manage=can('canTrialManage'),exp=can('canTrialExport')
    const rows=data.rows.map(x=>{
      const check=exp&&!x.deleted?'<input type="checkbox" name="trialId" value="'+x.id+'" aria-label="选择口令 '+x.id+'"> ':''
      const actions=can('canTrialRecords')?button('records-'+x.id,'领取记录','link'):''
      const change=manage&&!x.deleted?button((x.enabled?'disable-':'enable-')+x.id,x.enabled?'停用':'启用','link')+
        button('delete-'+x.id,'删除','link danger'):''
      return [check+'#'+x.id+' '+esc(x.name)+'<small>'+esc(x.note)+'</small>',status(x,data.now),
        date(x.starts)+'<small>'+(x.ends?'至 '+date(x.ends):'长期有效')+'</small>',
        x.minutes+' 分钟<small>每设备 '+x.perDevice+' 次 · 间隔 '+x.gap+' 小时</small>',x.used+' / '+x.quota,wrap(actions+change)]
    })
    const tools=(can('canTrialCreate')?button('new','生成口令','primary'):'')+
      (exp&&rows.length?button('all','全选本页')+button('export','导出所选'):'')
    show('试用口令','<div class="trial-table">'+hint(esc(a.name)+' · 在策略配置中开启口令试用后才可领取。停用或删除仅阻止新领取。')+
      wrap(tools)+table('编号与名称|状态|领取时间（北京时间）|每次试用|已领 / 总数|操作',rows)+pager(data,'list-')+'</div>')
  }
  async function records(id,page){
    const data=await api('trialRecords',{app:a.id,id,page})
    const rows=data.rows.map(r=>{
      const ended=r.terminated||r.expires<=data.now
      return ['#'+r.id,r.device,date(r.started),date(r.expires),r.terminated?'已终止 '+date(r.terminated):ended?'已到期':badge('试用中','green'),
        !ended&&can('canTrialManage')?button('stop-'+id+'-'+r.id+'-'+page,'终止','link danger'):'']
    })
    show('领取记录 #'+id,'<div class="trial-table trial-records">'+back()+table('编号|设备摘要|领取时间|到期时间|状态|操作',rows)+
      pager(data,'records-'+id+'-')+'</div>')
  }
  function generate(){
    show('生成试用口令',back()+form('trialCreate',
      input('name','名称','','text','required maxlength="40"')+
      input('custom','自定义口令（选填，仅单个）','','password','autocomplete="new-password" minlength="12" maxlength="64"')+
      hint('留空随机生成。自定义用字母或数字开头，可含下划线、短横线。')+
      number('count','生成数量',1,500)+number('minutes','每次试用时长（分钟）',15,525600)+
      number('quota','每个口令总领取次数',1,100000)+number('perDevice','每台设备最多领取次数',1,100000)+
      number('gap','上次试用到期后等待（小时）',0,87600,0)+
      hint('领取时间（北京时间，留空立即开始、长期有效）')+dateRange.control('trial','领取时间')+
      input('note','备注（选填）','','text','maxlength="120"'),'确认生成'))
  }
  async function create(formEl){
    const b=Object.fromEntries(new FormData(formEl))
    for(const k of ['count','minutes','quota','perDevice','gap'])b[k]=Number(b[k])
    const {keys}=await api('trialCreate',{app:a.id,...b,starts:b.trialStart?desk.beijing(b.trialStart):null,
      ends:b.trialEnd?desk.beijing(b.trialEnd)+1000:null})
    show('已生成 '+keys.length+' 个试用口令',hint('请妥善保存。关闭后再次导出需要独立授权。')+
      '<textarea readonly rows="7">'+keys.map(x=>esc(x.key)).join('\n')+'</textarea>'+
      wrap(btn('copyKeys','复制全部')+(can('canTrialExport')?button('export','导出本批 CSV','primary'):'')))
    modal.dataset.keys='trial'
    const exportButton=modal.querySelector('[data-act="trials:export"]')
    if(exportButton)exportButton.dataset.ids=keys.map(x=>x.id).join(',')
  }
  async function download(){
    const batch=modal.querySelector('[data-ids]')?.dataset.ids
    const ids=batch?batch.split(',').map(Number):[...modal.querySelectorAll('[name=trialId]:checked')].map(x=>Number(x.value))
    if(!ids.length)return toast('请勾选试用口令',true)
    const {keys}=await api('trialExport',{app:a.id,ids})
    const csv=keys.map(x=>x.id+',"'+(/^[=+@-]/.test(x.key)?"'":'')+x.key.replaceAll('"','""')+'"').join('\r\n')
    const el=document.createElement('a')
    el.download='序钥-试用口令-'+a.id+'.csv'
    const url=URL.createObjectURL(new Blob(['\uFEFF编号,试用口令\r\n'+csv],{type:'text/csv;charset=utf-8'}))
    el.href=url;el.click();setTimeout(()=>URL.revokeObjectURL(url),5000)
  }
  async function action(arg){
    const [op,x,y,z]=arg.split('-'),id=Number(x)
    if(op==='open')return list(1)
    if(op==='new')return generate()
    if(op==='list')return list(id)
    if(op==='records')return records(id,Number(y)||1)
    if(op==='export')return download()
    if(op==='all'){
      const boxes=[...modal.querySelectorAll('[name=trialId]')]
      const check=boxes.some(x=>!x.checked)
      for(const box of boxes)box.checked=check
      return
    }
    if(op==='stop'){
      if(!confirm('立即终止这次试用？下次校验将拒绝，已领次数不退回。'))return
      await api('trialTerminate',{app:a.id,id:Number(y)})
      return records(id,Number(z))
    }
    const label={enable:'启用',disable:'停用',delete:'删除'}[op]
    if(!label||!confirm('确认'+label+'试用口令 #'+id+'？'+(op==='delete'?'删除后不能恢复原文。':'')))return
    await api({enable:'trialEnable',disable:'trialDisable',delete:'trialDelete'}[op],{app:a.id,id})
    return list(current)
  }
  return {action,entry,flags,create}
})()
