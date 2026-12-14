import {fail,hash,num,str} from './security.mjs'

const dayMs=86400000,offset=28800000
const dayOf=t=>Math.floor((t+offset)/dayMs)
const midnight=day=>day*dayMs-offset
const empty=()=>({registered:0,activated:0,accounts:0,licenses:0,devices:0})

// One successful subject per Beijing day and issuer. Devices may appear in more
// than one region. The daily distinct count must not sum those region counts.
export function statistics({one,all,run,prepare},now,settings,required){
  run('INSERT OR IGNORE INTO usage_start(id,started) VALUES(1,?)',now())
  const since=one('SELECT started FROM usage_start').started
  const write=prepare(`INSERT INTO usage_daily(app,day,issuer,kind,subject,region)
    VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING`)
  const ownerOf=prepare(`SELECT (SELECT s.identity FROM agent_cards ac JOIN admin_security s
    ON s.admin=ac.agent WHERE ac.card=?) AS issuer,EXISTS(SELECT 1 FROM customers WHERE card=?) AS account`)
  const trialOwner=prepare('SELECT c.issuer FROM trial_claims r JOIN trial_codes c ON c.id=r.code WHERE r.id=? AND c.app=?')
  function trial(app,t,device,claim){
    const issuer=claim?trialOwner.get(claim,app).issuer:''
    write.run(app,dayOf(t),issuer,'trials',device,'')
  }
  function activity(app,t,card,device,region,op){
    const {issuer,account}=ownerOf.get(card.id,card.id)
    const subject=hash('usage:'+card.digest),day=dayOf(t)
    const mark=kind=>write.run(app,day,issuer??'',kind,subject,'')
    if(!card.activated)mark('activated')
    if(!device)return // manual activation has no client activity
    mark('licenses')
    if(account)mark('accounts')
    if(op==='register')mark('registered')
    write.run(app,day,issuer??'','devices',device,region)
  }

  function scope(app,user){
    const agent=user.role==='agent'
    const join=' FROM cards c JOIN plans p ON p.id=c.plan '+
      (agent?'JOIN agent_cards ac ON ac.card=c.id ':'')
    const where=' WHERE p.app=? AND c.deleted IS NULL'+(agent?' AND ac.agent=?':'')
    return {join,where,args:agent?[app.id,user.id]:[app.id]}
  }
  function live(app,user,t,before){
    const {join,where,args}=scope(app,user)
    const from=join+'JOIN instances i ON i.card=c.id LEFT JOIN customers u ON u.card=c.id'+where+
      ' AND NOT c.frozen AND NOT c.banned AND (c.expires IS NULL OR c.expires>?) AND i.seen>?'
    args.push(t,t-app.ttl*1000)
    const select='COUNT(DISTINCT i.device) AS devices,COUNT(*) AS instances'
    if(before===undefined)return one('SELECT COUNT(DISTINCT u.card) AS accounts,COUNT(DISTINCT i.card) AS licenses,'+select+from,...args)
    const cursor=before==null?'':' AND c.id<?'
    if(before!=null)args.push(num(before))
    const rows=all('SELECT c.id,p.name AS plan,c.expires,u.card IS NOT NULL AS account,MAX(i.seen) AS seen,'+
      select+from+cursor+' GROUP BY c.id ORDER BY c.id DESC LIMIT 26',...args)
    return {rows:rows.slice(0,25),next:rows.length>25?rows[24].id:null}
  }

  function query(b,user){
    const id=num(b.app),app=required(one('SELECT id,settings,ttl FROM apps WHERE id=?',id))
    const agent=user.role==='agent',t=now(),today=dayOf(t)
    const online=!agent||settings(app).online
    if(b.view==='online'){
      if(!online)fail('未开放在线统计',403,'ONLINE_DISABLED')
      return {now:t,...live(app,user,t,b.before??null)}
    }
    if(!['daily','regions'].includes(b.view))fail('无效的统计类型')
    const end=b.end==null?today:dayOf(num(b.end,0,t))
    const start=b.start==null?end-6:dayOf(num(b.start,0,t))
    if(start>end||end-start>=90)fail('请选择不超过 90 天的有效日期范围')
    const filter='app=?'+(agent?' AND issuer=?':'')+' AND day BETWEEN ? AND ?'
    const args=agent?[id,user.identity]:[id]
    const meta={now:t,since,start:midnight(start),end:midnight(end)}
    if(b.view==='regions'){
      args.push(start,end)
      const cursor=b.before==null?'':' AND (day,region)<(?,?)'
      if(b.before!=null)args.push(dayOf(num(b.before.day,0,t)),str(b.before.region,64,0))
      const rows=all(`SELECT day,region,COUNT(DISTINCT subject) AS devices FROM usage_daily
        WHERE kind='devices' AND ${filter}${cursor} GROUP BY day,region ORDER BY day DESC,region DESC LIMIT 26`,...args)
      for(const row of rows)row.day=midnight(row.day)
      const last=rows[24]
      return {...meta,rows:rows.slice(0,25),next:rows.length>25?{day:last.day,region:last.region}:null}
    }
    const trials=!agent||!!one('SELECT canTrialRecords FROM wallets WHERE id=?',user.id).canTrialRecords
    const upto=b.before==null?end:dayOf(num(b.before,0,t))-1
    if(upto<start||upto>end)fail('统计页已过期，请重新查询')
    const first=Math.max(start,upto-13)
    args.push(first,upto)
    const rows=[]
    for(let d=upto;d>=first;d--){
      const collected=d>=dayOf(since)
      rows.push({day:midnight(d),collected,...(collected?empty():{}),trials:collected&&trials?0:null})
    }
    const result=all(`SELECT day,kind,COUNT(DISTINCT subject) AS total FROM usage_daily
      WHERE ${filter}${trials?'':" AND kind<>'trials'"} GROUP BY day,kind`,...args)
    for(const r of result)rows[upto-r.day][r.kind]=r.total
    const {join,where,args:ids}=scope(app,user)
    const inventory=one('SELECT COUNT(*) AS licenses,COUNT(u.card) AS accounts'+join+
      'LEFT JOIN customers u ON u.card=c.id'+where,...ids)
    inventory.devices=one('SELECT COUNT(DISTINCT b.device) AS total'+join+'JOIN bindings b ON b.card=c.id'+where,...ids).total
    return {...meta,inventory,online:online?live(app,user,t):null,trials,rows,next:first>start?midnight(first):null}
  }
  return {activity,trial,query,live}
}
