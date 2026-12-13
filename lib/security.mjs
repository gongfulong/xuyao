import {createHash, randomBytes, scrypt, timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'

const derive = promisify(scrypt)
export const random = () => randomBytes(32).toString('hex')
export const hash = x => createHash('sha256').update(x).digest('hex')

// Bound memory even when several accounts authenticate at once.
let pending=0
export async function passwordHash(value,salt=random()){
  if(pending>=4)fail('登录服务繁忙，请稍后重试',429,'BUSY')
  pending++
  try {
    return salt+':'+(await derive(value,salt,64,{N:32768,maxmem:64*1024*1024})).toString('hex')
  } finally {pending--}
}
export function equal(a,b){
  const x=Buffer.from(a),y=Buffer.from(b)
  return x.length===y.length&&timingSafeEqual(x,y)
}
export function parseBody(text){
  let value
  try {value=JSON.parse(text, (key,v)=>{
    if(['__proto__','constructor','prototype'].includes(key))throw Error()
    return v
  })} catch {fail('无效的 JSON')}
  if(!value||typeof value!=='object'||Array.isArray(value))fail('参数格式错误')
  return value
}

export function fail(message,status=400,code='INVALID') {
  throw Object.assign(new Error(message),{status,code})
}
export function str(value,max=80,min=1) {
  if(typeof value!=='string'||value.includes('\0')||!value.isWellFormed())fail('输入内容无效')
  const trimmed=value.trim()
  if(trimmed.length<min||trimmed.length>max)fail('请检查输入内容与长度')
  return trimmed
}
export function num(value,min=1,max=2147483647) {
  if(!Number.isSafeInteger(value)||value<min||value>max) fail('数值超出范围或不是整数')
  return value
}
export function password(value) {
  if(typeof value!=='string'||!value.isWellFormed()||value.trim().length<12||value.length>128) fail('密码须为 12 至 128 个字符')
  return value
}
export function version(v) {
  if(typeof v!=='string'||!/^\d{1,6}(?:\.\d{1,6}){2,3}$/.test(v))fail('请输入三段或四段版本号')
  return v.split('.').concat(v.split('.').length===3?[0]:[]).reduce((n,p)=>n*1000000n+BigInt(p),0n)
}
