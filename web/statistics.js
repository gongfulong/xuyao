'use strict'
const usageUI=(()=>{
  const labels={registered:'新增账号',activated:'首次激活',accounts:'活跃账号',licenses:'活跃许可',devices:'活跃设备',trials:'试用设备'}
  const day=t=>date(t).slice(0,10)
  const actionButton=(key,text,cls='')=>btn('usage:'+key,text,cls)
  const bar=items=>'<div class="actions wrap">'+items+'</div>'
  let metric='devices',scope={},stack=[],result,view,sequence=0

  function dates(){
    return form('usageQuery',dateRange.control('usage','统计日期',date(result.start),day(result.end)+' 23:59:59'),'查询')+
      hint('北京时间，按整日统计，最多 90 天。采集始于 '+date(result.since)+'，首日可能不完整。')
  }
  function graph(){
    const points=result.rows.slice().reverse()
    if(!points.some(r=>r.collected))return hint('这段时间尚未开始采集。')
    const max=Math.max(1,...points.map(x=>x[metric]||0))
    const ticks=points.map((r,i)=>{
      const x=100*(i+0.5)/points.length,h=100*(r[metric]||0)/max
      return '<rect x="'+(x-25/points.length)+'%" y="'+(100-h)+'" width="'+50/points.length+'%" height="'+h+'" rx="3" fill="#5286ff"><title>'+
        day(r.day)+' · '+(r[metric]??'未采集')+'</title></rect>'
    }).join('')
    const tabs=Object.entries(labels).filter(([k])=>k!=='trials'||result.trials)
      .map(([k,v])=>actionButton('metric-'+k,v,metric===k?'chosen':'plain')).join('')
    return bar(tabs)+'<svg class="usage-bars" role="img" aria-label="'+labels[metric]+'趋势" height="100" width="100%">'+ticks+
      '</svg><div class="row"><small>'+day(points[0].day)+'</small><small>本页峰值 '+Math.max(0,...points.map(r=>r[metric]||0))+
      '</small><small>'+day(points.at(-1).day)+'</small></div>'
  }
  function daily(){
    const {inventory,online,rows,trials}=result
    const summary=[['客户端账号',inventory.accounts],['在册许可',inventory.licenses],['绑定设备',inventory.devices]]
    const numbers='<div class="usage-counts">'+summary.map(([k,v])=>'<div>'+k+'<strong>'+v+'</strong></div>').join('')+'</div>'
    const live=online?bar(badge('当前在线','green')+'<span>'+online.accounts+' 账号 · '+online.licenses+' 许可 · '+online.devices+
      ' 设备 · '+online.instances+' 实例</span>'+actionButton('online','查看在线用户','link')):badge('未开放在线统计','gray')
    const keys=Object.keys(labels).filter(k=>k!=='trials'||trials)
    const header='日期|'+keys.map(k=>labels[k]).join('|')
    const values=rows.map(r=>[day(r.day),...keys.map(k=>r[k]??'—')])
    return numbers+live+dates()+graph()+table(header,values)+hint('活跃按当天成功登录或心跳去重。首次激活含手动激活，试用单独计数。横线表示未采集。')
  }
  function regions(){
    return dates()+table('日期|地区|活跃设备',result.rows.map(r=>[day(r.day),r.region?esc(desk.regionName(r.region)):'未知或内网',r.devices]))+
      hint('同一设备在同一天、同一地区只计一次。跨地区活动会分别计入，不能直接相加。')
  }
  function online(){
    return hint('按许可证合并当前有效会话。账号登录和卡密登录分开标识，刷新可查看最新状态。')+
      table('许可证|登录方式|设备|实例|最近活跃|到期时间',result.rows.map(r=>[
        '#'+r.id+' '+esc(r.plan),r.account?'账号':'卡密',r.devices,r.instances,date(r.seen),r.expires?date(r.expires):'永久']))
  }
  function draw(){
    const tools=bar(actionButton('daily','用户统计',view==='daily'?'chosen':'')+actionButton('regions','地区趋势',view==='regions'?'chosen':'')+
      actionButton('refresh','刷新'))
    const pager=bar((stack.length?actionButton('prev','上一页'):'')+'第 '+(stack.length+1)+' 页'+(result.next!=null?actionButton('next','下一页'):''))
    const content=view==='online'?online():view==='regions'?regions():daily()
    show('用户统计','<div class="usage usage-'+view+'">'+tools+hint(esc(a.name)+' · '+(owner()?'全部数据':'本人范围')+' · '+date(result.now))+
      content+pager+'</div>')
  }
  async function query(target,range,cursors){
    const seq=++sequence,app=a.id
    let data
    try{
      data=await api('usageQuery',{app,view:target,...range,before:cursors.at(-1)})
    }catch(e){
      if(seq===sequence&&modal.querySelector('.usage'))closeModal()
      throw e
    }
    if(seq!==sequence||a?.id!==app)return
    result=data
    view=target
    scope=range
    stack=cursors
    if(!data.trials&&metric==='trials')metric='devices'
    draw()
  }
  function action(arg){
    if(arg==='open'){metric='devices';return query('daily',{},[])}
    if(arg==='prev')return query(view,scope,stack.slice(0,-1))
    if(arg==='next')return query(view,view==='online'?scope:{start:result.start,end:result.end},[...stack,result.next])
    if(arg==='refresh')return query(view,scope,[])
    if(arg.startsWith('metric-')){
      metric=arg.slice(7)
      return draw()
    }
    return query(arg,scope,[])
  }
  function submit(f){
    const data=new FormData(f)
    const start=data.get('usageStart'),end=data.get('usageEnd')
    const stamp=v=>v?desk.beijing(v.slice(0,10)+' 00:00:00'):undefined
    return query(view,{start:stamp(start),end:stamp(end)},[])
  }
  function clear(){
    sequence++
    result=null
    stack=[]
    scope={}
  }
  return {action,submit,clear}
})()
