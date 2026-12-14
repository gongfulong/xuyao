import {equal,hash,random,passwordHash,password,str,version,fail} from './security.mjs'

export function licensing({stats,trials,one,run,now,log,limit,required,settings,normalize,deviceKey,cardJoin,rawKey,activateCard}){
  async function credentials(op,b,addr){
    limit(addr+'customer',10)
    const app=required(one('SELECT id,settings,enabled FROM apps WHERE code=?',str(b.app)))
    const name=str(b.name,64),cfg=settings(app)
    if(!app.enabled||cfg.noAccounts||op==='register'&&cfg.noRegister)fail('客户端用户模式或注册已关闭',403,'DISABLED')
    const row=one('SELECT password FROM customers WHERE app=? AND name=?',app.id,name)
    const proof=await passwordHash(password(b.password),row?.password.split(':')[0])
    if(op==='register'){
      if(row)fail('账号已存在')
    }else if(!row||!equal(proof,row.password))fail('账号或密码错误',403,'INVALID_LOGIN')
    return {name,proof}
  }
  function client(op,b,addr,region,account,pin){
    const app=required(one('SELECT * FROM apps WHERE code=?',str(b.app)))
    const cfg=settings(app),t=now()
    const release={version:app.version,minimum:app.minimum,url:app.url,notice:app.notice}
    if(op==='version')return release
    if(!app.enabled)fail('软件已暂停授权',403,'DISABLED')
    if(app.minimum&&version(app.minimum)>0n&&(!b.version||version(b.version)<version(app.minimum)))fail('请先更新软件',403,'UPDATE_REQUIRED')
    const device=deviceKey(app,b.device)
    if(one('SELECT 1 FROM blocked WHERE app=? AND device=? AND (expires IS NULL OR expires>?)',app.id,device,t))fail('该设备已被禁用',403,'BLOCKED')
    const blocked=one("SELECT 1 FROM rules WHERE app=? AND kind='ip' AND ipKey=? AND (expires IS NULL OR expires>?)",app.id,addr,t)
    if(blocked)fail('访问受限',403,'BLOCKED')
    if(cfg.geo!=='off'){
      const match=region&&one("SELECT 1 FROM rules WHERE app=? AND kind='region' AND value=? AND (expires IS NULL OR expires>?)",app.id,region,t)
      if(Boolean(match)!==(cfg.geo==='allow'))fail('访问受限',403,'BLOCKED')
    }
    if(b.version)version(b.version)
    const current=b.version&&one('SELECT * FROM versions WHERE app=? AND number=?',app.id,normalize(b.version))
    if((cfg.strict&&!current)||current&&(!current.enabled||current.expires&&current.expires<=t||
      cfg.expireVersion&&current.seen&&t-current.seen>cfg.expireVersion*1000))fail('客户端版本不可用',403,'UPDATE_REQUIRED')
    if(current){
      run('UPDATE versions SET seen=? WHERE id=?',t,current.id)
      release.clientNotice=current.notice
    }
    if(op==='trial'){
      if(!cfg.trial)fail('未开放试用',403,'TRIAL_DISABLED')
      if(cfg.trial===2){
        if(b.claim===undefined)limit('trial:'+app.id+':'+addr,cfg.rate)
        const row=trials.client(b,app.id,device,pin,t)
        stats.trial(app.id,t,device,row.claim)
        return {...row,serverTime:t,release,heartbeat:Math.floor(app.ttl/3)}
      }
      if(b.claim!==undefined||b.trialCode!==undefined)fail('未开放口令试用',403,'TRIAL_DISABLED')
      let row=one('SELECT * FROM trials WHERE app=? AND device=?',app.id,device)
      if(!row||row.until<=t&&cfg.trialGap&&row.until+cfg.trialGap*3600000<=t){
        row={until:t+cfg.trialMinutes*60000}
        run('INSERT OR REPLACE INTO trials VALUES(?,?,?,?)',app.id,device,t,row.until)
        log(app.id,'客户端','开始试用 '+device.slice(0,12))
      }
      if(row.until<=t)fail('试用已结束',403,'TRIAL_EXPIRED')
      stats.trial(app.id,t,device)
      return {expires:row.until,serverTime:t,release}
    }
    if(op==='activate'&&cfg.noKeys)fail('许可证登录已暂停',403,'DISABLED')
    if(account&&(cfg.noAccounts||op==='register'&&cfg.noRegister))fail('用户登录或注册已关闭',403,'DISABLED')
    const activate=op==='activate'||!!account
    let c,token
    const fields='SELECT c.*,p.days,p.devices,p.instances,p.swap,p.loginCost,p.interval'
    if(activate){
      limit('activate'+app.id+addr,cfg.rate)
      c=op==='login'
        ?one(fields+cardJoin+'JOIN customers u ON u.card=c.id WHERE u.app=? AND p.app=? AND u.name=? AND u.password=?',app.id,app.id,account.name,account.proof)
        :one(fields+cardJoin+'WHERE p.app=? AND c.digest=?',app.id,hash(rawKey(b.key)))
      if(op==='register'){
        if(!c||c.activated||c.deleted)fail('请使用未激活的有效卡密',403,'INVALID_KEY')
        run('INSERT INTO customers VALUES(?,?,?,?)',app.id,account.name,account.proof,c.id)
      }else if(op==='activate'&&c&&one('SELECT 1 FROM customers WHERE card=?',c.id))fail('请使用绑定的客户端账号登录',403,'USE_ACCOUNT')
      token=random()
    }else{
      token=str(b.token,64,64)
      c=one(fields+',i.seen'+cardJoin+'JOIN instances i ON i.card=c.id WHERE p.app=? AND i.device=? AND i.token=?',app.id,device,hash(token))
      if(!c||c.seen<=t-app.ttl*1000)fail('会话已失效，请重新激活',401,'SESSION_EXPIRED')
      const proof=one('SELECT pin FROM device_proofs WHERE card=? AND device=?',c.id,device)
      if(proof?.pin!==pin)fail('设备签名不匹配',403,'DEVICE_KEY')
      if(op==='logout'){
        run('DELETE FROM instances WHERE token=?',hash(token))
        run('UPDATE bindings SET token=NULL WHERE token=?',hash(token))
        return {}
      }
      if(op!=='heartbeat')fail('未知接口',404)
    }
    if(!c||c.deleted)fail('许可证无效',403,'INVALID_KEY')
    if(c.banned)fail('许可证已封禁',403,'BANNED')
    if(c.frozen)fail('许可证已冻结',403,'FROZEN')
    if(c.expires&&c.expires<=t)fail('许可证已到期',403,'EXPIRED')
    if(activate){
      const proof=one('SELECT pin FROM device_proofs WHERE card=? AND device=?',c.id,device)
      if(proof&&proof.pin!==pin)fail('设备签名不匹配，请联系管理员解绑',403,'DEVICE_KEY')
      const instance=str(b.instance??'default',100)
      run('DELETE FROM instances WHERE card=? AND seen<=?',c.id,t-app.ttl*1000)
      if(!one('SELECT 1 FROM bindings WHERE card=? AND device=?',c.id,device)&&one('SELECT COUNT(*) AS n FROM bindings WHERE card=?',c.id).n>=c.devices){
        if(!(c.swap==='auto'||c.swap==='default'&&cfg.swap)||cfg.maxSwaps&&c.swaps>=cfg.maxSwaps||
          t-(c.changed||c.activated)<cfg.cooldown*3600000)fail('绑定设备数已达上限',403,'DEVICE_LIMIT')
        const old=one('SELECT device FROM bindings WHERE card=? ORDER BY seen LIMIT 1',c.id)
        run('DELETE FROM bindings WHERE card=? AND device=?',c.id,old.device)
        if(c.expires){
          c.expires-=cfg.penalty*60000
          if(c.expires<=t)fail('剩余时间不足以换机',403,'EXPIRED')
        }
        run('UPDATE cards SET swaps=swaps+1,changed=?,expires=? WHERE id=?',t,c.expires,c.id)
        log(app.id,'客户端','自动换机 #'+c.id)
      }
      if(one('SELECT count(*) AS n FROM instances WHERE card=? AND device=? AND instance<>?',c.id,device,instance).n>=c.instances)
        fail('该设备多开数量已达上限',403,'INSTANCE_LIMIT')
      if(!c.activated)c.expires=activateCard(c,t)
      run(`INSERT INTO bindings(card,device,token,seen) VALUES(?,?,?,?) ON CONFLICT(card,device)
        DO UPDATE SET token=excluded.token,seen=excluded.seen`,c.id,device,hash(token),t)
      if(!proof)run('INSERT INTO device_proofs VALUES(?,?,?)',c.id,device,pin)
      run('INSERT OR REPLACE INTO instances VALUES(?,?,?,?,?)',hash(token),c.id,device,instance,t)
      run(`INSERT INTO card_activity(card,last_login) VALUES(?,?) ON CONFLICT(card)
        DO UPDATE SET last_login=excluded.last_login`,c.id,t)
      log(app.id,'客户端',(c.activated?'重新登录':'首次激活')+' #'+c.id+' · '+device.slice(0,12))
    }else{
      run('UPDATE instances SET seen=? WHERE token=?',t,hash(token))
      run('UPDATE bindings SET seen=? WHERE card=? AND device=?',t,c.id,device)
    }
    if(c.remaining!==null){
      const step=c.interval*1000
      const meter=Math.min(c.meter??t,t)
      const periods=step?Math.floor((t-meter)/step):0
      const cost=(activate?c.loginCost:0)+periods
      if(c.remaining<cost||c.remaining===0&&activate)fail('剩余点数不足',403,'NO_POINTS')
      c.remaining-=cost
      run('UPDATE cards SET remaining=?,meter=? WHERE id=?',c.remaining,meter+periods*step,c.id)
    }
    stats.activity(app.id,t,c,device,region,op)
    return {token,expires:c.expires,remaining:c.remaining,serverTime:t,heartbeat:Math.floor(app.ttl/3),release}
  }
  return {client,credentials}
}
