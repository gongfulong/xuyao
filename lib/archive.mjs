// Synchronous file I/O runs only in the maintenance CLI or backup worker.
import {createCipheriv,createDecipheriv,createHash,createPrivateKey,randomBytes,randomUUID} from 'node:crypto'
import {closeSync,copyFileSync,constants,existsSync,fsyncSync,fstatSync,lstatSync,mkdirSync,
  mkdtempSync,openSync,readFileSync,readSync,renameSync,rmSync,statfsSync,unlinkSync,writeFileSync,writeSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {snapshot,validateSnapshot} from '../scripts/snapshot.mjs'
import {hash} from './security.mjs'
import {protectionKeys} from './protocol.mjs'
import {auditChecks} from './audit.mjs'
import {openFactor} from './mfa.mjs'

const files=['keydesk.db','keydesk.db.key','keydesk.db.signing.pem']
const magic=Buffer.from('XUYAO001')
const headerSize=36,tagSize=16
const sizesOf=dir=>files.map(name=>{
  const path=join(dir,name)
  return existsSync(path)?lstatSync(path).size:0
})
const archiveName=/^xuyao-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.xyb$/

function requireSpace(dir,bytes){
  const {bavail,bsize}=statfsSync(dir)
  if(bavail*bsize<bytes+8*1024*1024)throw Error('space')
}
export function readKey(path){
  const stat=lstatSync(path)
  if(!stat.isFile()||stat.size!==32)throw Error('key')
  return readFileSync(path)
}
function write(fd,buf){
  for(let offset=0;offset<buf.length;){
    const count=writeSync(fd,buf,offset,buf.length-offset)
    if(!count)throw Error('write')
    offset+=count
  }
}
function read(fd,bytes){
  const buf=Buffer.allocUnsafe(bytes)
  for(let offset=0;offset<bytes;){
    const count=readSync(fd,buf,offset,bytes-offset)
    if(!count)throw Error('truncated')
    offset+=count
  }
  return buf
}
function transfer(fd,bytes,consume){
  while(bytes>0){
    const chunk=read(fd,Math.min(bytes,1024*1024))
    consume(chunk)
    bytes-=chunk.length
  }
}
function withFile(path,mode,action){
  const fd=openSync(path,mode,0o600)
  try{
    const result=action(fd)
    if(mode==='wx')fsyncSync(fd)
    return result
  }finally{closeSync(fd)}
}
function checksum(path){
  const digest=createHash('sha256')
  withFile(path,'r',fd=>transfer(fd,fstatSync(fd).size,chunk=>digest.update(chunk)))
  return digest.digest('hex')
}

// Fixed file order. No paths from the archive are used for extraction.
// Authenticated header = format, random IV, three file lengths (8/4/4 bytes).
function encrypt(dir,path,key){
  const lengths=sizesOf(dir)
  const header=Buffer.alloc(headerSize)
  magic.copy(header)
  const iv=randomBytes(12)
  iv.copy(header,8)
  header.writeBigUInt64BE(BigInt(lengths[0]),20)
  header.writeUInt32BE(lengths[1],28)
  header.writeUInt32BE(lengths[2],32)
  const cipher=createCipheriv('aes-256-gcm',key,iv)
  cipher.setAAD(header)
  withFile(path,'wx',out=>{
    write(out,header)
    lengths.forEach((length,i)=>{
      if(length)withFile(join(dir,files[i]),'r',fd=>transfer(fd,length,chunk=>write(out,cipher.update(chunk))))
    })
    write(out,cipher.final())
    write(out,cipher.getAuthTag())
  })
}

function decrypt(path,dir,key){
  withFile(path,'r',fd=>{
    const header=read(fd,headerSize)
    if(!header.subarray(0,8).equals(magic))throw Error('format')
    const lengths=[Number(header.readBigUInt64BE(20)),header.readUInt32BE(28),header.readUInt32BE(32)]
    const total=lengths.reduce((a,b)=>a+b)
    if(!lengths[0]||![0,32].includes(lengths[1])||!lengths[2]||lengths[2]>4096||
      total+headerSize+tagSize!==fstatSync(fd).size)throw Error('size')
    requireSpace(dir,total)
    const cipher=createDecipheriv('aes-256-gcm',key,header.subarray(8,20))
    cipher.setAAD(header)
    // Private scratch only. Nothing reads or publishes plaintext until final() succeeds.
    lengths.forEach((length,i)=>{
      if(length)withFile(join(dir,files[i]),'wx',out=>transfer(fd,length,chunk=>write(out,cipher.update(chunk))))
    })
    cipher.setAuthTag(read(fd,tagSize))
    cipher.final()
  })
  validateSnapshot(dir)
  const db=new DatabaseSync(join(dir,files[0]),{readOnly:true})
  try{
    if(db.prepare('SELECT keyHash FROM backup_settings WHERE id=1').get()?.keyHash!==hash(key)||
      !db.prepare('SELECT pin FROM signing_identity WHERE id=1').get())throw Error('identity')
    // Only an untouched wallet may lack a ledger. A NULL closing balance is invalid.
    const mismatch=db.prepare(`SELECT 1 FROM wallets w LEFT JOIN ledger last
      ON last.id=(SELECT id FROM ledger WHERE agent=w.id ORDER BY id DESC LIMIT 1)
      WHERE (last.id IS NULL AND (w.balance<>0 OR w.spent<>0))
         OR (last.id IS NOT NULL AND last.balance IS NOT w.balance) LIMIT 1`).get()
    if(mismatch)throw Error('ledger')
    const one=(sql,...v)=>db.prepare(sql).get(...v)
    const all=(sql,...v)=>db.prepare(sql).all(...v)
    if(one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='admin_security'")){
      const keys=protectionKeys(createPrivateKey(readFileSync(join(dir,files[2]))))
      for(const row of db.prepare('SELECT identity,secret FROM admin_security WHERE secret IS NOT NULL').iterate())
        openFactor(row,keys.factor)
      for(const result of auditChecks({one,all},keys.audit))if(result&&!result.valid)throw Error('audit')
    }
    // Authenticate every exportable card and trial code. Legacy digest-only cards remain untouched.
    let material
    let query='SELECT sealed,digest FROM cards WHERE sealed IS NOT NULL'
    if(one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='trial_codes'"))
      query+=' UNION ALL SELECT sealed,digest FROM trial_codes WHERE sealed IS NOT NULL'
    for(const row of db.prepare(query).iterate()){
      material??=readKey(join(dir,files[1]))
      const buf=Buffer.from(row.sealed)
      const decipher=createDecipheriv('aes-256-gcm',material,buf.subarray(0,12))
      decipher.setAAD(Buffer.from(row.digest))
      decipher.setAuthTag(buf.subarray(12,28))
      decipher.update(buf.subarray(28))
      decipher.final()
    }
  }finally{db.close()}
}

export function recover(path,keyPath,destination){
  if(destination&&existsSync(destination))throw Error('目标目录已存在')
  const key=readKey(keyPath)
  const parent=destination?dirname(resolve(destination)):tmpdir()
  const dir=mkdtempSync(join(parent,'.xuyao-restore-'))
  let published=false
  try{
    decrypt(path,dir,key)
    if(!destination)return
    writeFileSync(join(dir,'keydesk.db.backup.key'),key,{mode:0o600,flag:'wx'})
    // A restored installation must not resume jobs or prune another installation's archives.
    const db=new DatabaseSync(join(dir,files[0]))
    try{
      db.exec(`BEGIN IMMEDIATE;
        UPDATE backup_settings SET frequency='off',remote=0,due=NULL;
        UPDATE backup_jobs SET status='archived' WHERE status='running';
        UPDATE backup_jobs SET removed=0 WHERE removed IS NULL;
        COMMIT;`)
    }finally{db.close()}
    if(existsSync(destination))throw Error('目标目录已存在')
    renameSync(dir,destination)
    published=true
  }finally{
    if(!published)rmSync(dir,{recursive:true,force:true})
  }
}

function replicate(local,remote,file,digest){
  if(!lstatSync(join(remote,'.xuyao-target')).isFile())throw Error('target')
  const dest=join(remote,file),part=dest+'.part'
  requireSpace(remote,lstatSync(local).size)
  copyFileSync(local,part,constants.COPYFILE_EXCL)
  try{
    if(checksum(part)!==digest||existsSync(dest))throw Error('copy')
    renameSync(part,dest)
  }catch(e){unlinkSync(part);throw e}
}

// Only a random work directory recorded by this installation may be removed.
function scratchPath(dir,token){
  if(!/^[0-9a-f]{32}$/.test(token))throw Error('scratch')
  const root=resolve(dir),path=join(root,'.xuyao-backup-'+token)
  if(dirname(path)!==root)throw Error('scratch')
  return path
}
export function cleanScratch(dir,token){
  const path=scratchPath(dir,token)
  if(!existsSync(path))return
  if(!lstatSync(path).isDirectory())throw Error('scratch')
  rmSync(path,{recursive:true,force:true,maxRetries:3})
}

export async function makeArchive({dir,token,keyHash,remote,remoteRequired,prune}){
  const key=readKey(join(dir,'keydesk.db.backup.key'))
  if(hash(key)!==keyHash)throw Error('key')
  const root=join(dir,'backups')
  mkdirSync(root,{recursive:true,mode:0o700})
  const file='xuyao-'+randomUUID()+'.xyb',local=join(root,file)
  const bytes=lstatSync(join(dir,files[0])).size
  requireSpace(root,bytes*2)
  const scratch=scratchPath(dir,token)
  mkdirSync(scratch,{mode:0o700})
  const part=join(scratch,file)
  let digest
  try{
    const plain=join(scratch,'snapshot')
    await snapshot(dir,plain,{includeBackupKey:false})
    encrypt(plain,part,key)
    rmSync(plain,{recursive:true})
    mkdirSync(plain,{mode:0o700})
    decrypt(part,plain,key)
    digest=checksum(part)
    renameSync(part,local)
  }finally{cleanScratch(dir,token)}
  const result={file,checksum:digest,bytes:lstatSync(local).size,reason:'',removed:[]}
  if(remoteRequired){
    if(!remote)return {...result,reason:'remote'}
    try{replicate(local,remote,file,digest)}
    catch{return {...result,reason:'remote'}}
  }
  // Only expire previously recorded local files. Never enumerate or delete remote files.
  for(const old of prune){
    if(!archiveName.test(old.file))continue
    try{unlinkSync(join(root,old.file))}
    catch(e){if(e.code!=='ENOENT'){result.reason='prune';break}}
    result.removed.push(old.id)
  }
  return result
}
