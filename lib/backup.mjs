import {randomBytes} from 'node:crypto'
import {existsSync,writeFileSync} from 'node:fs'
import {basename,dirname,isAbsolute,join} from 'node:path'
import {Worker} from 'node:worker_threads'
import {cleanScratch,readKey} from './archive.mjs'
import {fail,hash,num} from './security.mjs'

const hourMs=3600000,dayMs=24*hourMs
const messages={
  interrupted:'上次备份异常中断，请重新备份',
  scratch:'备份暂存文件清理失败，请检查数据目录权限',
  key:'恢复密钥缺失或不匹配，请找回原文件',
  failed:'备份或恢复验证失败，请检查数据、密钥及目录权限',
  ledger:'余额与末笔流水不一致，请核对账本',
  space:'备份空间不足，请清理磁盘或扩容',
  remote:'本地已验证，异地复制失败，请检查挂载和权限',
  prune:'本地已验证，旧备份清理失败，请检查目录权限'
}

// The persisted deadline is an absolute timestamp. All wall times are Beijing time.
export function nextBackup(cfg,now){
  if(cfg.frequency==='off')return null
  const offset=8*hourMs
  const local=now+offset
  const hourly=cfg.frequency==='hourly',weekly=cfg.frequency==='weekly'
  const period=hourly?hourMs:weekly?7*dayMs:dayMs
  let next=Math.floor(local/(hourly?hourMs:dayMs))*(hourly?hourMs:dayMs)+cfg.minute*60000
  if(!hourly)next+=cfg.hour*hourMs
  if(weekly)next+=(cfg.weekday-(new Date(local).getUTCDay()||7)+7)%7*dayMs
  return next-offset+(next<=local?period:0)
}

function execute(workerData){
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./backup-worker.mjs',import.meta.url),{workerData,env:{}})
    worker.once('message',resolve)
    worker.once('error',reject)
    worker.once('exit',()=>reject(Error('备份任务退出')))
  })
}

