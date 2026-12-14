import {createPrivateKey, createPublicKey, generateKeyPairSync, hkdfSync, sign, verify} from 'node:crypto'
import {readFileSync, writeFileSync} from 'node:fs'
import {fail, hash, parseBody} from './security.mjs'

const skew=90_000
const operations=new Set(['version','trial','register','login','activate','heartbeat','logout'])
function identity(path,expected){
  const file=path+'.signing.pem'
  if(path!==':memory:'){
    try { return createPrivateKey(readFileSync(file)) }
    catch(e){if(e.code!=='ENOENT'||expected)throw Error('请恢复数据库配套的签名私钥',{cause:e})}
  }
  const {privateKey}=generateKeyPairSync('ed25519')
  if(path!==':memory:')writeFileSync(file,privateKey.export({type:'pkcs8',format:'pem'}),{flag:'wx',mode:0o600})
  return privateKey
}

function invalid(){fail('签名请求无效',401,'BAD_SIGNATURE')}
function decode(value,size){
  if(typeof value!=='string'||!value||!/^[-_a-zA-Z0-9]+$/.test(value))invalid()
  const data=Buffer.from(value,'base64url')
  if(data.toString('base64url')!==value || size && data.length!==size)invalid()
  return data
}

// Domain-separated local keys are never exposed by the client protocol.
export function protectionKeys(key){
  const ikm=key.export({format:'der',type:'pkcs8'})
  const derive=purpose=>Buffer.from(hkdfSync('sha256',ikm,'XuYao/local/v1',purpose,32))
  return {factor:derive('totp'),audit:derive('audit')}
}

export function protocol({path,one,run,transaction,now}){
  const stored=one('SELECT pin FROM signing_identity WHERE id=1')
  const key=identity(path,stored)
  const pin=createPublicKey(key).export({type:'spki',format:'der'}).toString('base64url')
  if(key.asymmetricKeyType!=='ed25519'||stored&&stored.pin!==pin)throw Error('签名私钥与数据库不匹配')
  if(!stored)transaction(()=>{
    // Never let pre-v2 bearer tokens acquire a device identity.
    run('DELETE FROM instances')
    run('UPDATE bindings SET token=NULL WHERE token IS NOT NULL')
    run('INSERT INTO signing_identity VALUES(1,?)',pin)
  })
  function open(op,{timestamp,nonce,deviceKey,payload,signature}){
    if(!operations.has(op))fail('未知接口',404)
    if(!Number.isSafeInteger(timestamp)||Math.abs(now()-timestamp)>skew)fail('请同步系统时钟',401,'CLOCK')
    decode(nonce,24)
    const der=decode(deviceKey,44),sig=decode(signature,64)
    const body=decode(payload)
    if(body.length>8192)fail('请求过大',413)
    if(der.subarray(0,12).toString('hex')!=='302a300506032b6570032100')invalid()
    const message=Buffer.from(['kd-v2-request',pin,op,timestamp,nonce,deviceKey,payload].join('\n'))
    const pub=createPublicKey({key:der,format:'der',type:'spki'})
    if(!verify(null,message,pub,sig))invalid()
    const params=parseBody(body.toString('utf8'))
    // Consume before running async work, independently of business rollbacks.
    if(!run('INSERT OR IGNORE INTO request_nonces VALUES(?,?)',nonce,timestamp+skew).changes)
      fail('请求已使用',409,'REPLAY')
    const prefix='kd-v2-response\n'+hash(message)+'\n'
    return {params,deviceKey,seal(result){
      const payload=Buffer.from(JSON.stringify(result)).toString('base64url')
      return {payload,signature:sign(null,Buffer.from(prefix+payload),key).toString('base64url')}
    }}
  }
  return {pin,open,keys:protectionKeys(key),prune:()=>run('DELETE FROM request_nonces WHERE expires<?',now())}
}
