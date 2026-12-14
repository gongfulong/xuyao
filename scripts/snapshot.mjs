import {DatabaseSync,backup} from 'node:sqlite'
import {createHash,createPrivateKey,createPublicKey} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync,existsSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'

const database='keydesk.db'
const sha=data=>createHash('sha256').update(data).digest('hex')
function read(db,table){
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))
    return db.prepare('SELECT * FROM '+table+' WHERE id=1').get()
}

// A snapshot never overwrites an existing directory. The same checks run on restore.
export async function snapshot(from,to,{includeBackupKey=true}={}){
  const src=join(from,database),dest=join(to,database)
  if(!existsSync(src))throw Error('源数据库不存在')
  mkdirSync(to,{mode:0o700})
  const source=new DatabaseSync(src,{readOnly:true})
  try {await backup(source,dest)} finally {source.close()}
  validateSnapshot(to,from,includeBackupKey)
}

// During restore, check the paired files in place without creating new keys.
export function validateSnapshot(to,from=to,includeBackupKey=false){
  const src=join(from,database),dest=join(to,database)
  const check=new DatabaseSync(dest,{readOnly:true})
  try{
    if(check.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||check.prepare('PRAGMA foreign_key_check').get())
      throw Error('数据库完整性校验失败')
    const aes=read(check,'export_key'),signing=read(check,'signing_identity')
    const backupKey=read(check,'backup_settings')?.keyHash
    if(includeBackupKey&&backupKey){
      const data=readFileSync(src+'.backup.key')
      if(data.length!==32||sha(data)!==backupKey)throw Error('备份恢复密钥不匹配')
      writeFileSync(dest+'.backup.key',data,{mode:0o600,flag:'wx'})
    }
    for(const suffix of ['.key','.signing.pem']){
      const record=suffix==='.key'?aes:signing
      if(!record&&!existsSync(src+suffix))continue
      const data=readFileSync(src+suffix)
      if(suffix==='.key'){
        if(data.length!==32||aes&&sha(data)!==aes.fingerprint)throw Error('卡密密钥不匹配')
      }else{
        const key=createPrivateKey(data)
        const pin=createPublicKey(key).export({type:'spki',format:'der'}).toString('base64url')
        if(key.asymmetricKeyType!=='ed25519'||signing&&pin!==signing.pin)throw Error('签名私钥不匹配')
      }
      if(src!==dest)writeFileSync(dest+suffix,data,{mode:0o600,flag:'wx'})
    }
  }finally{check.close()}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [from,to]=process.argv.slice(2)
  if(!from||!to)throw Error('用法 node scripts/snapshot.mjs 源目录 新目录')
  await snapshot(resolve(from),resolve(to))
  console.log('数据库和配套密钥已校验并复制到',resolve(to))
}