export function backups({path,store,now,log,initialized,remoteDir,trail,deferJobs=false}){
  const {one,all,run,transaction}=store
  const available=basename(path)==='keydesk.db'
  const dir=dirname(path)
  const config=()=>one('SELECT * FROM backup_settings WHERE id=1')
  const target=remoteDir&&isAbsolute(remoteDir)?remoteDir:null
  let active,timer,closed=false
  function alert(){
    const job=one("SELECT reason FROM backup_jobs WHERE status<>'running' ORDER BY id DESC LIMIT 1")
    return messages[job?.reason]||''
  }
  function status(before){
    const {frequency,hour,minute,weekday,keep,maxDays,remote,due}=config()
    const settings={frequency,hour,minute,weekday,keep,maxDays,remote,due}
    const rows=all(`SELECT id,started,finished,source,status,reason,file,bytes,checksum,remote,removed
      FROM backup_jobs WHERE id<? ORDER BY id DESC LIMIT 11`,before===undefined?Number.MAX_SAFE_INTEGER:num(before))
    const jobs=rows.slice(0,10).map(row=>({...row,reason:messages[row.reason]||''}))
    return {settings,jobs,more:rows.length>10,available,remoteAvailable:!!target,busy:!!active,alert:alert()}
  }
  function save(b,actor,location){
    if(!['off','daily','weekly','hourly'].includes(b.frequency))fail('请选择有效的备份周期')
    const hour=num(b.hour,0,23),minute=num(b.minute,0,59),weekday=num(b.weekday,1,7)
    const keep=num(b.keep,1,365),maxDays=num(b.maxDays??0,0,3650),remote=num(b.remote,0,1)
    if(remote&&!target)fail('请先在服务端配置异地备份目录')
    const due=nextBackup({frequency:b.frequency,hour,minute,weekday},now())
    transaction(()=>{
      run('UPDATE backup_settings SET frequency=?,hour=?,minute=?,weekday=?,keep=?,maxDays=?,remote=?,due=? WHERE id=1',
        b.frequency,hour,minute,weekday,keep,maxDays,remote,due)
      log(null,actor,'修改自动备份计划')
      trail.record({user:trail.account(actor),operation:'backupSave',location})
    })
  }
  function ensureKey(fingerprint){
    const file=join(dir,'keydesk.db.backup.key')
    if(!fingerprint&&!existsSync(file))writeFileSync(file,randomBytes(32),{mode:0o600,flag:'wx'})
    const actual=hash(readKey(file))
    if(fingerprint&&fingerprint!==actual)throw Error('key')
    if(!fingerprint)run('UPDATE backup_settings SET keyHash=? WHERE id=1',actual)
    return actual
  }
  function finish(id,actor,result){
    const {file=null,reason='',bytes=null,checksum=null,removed=[]}=result
    const status=file?(reason?'warning':'success'):'failed'
    if(reason)console.error('序钥备份提醒 #'+id,messages[reason])
    transaction(()=>{
      for(const old of removed)run('UPDATE backup_jobs SET removed=? WHERE id=?',now(),old)
      run('UPDATE backup_jobs SET finished=?,status=?,reason=?,file=?,bytes=?,checksum=?,scratch=NULL WHERE id=?',
        now(),status,reason,file,bytes,checksum,id)
      log(null,actor,'备份 #'+id+' · '+(messages[reason]||'恢复验证通过'))
      trail.record({operation:'backupFinish',target:id,result:reason?'failed':'ok',detail:messages[reason]||'',alert:!!reason})
    })
  }
  async function perform(id,cfg,actor,token){
    let keyHash
    try{keyHash=ensureKey(cfg.keyHash)}
    catch{return finish(id,actor,{reason:'key'})}
    const cutoff=cfg.maxDays?now()-cfg.maxDays*dayMs:0
    const prune=all(`SELECT id,file,started FROM backup_jobs WHERE file IS NOT NULL AND removed IS NULL
      ORDER BY id DESC`).filter((row,i)=>i>=cfg.keep-1||row.started<cutoff)
    const result=await execute({dir,token,keyHash,remote:target,remoteRequired:cfg.remote,prune})
      .catch(()=>({reason:'failed'}))
    try{cleanScratch(dir,token)}catch{result.reason='scratch'}
    finish(id,actor,result)
  }
  function start(cfg,actor,scheduled,location){
    const time=now(),token=randomBytes(16).toString('hex')
    const id=transaction(()=>{
      if(scheduled)run('UPDATE backup_settings SET due=? WHERE id=1',nextBackup(cfg,time))
      const source=scheduled?'scheduled':'manual'
      const row=run("INSERT INTO backup_jobs(started,source,status,remote,scratch) VALUES(?,?,'running',?,?)",time,source,cfg.remote,token)
      log(null,actor,scheduled?'启动定时备份':'启动手动备份')
      trail.record({user:scheduled?null:trail.account(actor),operation:'backupRun',target:row.lastInsertRowid,location})
      return row.lastInsertRowid
    })
    active=perform(id,cfg,actor,token).catch(()=>{
      console.error('无法记录备份结果，请检查数据库和磁盘空间')
      try{run("UPDATE backup_jobs SET status='failed',reason='failed',finished=? WHERE id=?",now(),id)}
      catch{ /* The database may still be unwritable. Startup detects interrupted jobs. */ }
    })
      .finally(()=>{active=null})
    return {id}
  }
  function tick(){
    if(closed||active||!available||!initialized())return
    const cfg=config()
    if(cfg.frequency==='off')return
    if(cfg.due===null)run('UPDATE backup_settings SET due=? WHERE id=1',nextBackup(cfg,now()))
    else if(cfg.due<=now())start(cfg,'系统',true)
  }
  function schedule(ready=()=>true){
    if(!available||timer||closed)return
    for(const job of all("SELECT id,scratch FROM backup_jobs WHERE status='running'")){
      let reason='interrupted'
      try{if(job.scratch)cleanScratch(dir,job.scratch)}catch{reason='scratch'}
      run("UPDATE backup_jobs SET status='interrupted',reason=?,finished=?,scratch=NULL WHERE id=?",reason,now(),job.id)
      console.error('序钥备份提醒',messages[reason])
    }
    if(ready())tick()
    timer=setInterval(()=>{
      if(!ready())return
      try{tick()}catch{console.error('序钥备份调度失败，请检查数据库和磁盘空间')}
    },15000).unref()
  }
  function handle(op,b,actor,location){
    if(op==='backupStatus'&&b.alertOnly===true)return {alert:alert()}
    if(op==='backupStatus')return status(b.before)
    if(!available)fail('仅持久化的标准数据库支持备份',409)
    if(active)fail('备份进行中，请稍后再试',409,'BUSY')
    if(op==='backupRun')return start(config(),actor,false,location)
    save(b,actor,location)
    return status()
  }
  function close(){
    closed=true
    clearInterval(timer)
    if(active)active.finally(()=>store.close())
    else store.close()
  }
  if(!deferJobs)schedule()
  return {handle,alert,close,tick,schedule}
}
