import {createHash,createPublicKey,sign,verify} from 'node:crypto'
import {lstatSync,readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

// Format 1 has a closed file list. A package cannot change the launcher, trust pin or data.
const files=['server.mjs','db.sql','package.json','LICENSE',
  ...'recover-owner restore snapshot'.split(' ').map(x=>'scripts/'+x+'.mjs'),
  ...'accounts archive audit backup-worker backup downloads geo http licensing mfa protocol security statistics storage trials'
    .split(' ').map(x=>'lib/'+x+'.mjs'),
  ...'app backup desk downloads enrollment-qr license-io licenses range sales security statistics trials'
    .split(' ').map(x=>'web/'+x+'.js'),
  ...'desk.css icons.svg index.html licenses.css logo.svg page.css range.css style.css'.split(' ').map(x=>'web/'+x)]
const magic=Buffer.from('XUYAO-WIN-1\n')
export const maxSize=32*1024*1024
export const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
export function check(ok,message){
  if(!ok)throw Error(message)
}
export function readFile(path,max=maxSize){
  const stat=lstatSync(path)
  check(stat.isFile()&&stat.size>0&&stat.size<=max,'文件类型或大小无效')
  return readFileSync(path)
}
function parts(version){
  check(typeof version==='string'&&/^(0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/.test(version),'软件版本格式无效')
  return version.split('.').reduce((n,x)=>n*1000000n+BigInt(x),0n)
}
export function pin(path){
  const pem=readFile(path,4096).toString()
  check(pem.startsWith('-----BEGIN PUBLIC KEY-----'),'请选择发布公钥 PEM')
  const key=createPublicKey(pem)
  check(key.asymmetricKeyType==='ed25519','发布公钥须为 Ed25519')
  return key.export({type:'spki',format:'pem'})
}
function packageVersion(bytes){
  const {name,version}=JSON.parse(bytes)
  check(name==='keydesk','软件标识不匹配')
  parts(version)
  return version
}
export function collect(dir){
  const entries=files.map(name=>{
    const bytes=readFile(join(dir,name))
    return {name,sha256:sha(bytes),data:bytes.toString('base64')}
  })
  return {version:packageVersion(Buffer.from(entries[2].data,'base64')),entries}
}
export function bundle(dir,key){
  check(key.type==='private'&&key.asymmetricKeyType==='ed25519','发布签名需要 Ed25519 私钥')
  const body=Buffer.concat([magic,Buffer.from(JSON.stringify(collect(dir)))])
  check(body.length+64<=maxSize,'更新包过大')
  return Buffer.concat([sign(null,body,key),body])
}
export function unpack(bytes,publicKey,current){
  check(publicKey,'请先在停机时固定可信发布公钥')
  check(bytes.length>64&&bytes.length<=maxSize,'更新包大小无效')
  const body=bytes.subarray(64)
  check(verify(null,body,publicKey,bytes.subarray(0,64)),'更新包签名无效')
  check(body.subarray(0,magic.length).equals(magic),'不支持此更新格式')
  const pkg=JSON.parse(body.subarray(magic.length))
  check(parts(pkg.version)>parts(current),'拒绝重复安装或降级')
  validate(pkg)
  return pkg
}
function validate({version,entries}){
  check(Array.isArray(entries)&&entries.length===files.length,'更新文件清单不完整')
  return entries.map(({name,sha256,data},i)=>{
    check(name===files[i]&&typeof data==='string','更新文件路径无效')
    const bytes=Buffer.from(data,'base64')
    check(bytes.length&&bytes.toString('base64')===data&&sha(bytes)===sha256,'更新文件校验失败')
    if(name==='package.json')check(packageVersion(bytes)===version,'更新版本不一致')
    return bytes
  })
}
export function stage(dir,pkg){
  const bytes=validate(pkg)
  mkdirSync(dir)
  for(const folder of ['scripts','lib','web'])mkdirSync(join(dir,folder))
  files.forEach((name,i)=>writeFileSync(join(dir,name),bytes[i],{flag:'wx',flush:true}))
  const digest=sha(JSON.stringify(pkg.entries.map(x=>x.sha256)))
  verifyTree(dir,digest)
  return digest
}
export function verifyTree(dir,digest){
  const hashes=files.map(name=>sha(readFile(join(dir,name))))
  check(sha(JSON.stringify(hashes))===digest,'安装文件完整性校验失败')
}
