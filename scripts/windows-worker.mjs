// One worker per release keeps module caches separate. No public traffic before commit.
import {parentPort,workerData} from 'node:worker_threads'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {randomBytes} from 'node:crypto'
import {request} from 'node:http'
import {once} from 'node:events'

const {dir,data,port}=workerData
const {createDesk}=await import(pathToFileURL(join(dir,'server.mjs')))
const {server,setupKey,startJobs}=createDesk(join(data,'keydesk.db'),Date.now,{
  geoFile:process.env.GEO_IP_FILE,remoteDir:process.env.BACKUP_REMOTE_DIR,deferJobs:true
})
if(typeof startJobs!=='function')throw Error('任务调度器不兼容')
const challenge=randomBytes(32).toString('hex')
const [serve]=server.listeners('request')
let active=false
server.removeListener('request',serve)
server.on('request',(req,res)=>{
  if(active||req.headers['x-xuyao-check']===challenge)return serve(req,res)
  res.writeHead(503,{'Connection':'close','Cache-Control':'no-store'})
  res.end()
})
server.listen(port,'127.0.0.1')
await once(server,'listening')
const origin=process.env.PUBLIC_ORIGIN
const headers={'content-type':'application/json','x-xuyao-check':challenge}
if(origin)Object.assign(headers,{origin,host:new URL(origin).host,'x-forwarded-proto':'https','x-real-ip':'127.0.0.1'})
const req=request({method:'POST',host:'127.0.0.1',port,path:'/api/admin/info',headers,agent:false})
req.end('{}')
const [res]=await once(req,'response')
let text=''
for await(const chunk of res)text+=chunk
const info=JSON.parse(text)
if(res.statusCode!==200||!info.ok||info.setup!==Boolean(setupKey))throw Error('health')
// Initialize jobs while rollback is still possible, but never trigger a backup before activation.
startJobs(()=>active)
parentPort.on('message',action=>{
  if(action==='activate'&&!active){
    active=true
    if(setupKey)console.log('Setup code / 首次初始化码  '+setupKey)
    parentPort.postMessage('online')
  }else if(action==='stop'){
    active=false
    server.close(()=>parentPort.close())
  }
})
parentPort.postMessage({ready:true,setup:info.setup})
