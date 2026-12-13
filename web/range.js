'use strict'
// Keep draft values inside the popup. Only confirmed timestamps enter the form.
const dateRange=(()=>{
  const ends=['开始','结束'],defaults=['00:00:00','23:59:59']
  const pad=n=>String(n).padStart(2,'0')
  const iso=t=>new Date(t).toISOString().slice(0,10)
  const validDay=d=>/^[1-9]\d{3}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&iso(d)===d
  const validTime=t=>/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(t)
  const monthOf=d=>Number(d.slice(0,4))*12+Number(d.slice(5,7))-1
  function includes(t,start,end){
    if(!start&&!end)return true
    if(!t)return false
    const stamp=date(t)
    return (!start||stamp>=start)&&(!end||stamp.slice(0,end.length)<=end)
  }
  function display(key,pair){
    const [start,end]=pair
    const calendar=icon('range-calendar')
    const value=(v,empty)=>`<span class="${v?'':'placeholder'}">${esc(v||empty)}</span>`
    if(pair.length===1)return value(start.replace('T',' '),'选择日期时间')+calendar
    if(key==='log'){
      if(!start&&!end)return value('','全部日期')+calendar
      const day=start.slice(0,10)
      if(start===day+' 00:00:00'&&end===day+' 23:59:59')return value(day)+calendar
      return `<span>${esc(start||'不限')}<br>${esc(end||'不限')}</span>`+calendar
    }
    return value(start,'开始日期时间')+icon('arrow')+value(end,'结束日期时间')+calendar
  }
  function picker(key,label,pair,local=false){
    const names=pair.length===1?[key]:[key+'Start',key+'End']
    return `<div class="date-range">
      <button type="button" class="range-trigger" data-range="${key}" ${local?'data-local':''} aria-label="${label}" aria-haspopup="dialog" aria-expanded="false" title="${label}（${local?'本地时间':'北京时间'}）">${display(key,pair)}</button>
      ${names.map((name,i)=>`<input type="hidden" name="${name}" value="${esc(pair[i])}">`).join('')}
    </div>`
  }
  const control=(key,label,start='',end='')=>picker(key,label+'范围',[start,end])
  const expiry=(label,value='',local=false)=>`<div class="expiry-field">${label}${picker('expires','到期时间',[value],local)}</div>`
  const fields=el=>Array.from(el.parentElement.querySelectorAll('input'))
  const values=el=>fields(el).map(input=>input.value)
  let active
  function close(focus=false){
    if(!active)return
    const {popup,trigger,events}=active
    active=null
    events.abort()
    popup.remove()
    trigger.setAttribute('aria-expanded','false')
    if(focus)trigger.focus({preventScroll:true})
  }
  function monthGrid(index,today){
    const y=Math.floor(index/12),m=index%12
    const first=Date.UTC(y,m,1)
    const monday=first-((new Date(first).getUTCDay()+6)%7)*86400000
    const nav=(n,label,symbol)=>`<button type="button" data-months="${n}" aria-label="${label}">${icon(symbol)}</button>`
    const cells=Array.from({length:42},(_,i)=>{
      const d=iso(monday+i*86400000)
      const outside=Number(d.slice(5,7))!==m+1
      return `<button type="button" data-day="${d}" aria-label="${d}" class="${outside?'adjacent':''}" ${d===today?'aria-current="date"':''}>${Number(d.slice(-2))}</button>`
    })
    return `<div class="range-month"><div class="range-nav">${nav(-12,'上一年','arrow')}${nav(-1,'上个月','prev')}
      <strong>${y}年 ${m+1}月</strong>${nav(1,'下个月','next')}${nav(12,'下一年','arrow')}</div>
      <div class="weekdays">${[...'一二三四五六日'].map(day=>`<span>${day}</span>`).join('')}</div>
      <div class="range-days">${cells.join('')}</div></div>`
  }
  function open(trigger){
    const key=trigger.dataset.range
    const pair=values(trigger)
    const single=pair.length===1
    const labels=single?['']:ends
    const popup=document.createElement('div')
    const events=new AbortController()
    const signal=events.signal
    active={trigger,popup,events}
    trigger.setAttribute('aria-expanded','true')
    popup.className=single?'range-popup single':'range-popup'
    popup.role='dialog'
    popup.tabIndex=-1
    popup.setAttribute('aria-label',trigger.title)
    popup.innerHTML=`<div class="range-inputs">${labels.map(label=>`
      <input placeholder="选择日期" aria-label="${label}日期" maxlength="10" autocomplete="off" title="YYYY-MM-DD">
      <input placeholder="选择时间" aria-label="${label}时间" maxlength="8" autocomplete="off" title="HH:mm:ss">`).join('')}</div>
      <div class="range-body"><div class="range-months"></div><div class="range-clock" hidden></div></div>
      <div class="range-foot"><span role="alert"></span><button type="button" data-clear>清除</button>${key==='log'?'<button type="button" data-today>今天</button>':''}<button type="button" class="primary" data-confirm>确认</button></div>`
    const months=popup.querySelector('.range-months'),clock=popup.querySelector('.range-clock'),error=popup.querySelector('[role=alert]')
    const inputs=Array.from(popup.querySelectorAll('input'))
    const days=labels.map((_,i)=>inputs[2*i]),times=labels.map((_,i)=>inputs[2*i+1])
    const today=trigger.hasAttribute('data-local')?iso(Date.now()-new Date().getTimezoneOffset()*60000):date(Date.now()).slice(0,10)
    pair.forEach((v,i)=>{days[i].value=v.slice(0,10);times[i].value=v.slice(11)})
    let cursor=monthOf(days[0].value||days[1]?.value||today)
    let side=!single&&days[0].value&&!days[1].value?1:0
    function mark(hover){
      const start=days[0].value,end=days[1]?.value||(side?hover:'')
      for(const cell of months.querySelectorAll('[data-day]')){
        const d=cell.dataset.day
        cell.classList.toggle('selected',d===start||d===end)
        cell.classList.toggle('between',!!start&&!!end&&((start<d&&d<end)||(end<d&&d<start)))
      }
    }
    function draw(){
      cursor=Math.max(12000,Math.min(9999*12+(single?11:10),cursor))
      months.innerHTML=monthGrid(cursor,today)+(single?'':monthGrid(cursor+1,today))
      mark()
    }
    function position(){
      if(!trigger.isConnected)return close()
      const r=trigger.getBoundingClientRect()
      if(r.bottom<=0||r.top>=innerHeight)return close()
      const w=popup.offsetWidth,h=popup.offsetHeight
      const top=r.bottom+3+h>innerHeight-6&&r.top>innerHeight-r.bottom?r.top-h-3:r.bottom+3
      popup.style.left=Math.max(6,Math.min(r.left,innerWidth-w-6))+'px'
      popup.style.top=Math.max(6,Math.min(top,innerHeight-h-6))+'px'
    }
    function showClock(i){
      const t=times[i].value
      const parts=(validTime(t)?t:defaults[i]).split(':')
      clock.dataset.side=i
      clock.hidden=false
      clock.innerHTML=['时','分','秒'].map((unit,k)=>`<div>${Array.from({length:k?60:24},(_,n)=>
        `<button type="button" data-unit="${k}" aria-label="${n}${unit}" aria-pressed="${pad(n)===(parts[k]||'00')}">${pad(n)}</button>`).join('')}</div>`).join('')
      for(const b of clock.querySelectorAll('[aria-pressed=true]'))b.parentElement.scrollTop=b.offsetTop-60
    }
    function commit(pair){
      fields(trigger).forEach((el,i)=>el.value=pair[i])
      trigger.innerHTML=display(key,pair)
      close(true)
      trigger.dispatchEvent(new Event('change',{bubbles:true}))
    }
    function confirm(){
      const pair=[]
      for(let i=0;i<days.length;i++){
        const d=days[i].value,t=times[i].value||defaults[i]
        if(!d&&!times[i].value){pair.push('');continue}
        if(!validDay(d))return error.textContent=`请填写有效的${labels[i]}日期`
        if(!validTime(t))return error.textContent='时间格式为 HH:mm:ss'
        pair.push(d+(single?'T':' ')+t+(t.length===5?':00':''))
      }
      if(key==='log'&&pair[0]&&!pair[1])pair[1]=pair[0].slice(0,10)+' 23:59:59'
      if(pair[1]&&pair[0]>pair[1])return error.textContent='开始时间不能晚于结束时间'
      commit(pair)
    }
    function edit(input){
      if(times.includes(input)){
        if(!single&&days[0].value&&!days[1].value)side=1
        return showClock(times.indexOf(input))
      }
      side=days.indexOf(input)
      clock.hidden=true
      if(validDay(input.value)){cursor=monthOf(input.value);draw()}
    }
    popup.onfocusin=e=>{if(inputs.includes(e.target))edit(e.target)}
    popup.oninput=e=>{error.textContent='';edit(e.target);mark()}
    months.onmouseover=e=>{if(side&&e.target.dataset.day)mark(e.target.dataset.day)}
    months.onmouseleave=()=>mark()
    popup.onclick=e=>{
      const el=e.target.closest('button')
      if(!el){
        if(!times.includes(e.target))clock.hidden=true
        else if(clock.hidden)edit(e.target)
        return
      }
      const {months:delta,day,unit,clear,confirm:ok}=el.dataset
      error.textContent=''
      if(unit!=null){
        const i=Number(clock.dataset.side)
        const t=times[i].value
        const parts=(validTime(t)?t:defaults[i]).split(':')
        parts[unit]=el.textContent
        times[i].value=parts.join(':')
        el.parentElement.querySelector('[aria-pressed=true]').setAttribute('aria-pressed','false')
        el.setAttribute('aria-pressed','true')
        if(unit==='2')clock.hidden=true
        return
      }
      clock.hidden=true
      if(clear!=null)return commit(labels.map(()=>''))
      if(el.hasAttribute('data-today'))return commit([today+' 00:00:00',today+' 23:59:59'])
      if(ok!=null)return confirm()
      if(delta){cursor+=Number(delta);draw();return}
      if(!day)return
      if(!single&&!side&&days[1].value&&days[0].value){
        days[1].value=times[1].value=''
      }
      days[side].value=day
      if(!times[side].value)times[side].value=defaults[side]
      if(single){mark();return}
      if(days[1].value&&days[0].value>days[1].value){
        [days[0].value,days[1].value]=[days[1].value,days[0].value]
      }
      side=1-side
      mark()
    }
    // A modal dialog makes everything outside it inert.
    const host=trigger.closest('dialog')||document.body
    host.append(popup)
    draw()
    position()
    popup.focus({preventScroll:true})
    window.addEventListener('resize',position,{signal})
    window.addEventListener('scroll',e=>{
      if(e.target===document||e.target.contains(trigger))position()
    },{signal,capture:true})
    const dismiss=e=>{
      if(!popup.contains(e.target)&&!trigger.contains(e.target))close()
    }
    document.addEventListener('pointerdown',dismiss,{signal})
    document.addEventListener('focusin',dismiss,{signal})
    document.addEventListener('keydown',e=>{
      if(e.key==='Escape'){e.preventDefault();close(true)}
      if(e.key==='Enter'&&inputs.includes(e.target)){e.preventDefault();confirm()}
    },{signal})
  }
  document.addEventListener('click',e=>{
    const trigger=e.target.closest('[data-range]')
    if(!trigger)return
    const same=active?.trigger===trigger
    close()
    if(!same)open(trigger)
  })
  return {control,expiry,values,includes,close}
})()
