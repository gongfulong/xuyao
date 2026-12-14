import {DatabaseSync} from 'node:sqlite'
import {execFileSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {copyFileSync,constants,createReadStream,existsSync,lstatSync,mkdirSync,realpathSync,
  openSync,fsyncSync,closeSync,renameSync,statfsSync} from 'node:fs'
import {isAbsolute,join,resolve} from 'node:path'
import {snapshot,validateSnapshot} from './snapshot.mjs'
import {check} from './windows-package.mjs'

const dbName='keydesk.db'
const members=['','.key','.signing.pem','.backup.key']
const family=[...members,'-wal','-shm','-journal']
export function local(path){
  check(isAbsolute(path)&&/^[a-z]:[\\/]/i.test(path)&&!path.slice(2).includes(':'),'须使用本机绝对路径')
  const dir=resolve(path)
  check(dir.length>3&&realpathSync.native(dir).toLowerCase()===dir.toLowerCase()&&lstatSync(dir).isDirectory(),'目录不存在或经过了链接')
  return dir
}
function system(path,script){
  const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  try{
    execFileSync(exe,['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';$path=$env:XY_PATH;"+script],{
      env:{...process.env,XY_PATH:path},windowsHide:true,stdio:'ignore',timeout:20000})
  }catch{throw Error('请检查目录权限并确认没有其他进程占用原库')}
}
export function privateDirectory(dir){
  mkdirSync(dir)
  system(dir,`
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl=New-Object Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true,$false)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
    Set-Acl -LiteralPath $path -AclObject $acl
    if(!(Get-Acl -LiteralPath $path).AreAccessRulesProtected){throw 'ACL'}
  `)
}
export function offline(data){
  local(data)
  for(const suffix of family){
    const f=join(data,dbName+suffix)
    if(existsSync(f)){
      const s=lstatSync(f)
      check(s.isFile()&&s.nlink===1,'数据库文件类型异常')
    }
  }
  system(join(data,dbName),`
    if([IO.File]::Exists($path)){
      $handle=[IO.File]::Open($path,'Open','ReadWrite','None')
      $handle.Dispose()
    }
  `)
}
export function space(dir,bytes){
  const {bavail,bsize}=statfsSync(dir)
  check(bavail*bsize>bytes+64*1024*1024,'磁盘空间不足')
}
export function database(dir){
  const path=join(dir,dbName)
  check(existsSync(path)&&lstatSync(path).size>0,'找不到原数据库，拒绝启动空库')
  const db=new DatabaseSync(path,{readOnly:true})
  try{
    return !!db.prepare('SELECT 1 FROM admins LIMIT 1').get()
  }finally{db.close()}
}
function flush(file){
  const fd=openSync(file,'r+')
  try{fsyncSync(fd)}finally{closeSync(fd)}
}
async function checksum(file){
  const hash=createHash('sha256')
  for await(const chunk of createReadStream(file))hash.update(chunk)
  return hash.digest('hex')
}
export function identityOf(data){
  validateSnapshot(data)
  const db=new DatabaseSync(join(data,dbName),{readOnly:true})
  try{
    const pin=db.prepare('SELECT pin FROM signing_identity WHERE id=1').get()?.pin
    check(pin,'原签名身份缺失')
    return pin
  }finally{db.close()}
}
export async function preserve(root,data){
  offline(data)
  const initialized=database(data)
  const size=['','-wal'].reduce((n,s)=>{
    const f=join(data,dbName+s)
    return n+(existsSync(f)?lstatSync(f).size:0)
  },0)
  space(root,size*2)
  space(data,size*2)
  const id=randomUUID(),dir=join(root,'snapshots',id)
  await snapshot(data,dir)
  const hashes={}
  for(const suffix of members){
    const file=dbName+suffix
    if(existsSync(join(data,file))&&!existsSync(join(dir,file)))
      copyFileSync(join(data,file),join(dir,file),constants.COPYFILE_EXCL)
    if(existsSync(join(dir,file))){
      flush(join(dir,file))
      hashes[file]=await checksum(join(dir,file))
    }
  }
  return {id,hashes,initialized}
}

// A pending transition has never accepted business requests. Keep its files for inspection.
// Repeating recovery after another interruption always reads the same verified snapshot.
export async function restore(root,data,pending){
  check(/^[a-f0-9-]{36}$/.test(pending.id),'快照编号无效')
  const dir=local(join(root,'snapshots',pending.id))
  offline(data)
  check(pending.hashes[dbName],'缺少数据库校验信息')
  for(const suffix of members){
    const name=dbName+suffix,digest=pending.hashes[name]
    if(digest)check(await checksum(join(dir,name))===digest,'回退快照完整性校验失败')
  }
  validateSnapshot(dir)
  space(data,lstatSync(join(dir,dbName)).size)
  const tag='.interrupted-'+randomUUID()
  for(const suffix of family){
    const file=join(data,dbName+suffix)
    if(existsSync(file))renameSync(file,file+tag)
  }
  for(const suffix of members){
    const name=dbName+suffix,digest=pending.hashes[name]
    if(digest){
      const dest=join(data,name)
      copyFileSync(join(dir,name),dest,constants.COPYFILE_EXCL)
      flush(dest)
      check(await checksum(dest)===digest,'恢复文件校验失败')
    }
  }
  validateSnapshot(data)
  check(database(data)===pending.initialized,'原库恢复验证失败')
}

// SQLite releases an exclusive lock on process exit, including an unexpected termination.
export function lease(dir){
  const db=new DatabaseSync(join(dir,'xuyao-run.lock'))
  try{db.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE');return db}
  catch(err){db.close();if(err.errcode!==5)throw err}
}
