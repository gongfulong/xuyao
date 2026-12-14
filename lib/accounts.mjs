import {hash,random,str,num,fail} from './security.mjs'

export function accounts({one,all,run,log,now,sessions,required}){
  const profile=id=>one('SELECT * FROM wallets WHERE id=?',id)
  const money=(value,min=0)=>num(value,min,9000000000000000)
  const allowedRights=['extend','shorten','setTime','activate','addPoints','deductPoints','setPoints','note',
    'unbind','unban','ban','freeze','thaw','delete']
  const adminFlags=['canAddAdmin','canBanAdmin','canBlacklist','canTrialCreate','canTrialExport','canTrialManage','canTrialRecords']
  function configure(id,b){
    const w=required(profile(id))
    if(adminFlags.some(k=>b[k]!==undefined)){
      run('UPDATE wallets SET '+adminFlags.map(k=>k+'=?').join(',')+' WHERE id=?',
        ...adminFlags.map(k=>num(b[k]??w[k],0,1)),id)
    }
    if(b.rate!==undefined||b.rights!==undefined||b.memo!==undefined){
      const rights=b.rights??JSON.parse(w.rights)
      if(!Array.isArray(rights)||rights.some(x=>!allowedRights.includes(x)))fail('无效的许可操作')
      run('UPDATE wallets SET rate=?,note=?,rights=? WHERE id=?',num(b.rate??w.rate,1,100000),str(b.memo??w.note,120,0),JSON.stringify([...new Set(rights)]),id)
    }
    if(b.selection!==undefined){
      const sel=b.selection
      if(sel!=='all'){
        if(!Array.isArray(sel))fail('无效的卡种范围')
        const seen=new Set()
        for(const item of sel){
          if(seen.has(item?.id))fail('卡种不能重复')
          seen.add(item?.id)
          required(one('SELECT id FROM plans WHERE id=? AND archived=0',num(item?.id)))
          num(item.rate,0,100000)
        }
      }
      run('UPDATE wallets SET selection=? WHERE id=?',sel==='all'?'all':JSON.stringify(sel.map(({id,rate})=>({id,rate}))),id)
    }
  }
  function move(id,delta,note,app=null,expense=false){
    const w=required(profile(id))
    if(delta+w.balance<0)fail('余额不足，请先充值',409,'INSUFFICIENT_BALANCE')
    const balance=money(w.balance+delta)
    run('UPDATE wallets SET balance=?,spent=? WHERE id=?',balance,money(w.spent-(expense?delta:0)),id)
    run('INSERT INTO ledger(agent,name,time,delta,balance,note,app) VALUES(?,(SELECT name FROM admins WHERE id=?),?,?,?,?,?)',id,id,now(),delta,balance,note,app)
  }
  function agentPlan(w,p){
    const grant=w.selection==='all'?{rate:0}:JSON.parse(w.selection).find(g=>g.id===p.id)
    if(!grant||p.archived)return null
    const base=BigInt(Math.round(p.price*1000000)),rate=BigInt(grant.rate||w.rate)
    const cost=Number((base*rate+5000n)/10000n)
    return {...p,cost,rate:Number(rate)}
  }
  function bill(user,p,count,b){
    const w=profile(user.id),offer=agentPlan(w,p)
    if(!offer)fail('没有该卡种的销售权限',403,'PLAN_FORBIDDEN')
    if(offer.cost<=0)fail('尚未设置正数进货价，请联系超级管理员',403,'UNPRICED')
    if(b.quote!==undefined&&b.quote!==offer.cost)fail('进货价已更新，请刷新后重试',409)
    const amount=money(offer.cost*count,1)
    move(user.id,-amount,`生成 ${p.name} × ${count}`,p.app,true)
  }
  function balanceAction(op,b,user){
    if(op==='redeem'){
      if(user.id===1)fail('请使用管理员账号兑换')
      const v=one('SELECT * FROM vouchers WHERE digest=? AND redeemed IS NULL AND revoked IS NULL',hash(str(b.code,80).replaceAll('-','').toUpperCase()))
      if(!v)fail('余额卡无效、已兑换或已作废')
      move(user.id,v.amount,'兑换余额卡 #'+v.id)
      run('UPDATE vouchers SET redeemed=?,who=? WHERE id=?',now(),user.name,v.id)
      log(null,user.name,'兑换余额卡 #'+v.id)
      return {}
    }
    if(user.id!==1)fail('仅超级管理员可操作',403)
    if(op==='vouchers'){
      const count=num(b.count,1,100),amount=money(b.amount,1),keys=[]
      for(let i=0;i<count;i++){
        const raw='KD'+random().slice(0,30).toUpperCase()
        const id=run('INSERT INTO vouchers(digest,label,amount,note,created) VALUES(?,?,?,?,?)',hash(raw),'KD…'+raw.slice(-6),amount,str(b.note||'',100,0),now()).lastInsertRowid
        keys.push({id,key:raw.match(/.{4}/g).join('-')})
      }
      log(null,user.name,'生成余额卡 × '+count)
      return {keys,voucher:true}
    }
    if(op==='revoke'){
      if(!run('UPDATE vouchers SET revoked=? WHERE id=? AND redeemed IS NULL AND revoked IS NULL',now(),num(b.id)).changes)fail('余额卡状态已改变')
      log(null,user.name,'作废余额卡 #'+b.id)
      return {}
    }
    const target=required(one('SELECT id,name FROM admins WHERE id=?',num(b.id,2)))
    if(op==='credit'){
      const delta=num(b.amount,-9000000000000000,9000000000000000)
      if(!delta)fail('金额不能为零')
      move(target.id,delta,str(b.note||'手动调整',100))
      log(null,user.name,'调整余额 '+target.name+' '+delta/1e8)
    }
    return {}
  }
  function suspendAdmin(b,user){
    const id=num(b.id,2),disabled=num(b.disabled,0,1)
    const target=one('SELECT a.name,w.parentId,w.disabledBy FROM admins a JOIN wallets w ON w.id=a.id WHERE a.id=?',id)
    if(user.id!==1){
      if(!profile(user.id).canBanAdmin||target?.parentId!==user.id||id===user.id)
        fail('仅可封禁或解封自己的直属下级',403,'ADMIN_FORBIDDEN')
      if(target.disabledBy&&target.disabledBy!==user.id)fail('请由超级管理员解封',403,'ADMIN_FORBIDDEN')
    }
    required(target)
    run('UPDATE wallets SET disabled=?,disabledBy=? WHERE id=?',disabled,disabled?user.id:null,id)
    if(disabled)for(const [k,v] of sessions)if(v.name===target.name)sessions.delete(k)
    log(null,user.name,(disabled?'封禁':'解封')+'管理员 '+target.name)
    return {}
  }
  const accessFor=id=>all('SELECT app FROM admin_apps WHERE admin=? ORDER BY app',id).map(r=>r.app)
  function offersFor(w,apps){
    const rates=w.selection==='all'?null:new Map(JSON.parse(w.selection).map(g=>[g.id,g.rate]))
    const allowed=new Set(apps)
    return all('SELECT id,name,app,days,price FROM plans WHERE archived=0 ORDER BY id')
      .filter(p=>allowed.has(p.app)&&(!rates||rates.has(p.id)))
      .map(p=>({...p,rate:rates?.get(p.id)||w.rate}))
  }
  function delegatedPermissions(parent,b){
    const rights=JSON.parse(parent.rights)
    if(!Array.isArray(b.rights??[])||b.rights?.some(k=>!rights.includes(k))||adminFlags.some(k=>b[k]&&!parent[k]))
      fail('只能授予自己已有的权限',403,'ADMIN_FORBIDDEN')
    return rights
  }
  function editPermissions(user,b){
    const parent=required(profile(user.id))
    if(!parent.canAddAdmin||parent.disabled)fail('未获编辑管理员权限',403,'OWNER_ONLY')
    const target=one(`SELECT a.name,w.* FROM admins a JOIN wallets w ON w.id=a.id
      WHERE w.id=? AND w.parentId=? AND w.id<>?`,num(b.id,2),user.id,user.id)
    if(!target)fail('仅可编辑自己的直属下级',403,'ADMIN_FORBIDDEN')
    if(['initial','balance','rate','selection','allowed','memo','parentId','disabled','password'].some(k=>k in b))
      fail('仅可修改下级的权限配置',403,'ADMIN_FORBIDDEN')
    const allowed=delegatedPermissions(parent,b)
    const changes={}
    // Preserve any grants outside the editor's scope, including disabled checkboxes.
    if(b.rights!==undefined){
      if(!Array.isArray(b.rights))fail('无效的许可操作')
      changes.rights=[...JSON.parse(target.rights).filter(k=>!allowed.includes(k)),...b.rights]
    }
    for(const k of adminFlags)if(parent[k]&&b[k]!==undefined)changes[k]=b[k]
    configure(target.id,changes)
    log(null,user.name,'更新直属下级权限 · '+target.name)
    return {}
  }
  function delegatedTerms(creator,parent,b){
    if(!parent.canAddAdmin||parent.disabled)fail('未获新增管理员权限',403,'ADMIN_FORBIDDEN')
    const allowed=accessFor(creator.id)
    if(!Array.isArray(b.allowed)||!b.allowed.length||b.allowed.some(x=>!Number.isSafeInteger(x))||allowed.length&&b.allowed.some(app=>!allowed.includes(app)))
      fail('请选择本人已获授权的软件',403,'APP_FORBIDDEN')
    delegatedPermissions(parent,b)
    const rate=num(b.rate??parent.rate,1,100000)
    const offers=new Map(offersFor(parent,b.allowed).map(p=>[p.id,p.rate]))
    const selection=b.selection??Array.from(offers,([id,min])=>({id,rate:b.rate===undefined?min:0}))
    if(!Array.isArray(selection))fail('请选择可售卡种',403,'PLAN_FORBIDDEN')
    const seen=new Set()
    for(const g of selection){
      if(!offers.has(g?.id)||seen.has(g.id))fail('卡种未授权或重复，请刷新后重试',403,'PLAN_FORBIDDEN')
      seen.add(g.id)
      if((num(g.rate,0,100000)||rate)<offers.get(g.id))fail('下级的卡种价格比例不能低于本人进货比例',403,'RATE_FORBIDDEN')
    }
    return {...b,rate,selection}
  }
  function addAdmin(creator,name,pw,b){
    const parent=required(profile(creator.id))
    if(creator.id!==1)b=delegatedTerms(creator,parent,b)
    const id=run('INSERT INTO admins(name,password) VALUES(?,?)',name,pw).lastInsertRowid
    setAccess(id,b.allowed)
    run('INSERT INTO wallets(id,parentId,canBlacklist) VALUES(?,?,0)',id,creator.id)
    configure(id,b)
    const amount=money(b.initial??0)
    if(amount){
      if(creator.id!==1)move(creator.id,-amount,'转给下级 '+name)
      move(id,amount,creator.id===1?'初始充值':'上级转入 '+creator.name)
    }
    log(null,creator.name,'添加管理员 '+name)
  }
  function setAccess(id,allowed) {
    if(allowed!=='all'&&(!Array.isArray(allowed)||!allowed.length)) fail('请至少选择一款软件')
    run('DELETE FROM admin_apps WHERE admin=?',id)
    if(allowed==='all')return
    for(const app of new Set(allowed)){
      required(one('SELECT id FROM apps WHERE id=?',num(app)))
      run('INSERT INTO admin_apps(admin,app) VALUES(?,?)',id,app)
    }
  }
  return {profile,allowedRights,adminFlags,configure,agentPlan,bill,balanceAction,suspendAdmin,
    accessFor,offersFor,editPermissions,addAdmin,setAccess}
}
