import {parseArgs} from 'node:util'
import {copyFileSync,existsSync,mkdirSync,renameSync,writeFileSync} from 'node:fs'
import {dirname,isAbsolute,join,resolve,relative} from 'node:path'
import {randomUUID} from 'node:crypto'
import {check,collect,pin,readFile,sha,unpack} from './windows-package.mjs'
import {lease,local,offline,privateDirectory} from './windows-store.mjs'
import {manage,portFree,release,request,stateStore} from './windows-manager.mjs'

const source=resolve(import.meta.dirname,'..')
const {values:opts,positionals:[action,...extra]}=parseArgs({allowPositionals:true,options:{
  root:{type:'string'},data:{type:'string'},key:{type:'string'},port:{type:'string'},
  package:{type:'string'},serve:{type:'boolean'}
}})
const allowed={install:['data','port','key','serve'],trust:['key'],update:['package'],start:[],stop:[],status:[]}
const config=['NODE_ENV','PUBLIC_ORIGIN','TRUSTED_PROXY','SECURE_COOKIE','GEO_IP_FILE','TRUST_LOCAL_REGION','BACKUP_REMOTE_DIR']
function settings(){
  const env={}
  for(const key of config)if(process.env[key])env[key]=process.env[key]
  if(env.NODE_ENV==='production'||env.PUBLIC_ORIGIN||env.TRUSTED_PROXY)
    check(env.TRUSTED_PROXY==='127.0.0.1'&&env.PUBLIC_ORIGIN?.startsWith('https://')&&
      new URL(env.PUBLIC_ORIGIN).origin===env.PUBLIC_ORIGIN,'正式部署需配置 HTTPS 来源和本机回环代理')
  for(const key of ['GEO_IP_FILE','BACKUP_REMOTE_DIR'])if(env[key])check(isAbsolute(env[key]),'地区库和备份目标须使用绝对路径')
  return env
}
function launcher(action){
  const node=process.execPath.replaceAll('%','%%%%')
  return ['@echo off','setlocal DisableDelayedExpansion','chcp 65001 >nul',
    `"${node}" "%~dp0scripts\\windows.mjs" ${action}`,'if errorlevel 1 (pause & exit /b 1)',''].join('\r\n')
}
function same(a,b){return relative(a,b)===''}
async function install(root){
  const port=Number(opts.port??process.env.PORT??8787)
  check(Number.isInteger(port)&&port>=1&&port<=65535,'端口无效')
  const env=settings()
  if(!opts.data)check(!process.env.DATA_DIR&&!existsSync(join(source,'data','keydesk.db')),
    '发现已有数据配置，请先停服并显式指定 --data 原目录')
  const data=opts.data?local(opts.data):join(root,'data')
  if(opts.data){
    check(existsSync(join(data,'keydesk.db'))&&(relative(data,root).startsWith('..\\')||isAbsolute(relative(data,root))),'接入旧库需要独立的原数据目录')
    offline(data)
  }
  const publicKey=opts.key?pin(opts.key):null
  await portFree(port)
  check(existsSync(join(source,'LICENSE')),'请使用完整源码包安装')
  const pkg=collect(source)
  const tmp=root+'.install-'+randomUUID()
  privateDirectory(tmp)
  for(const dir of ['scripts','snapshots','releases'])mkdirSync(join(tmp,dir))
  if(!opts.data)mkdirSync(join(tmp,'data'))
  for(const file of ['windows','windows-worker','windows-manager','windows-store','windows-package','snapshot']){
    const name=join('scripts',file+'.mjs')
    copyFileSync(join(source,name),join(tmp,name))
  }
  for(const op of ['start','update'])writeFileSync(join(tmp,op+'.cmd'),launcher(op),{flag:'wx',flush:true})
  const initial=release(tmp,pkg)
  stateStore(tmp,{initial,env,publicKey,data,port,adopt:!!opts.data}).db.close()
  check(!existsSync(root),'安装目录已存在')
  renameSync(tmp,root)
}
async function main(){
  check(process.platform==='win32'&&Number(process.versions.node.split('.')[0])>=24,'需要 Windows 和 Node.js 24 或更高版本')
  check(Object.hasOwn(allowed,action)&&!extra.length&&Object.keys(opts).every(k=>k==='root'||allowed[action].includes(k)),
    '用法 windows.mjs install | trust | start | update | stop | status')
  const root=opts.root??(action==='install'?join(process.env.LOCALAPPDATA,'XuYao'):source)
  check(isAbsolute(root)&&resolve(root)===root&&/^[A-Za-z]:\\/.test(root)&&!root.slice(2).includes(':'),'安装路径须为本机规范绝对路径')
  local(dirname(root))
  if(action==='install'&&!existsSync(root)){
    check(!process.env.HOST||process.env.HOST==='127.0.0.1','仅支持回环监听')
    check(!opts.data||!process.env.DATA_DIR||same(opts.data,process.env.DATA_DIR),'DATA_DIR 与原数据目录不符')
    check(!opts.port||!process.env.PORT||Number(opts.port)===Number(process.env.PORT),'PORT 与指定值不符')
    await install(root)
  }
  local(root)
  check(existsSync(join(root,'manager.db')),'此目录不是托管安装，已拒绝覆盖')
  const store=stateStore(root)
  const {db,state,save}=store
  let lock
  try{
    const {active,data,port,env,publicKey}=state
    local(data)
    check(!process.env.DATA_DIR||same(process.env.DATA_DIR,data),'DATA_DIR 与安装记录不符')
    check(!process.env.PORT||Number(process.env.PORT)===port,'PORT 与安装记录不符')
    check(!process.env.HOST||process.env.HOST==='127.0.0.1','托管安装仅允许回环监听')
    for(const k of config)if(process.env[k])check(process.env[k]===env[k],'环境与安装记录不符 '+k)
    if(action==='install'){
      check((!opts.data||same(opts.data,data))&&(!opts.port||Number(opts.port)===port)&&(!opts.key||pin(opts.key)===publicKey),
        '已有安装配置不同，拒绝覆盖')
    }
    const bytes=action==='update'?readFile(opts.package??join(root,'update.xyu')):null
    if(bytes)unpack(bytes,publicKey,active?.version)
    lock=lease(data)
    if(action==='status'){
      console.log(JSON.stringify({version:active?.version,port,data,running:!lock,pending:!!state.pending,
        fingerprint:publicKey?sha(publicKey):null}))
      return
    }
    if(!lock){
      if(action==='stop'||bytes)return await request(store,action,bytes)
      throw Error('实例正在运行或维护中')
    }
    if(action==='stop')return
    if(action==='trust'){
      check(opts.key&&!publicKey&&!state.pending,'仅可在停服后首次固定发布公钥')
      const key=pin(opts.key)
      save({publicKey:key})
      console.log('已固定发布公钥，PEM SHA-256',sha(key))
      return
    }
    console.log('安装目录',root,'数据目录',data,'端口',port)
    await manage(root,store,bytes,action==='start'||!!opts.serve)
    console.log('当前安装版本',state.active.version)
  }finally{lock?.close();db.close()}
}
main().catch(err=>{
  console.error('序钥维护失败',err.code||err.message)
  process.exitCode=1
})
