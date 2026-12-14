import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:https'
import {request} from 'node:http'
import {createServer as tcp} from 'node:net'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'

const local='127.0.0.1'
export async function freePort(){
  const socket=tcp()
  socket.listen(0,local)
  await once(socket,'listening')
  const {port}=socket.address()
  await new Promise(done=>socket.close(done))
  assert.notEqual(port,8787)
  return port
}

export function platform(){
  if(process.platform!=='win32')return process.platform
  const key='HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion'
  const installation=execFileSync(join(process.env.SystemRoot,'System32','reg.exe'),
    ['query',key,'/v','InstallationType'],{encoding:'utf8',windowsHide:true})
  if(/REG_SZ\s+Server/i.test(installation))return 'windows-server'
  assert.match(installation,/REG_SZ\s+Client/i)
  return 'windows'
}

// One test-only certificate, trusted by this test client only. No filesystem or OS certificate store.
function certificate(){
  const code=`
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
import datetime, ipaddress, json
now = datetime.datetime.now(datetime.timezone.utc)
key = ec.generate_private_key(ec.SECP256R1())
name = x509.Name([x509.NameAttribute(x509.oid.NameOID.COMMON_NAME, 'XuYao isolated test')])
cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
        .public_key(key.public_key()).serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(minutes=5))
        .not_valid_after(now + datetime.timedelta(hours=1))
        .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]), False)
        .sign(key, hashes.SHA256()))
pem = serialization.Encoding.PEM
print(json.dumps(dict(cert=cert.public_bytes(pem).decode(),
    key=key.private_bytes(pem, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode())))
`
  return JSON.parse(execFileSync(process.env.PYTHON||(process.platform==='win32'?'python':'python3'),
    ['-B','-c',code],{windowsHide:true,timeout:15000,stdio:['ignore','pipe','pipe']}))
}

export async function host(cwd,port,env){
  const tls=certificate()
  let restricted=false,child,output,exit
  const edge=createServer(tls,(req,res)=>{
    const publicPath=req.url.startsWith('/api/v2/')||req.url.startsWith('/download/')
    if(restricted&&!publicPath){res.writeHead(403);res.end();return}
    const headers={...req.headers,'x-real-ip':req.socket.remoteAddress,'x-forwarded-proto':'https'}
    delete headers['x-region']
    const upstream=request({host:local,port,path:req.url,method:req.method,headers,agent:false},reply=>{
      res.writeHead(reply.statusCode,reply.headers)
      reply.pipe(res)
    })
    upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()})
    req.pipe(upstream)
  })
  edge.listen(0,local)
  await once(edge,'listening')
  const base='https://'+local+':'+edge.address().port
  const data=join(cwd,'data'),restored=join(cwd,'recovered')
  async function stop(){
    if(!child)return
    child.kill()
    await exit
    child=null
  }
  async function start(recovery=false){
    await stop()
    output=''
    child=spawn(process.execPath,['server.mjs'],{cwd,windowsHide:true,stdio:['ignore','pipe','pipe'],
      env:{...env,HOST:local,PORT:String(port),DATA_DIR:recovery?restored:data,NODE_ENV:'production',
        TRUSTED_PROXY:local,PUBLIC_ORIGIN:base}})
    exit=once(child,'exit')
    child.stdout.on('data',b=>{output+=b.toString()})
    child.stderr.resume()
    for(let i=0;i<200;i++){
      assert.equal(child.exitCode,null,'服务启动失败')
      if(output.includes(base)&& (recovery||output.includes('Setup code')||i>10))return output
      await delay(50)
    }
    throw Error('服务启动超时')
  }
  async function restore(file){
    await stop()
    const args=[join(data,'backups',file),join(data,'keydesk.db.backup.key')]
    for(const task of [['verify',...args],['restore',...args,restored]])
      execFileSync(process.execPath,['scripts/restore.mjs',...task],{cwd,env,windowsHide:true,stdio:'pipe',timeout:30000})
  }
  async function close(){
    await stop()
    await new Promise(done=>edge.close(done))
  }
  return {base,ca:tls.cert,start,restore,close,restrict:value=>{restricted=value}}
}
