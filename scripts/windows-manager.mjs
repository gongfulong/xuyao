import {Worker} from 'node:worker_threads'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {check,stage,verifyTree,unpack} from './windows-package.mjs'
import {identityOf,database,offline,local,preserve,restore,space} from './windows-store.mjs'

export async function portFree(port){
  const test=createServer()
  try{
    test.listen(port,'127.0.0.1')
    await once(test,'listening')
    await new Promise(resolve=>test.close(resolve))
  }catch{throw Error('服务端口被占用，请先核对运行实例')}
}
export function stateStore(root,initial){
  const db=new DatabaseSync(join(root,'manager.db'))
  db.exec('PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL')
  if(initial){
    db.exec(`CREATE TABLE installation(id INTEGER PRIMARY KEY,state TEXT NOT NULL);
      CREATE TABLE requests(id TEXT PRIMARY KEY,action TEXT,package BLOB,status TEXT);`)
    db.prepare('INSERT INTO installation VALUES(1,?)').run(JSON.stringify(initial))
  }
  const state=JSON.parse(db.prepare('SELECT state FROM installation WHERE id=1').get().state)
  const save=changes=>{
    const next={...state,...changes}
    db.prepare('UPDATE installation SET state=? WHERE id=1').run(JSON.stringify(next))
    Object.assign(state,changes)
  }
  return {db,state,save}
}
export async function request({db},action,bytes=null){
  const id=randomUUID()
  const row=db.prepare(`INSERT INTO requests SELECT ?,?,?,'queued' WHERE NOT EXISTS
    (SELECT 1 FROM requests WHERE status IN ('queued','busy'))`).run(id,action,bytes)
  check(row.changes,'已有维护任务正在执行')
  try{
    for(let i=0;i<1800;i++){
      await delay(200)
      const {status}=db.prepare('SELECT status FROM requests WHERE id=?').get(id)
      if(status==='done')return
      check(status!=='failed','维护未完成，请检查启动窗口及当前版本')
      if(i>50&&status==='queued'&&db.prepare("DELETE FROM requests WHERE id=? AND status='queued'").run(id).changes)
        throw Error('当前实例未接受请求，请稍后重试')
    }
    throw Error('等待超时，请先核对维护状态，不要重复提交')
  }finally{db.prepare("DELETE FROM requests WHERE id=? AND status IN ('failed','done')").run(id)}
}
export function release(root,pkg){
  space(root,64*1024*1024)
  const id=randomUUID()
  const digest=stage(join(root,'releases',id),pkg)
  return {id,version:pkg.version,digest}
}
export async function manage(root,{db,state,save},bytes,serve){
  const {data,port,env}=state
  let worker,exit,ended,stopping=false
  function directory(release){
    check(/^[a-f0-9-]{36}$/.test(release.id),'版本目录无效')
    const dir=local(join(root,'releases',release.id))
    verifyTree(dir,release.digest)
    return dir
  }
  async function stop(){
    if(!worker)return
    worker.postMessage('stop')
    await exit
    worker=null
  }
  async function boot(target,initialized){
    const dir=directory(target)
    worker=new Worker(new URL('./windows-worker.mjs',import.meta.url),{
      workerData:{dir,data,port},env:{...env,HOST:'127.0.0.1',PORT:String(port),DATA_DIR:data}})
    ended=false
    exit=new Promise(done=>worker.once('exit',code=>{ended=true;done(code)}))
    worker.on('error',()=>console.error('服务进程启动或运行异常'))
    const timeout=new AbortController()
    try{
      const msg=await Promise.race([once(worker,'message').then(([m])=>m),exit,
        delay(120000,null,{signal:timeout.signal})])
      check(msg?.ready&&msg.setup===!initialized,'新进程未通过初始化检查')
    }catch{
      await worker.terminate()
      worker=null
      throw Error('服务启动检查失败')
    }finally{timeout.abort()}
  }
  async function recover(){
    if(!state.pending)return
    await restore(root,data,state.pending)
    save({pending:null})
    console.log('已恢复升级前的数据库和配套密钥')
  }
  function verifyIdentity(){
    const pin=identityOf(data)
    check(!state.identity||pin===state.identity,'数据库身份与安装记录不符')
    return pin
  }
  async function change(next){
    directory(next)
    if(state.active)directory(state.active)
    await stop()
    await portFree(port)
    let initialized=false
    if(state.active||state.adopt){
      const pending=await preserve(root,data)
      if(state.active)verifyIdentity()
      save({pending})
      initialized=pending.initialized
      console.log('已校验离线快照',pending.id)
    }else offline(data)
    try{
      await boot(next,initialized)
      // A single durable commit selects the program and retires the rollback journal.
      const identity=verifyIdentity()
      save({active:next,pending:null,initial:null,identity})
    }catch(err){
      await stop()
      await recover()
      throw err
    }
  }
  async function activate(){
    if(!worker){
      await portFree(port)
      offline(data)
      verifyIdentity()
      await boot(state.active,database(data))
    }
    worker.postMessage('activate')
    const ready=await Promise.race([once(worker,'message').then(([m])=>m),exit])
    check(ready==='online','启动未完成，请检查运行环境')
    console.log('序钥服务已启动',state.active.version,env.PUBLIC_ORIGIN||'http://127.0.0.1:'+port)
  }
  const finish=db.prepare('UPDATE requests SET status=?,package=NULL WHERE id=?')
  db.exec("UPDATE requests SET status='failed',package=NULL WHERE status IN ('queued','busy')")
  await recover()
  try{
    if(!state.active)await change(state.initial)
    else if(!bytes&&!serve){directory(state.active);offline(data);verifyIdentity()}
    if(bytes)await change(release(root,unpack(bytes,state.publicKey,state.active.version)))
    if(!serve)return
    await activate()
    const shutdown=()=>{stopping=true}
    process.once('SIGINT',shutdown)
    process.once('SIGTERM',shutdown)
    while(!stopping){
      await delay(400)
      check(!ended,'服务意外退出')
      const job=db.prepare("SELECT * FROM requests WHERE status='queued' LIMIT 1").get()
      if(!job||!db.prepare("UPDATE requests SET status='busy' WHERE id=? AND status='queued'").run(job.id).changes)continue
      if(job.action==='stop'){
        await stop()
        finish.run('done',job.id)
        break
      }
      try{
        check(job.action==='update','未知维护请求')
        const pkg=unpack(Buffer.from(job.package),state.publicKey,state.active.version)
        await change(release(root,pkg))
        await activate()
        finish.run('done',job.id)
      }catch(err){
        try{
          if(state.pending||(ended&&worker))throw err
          console.error('未能完成更新',err.message)
          if(!worker)await activate()
        }finally{finish.run('failed',job.id)}
      }
    }
  }finally{await stop()}
}
