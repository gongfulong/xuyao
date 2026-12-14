import {accounts} from './lib/accounts.mjs'
import {randomBytes,randomInt} from 'node:crypto'
import {geolocation,normalizeIP,regionCode} from './lib/geo.mjs'
import {mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {equal,random,hash,passwordHash,fail,str,num,password,version} from './lib/security.mjs'
import {storage} from './lib/storage.mjs'
import {protocol as createProtocol} from './lib/protocol.mjs'
import {httpServer,sessionId} from './lib/http.mjs'
import {trialService} from './lib/trials.mjs'
import {downloadPages} from './lib/downloads.mjs'
import {statistics} from './lib/statistics.mjs'
import {licensing} from './lib/licensing.mjs'
import {backups} from './lib/backup.mjs'
import {createAudit} from './lib/audit.mjs'
import {factors} from './lib/mfa.mjs'

const day=86400000
const cardJoin=' FROM cards c JOIN plans p ON c.plan=p.id '
const deviceKey = (app,id) => hash(app.code+'|'+str(id,256))
const required = row => row || fail('未找到对应记录',404,'MISSING')

export function createDesk(path=':memory:', now=Date.now, {remoteDir,geoFile,deferJobs=false}={}) {

  const origin=process.env.PUBLIC_ORIGIN,proxy=normalizeIP(process.env.TRUSTED_PROXY)
  if(origin||process.env.TRUSTED_PROXY||process.env.NODE_ENV==='production'){
    if(!origin||!origin.startsWith('https://')||new URL(origin).origin!==origin||!proxy)
      throw Error('正式部署需配置 PUBLIC_ORIGIN（HTTPS，不含末尾斜杠）和 TRUSTED_PROXY（代理 IP）')
  }
  const geo=geolocation(geoFile,Boolean(proxy)&&process.env.TRUST_LOCAL_REGION==='1')
  const store=storage(path)
  const {one,all,run,transaction,seal,unseal}=store
  let protocol
  try {protocol=createProtocol({path,one,run,transaction,now})}
  catch(e){store.close();throw e}
  const log=(app,who,event)=>run('INSERT INTO logs(app,time,actor,event) VALUES(?,?,?,?)',app,now(),who,event)
  const initialized=()=>!!one('SELECT 1 FROM admins')
  const trail=createAudit(store,protocol.keys.audit,now)
  const backup=backups({path,store,now,log,initialized,remoteDir,trail,deferJobs})
  let setupKey=initialized()?null:randomBytes(12).toString('hex')
  const sessions=new Map(), buckets=new Map()
  const mfa=factors({store,audit:trail,key:protocol.keys.factor,now,sessions,limit})
  const cleanup=setInterval(()=>{
    try{protocol.prune()}catch(e){console.error('Replay cleanup failed',e.code)}
    for(const map of [sessions,buckets]) for(const [k,v] of map) if(v.until<=now()) map.delete(k)
  },60000).unref()
  function limit(key,max) {
    let b=buckets.get(key)
    if(!b&&buckets.size>=50000)fail('请稍后重试',429,'BUSY')
    if(!b||b.until<=now()) buckets.set(key,b={count:0,until:now()+60000})
    if(++b.count>max) fail('请求过于频繁，请稍后再试',429,'RATE_LIMIT')
  }
  const defaults={noAccounts:1,noRegister:1,noKeys:0,strict:0,swap:0,cooldown:24,maxSwaps:0,penalty:0,trial:0,trialMinutes:15,trialGap:24,
    rate:60,geo:'off',quota:500,online:1,expireVersion:0}
  const settings=app=>({...defaults,...JSON.parse(app.settings)})
  const downloads=downloadPages(store,now,required)
  const stats=statistics(store,now,settings,required)
  const {profile,allowedRights,adminFlags,configure,agentPlan,bill,balanceAction,suspendAdmin,
    accessFor,offersFor,editPermissions,addAdmin,setAccess}=accounts({one,all,run,log,now,sessions,required})
  function savePlan(app,b,audit){
    const id=app.id, name=str(b.name,30)
    const prefix=str(b.prefix??'',8,0),format=b.format??'hex',swap=b.swap??'default'
    if(!/^[A-Za-z0-9]*$/.test(prefix)||!['hex','mixed','upper','digit'].includes(format))fail('前缀或格式无效')
    if(!['default','manual','auto'].includes(swap))fail('换机策略无效')
    const days=b.days
    if(!Number.isFinite(days)||days<0||days>36501||days>0&&Math.round(days*86400)===0||!Number.isFinite(b.price)||b.price<0||b.price>100000000)fail('价格或有效期无效')
    const points=num(b.points??0,0),login=num(b.loginCost??0,0,points),interval=num(b.interval??0,0)
    if(points&&!login&&!interval)fail('开启点数模式后，请填写登录扣点或扣点间隔')
    if(b.id){
      const old=required(one('SELECT * FROM plans WHERE app=? AND id=? AND archived=0',id,num(b.id)))
      // Version terms so already issued cards retain the price and rules on their issue date.
      run('UPDATE plans SET name=?,archived=1 WHERE id=?',old.name+' · 历史 #'+old.id,old.id)
    }
    const newId=run(`INSERT INTO plans(app,name,days,devices,price,prefix,format,memo,points,loginCost,interval,instances,swap)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,id,name,Math.round(days*86400)/86400,num(b.devices,1,100),
      Math.round(b.price*1e6)/1e6,prefix,format,str(b.memo||'',200,0),points,login,interval,num(b.instances??1,1,100),swap).lastInsertRowid
    if(b.id)for(const w of all("SELECT id,selection FROM wallets WHERE selection!='all'")){
      const sel=JSON.parse(w.selection)
      for(const g of sel)if(g.id===b.id)g.id=newId
      run('UPDATE wallets SET selection=? WHERE id=?',JSON.stringify(sel),w.id)
    }
    audit((b.id?'更新':'创建')+'许可证类型 '+name)
    return {plan:newId}
  }
  function policy(app,b,invalidate,audit){
    const cfg=settings(app)
    for(const [k,min,max] of [['noAccounts',0,1],['noRegister',0,1],['noKeys',0,1],['strict',0,1],['swap',0,1],['cooldown',0,8760],['maxSwaps',0,10000],
      ['penalty',0,525600],['trial',0,2],['trialMinutes',1,525600],['trialGap',0,87600],['rate',1,600],['quota',1,500],['online',0,1],['expireVersion',0,315360000]]){
      if(k in b)cfg[k]=num(b[k],min,max)
    }
    if('geo' in b){
      if(!['off','block','allow'].includes(b.geo))fail('地域配置无效')
      cfg.geo=b.geo
    }
    const ttl=num(b.ttl??app.ttl,60,3600)
    const enabled=num(b.enabled??app.enabled,0,1)
    run('UPDATE apps SET settings=?,name=?,enabled=?,ttl=? WHERE id=?',JSON.stringify(cfg),str(b.name??app.name,36),enabled,ttl,app.id)
    if(!enabled||ttl!==app.ttl||cfg.noKeys!==settings(app).noKeys||cfg.noAccounts!==settings(app).noAccounts)invalidate()
    audit('更新授权策略')
    return {}
  }
  function service(op,app,b,audit){
    const id=app.id
    switch(op){
      case 'retire':{
        const p=required(one('SELECT * FROM plans WHERE id=? AND app=? AND archived=0',num(b.id),id))
        run('UPDATE plans SET name=?,archived=1 WHERE id=?',p.name+' · 历史 #'+p.id,p.id)
        audit('下架卡种 '+p.name);break
      }
      case 'versionSave':{
        version(b.number)
        const number=normalize(b.number)
        if(b.id){
          const previous=required(one('SELECT * FROM versions WHERE id=? AND app=?',num(b.id),id))
          if(previous.number!==number){
            if(one('SELECT id FROM versions WHERE app=? AND number=?',id,number))fail('版本号已存在')
            run('DELETE FROM versions WHERE id=? AND app=?',b.id,id)
          }
        }
        run(`INSERT INTO versions(app,number,enabled,notice,expires) VALUES(?,?,?,?,?)
          ON CONFLICT(app,number) DO UPDATE SET enabled=excluded.enabled,notice=excluded.notice,expires=excluded.expires`,
          id,number,num(b.enabled,0,1),str(b.notice||'',500,0),b.expires?num(b.expires,1,8640000000000000):null)
        audit('保存客户端版本 '+number);break
      }
      case 'versionRemove':run('DELETE FROM versions WHERE id=? AND app=?',num(b.id),id);audit('删除版本 #'+b.id);break
      case 'rule':{
        if(!['ip','region'].includes(b.kind))fail('无效规则')
        const raw=str(b.value,64),ip=b.kind==='ip'
        const value=ip?normalizeIP(raw):regionCode(raw)
        if(!value)fail(ip?'请输入完整的 IPv4 或 IPv6 地址':'请输入有效的地区代码')
        if(ip&&one("SELECT 1 FROM rules WHERE app=? AND kind='ip' AND ipKey=?",id,value))fail('该 IP 规则已存在',409)
        run('INSERT INTO rules(app,kind,value,ipKey,note,created,expires) VALUES(?,?,?,?,?,?,?)',
          id,b.kind,value,ip?value:null,str(b.note||'',100,0),now(),b.expires?num(b.expires,1,8640000000000000):null)
        audit('新增拦截规则 '+value);break
      }
      case 'unrule':run('DELETE FROM rules WHERE id=? AND app=?',num(b.id),id);audit('移除规则 #'+b.id);break
      case 'restoreBatch':{
        const batch=num(b.id)
        const n=run('UPDATE cards SET deleted=NULL,batch=NULL WHERE batch=? AND plan IN(SELECT id FROM plans WHERE app=?)',batch,id).changes
        audit('恢复批次 #'+batch+' × '+n);break
      }
      case 'discard':{
        const list=all('SELECT c.id FROM cards c JOIN plans p ON p.id=c.plan WHERE c.deleted IS NOT NULL AND p.app=? AND c.sold IS NULL',id)
        if(b.confirm!==list.length)fail('回收站已变化，请刷新')
        for(const c of list){
          run('DELETE FROM bindings WHERE card=?',c.id)
          run('DELETE FROM cards WHERE id=?',c.id)
        }
        audit('清理未售出回收记录 × '+list.length);break
      }
      case 'unpublish':downloads.remove(id,num(b.id),audit,b.pack);break
      case 'logQuery':{
        if(b.day!=null)return {logs:all("SELECT * FROM logs WHERE (app=? OR app IS NULL) AND date(time/1000,'unixepoch','+8 hours')=? ORDER BY id DESC LIMIT 2000",id,str(b.day,10))}
        const start=num(b.start??0,-8640000000000000,8640000000000000)
        const end=num(b.end??8640000000000000,-8640000000000000,8640000000000000)
        if(start>end)fail('开始时间不能晚于结束时间')
        return {logs:all('SELECT * FROM logs WHERE (app=? OR app IS NULL) AND time BETWEEN ? AND ? ORDER BY id DESC LIMIT 2000',id,start,end)}
      }
      default:fail('未知操作',404)
    }
    return {}
  }
  function normalize(v){return v.split('.').map(Number).concat(v.split('.').length===3?[0]:[]).join('.')}
  function rawKey(key){
    const raw=str(key,80).replaceAll('-','')
    return /^[a-fA-F0-9]{32}$/.test(raw)?raw.toUpperCase():raw
  }
  function inspectImport(b){
    const rows=b.rows??str(b.keys,30000).split(/\s+/).map(key=>({key}))
    if(!Array.isArray(rows)||!rows.length||rows.length>500)fail('每次可导入 1 至 500 条许可证')
    const seen=new Set()
    return rows.map(row=>{
      const key=typeof row?.key==='string'?row.key.trim():''
      const expires=row?.expires
      let error=''
      if(!/^[a-zA-Z0-9][a-zA-Z0-9-]{15,79}$/.test(key)||!/^[a-zA-Z0-9]{16,64}$/.test(key.replaceAll('-','')))error='需 16 至 64 位字母或数字，可用短横线分组'
      else if(b.rows!==undefined&&(!Number.isSafeInteger(expires)||expires<=now()||expires>253402271999000))error='请填写有效的未来到期时间'
      else {
        const digest=hash(rawKey(key))
        if(seen.has(digest))error='本批内重复'
        else if(one('SELECT id FROM cards WHERE digest=?',digest))error='已存在或在回收站中'
        seen.add(digest)
      }
      return {key,expires,error}
    })
  }
  function generate(p){
    if(p.format==='hex'&&!p.prefix)return random().slice(0,32).toUpperCase()
    const chars=({hex:'0123456789ABCDEF',mixed:'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',upper:'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',digit:'0123456789'})[p.format]
    return p.prefix+Array.from({length:p.format==='digit'?40:32},()=>chars[randomInt(chars.length)]).join('')
  }
  function agentSnapshot(b,user) {
    const apps=all(`SELECT id,name,enabled FROM apps
      WHERE ?=0 OR id IN (SELECT app FROM admin_apps WHERE admin=?) ORDER BY id`,
      Number(user.restricted),user.id)
    const app=apps.find(a=>a.id===b.app)??apps[0]
    const w=profile(user.id)
    const info={apps,user,app:app?.id,now:now(),plans:[],cards:[],wallet:{balance:w.balance,spent:w.spent,rights:JSON.parse(w.rights)},ledger:all('SELECT * FROM ledger WHERE agent=? ORDER BY id DESC LIMIT 100',user.id)}
    for(const k of adminFlags)info.wallet[k]=w[k]
    if(w.canAddAdmin){
      info.wallet.rate=w.rate
      info.catalog=offersFor(w,apps.map(a=>a.id))
    }
    const grants=w.canAddAdmin?',w.rights,w.'+adminFlags.join(',w.'):''
    info.admins=w.canAddAdmin||w.canBanAdmin?all(`SELECT a.id,a.name,w.note,w.disabled,w.disabledBy=1 AS ownerBan${grants}
      FROM wallets w JOIN admins a ON a.id=w.id WHERE w.parentId=? AND w.id<>? ORDER BY a.id`,user.id,user.id):[]
    if(!app)return info
    const config=one('SELECT settings,ttl FROM apps WHERE id=?',app.id)
    const policy=settings(config)
    info.quota=policy.quota
    if(policy.online){
      const live=stats.live({id:app.id,ttl:config.ttl},user,info.now)
      info.online=live.instances
      info.onlineLicenses=live.licenses
      info.onlineDevices=live.devices
    }
    info.plans=all('SELECT id,name,days,devices,price,points FROM plans WHERE app=? AND archived=0 ORDER BY id',app.id)
      .map(p=>agentPlan(w,p)).filter(Boolean)
    const bindingFlag=info.wallet.rights.includes('unbind')?'EXISTS(SELECT 1 FROM bindings b WHERE b.card=c.id) AS bound,':''
    info.cards=all(`SELECT c.id,c.label,c.note,c.created,c.activated,c.expires,c.frozen,c.banned,c.remaining,c.sold,${bindingFlag}
      p.name AS plan,p.price,COALESCE(c.durationSeconds/86400.0,p.days) AS days `+cardJoin+`JOIN agent_cards ac ON ac.card=c.id
      WHERE p.app=? AND ac.agent=? AND c.deleted IS NULL ORDER BY c.id DESC`,app.id,user.id)
    return info
  }
  function snapshot(b,user) {
    if(user.role==='agent')return agentSnapshot(b,user)
    const apps=all('SELECT * FROM apps ORDER BY id')
    const app=apps.find(a=>a.id===b.app)??apps[0]
    const admins=all(`SELECT w.*,a.name,p.name AS parentName FROM admins a JOIN wallets w ON w.id=a.id
      JOIN admins p ON p.id=w.parentId WHERE a.id<>? ORDER BY a.id`,user.id).map(u=>({...u,allowed:accessFor(u.id)}))
    const info={apps,user,app:app?.id,now:now(),admins,signingPin:protocol.pin,backupAlert:backup.alert(),
      catalog:all('SELECT id,name,app,price FROM plans WHERE archived=0'),ledger:all('SELECT * FROM ledger ORDER BY id DESC LIMIT 500'),
      vouchers:all('SELECT id,label,amount,note,created,redeemed,who,revoked FROM vouchers ORDER BY id DESC')}
    if(!app) return info
    const id=app.id
    const cards=all(`SELECT c.id,c.label,c.note,c.created,c.activated,c.expires,c.frozen,c.banned,c.remaining,c.batch,c.deleted,c.sold,
      p.name AS plan,p.devices,p.price,COALESCE(c.durationSeconds/86400.0,p.days) AS days,p.instances,m.issuer,m.last_login AS lastLogin `+cardJoin+
      'LEFT JOIN card_activity m ON m.card=c.id WHERE p.app=? ORDER BY c.id DESC',id)
    const bindings=all(`SELECT b.card,b.device,b.seen,
      CASE WHEN c.expires IS NULL OR c.expires>? THEN (SELECT COUNT(*) FROM instances i WHERE i.card=c.id AND i.device=b.device AND i.seen>?) ELSE 0 END AS online
      FROM bindings b JOIN cards c ON b.card=c.id JOIN plans p ON p.id=c.plan WHERE p.app=?`,now(),now()-app.ttl*1000,id)
    return {...info,cards,bindings,plans:all('SELECT * FROM plans WHERE app=? AND archived=0',id),settings:settings(app),
      versions:all('SELECT * FROM versions WHERE app=? ORDER BY id DESC',id),
      batches:all('SELECT * FROM removal WHERE app=? ORDER BY id DESC',id),
      downloadPage:downloads.state(id),
      deliveries:all('SELECT id,title,token,created,files,length(payload) AS size FROM deliveries WHERE app=? ORDER BY id DESC',id),
      geoStatus:geo.status,rules:all('SELECT id,app,kind,value,note,created,expires FROM rules WHERE app=? ORDER BY id DESC',id),
      logDays:all("SELECT DISTINCT date(time/1000,'unixepoch','+8 hours') day FROM logs WHERE app=? OR app IS NULL ORDER BY day DESC",id),
      blocked:all('SELECT * FROM blocked WHERE app=?',id),
      logs:all('SELECT * FROM logs WHERE app=? OR (app IS NULL AND ?=1) ORDER BY id DESC LIMIT 200',id,user.id)}
  }
  // Manual activation starts the same validity period as the first client login.
  // It does not create a binding, a session or a login charge.
  function activateCard(c,t){
    const seconds=c.durationSeconds??Math.round(c.days*86400)
    const expires=c.expires??(seconds?t+seconds*1000:null)
    if(expires>253402271999000)fail('有效期超出范围')
    run('UPDATE cards SET activated=?,expires=? WHERE id=?',t,expires,c.id)
    return expires
  }
  function editTime(c,b,change){
    const t=now(),base=c.durationSeconds??Math.round(c.days*86400)
    if(!base&&!c.expires)fail('永久许可证不支持调整时长')
    if(b.action==='setTime'&&b.expires!=null){
      if(!c.expires)fail('未开始计时的许可证请设置有效时长')
      const expires=num(b.expires,t+1,253402271999000)
      change('expires=?,durationSeconds=?',expires,Math.ceil((expires-t)/1000))
      return '修改到期时间为 '+new Date(expires+28800000).toISOString().slice(0,19).replace('T',' ')
    }
    const seconds=b.seconds===undefined?num(b.days,1,36500)*86400:num(b.seconds,1,36500*86400)
    let duration=seconds,expires=c.expires?t+seconds*1000:null
    if(b.action==='extend'){
      duration=base+seconds
      if(c.expires)expires=Math.max(t,c.expires)+seconds*1000
    }else if(b.action==='shorten'){
      duration=base-seconds
      if(c.expires)expires=c.expires-seconds*1000
      if(duration<=0||c.expires&&expires<=t)fail('扣时后至少要保留有效时长')
    }
    if(expires>253402271999000||duration>253402271999)fail('有效期超出范围')
    change('expires=?,durationSeconds=?',expires,duration)
    return ({extend:'加时',shorten:'扣时',setTime:'修改时长为'})[b.action]+' '+seconds+' 秒'
  }
  function admin(op,b,user,batch=null) {
    if(op==='state'){
      const {identity,...publicUser}=user
      return snapshot(b,publicUser)
    }
    const agent=user.role==='agent'
    if(agent&&op==='access')return editPermissions(user,b)
    if(op==='suspend')return suspendAdmin(b,user)
    if(['credit','vouchers','revoke','redeem'].includes(op))return balanceAction(op,b,user)
    if(user.restricted && (op==='createApp'||!user.allowed.includes(b.app)))
      fail('此账号没有该软件的销售权限',403,'APP_FORBIDDEN')
    if(op==='usageQuery')return stats.query(b,user)
    if(op.startsWith('trial'))return trials.admin(op,b,user)
    if(agent){
      if(op==='card'||op==='batch'){
        const granted=allowedRights.includes(b.action)&&JSON.parse(profile(user.id).rights).includes(b.action)
        const sale=op==='card'&&['sell','unsell'].includes(b.action)
        if(!granted&&!sale)fail('未获授权执行此操作',403,'OWNER_ONLY')
        // A batch re-enters this check for each card in the same transaction.
        if(op==='card'&&!one(`SELECT 1 FROM agent_cards ac JOIN cards c ON c.id=ac.card
          JOIN plans p ON p.id=c.plan WHERE ac.agent=? AND ac.card=? AND p.app=? AND c.deleted IS NULL`,
          user.id,num(b.id),num(b.app)))fail('无权操作这张卡密',403,'CARD_FORBIDDEN')
      }else if(op!=='issue'&&op!=='lookup')fail('此功能仅限超级管理员',403,'OWNER_ONLY')
    }
    if(op==='access'){
      if(user.id!==1)fail('只有超级管理员可设置软件权限',403)
      const target=required(one('SELECT id,name FROM admins WHERE id=?',num(b.id,2)))
      setAccess(target.id,b.allowed)
      configure(target.id,b)
      log(null,user.name,'更新管理员权限 · '+target.name)
      return {}
    }
    if(op==='createApp') {
      const name=str(b.name,36)
      const code=randomBytes(10).toString('hex')
      const id=run('INSERT INTO apps(name,code) VALUES(?,?)',name,code).lastInsertRowid
      log(id,user.name,'创建软件 '+name)
      return {app:id}
    }
    const app=required(one('SELECT * FROM apps WHERE id=?',num(b.app)))
    const id=app.id
    const audit=text=>log(id,user.name,text)
    const invalidate=()=>{
      run('UPDATE bindings SET token=NULL WHERE card IN (SELECT c.id'+cardJoin+'WHERE p.app=?)',id)
      run('DELETE FROM instances WHERE card IN (SELECT c.id'+cardJoin+'WHERE p.app=?)',id)
    }
    switch(op) {
      case 'pageSave':case 'pagePreview':case 'pagePublish':case 'pageWithdraw':
        return downloads.manage(op,id,b,audit)
      case 'policy':return policy(app,b,invalidate,audit)
      case 'publish': {
        if(version(b.minimum)>version(b.version)) fail('最低版本不能高于最新版本')
        const url=str(b.url,1024)
        if(!URL.canParse(url)||new URL(url).protocol!=='https:') fail('请填写 HTTPS 下载地址')
        run('UPDATE apps SET version=?,minimum=?,url=?,notice=? WHERE id=?',b.version,b.minimum,url,str(b.notice,500,0),id)
        invalidate()
        audit('发布版本 '+b.version)
        break
      }
      case 'plan':return savePlan(app,b,audit)
      case 'exportKeys':{
        if(!Array.isArray(b.ids)||!b.ids.length||b.ids.length>500)fail('一次最多导出 500 条许可证')
        const keys=Array.from(new Set(b.ids),card=>{
          const row=required(one('SELECT c.id,c.digest,c.sealed'+cardJoin+'WHERE p.app=? AND c.id=? AND c.deleted IS NULL',id,num(card)))
          return {id:row.id,key:row.sealed?unseal(row):null}
        })
        audit('导出预览 · '+keys.filter(k=>k.key).length+' 条完整许可证')
        return {keys}
      }
      case 'checkImport':{
        required(one('SELECT id FROM plans WHERE app=? AND id=? AND archived=0',id,num(b.plan)))
        return {errors:inspectImport(b).map(row=>row.error)}
      }
      case 'importKeys':
      case 'issue': {
        if(agent&&!app.enabled)fail('该软件已暂停发卡，请联系超级管理员',403,'DISABLED')
        const plan=required(one('SELECT * FROM plans WHERE app=? AND id=? AND archived=0',id,num(b.plan)))
        const imports=op==='importKeys'?inspectImport(b):null
        const invalid=imports?.findIndex(row=>row.error)
        if(invalid>=0)fail('第 '+(invalid+1)+' 条'+imports[invalid].error)
        const keys=[], count=num(imports?imports.length:b.count,1,agent?settings(app).quota:500)
        if(agent)bill(user,plan,count,b)
        for(let i=0;i<count;i++){
          const raw=imports?rawKey(imports[i].key):rawKey(generate(plan))
          if(!/^[a-zA-Z0-9]{16,64}$/.test(raw))fail('卡密应为 16 至 64 位字母或数字')
          const key=imports?imports[i].key:plan.format==='hex'&&!plan.prefix?raw.match(/.{4}/g).join('-'):raw
          const label=raw.slice(0,4)+'…'+raw.slice(-6)
          const digest=hash(raw),created=now(),expires=imports?.[i].expires??null
          const card=run('INSERT INTO cards(plan,digest,label,note,created,remaining,expires,durationSeconds,sealed) VALUES(?,?,?,?,?,?,?,?,?)',
            plan.id,digest,label,str(b.note??'',100,0),created,plan.points||null,expires,
            expires?Math.max(1,Math.ceil((expires-created)/1000)):null,seal(key,digest)).lastInsertRowid
          run('INSERT INTO card_activity(card,issuer) VALUES(?,?)',card,user.name)
          if(agent)run('INSERT INTO agent_cards(card,agent) VALUES(?,?)',card,user.id)
          keys.push({id:card,key})
        }
        audit((imports?'导入 ':'生成 ')+count+' 张'+plan.name+' #'+keys[0].id+' 至 #'+keys.at(-1).id)
        return imports?{count}:{keys}
      }
      case 'block': {
        const device=b.digest?str(b.digest,64,64):deviceKey(app,b.device)
        if(!/^[0-9a-f]{64}$/.test(device)) fail('设备摘要不正确')
        run('INSERT INTO blocked(app,device,note,created,expires) VALUES(?,?,?,?,?)',id,device,str(b.note,100,0),now(),b.expires?num(b.expires,1,8640000000000000):null)
        run('DELETE FROM instances WHERE device=? AND card IN (SELECT c.id'+cardJoin+'WHERE p.app=?)',device,id)
        run('UPDATE bindings SET token=NULL WHERE device=? AND card IN (SELECT c.id'+cardJoin+'WHERE p.app=?)',device,id)
        audit('拉黑设备 '+device.slice(0,12))
        break
      }
      case 'unblock':
        if(!run('DELETE FROM blocked WHERE app=? AND id=?',id,num(b.id)).changes) fail('设备不存在')
        audit('解除设备黑名单 #'+b.id)
        break
      case 'lookup': {
        if(!Array.isArray(b.keys)||b.keys.length>100)fail('一次最多搜索 100 张卡密')
        const ids=b.keys.map(key=>one('SELECT c.id'+cardJoin+`WHERE p.app=? AND c.digest=? AND c.deleted IS NULL
          AND (?=1 OR EXISTS (SELECT 1 FROM agent_cards WHERE card=c.id AND agent=?))`,
          id,hash(rawKey(key)),user.id,user.id)?.id).filter(Boolean)
        return {ids}
      }
      case 'batch': {
        if(!Array.isArray(b.ids)||!b.ids.length||b.ids.length>500)fail('每次请选择 1 至 500 张许可证')
        if(!allowedRights.includes(b.action)&&b.action!=='restore')fail('不支持该批量操作')
        const ids=new Set(b.ids)
        // The outer admin transaction commits all changes and audit entries together.
        const batch=b.action==='delete'?run('INSERT INTO removal(app,actor,time) VALUES(?,?,?)',id,user.name,now()).lastInsertRowid:null
        for(const card of ids)admin('card',{...b,app:id,id:card},user,batch)
        return {count:ids.size,batch}
      }
      case 'card': {
        const c=required(one('SELECT c.*,p.days'+cardJoin+'WHERE p.app=? AND c.id=?',id,num(b.id)))
        if(!!c.deleted!==(b.action==='restore')) fail('许可证状态已变化，请刷新')
        const change=(sql,...args)=>run('UPDATE cards SET '+sql+' WHERE id=?',...args,c.id)
        let action,endSessions=['freeze','delete','ban'].includes(b.action)
        switch(b.action) {
          case 'note': change('note=?',str(b.note,100,0)); action='修改备注'; break
          case 'freeze': change('frozen=1'); action='冻结'; break
          case 'thaw': change('frozen=0'); action='解冻'; break
          case 'ban': change('banned=1');action='封禁';break
          case 'unban': change('banned=0');action='解封';break
          case 'delete': change('deleted=?,batch=?',now(),batch??run('INSERT INTO removal(app,actor,time) VALUES(?,?,?)',id,user.name,now()).lastInsertRowid); action='移入回收站'; break
          case 'restore': change('deleted=NULL,batch=NULL'); action='恢复'; break
          case 'unbind':
            run('DELETE FROM bindings WHERE card=?',c.id)
            action='解绑全部设备'
            break
          case 'extend':case 'shorten':case 'setTime':
            action=editTime(c,b,change)
            break
          case 'activate':{
            const t=now()
            if(c.activated)fail('许可证已激活')
            if(c.banned||c.frozen||c.expires&&c.expires<=t||c.remaining===0)fail('当前状态不允许激活')
            activateCard(c,t)
            stats.activity(id,t,c)
            action='手动激活'
            break
          }
          case 'addPoints':case 'deductPoints':case 'setPoints':{
            if(c.remaining==null)fail('仅点数许可证可调整点数')
            const points=num(b.points,b.action==='setPoints'?0:1)
            const next=b.action==='setPoints'?points:c.remaining+(b.action==='addPoints'?points:-points)
            if(next<0)fail('扣除点数不能超过剩余点数')
            change('remaining=?,meter=?',num(next,0),next&&c.remaining?c.meter:null)
            endSessions=next===0
            action=({addPoints:'加点',deductPoints:'扣点',setPoints:'修改点数'})[b.action]+' '+c.remaining+' → '+next
            break
          }
          case 'sell': change('sold=COALESCE(sold,?)',now()); action='登记销售'; break
          case 'unsell': change('sold=NULL'); action='撤销销售'; break
          default: fail('操作不支持')
        }
        if(endSessions){
          run('UPDATE bindings SET token=NULL WHERE card=?',c.id)
          run('DELETE FROM instances WHERE card=?',c.id)
        }
        audit(action+' #'+c.id+' '+c.label)
        break
      }
      default: return service(op,app,b,audit)
    }
    return {}
  }
  const trials=trialService(store,now,profile,required)
  const {credentials,client}=licensing({stats,trials,one,run,now,log,limit,required,settings,normalize,deviceKey,cardJoin,rawKey,activateCard})
  async function route(req,res,b,op,location,pin) {
    if(pin){
      const {address:addr,region}=location
      try{
        const account=['login','register'].includes(op)?await credentials(op,b,addr):null
        return transaction(()=>{
          const result=client(op,b,addr,region,account,pin)
          if(!['heartbeat','version'].includes(op)&&!(op==='trial'&&b.claim!==undefined))trail.record({actor:'客户端',operation:'client.'+op,location,
            app:one('SELECT id FROM apps WHERE code=?',b.app)?.id})
          return result
        })
      }
      catch(err){
        if(err.status&&err.status!==429&&op!=='heartbeat'&&typeof b.app==='string'){
          const a=one('SELECT id FROM apps WHERE code=?',b.app)
          if(a)transaction(()=>{
            log(a.id,'客户端','请求失败 · '+err.code+' · '+err.message)
            trail.record({actor:'客户端',app:a.id,location,operation:'client.'+op,result:'failed'})
          })
        }
        throw err
      }
    }
    const sid=sessionId(req)
    let user=sessions.get(sid)
    if(user?.until<=now()) user=null
    if(op==='info') return {setup:!initialized(),logged:!!user,enroll:!!user?.enroll}
    const actor=user&&trail.account(user.name)
    try{return await manage(sid,user,actor,res,b,op,location)}
    catch(err){
      if(err.status!==429&&err.code!=='LOGIN'){
        const who=op==='login'?(typeof b.name==='string'?trail.account(b.name.trim()):null):actor
        trail.failure(op,who,location,b)
      }
      throw err
    }
  }
  async function manage(sid,user,actor,res,b,op,location){
    if(op==='login'||op==='setup') {
      limit('login:'+location.address,10)
      if(sessions.size>=10000)fail('会话过多，请稍后重试',429,'BUSY')
      const name=str(b.name,32)
      if(op==='setup') {
        if(!setupKey||typeof b.setupKey!=='string'||!equal(setupKey,b.setupKey)||initialized()) fail('请检查启动窗口中的初始化码',403)
        const pw=await passwordHash(password(b.password))
        transaction(()=>{
          if(initialized()) fail('系统已初始化')
          run('INSERT INTO admins(name,password) VALUES(?,?)',name,pw)
          run('INSERT INTO wallets(id) VALUES(1)')
          log(null,name,'初始化系统')
          trail.record({user:trail.account(name),operation:'setup',location})
        })
        setupKey=null
        backup.tick()
      } else {
        limit('account:'+hash(name),30)
        const a=one('SELECT * FROM admins WHERE name=?',name)
        const candidate=await passwordHash(password(b.password),a?.password.split(':')[0])
        if(!a||!equal(candidate,a.password)||
            !one('SELECT 1 FROM admins WHERE id=? AND password=?',a.id,a.password))
          fail('账号或密码错误',401)
      }
      if(one('SELECT disabled FROM wallets w JOIN admins a ON a.id=w.id WHERE a.name=?',name)?.disabled)fail('账号已封禁',403)
      const login=transaction(()=>{
        const result=mfa.login(trail.account(name),b.code,location)
        if(!result.needsCode&&!result.enroll)log(null,name,'登录管理后台')
        return result
      })
      if(login.needsCode)return login
      const id=random()
      sessions.delete(sid)
      sessions.set(id,{name,enroll:login.enroll,until:now()+(login.enroll?300000:8*3600000)})
      res.setHeader('Set-Cookie','kd='+id+'; Path=/; HttpOnly; SameSite=Strict'+(origin||process.env.SECURE_COOKIE==='1'?'; Secure':''))
      return login.enroll?{enroll:true}:{}
    }
    if(!user||!actor) fail('请重新登录',401,'LOGIN')
    if(user.enroll&&!['logout','mfaBegin','mfaEnable','mfaInfo'].includes(op))fail('请先绑定验证器',403,'ENROLL')
    if(['mfaInfo','mfaBegin','mfaEnable','mfaDisable','mfaPolicy','mfaReset'].includes(op))
      return mfa.handle(op,b,actor,user,sid,location)
    if(op==='geoLookup'){
      if(actor.id!==1)fail('仅超级管理员可测试地区识别',403)
      limit('geo-lookup:'+actor.id,60)
      const address=normalizeIP(str(b.address,45))
      if(!address)fail('请输入单个有效的 IPv4 或 IPv6 地址')
      return geo.resolve(address)
    }
    if(op==='auditQuery'||op==='auditExport'){
      const page=trail.query(actor,b)
      if(op==='auditExport'){
        for(const row of page.rows){
          row.address=row.address.includes(':')?row.address.split(':').slice(0,2).join(':')+':…':row.address.replace(/\.\d+$/,'.*')
          row.actor=Array.from(row.actor).slice(0,1).join('')+'***'
        }
        transaction(()=>trail.record({user:actor,operation:op,count:page.rows.length,location}))
      }
      return page
    }
    if(op==='auditVerify'){
      if(actor.id!==1)fail('仅超级管理员可校验',403)
      limit('audit-verify',3)
      return trail.verify()
    }
    if(op==='auditNotice')return {notice:trail.latest(actor)}
    if(op==='auditSeen'){
      run('UPDATE admin_security SET seen=max(seen,?) WHERE admin=?',num(b.id,1,one('SELECT seq FROM audit_head').seq),actor.id)
      return {}
    }
    if(['backupStatus','backupRun','backupSave'].includes(op)){
      if(!one('SELECT 1 FROM admins WHERE id=1 AND name=?',user.name))fail('仅超级管理员可管理备份',403)
      if(op!=='backupStatus')limit('backup:'+user.name,10)
      return backup.handle(op,b,user.name,location)
    }
    if(op==='logout') {
      transaction(()=>trail.record({user:actor,location,operation:op}))
      sessions.delete(sid)
      res.setHeader('Set-Cookie','kd=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0'+(origin||process.env.SECURE_COOKIE==='1'?'; Secure':''))
      return {}
    }
    if(op==='account') {
      limit('admin-change:'+location.address,10)
      const name=str(b.name,32), old=one('SELECT * FROM admins WHERE name=?',user.name)
      if(!old)fail('请重新登录',401,'LOGIN')
      if(b.action!=='add'&&(b.action!=='password'||name!==old.name))fail('无权操作',403)
      if(b.action==='add'){
        if(old.id!==1&&!profile(old.id).canAddAdmin)fail('未获新增管理员权限',403,'ADMIN_FORBIDDEN')
      }else if(!equal(await passwordHash(password(b.current),old.password.split(':')[0]),old.password))fail('当前密码错误',403)
      const pw=await passwordHash(password(b.password))
      if(sessions.get(sid)!==user||user.until<=now()) fail('请重新登录',401,'LOGIN')
      if(b.action==='add') {
        transaction(()=>{
          addAdmin(old,name,pw,b)
          trail.record({user:actor,operation:'account.add',target:trail.account(name).id,location})
        })
      } else {
        transaction(()=>{
          if(!run('UPDATE admins SET password=? WHERE id=? AND password=?',pw,old.id,old.password).changes)
            fail('账号已改变，请刷新',409)
          log(null,name,'修改密码')
          trail.record({user:actor,operation:'account.password',target:actor.id,location})
        })
        delete user.pending
        for(const [id,s] of sessions)if(s.name===name&&id!==sid)sessions.delete(id)
      }
      return {}
    }
    if(op==='resetAgent'){
      limit('admin-change:'+location.address,10)
      const owner=required(one('SELECT password FROM admins WHERE name=? AND id=1',user.name))
      const target=required(one('SELECT * FROM admins WHERE id=?',num(b.id,2)))
      if(!equal(await passwordHash(password(b.current),owner.password.split(':')[0]),owner.password))fail('当前密码错误',403)
      const pw=await passwordHash(password(b.password))
      if(sessions.get(sid)!==user||user.until<=now()||!one('SELECT 1 FROM admins WHERE id=1 AND password=?',owner.password))fail('请重新登录',401,'LOGIN')
      transaction(()=>{
        if(!run('UPDATE admins SET password=? WHERE id=? AND password=?',pw,target.id,target.password).changes)fail('账号已改变，请刷新')
        log(null,user.name,'重置管理员密码 '+target.name)
        trail.event(actor,op,b,location)
      })
      for(const [k,v] of sessions)if(v.name===target.name)sessions.delete(k)
      return {}
    }
    if(op==='removeAdmin') {
      if(one('SELECT id FROM admins WHERE name=?',user.name).id!==1) fail('无权操作',403)
      const a=required(one('SELECT * FROM admins WHERE id=?',num(b.id,2)))
      if(profile(a.id).balance)fail('管理员仍有余额，请先结清或改为封禁')
      transaction(()=>{
        run('UPDATE wallets SET parentId=1 WHERE parentId=?',a.id)
        run('UPDATE wallets SET disabledBy=1 WHERE disabledBy=?',a.id)
        run('DELETE FROM admins WHERE id=?',a.id)
        log(null,user.name,'移除管理员 '+a.name)
        trail.event(actor,op,b,location)
      })
      for(const [k,s] of sessions) if(s.name===a.name) sessions.delete(k)
      return {}
    }
    return transaction(()=>{
      const allowed=accessFor(actor.id)
      const previous=op==='card'?trail.cardState(b.id):null
      const result=admin(op,b,{id:actor.id,name:actor.name,identity:actor.identity,role:actor.id===1?'owner':'agent',allowed,restricted:allowed.length>0})
      if(op==='state')result.securityNotice=trail.latest(actor)
      else if(!['logQuery','lookup','checkImport','trialList','trialRecords','usageQuery','pagePreview'].includes(op))trail.event(actor,op,b,location,result,'ok',previous)
      return result
    })
  }
  const server=httpServer({route,protocol,one,run,log,required,transaction,sessions,limit,now,origin,proxy,geo,trail,downloads})
  server.on('close',()=>{clearInterval(cleanup);backup.close()})
  return {server,setupKey,signingPin:protocol.pin,startJobs:backup.schedule}
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  if(process.platform!=='win32')process.umask(0o077)
  const dir=process.env.DATA_DIR||fileURLToPath(new URL('./data/',import.meta.url))
  mkdirSync(dir,{recursive:true,mode:0o700})
  const host=process.env.HOST||'127.0.0.1',port=num(Number(process.env.PORT||8787),1,65535)
  if(!['127.0.0.1','::1','localhost'].includes(host)&&!process.env.PUBLIC_ORIGIN&&process.env.LOCAL_CONTAINER!=='1')
    throw Error('对外监听需要配置 HTTPS 代理')
  const {server,setupKey}=createDesk(resolve(dir,'keydesk.db'),Date.now,{remoteDir:process.env.BACKUP_REMOTE_DIR,geoFile:process.env.GEO_IP_FILE})
  process.once('SIGTERM',()=>server.close())
  process.once('SIGINT',()=>server.close())
  server.listen(port,host,()=>{
    console.log('序钥  '+(process.env.PUBLIC_ORIGIN||'http://'+host+':'+port))
    if(setupKey) console.log('Setup code / 首次初始化码  '+setupKey)
  })
}
