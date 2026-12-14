import {createPrivateKey,createPublicKey,generateKeyPairSync,randomBytes,sign,verify,createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'

export function deviceIdentity(file){
  let key
  try{key=createPrivateKey(readFileSync(file))}
  catch(e){
    if(e.code!=='ENOENT')throw e
    key=generateKeyPairSync('ed25519').privateKey
    writeFileSync(file,key.export({type:'pkcs8',format:'pem'}),{flag:'wx',mode:0o600})
  }
  if(key.asymmetricKeyType!=='ed25519')throw Error('设备私钥类型错误')
  return key
}

export function signedRequest(op,data,pin,key,timestamp=Date.now()){
  const server=createPublicKey({key:Buffer.from(pin,'base64url'),type:'spki',format:'der'})
  if(server.asymmetricKeyType!=='ed25519'||server.export({type:'spki',format:'der'}).toString('base64url')!==pin)
    throw Error('请配置正确的服务端验签公钥')
  const nonce=randomBytes(24).toString('base64url')
  const deviceKey=createPublicKey(key).export({type:'spki',format:'der'}).toString('base64url')
  const payload=Buffer.from(JSON.stringify(data)).toString('base64url')
  const message=Buffer.from(['kd-v2-request',pin,op,timestamp,nonce,deviceKey,payload].join('\n'))
  const signature=sign(null,message,key).toString('base64url')
  const digest=createHash('sha256').update(message).digest('hex')
  return {
    body:JSON.stringify({timestamp,nonce,deviceKey,payload,signature}),
    open(reply){
      const input=Buffer.from('kd-v2-response\n'+digest+'\n'+reply?.payload)
      if(typeof reply?.signature!=='string'||typeof reply.payload!=='string'||
        !verify(null,input,server,Buffer.from(reply.signature,'base64url')))throw Error('服务端签名验证失败')
      return JSON.parse(Buffer.from(reply.payload,'base64url').toString('utf8'))
    }
  }
}

export class KeyDesk {
  #token
  #key
  #pin
  constructor(base,app,device,{pin,keyFile,version='1.0.0',instance='default'}){
    this.base=new URL('/api/v2/',base)
    if(this.base.protocol!=='https:'&&!(this.base.protocol==='http:'&&['127.0.0.1','[::1]'].includes(this.base.hostname)))
      throw Error('必须使用 HTTPS')
    if(!pin||!keyFile||this.base.username||this.base.password)throw Error('请检查服务地址、公钥和设备私钥路径')
    this.#pin=pin
    this.#key=deviceIdentity(keyFile)
    this.params={app,device,version,instance}
  }
  async #post(op,extra={}){
    const req=signedRequest(op,{...this.params,...extra},this.#pin,this.#key)
    const res=await fetch(new URL(op,this.base),{
      method:'POST',headers:{'Content-Type':'application/json'},body:req.body,
      signal:AbortSignal.timeout(8000),redirect:'error'
    })
    const result=req.open(await res.json())
    if(!res.ok||result.ok!==true)throw Object.assign(Error(result.message),{code:result.code})
    return result
  }
  release(){return this.#post('version')}
  async trial(trialCode){
    const result=await this.#post('trial',{trialCode})
    if(trialCode!==undefined&&(!Number.isSafeInteger(result.claim)||result.claim<1))throw Error('服务未返回试用领取编号')
    return result
  }
  async trialStatus(claim){
    if(!Number.isSafeInteger(claim)||claim<1)throw Error('领取编号无效')
    const result=await this.#post('trial',{claim})
    if(result.claim!==claim)throw Error('试用领取编号不匹配')
    return result
  }
  async #login(op,data){
    this.#token=null
    const result=await this.#post(op,data)
    this.#token=result.token
    return result
  }
  activate(key){return this.#login('activate',{key})}
  register(name,password,key){return this.#login('register',{name,password,key})}
  login(name,password){return this.#login('login',{name,password})}
  async heartbeat(){
    const token=this.#token
    if(!token)throw Error('请先激活')
    try{return await this.#post('heartbeat',{token})}
    catch(e){if(this.#token===token)this.#token=null;throw e}
  }
  async logout(){
    const token=this.#token
    this.#token=null
    if(token)return this.#post('logout',{token})
  }
}
