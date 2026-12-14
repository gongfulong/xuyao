import {fail,num,random,str,version} from './security.mjs'

const esc=value=>String(value).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const themes=['blue','teal','violet']
function fields(b){
  version(b.version)
  if(!themes.includes(b.theme))fail('请选择页面主题')
  return {title:str(b.title,64),version:b.version,theme:b.theme,label:str(b.label,24),
    summary:str(b.summary,300,0),notice:str(b.notice,1000,0)}
}

// Preview and public views share the same escaped markup. Only the live view has a link.
function card(content,pack,href){
  const {title,theme,summary,notice,label,version}=content
  const size=!pack?'':pack.size<1048576?Math.ceil(pack.size/1024)+' KB':(pack.size/1048576).toFixed(2)+' MB'
  const action='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><use href="/download/icons.svg#download"/></svg>'+esc(label)
  return `<article class="dl-card dl-${esc(theme)}">
    <div class="dl-head"><div class="dl-brand"><img src="/download/logo.svg" alt="" width="26" height="26">序钥 <span>客户端下载</span></div>
    <h1>${esc(title)}</h1><div class="dl-version">v${esc(version)}</div>
    ${summary?'<p>'+esc(summary)+'</p>':''}</div>
    <div class="dl-body"><div class="dl-pack"><div>${pack?`<strong>${esc(pack.title)}.zip</strong>
    <small>ZIP　·　${Number(pack.files)} 个文件　·　${size}</small>`:'<strong>尚未选择分发包</strong>'}</div>
    ${href?`<a download href="${esc(href)}">${action}</a>`:`<button type="button" disabled>${action}</button>`}</div>
    ${notice?'<div class="dl-notice"><strong>公告</strong><p>'+esc(notice)+'</p></div>':''}</div>
  </article>`
}

export function downloadPages({one,run},now,required){
  function state(app){
    const row=one('SELECT * FROM download_pages WHERE app=?',app)
    if(!row)return {revision:0}
    return {revision:row.revision,draft:JSON.parse(row.draft),pack:row.draftPack,
      live:row.token?{path:'/download/page/'+row.token,at:row.publishedAt,revision:row.liveRevision,
        version:JSON.parse(row.live).version}:null}
  }
  function manage(op,app,b,audit){
    const current=state(app)
    if(current.revision!==num(b.revision,0))fail('下载页面已变更，请刷新后重试',409,'STALE')
    if(op==='pageWithdraw'){
      if(!current.live)fail('页面尚未发布',409)
      withdraw(app)
      audit('撤回下载页面')
      return {}
    }
    const empty=b.id==null&&b.pack==null
    if(empty&&op==='pagePublish')fail('发布前请选择下载分发包')
    const pack=empty?null:required(one(`SELECT title,files,length(payload) AS size FROM deliveries
      WHERE app=? AND id=? AND token=?`,app,num(b.id),str(b.pack,64,64)))
    const content=fields(b)
    if(op==='pagePreview')return {html:card(content,pack)}
    const draft=JSON.stringify(content)
    run(`INSERT INTO download_pages(app,revision,draft,draftPack) VALUES(?,1,?,?)
      ON CONFLICT(app) DO UPDATE SET revision=revision+1,draft=excluded.draft,draftPack=excluded.draftPack`,app,draft,b.pack??null)
    if(op==='pagePublish'){
      run(`UPDATE download_pages SET token=coalesce(token,?),live=draft,livePack=draftPack,
        liveRevision=revision,publishedAt=? WHERE app=?`,random(),now(),app)
      audit('发布下载页面 · 分发包 #'+b.id)
    }else audit('保存下载页面草稿 · 分发包 #'+b.id)
    return {}
  }
  function withdraw(app){
    run(`UPDATE download_pages SET token=NULL,live=NULL,livePack=NULL,publishedAt=NULL,
      liveRevision=NULL,revision=revision+1 WHERE app=?`,app)
  }
  function remove(app,id,audit,expected){
    const {token}=required(one('SELECT token FROM deliveries WHERE app=? AND id=?',app,id))
    if(expected!==undefined&&expected!==token)fail('分发包已变更，请刷新后重试',409,'STALE')
    const row=one('SELECT livePack,draftPack FROM download_pages WHERE app=?',app)
    if(row?.livePack===token){
      withdraw(app)
      audit('自动撤回下载页面 · 分发包 #'+id)
    }else if(row?.draftPack===token)run('UPDATE download_pages SET revision=revision+1 WHERE app=?',app)
    run('DELETE FROM deliveries WHERE app=? AND id=?',app,id)
    audit('撤回分发 #'+id)
  }
  const published=` FROM download_pages p JOIN deliveries d ON d.app=p.app AND d.token=p.livePack WHERE p.token=?`
  function page(token){
    const pack=required(one('SELECT p.live,p.liveRevision,d.title,d.files,length(d.payload) AS size'+published,token))
    const content=JSON.parse(pack.live)
    const href='/download/page/'+token+'/'+pack.liveRevision+'/file'
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>${esc(content.title)} · 客户端下载</title><link rel="icon" href="/download/logo.svg">
      <link rel="stylesheet" href="/download/page.css"></head>
      <body class="dl-public"><main>${card(content,pack,href)}</main></body></html>`
  }
  function file(token,revision){
    return required(one('SELECT d.payload,d.title'+published+' AND p.liveRevision=?',token,revision))
  }
  return {state,manage,remove,page,file}
}
