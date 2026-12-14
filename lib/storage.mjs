import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {normalizeIP} from './geo.mjs'
import {DatabaseSync} from 'node:sqlite'
import {hash,fail} from './security.mjs'

export function storage(path){
  const db=new DatabaseSync(path)
  try{
    db.exec(readFileSync(new URL('../db.sql', import.meta.url),'utf8'))
    return prepare(db,path)
  }catch(e){db.close();throw e}
}

function prepare(db,path){
  const one=(sql,...a)=>db.prepare(sql).get(...a)
  const all=(sql,...a)=>db.prepare(sql).all(...a)
  const run=(sql,...a)=>db.prepare(sql).run(...a)
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try { const result=fn(); db.exec('COMMIT'); return result }
    catch(e) {db.exec('ROLLBACK'); throw e}
  }
  function addFields(table,fields){
    const existing=all(`PRAGMA table_info(${table})`).map(r=>r.name)
    for(const [k,definition] of Object.entries(fields))if(!existing.includes(k))db.exec(`ALTER TABLE ${table} ADD COLUMN ${k} ${definition}`)
  }
  const zero='INTEGER DEFAULT 0',blank="TEXT DEFAULT ''"
  transaction(()=>{
    addFields('plans',{prefix:blank,format:"TEXT DEFAULT 'hex'",memo:blank,points:zero,loginCost:zero,interval:zero,instances:'INTEGER DEFAULT 1',swap:"TEXT DEFAULT 'default'",archived:zero})
    addFields('cards',{sealed:'BLOB',durationSeconds:'INTEGER',banned:zero,remaining:'INTEGER',meter:'INTEGER',batch:'INTEGER',changed:'INTEGER',swaps:zero})
    addFields('apps',{settings:"TEXT DEFAULT '{}'"})
    addFields('wallets',{parentId:'INTEGER REFERENCES admins(id)',canBanAdmin:zero,canAddAdmin:zero,disabledBy:'INTEGER REFERENCES admins(id)'})
    addFields('wallets',{canTrialCreate:zero,canTrialExport:zero,canTrialManage:zero,canTrialRecords:zero})
    // Existing accounts already have access to the list of their own banned licenses.
    addFields('wallets',{canBlacklist:'INTEGER DEFAULT 1'})
    run('UPDATE wallets SET parentId=1 WHERE id<>1 AND parentId IS NULL')
    run('UPDATE wallets SET disabledBy=1 WHERE disabled=1 AND disabledBy IS NULL')
    db.exec('CREATE INDEX IF NOT EXISTS admins_by_parent ON wallets(parentId)')
    addFields('rules',{ipKey:'TEXT'})
    for(const row of all("SELECT id,value FROM rules WHERE kind='ip' AND ipKey IS NULL"))
      run('UPDATE rules SET ipKey=? WHERE id=?',normalizeIP(row.value),row.id)
    db.exec("CREATE INDEX IF NOT EXISTS rules_ip ON rules(app,ipKey) WHERE kind='ip'")
    addFields('audit_events',{region:'TEXT',geoSource:'TEXT'})
    db.exec('CREATE INDEX IF NOT EXISTS audit_region ON audit_events(region,time DESC,id DESC)')
    db.exec('CREATE INDEX IF NOT EXISTS audit_owner_region ON audit_events(identity,region,time DESC,id DESC)')
    addFields('blocked',{created:'INTEGER',expires:'INTEGER'})
    run('INSERT OR IGNORE INTO backup_settings(id) VALUES(1)')
    run('INSERT OR IGNORE INTO admin_security(admin) SELECT id FROM admins')
    run("INSERT OR IGNORE INTO audit_head SELECT 1,0,'' WHERE NOT EXISTS(SELECT 1 FROM audit_events)")
  })
  // Keep the key outside the database and web root.
  const memoryKey=path===':memory:'?randomBytes(32):null
  let cachedKey
  function keyMaterial(){
    if(memoryKey)return memoryKey
    const keyPath=path+'.key'
    const record=one('SELECT fingerprint FROM export_key WHERE id=1')
    if(record&&cachedKey)return cachedKey
    let key
    try{key=readFileSync(keyPath)}
    catch(e){
      if(e.code!=='ENOENT'||record)fail('请恢复数据库配套的 .key 文件后重试',503)
      key=randomBytes(32)
      writeFileSync(keyPath,key,{flag:'wx',mode:0o600})
    }
    if(key.length!==32||record&&record.fingerprint!==hash(key))fail('导出密钥与数据库不匹配',503)
    if(!record)run('INSERT INTO export_key VALUES(1,?)',hash(key))
    return cachedKey=key
  }
  function seal(key,digest){
    const nonce=randomBytes(12)
    const cipher=createCipheriv('aes-256-gcm',keyMaterial(),nonce)
    cipher.setAAD(Buffer.from(digest))
    const data=Buffer.concat([cipher.update(key,'utf8'),cipher.final()])
    return Buffer.concat([nonce,cipher.getAuthTag(),data])
  }
  function unseal(row){
    const buf=Buffer.from(row.sealed)
    const decipher=createDecipheriv('aes-256-gcm',keyMaterial(),buf.subarray(0,12))
    decipher.setAAD(Buffer.from(row.digest))
    decipher.setAuthTag(buf.subarray(12,28))
    try{return Buffer.concat([decipher.update(buf.subarray(28)),decipher.final()]).toString('utf8')}
    catch{fail('卡密校验失败，请检查数据和配套密钥',409)}
  }
  return {one,all,run,transaction,seal,unseal,prepare:sql=>db.prepare(sql),close:()=>db.close()}
}
