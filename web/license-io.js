'use strict'
const licenseIO=(()=>{
  let draft=null
  const clear=()=>{draft=null}
  const local=t=>new Date(t-new Date(t).getTimezoneOffset()*60000).toISOString().slice(0,19)
  const fmt=t=>local(t).replace('T',' ')
  const foot=body=>`<div class="op-foot">${body}</div>`
  function save(text,name){
    const el=document.createElement('a')
    el.href=URL.createObjectURL(new Blob(['\uFEFF'+text],{type:'text/plain;charset=utf-8'}))
    el.download=name
    el.click()
    setTimeout(()=>URL.revokeObjectURL(el.href),5000)
  }
  async function preview(chosen,downloadReport){
    const app=a.id, keys=[]
    for(let i=0;i<chosen.length;i+=500){
      const part=await api('exportKeys',{app,ids:chosen.slice(i,i+500).map(c=>c.id)})
      if(page!=='card'||app!==a.id||modal.open)return
      keys.push(...part.keys)
    }
    const complete=keys.filter(x=>x.key).map(x=>x.key)
    const missing=keys.filter(x=>!x.key)
    show('导出许可证',`<div class="key-export">
      <div class="op-count">许可证　<b>${keys.length} 条</b>${btn('io:report','脱敏明细 CSV','link')}</div>
      <textarea aria-label="许可证预览" rows="5" readonly spellcheck="false" placeholder="没有可导出的完整卡密">${esc(complete.join('\n'))}</textarea>
      ${missing.length?`<p class="missing">旧版仅保留摘要，${missing.length} 条无法导出完整卡密（${missing.slice(0,4).map(c=>'#'+c.id).join('、')}${missing.length>4?' 等':''}）。</p>`:''}
      ${foot(`<button type="button" class="primary" data-act="io:save" ${complete.length?'':'disabled'}>下载${missing.length?'（'+complete.length+' 条）':''}</button>`)}</div>`)
    modal.querySelector('[data-act="io:save"]').onclick=()=>save(complete.join('\r\n'),'序钥-许可证-'+app+'-'+Date.now()+'.txt')
    modal.querySelector('[data-act="io:report"]').onclick=()=>downloadReport(chosen)
  }
  function open(){
    if(!plans.length)return show('导入许可证',hint('请先创建许可证类型，用于设置设备及多开限制。')+plus('plan','创建许可证类型'))
    draft={app:a.id,mode:'paste',plan:plans[0].id,expires:local(Date.now()+86400000),paste:'',sheet:'',note:''}
    edit()
  }
  function frame(step,body){
    show('导入许可证',`<div class="import-wizard"><ol>${['填写数据','检查并导入','查看结果'].map((t,i)=>`<li ${i===step?'aria-current="step"':''}><span>${i<step?icon('check'):i+1}</span>${t}</li>`).join('')}</ol>${body}</div>`)
  }
  function edit(){
    const paste=draft.mode==='paste'
    const choice=(key,i,t,help)=>`<button type="button" data-act="io:${key}" aria-pressed="${draft.mode===key}">${icon(i)}<span><b>${t}</b><small>${help}</small></span></button>`
    frame(0,`<form data-op="importWizard">
      <div class="import-modes">${choice('paste','clipboard','粘贴许可证','多条许可证使用同一到期时间')}${choice('sheet','log','导入表格','每条许可证有各自的到期时间')}</div>
      <div><div class="row"><label for="io-data">${paste?'许可证':'表格数据'}</label>
      ${paste?'':`<div class="actions">${btn('io:template','下载模板','link')}<label class="file">${icon('upload')}选择文件<input hidden type="file" id="sheet-file" accept=".csv,.tsv,.txt,.xlsx"></label></div>`}</div>
      <textarea id="io-data" required name="data" rows="5" maxlength="80000" spellcheck="false" placeholder="${paste?'每行一条许可证，例如&#10;KD-ABCD-EFGH-1234-5678&#10;KD-WXYZ-1234-5678-ABCD':'选择 Excel、CSV、TSV 文件或粘贴两列数据&#10;许可证序号　到期时间&#10;到期时间格式为 YYYY-MM-DD HH:mm:ss'}">${esc(draft[draft.mode])}</textarea></div>
      <div class="pair">${select('plan','许可证类型',plans.map(p=>`<option value="${p.id}" ${p.id===draft.plan?'selected':''}>${esc(p.name)}</option>`).join(''))}
      ${paste?dateRange.expiry('统一到期时间',draft.expires,true):input('note','批次备注',draft.note,'text','maxlength="100" placeholder="选填"')}</div>
      <small>使用本地时间，导入后按指定时间到期。每批最多 500 条。</small>
      ${foot(btn('close','取消')+'<button class="primary">下一步，检查数据</button>')}</form>`)
  }
  function remember(form){
    const fields=new FormData(form)
    draft[draft.mode]=fields.get('data')
    draft.plan=Number(fields.get('plan'))
    if(fields.has('expires'))draft.expires=fields.get('expires')
    if(fields.has('note'))draft.note=fields.get('note')
  }
  function parseDate(value){
    const m=value?.trim().match(/^(\d{4})[-/](\d\d?)[-/](\d\d?)(?:[ T](\d\d?):(\d\d)(?::(\d\d))?)?$/)
    if(!m)return null
    const [y,mo,d,h,mi,sec]=m.slice(1).map(x=>Number(x||0))
    const t=new Date(y,mo-1,d,h,mi,sec)
    if(t.getFullYear()!==y||t.getMonth()!==mo-1||t.getDate()!==d||t.getHours()!==h||t.getMinutes()!==mi||t.getSeconds()!==sec)return null
    return t.getTime()
  }
  async function check(form){
    remember(form)
    const sheet=draft.mode==='sheet'
    if(!sheet&&!parseDate(draft.expires))throw Error('请选择有效的统一到期时间')
    const lines=draft[draft.mode].split(/\r?\n/).map(t=>t.trim()).filter(Boolean)
    if(sheet&&/^"?(许可证序号|许可证|卡密|key)"?[\t,，]/i.test(lines[0]))lines.shift()
    if(!lines.length||lines.length>500)throw Error('请填写 1 至 500 条许可证')
    const rows=lines.map(line=>{
      const fields=sheet?line.split(/[\t,，]/).map(x=>x.trim().replace(/^"(.*)"$/,'$1')):[line,draft.expires]
      return {key:fields[0],expires:fields.length===2?parseDate(fields[1]):null}
    })
    const data={app:draft.app,plan:draft.plan,note:draft.note,rows}
    const {errors}=await api('checkImport',data)
    if(!form.isConnected)return
    draft.data=data
    const n=errors.filter(Boolean).length
    frame(1,`<div class="check-data"><h3>${esc(plans.find(p=>p.id===draft.plan).name)}　${rows.length} 条许可证</h3>
      ${hint(n?`有 ${n} 条需要修正，尚未写入。`:'检查通过，确认后将按以下时间导入。')}
      ${table('行号|许可证|到期时间（本地）|检查结果',rows.map((r,i)=>[i+1,esc(r.key),r.expires?fmt(r.expires):'—',errors[i]?badge(esc(errors[i]),'red'):badge('通过','green')]))}
      ${foot(btn('io:back','上一步')+`<button class="primary" type="button" data-act="io:apply" ${n?'disabled':''}>确认导入</button>`)}</div>`)
  }
  async function action(key){
    if(key==='template')return save('许可证序号,到期时间\r\n','序钥-导入模板.csv')
    if(key==='back')return edit()
    if(key==='paste'||key==='sheet'){
      remember(modal.querySelector('form'));draft.mode=key;return edit()
    }
    if(key==='apply'){
      const current=draft
      const {count}=await api('importKeys',current.data)
      if(current===draft){
        clear()
        frame(2,`<div class="import-result">${icon('check')}<h3>成功导入 ${count} 条许可证</h3></div>${foot(btn('close','完成','primary'))}`)
        licenses.reset()
        await load()
      }
    }
  }
  document.addEventListener('change',async e=>{
    if(e.target.id!=='sheet-file')return
    const file=e.target.files[0]
    if(!file)return
    const input=e.target
    try{
      if(file.size>2*1024*1024)throw Error('请选择 2 MB 以内的表格')
      const data=/\.xlsx$/i.test(file.name)?await excel(file):await file.text()
      if(input.isConnected)$('#io-data').value=data
    }catch(err){toast(err.message,true)}
    finally{input.value=''}
  })
  // Only read the two data columns from a plain workbook. Do not evaluate formulas.
  async function excel(file){
    const view=new DataView(await file.arrayBuffer())
    const u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true)
    const decode=(offset,size)=>new TextDecoder().decode(new Uint8Array(view.buffer,offset,size))
    let end=view.byteLength-22
    while(end>=0&&end>=view.byteLength-65557&&u32(end)!==0x06054b50)end--
    const invalid=()=>{throw Error('无法读取此工作簿，请使用两列数据或另存为 CSV')}
    if(end<0||u32(end)!==0x06054b50||u16(end+10)>1000)invalid()
    const entries=new Map()
    for(let n=u16(end+10),p=u32(end+16);n>0;n--){
      if(u32(p)!==0x02014b50)invalid()
      entries.set(decode(p+46,u16(p+28)),p)
      p+=46+u16(p+28)+u16(p+30)+u16(p+32)
    }
    async function xml(name){
      const p=entries.get('xl/'+name+'.xml')
      if(p===undefined)return null
      const method=u16(p+10),h=u32(p+42)
      if(![0,8].includes(method)||u32(h)!==0x04034b50||u16(p+8)&1)invalid()
      const offset=h+30+u16(h+26)+u16(h+28)
      let stream=file.slice(offset,offset+u32(p+20)).stream()
      if(method===8)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'))
      const reader=stream.getReader(),chunks=[]
      let size=0
      for(;;){
        const {value,done}=await reader.read()
        if(done)break
        size+=value.length
        if(size>4*1024*1024){await reader.cancel();invalid()}
        chunks.push(value)
      }
      const source=await new Blob(chunks).text()
      if(/<!DOCTYPE/i.test(source))invalid()
      const doc=new DOMParser().parseFromString(source,'application/xml')
      if(doc.querySelector('parsererror'))invalid()
      return doc
    }
    const sheet=await xml('worksheets/sheet1')
    if(!sheet)invalid()
    const strings=Array.from((await xml('sharedStrings'))?.querySelectorAll('si')||[],el=>el.textContent)
    const date1904=['true','1'].includes((await xml('workbook'))?.querySelector('workbookPr')?.getAttribute('date1904'))
    const lines=[]
    for(const row of sheet.querySelectorAll('sheetData row')){
      const values=['','']
      for(const cell of row.querySelectorAll('c')){
        const col=cell.getAttribute('r')?.match(/^([AB])\d+$/)?.[1]
        if(!col)continue
        if(cell.querySelector('f'))throw Error('请将公式转成文本或数值后导入')
        const type=cell.getAttribute('t')
        let value=cell.querySelector('v,is')?.textContent||''
        if(type==='s')value=strings[Number(value)]??''
        if(value&&(!type||type==='n')){
          if(col==='A')throw Error('请将许可证序号设为文本格式，以免丢失前导零或精度')
          value=new Date(Math.round((Number(value)-(date1904?24107:25569))*86400)*1000).toISOString().slice(0,19)
        }
        if(/[\n\r\t]/.test(value))invalid()
        values[col==='A'?0:1]=value
      }
      if(values.some(Boolean))lines.push(values.join('\t'))
      if(lines.length>501)throw Error('每批最多 500 条许可证')
    }
    return lines.join('\n')
  }
  return {open,clear,preview,check,action}
})()
