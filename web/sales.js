'use strict'
const sales=(()=>{
  const groups=[['',['home','首页'],['card','许可证列表'],['key','许可证生成'],['user','管理员列表'],['sale','销售统计'],['block','黑名单']]]
  const titles=Object.fromEntries(groups.flatMap(group=>group.slice(1)))
  function visible(key){
    if(key==='user')return s.wallet.canAddAdmin||s.wallet.canBanAdmin
    if(key==='block')return s.wallet.canBlacklist
    return true
  }
  const menu=()=>groups.map(([title,...items])=>[title,...items.filter(([key])=>visible(key))])
  let pageNo=1
  function reset(){pageNo=1}
  function header(){
    if(page==='user'||page==='home'||page==='key'||!a)return ''
    if(page==='block')return btn('refresh','刷新','plain','refresh')
    return `<span class="agent-app">${icon('app')}${esc(a.name)}</span>`+
      (page!=='key'&&a.enabled&&plans.length?plus('go:key','生成卡密'):'')
  }
  function unavailable(){
    return `<section class="guide"><div><h2>${!a?'尚未分配软件':!a.enabled?'该软件已暂停发卡':'暂无可售卡种'}</h2>${
      hint(!a?'请联系超级管理员分配可销售的软件。':!a.enabled?'如需继续发卡，请联系超级管理员。':'请联系超级管理员配置许可证类型，配置完成后刷新页面。')}
      ${btn('refresh','刷新','','refresh')}</div>${art}</section>`
  }
  const total=rows=>price(rows.reduce((sum,c)=>sum+c.price,0))
  function summary(sold){
    const today=sold.filter(c=>date(c.sold).slice(0,10)===date(s.now).slice(0,10))
    return `<section class="row wallet-bar"><div>可用余额　<strong>${desk.units(s.wallet.balance)}</strong>${s.online==null?"":"　在线实例 "+s.online}</div><div class="actions">${btn('desk:history','余额明细','plain','log')}${btn('desk:vouchers','兑换余额卡','','wallet')}</div></section><div class="grid">${metric('今日售出',today.length,'tag')}${metric('今日销售额',total(today),'sale','green')}${metric('累计售出',sold.length,'card','purple')}${metric('累计销售额',total(sold),'sale','orange')}</div>`
  }
  function blacklist(){
    const banned=cards.filter(c=>c.banned)
    return panel('已封禁许可证',banned.length?paged(banned,rows=>table('许可证序号|许可证类型|状态|备注|操作',rows.map(c=>[
      `<code>${esc(c.label)}</code> <small>#${c.id}</small>`,esc(c.plan),badge('已封禁','red'),esc(c.note||'—'),
      link('sales:detail-'+c.id,'详情')+(s.wallet.rights.includes('unban')?'　'+link('unban:'+c.id,'解封'):'')
    ]))):empty('暂无已封禁的许可证'),badge(esc(a.name),'gray'))
  }
  function paged(rows,display){
    const pages=Math.max(1,Math.ceil(rows.length/20))
    pageNo=Math.min(pages,pageNo)
    return display(rows.slice((pageNo-1)*20,pageNo*20))+(pages===1?'':`<div class="actions wrap">
    ${pageNo>1?btn('sales:prev','上一页'):''}第 ${pageNo} / ${pages} 页${pageNo<pages?btn('sales:next','下一页'):''}</div>`)
  }
  function content(){
    if(page==='user')return desk.pages.user()
    if(!a)return unavailable()
    switch(page){
      case 'home':return desk.overview([s.onlineLicenses,s.onlineDevices,s.online],!a.enabled||!plans.length?unavailable():'')
      case 'block':return blacklist()
      case 'key':return !a.enabled||!plans.length?trialUI.entry()+unavailable():desk.pages.key()
      case 'sale':{
        const sold=cards.filter(c=>c.sold).sort((x,y)=>y.sold-x.sold)
        return summary(sold)+panel('我的销售记录',hint('仅统计本人发出并登记售出的在册卡密，金额按卡种单价计算。')+
          paged(sold,rows=>table('卡密（脱敏）|卡种|单价|登记时间|备注',rows.map(c=>[c.label,esc(c.plan),price(c.price),date(c.sold),esc(c.note||'—')]))))
      }
      case 'card':return licenses.layout()
    }
  }
  function action(arg){
    if(owner())return
    const [op,raw]=arg.split('-'),id=Number(raw)
    if(op==='detail'){
      const c=cards.find(x=>x.id===id)
      const controls=(s.wallet.rights.length?btn('editCard:'+id,'编辑','','edit'):'')+
        s.wallet.rights.filter(k=>licenses.shortcut(k)&&licenses.eligible(k,c))
          .map(k=>btn((k==='ban'?'banKey':k)+':'+id,desk.rights[k],k==='delete'?'danger':'')).join('')
      show('许可证 #'+id,`<p>${c.label}　${esc(c.plan)}　${badge(...status(c))}</p>`+
        hint(`单价 ${price(c.price)}<br>售出时间 ${date(c.sold)}<br>激活时间 ${date(c.activated)}<br>到期时间 ${c.days?date(c.expires):'永久'}`)+
        '<div class="actions wrap">'+controls+'</div>'+(s.wallet.rights.includes('note')?form('card',input('action','','note','hidden')+input('id','',id,'hidden')+input('note','订单备注',c.note,'text','maxlength="100"'),'保存备注'):hint('订单备注　'+esc(c.note||'—'))))
      return
    }
    if(op==='prev')pageNo=Math.max(1,pageNo-1)
    if(op==='next')pageNo++
    render()
  }
  return {menu,visible,titles,header,content,reset,action}
})()
