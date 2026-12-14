import {createServer} from 'node:http'
import {normalizeIP} from './geo.mjs'
import {readFileSync} from 'node:fs'
import {fail,str,num,parseBody,random} from './security.mjs'

const file=path=>readFileSync(new URL('../'+path,import.meta.url))
const types = {'/backup.js':'text/javascript','/range.js':'text/javascript','/range.css':'text/css','/license-io.js':'text/javascript','/desk.js':'text/javascript','/desk.css':'text/css','/':'text/html','/app.js':'text/javascript','/licenses.js':'text/javascript','/sales.js':'text/javascript',
  '/style.css':'text/css','/licenses.css':'text/css','/logo.svg':'image/svg+xml','/icons.svg':'image/svg+xml'}
types['/enrollment-qr.js']='text/javascript'
types['/downloads.js']='text/javascript'
types['/statistics.js']='text/javascript'
types['/trials.js']='text/javascript'
types['/security.js']='text/javascript'
const assets = new Map(Object.entries(types).map(([path,type])=>
  [path,[type,file('web'+(path==='/'?'/index.html':path))]]))
assets.set('/download/page.css',['text/css',file('web/page.css')])
for(const name of ['/logo.svg','/icons.svg'])assets.set('/download'+name,assets.get(name))

export const sessionId=req=>req.headers.cookie?.match(/(?:^|;\s*)kd=([a-f0-9]{64})(?:;|$)/)?.[1]

export function httpServer({route,protocol,one,run,log,required,transaction,sessions,limit,now,origin,proxy,geo,trail,downloads}){
  let transfers=0
  function transfer(res){
    if(transfers>=3)fail('文件传输繁忙，请稍后重试',429,'BUSY')
    transfers++
    res.once('close',()=>{transfers--})
  }
  const server=createServer(async (req,res)=>{
    let signed,upload
    const send=(status,body,type='application/json')=>{
      if(signed)body=signed.seal(body)
      res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
        'X-Frame-Options':'DENY','Permissions-Policy':'camera=(), microphone=(), geolocation=()',
        'Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
        'Content-Security-Policy':"default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'"})
      res.end(type==='application/json'?JSON.stringify(body):body)
    }
    try {
      let addr=normalizeIP(req.socket.remoteAddress)
      if(!addr)fail('来源地址无效',403)
      const forwarded=proxy&&addr===proxy
      if(origin&&(!forwarded||req.headers.host!==new URL(origin).host||req.headers['x-forwarded-proto']!=='https'))
        fail('请通过配置的 HTTPS 地址访问',403)
      if(forwarded){
        addr=normalizeIP(req.headers['x-real-ip'])
        if(!addr)fail('代理地址无效',403)
      }
      const page=req.method==='GET'&&req.url.match(/^\/download\/page\/([a-f0-9]{64})(?:\/([1-9]\d{0,9})\/file)?$/)
      if(page){
        res.setHeader('X-Robots-Tag','noindex, nofollow')
        if(!page[2]){
          limit('page:'+addr,60)
          return send(200,downloads.page(page[1]),'text/html')
        }
      }
      if(page||(req.method==='GET'&&/^\/download\/[a-f0-9]{64}$/.test(req.url))){
        limit('download:'+addr,30)
        transfer(res)
        const item=page?downloads.file(page[1],Number(page[2])):required(one('SELECT payload,title FROM deliveries WHERE token=?',req.url.slice(10)))
        res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(item.title+'.zip'),
          'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'})
        return res.end(item.payload)
      }
      if(req.method==='GET'&&assets.has(req.url)) {
        const [type,body]=assets.get(req.url)
        return send(200,body,type)
      }
      if(req.method!=='POST'||!/^\/api\/(admin|v1|v2)\/[a-zA-Z]+$/.test(req.url)) fail('接口不存在',404)
      const source=req.headers.origin
      if(req.headers['sec-fetch-site']==='cross-site'||(origin&&req.url.startsWith('/api/admin/')&&!source)||
        (source!==undefined&&source!==(origin||'http://'+req.headers.host)))
        fail('请求来源错误',403)
      if(req.url.startsWith('/api/v1/'))fail('请升级至签名协议 v2',426,'UPGRADE_REQUIRED')
      const client=req.url.startsWith('/api/v2/')
      const location=geo.resolve(addr,forwarded?req.headers['x-region']:undefined)
      limit((client?'client:':'admin:')+addr,600)
      if(req.url==='/api/admin/upload'){
        const sid=sessionId(req)
        const session=sessions.get(sid)
        if(session&&session.until>now())upload={user:trail.account(session.name),location}
        if(!session||session.until<=now()||!one('SELECT 1 FROM admins WHERE id=1 AND name=?',session.name))fail('仅超级管理员可发布',403)
        if(req.headers['content-type']!=='application/zip'||!source)fail('发布请求无效',403)
        const app=num(Number(req.headers['x-app']))
        let title
        try{title=decodeURIComponent(req.headers['x-title']||'')}catch{fail('文件名编码无效')}
        if(/[\\/\x00-\x1f]/.test(title))fail('文件名无效')
        title=str(title,80)
        required(one('SELECT 1 FROM apps WHERE id=?',app))
        transfer(res)
        if(Number(req.headers['content-length'])>64*1024*1024)fail('单个分发包最大 64 MB',413)
        const chunks=[]
        let size=0
        for await(const chunk of req){
          size+=chunk.length
          if(size>64*1024*1024)fail('单个分发包最大 64 MB',413)
          chunks.push(chunk)
        }
        const data=Buffer.concat(chunks)
        if(data.length<22||data.readUInt32LE()!==0x04034b50)fail('无效的 ZIP 文件')
        if(sessions.get(sid)!==session||session.until<=now())fail('请重新登录',401,'LOGIN')
        const token=random()
        transaction(()=>{
          const {lastInsertRowid}=run('INSERT INTO deliveries(app,title,created,token,files,payload) VALUES(?,?,?,?,?,?)',app,title,now(),token,num(Number(req.headers['x-files']),1,5000),data)
          log(app,session.name,'发布分发包 '+title)
          trail.record({user:upload.user,app,operation:'upload',target:lastInsertRowid,location})
        })
        return send(200,{ok:true,token})
      }
      if(req.headers['content-type']?.split(';')[0]!=='application/json') fail('请使用 JSON',415)
      const max=client?12288:['/api/admin/checkImport','/api/admin/importKeys'].includes(req.url)?300000:131072
      if(Number(req.headers['content-length'])>max)fail('请求过大',413)
      const chunks=[]
      let size=0
      for await(const chunk of req){
        size+=chunk.length
        if(size>max)fail('请求过大',413)
        chunks.push(chunk)
      }
      const b=parseBody(Buffer.concat(chunks).toString('utf8'))
      const op=req.url.split('/').pop()
      if(client)signed=protocol.open(op,b)
      const result=await route(req,res,signed?.params??b,op,location,signed?.deviceKey)
      send(200,{ok:true,...result})
    } catch(e) {
      if(upload)try{trail.failure('upload',upload.user,upload.location)}catch{console.error('上传审计写入失败')}
      if(e.message.startsWith('UNIQUE constraint failed')) return send(409,{ok:false,message:'记录已存在，请检查名称或设备'})
      if(!e.status)console.error('Request failed',e.code||e.name)
      send(e.status||500,{ok:false,code:e.status?e.code:'SERVER',message:e.status?e.message:'服务内部错误'})
    }
  })
  server.maxConnections=512
  server.requestTimeout=30000
  server.headersTimeout=10000
  server.maxRequestsPerSocket=500
  server.setTimeout(60000,socket=>socket.destroy())
  return server
}
