'use strict'
const downloadUI=(()=>{
  function editor(){
    const {draft,pack,live,revision}=s.downloadPage
    const d=draft||{title:a.name,version:a.version||'',theme:'blue',label:'下载客户端'}
    const state=live?badge('已发布','green'):badge(draft?'仅草稿':'未发布')
    const info=live?`<div class="actions wrap">
      <a href="${esc(live.path)}" target="_blank" rel="noreferrer">查看页面 ↗</a>
      ${btn('downloads:copy','复制页面地址','','copy')}${btn('downloads:pageWithdraw','撤回页面','danger')}
      </div>`+hint('线上版本 v'+esc(live.version)+'　'+date(live.at)+' 发布（北京时间）'+
        (live.revision!==revision?'　草稿有未发布的修改':'')):''
    const help=hint('持有页面链接的人均可下载。撤回页面不影响分发包直链，如需停止全部下载，请到「应用列表」撤回分发包。')
    const setup=s.deliveries.length?'':hint('请先为当前软件发布一个分发包，或保存草稿后再前往 '+link('desk:dist-new','应用发布')+'。')
    const options=s.deliveries.map(x=>`<option value="${x.id}" ${pack===x.token?'selected':''}>#${x.id} · ${esc(x.title)}.zip</option>`).join('')
    const themes=[['blue','序钥蓝'],['teal','松石绿'],['violet','鸢尾紫']].map(([key,title])=>
      `<option value="${key}" ${d.theme===key?'selected':''}>${title}</option>`).join('')
    const area=(key,title,max)=>`<label>${title}<textarea name="${key}" rows="3" maxlength="${max}" placeholder="选填，仅支持纯文本">${esc(d[key])}</textarea></label>`
    return panel('客户端下载页面',info+setup+help+
      `<form data-op="pageSave" class="sheet dl-editor">
      <div class="pair">${input('title','页面标题',d.title,'text','required maxlength="64"')}
      ${select('id','下载分发包','<option value="">请选择分发包（发布时必选）</option>'+options)}</div>
      <div class="pair">${input('version','展示版本',d.version,'text','required maxlength="27" placeholder="例如 1.0.0"')}${select('theme','主题色',themes)}</div>
      <div class="pair">${area('summary','软件简介',300)}${area('notice','公告',1000)}</div>
      ${input('label','下载按钮文字',d.label,'text','required maxlength="24"')}
      ${hint('保存草稿不会改变线上页面。发布会使用当前表单内容，展示版本和公告不影响客户端授权或更新策略。')}
      <div class="actions"><button class="primary">保存草稿</button>
      ${btn('downloads:pagePreview','预览','','eye')}${btn('downloads:pagePublish',live?'更新页面':'发布页面','','send')}</div></form>`,state)
  }
  async function action(op){
    const {live,revision}=s.downloadPage
    const app=a.id
    if(op==='copy'){
      await navigator.clipboard.writeText(location.origin+live.path)
      return toast('页面地址已复制')
    }
    const form=$('.dl-editor')
    const b={app,revision}
    if(op==='pageWithdraw'){
      if(!confirm('确认撤回页面？原页面链接将永久失效，分发包直链仍可使用。未保存的修改会丢失。'))return
    }else{
      if(!form.reportValidity())return
      Object.assign(b,Object.fromEntries(new FormData(form)))
      b.id=Number(b.id)||null
      b.pack=s.deliveries.find(x=>x.id===b.id)?.token
      if(!b.pack&&op==='pagePublish')throw Error('请选择下载分发包')
      if(op==='pagePublish'&&!confirm('确认发布当前内容？持有页面地址的人均可下载。'))return
    }
    const result=await api(op,b)
    if(!form.isConnected||a?.id!==app)return
    if(op==='pagePreview')return show('下载页面预览',result.html+hint('预览时下载按钮不可用。'))
    await load(app)
    toast({pagePublish:'下载页面已发布',pageSave:'草稿已保存',pageWithdraw:'下载页面已撤回'}[op])
  }
  return {editor,action}
})()
