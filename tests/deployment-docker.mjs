import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {copyFileSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'

const volume='/srv/keydesk/data'
export function composeFile(source,port,recovery){
  assert.ok(Number.isInteger(port)&&port>0&&port<65536&&port!==8787)
  const binding='127.0.0.1:8787:8787'
  assert.equal(source.split(binding).length,2)
  const config=source.replace(binding,'127.0.0.1:'+port+':8787')
  assert.match(config,/LOCAL_CONTAINER: "1"/)
  return recovery?config.replace('LOCAL_CONTAINER: "1"','LOCAL_CONTAINER: "1"\n      DATA_DIR: '+volume+'/recovered'):config
}

export function docker(src,cwd,port,env){
  const project='xuyaotest'+randomBytes(12).toString('hex')
  console.log('[docker] Temporary Compose project',project)
  const base='http://127.0.0.1:'+port
  const yml=join(cwd,'compose.yaml')
  const origin=readFileSync(join(src,'compose.yaml'),'utf8')
  for(const file of ['Dockerfile','.dockerignore'])copyFileSync(join(src,file),join(cwd,file))
  let created=false
  function run(...args){
    const task=args[0]==='compose'?args[5]||args[1]:args[0]
    try{
      return execFileSync('docker',args,{cwd,env,encoding:'utf8',stdio:['ignore','pipe','pipe'],
        windowsHide:true,timeout:task==='up'?600000:60000}).trim()
    }catch(err){
      throw Error('Docker '+task+' 失败，请检查本机 Docker、Compose 和镜像可用性 ('+(err.code||err.status)+')')
    }
  }
  const compose=(...args)=>run('compose','-p',project,'-f',yml,...args)
  function configure(recovery){
    writeFileSync(yml,composeFile(origin,port,recovery))
    const cfg=JSON.parse(compose('config','--format','json'))
    assert.equal(cfg.name,project)
    assert.deepEqual(Object.keys(cfg.services),['keydesk'])
    const service=cfg.services.keydesk
    assert.equal(service.read_only,true)
    assert.equal(service.ports.length,1)
    assert.equal(service.ports[0].host_ip,'127.0.0.1')
    assert.equal(Number(service.ports[0].published),port)
    assert.equal(service.volumes.length,1)
    const [mount]=service.volumes
    assert.equal(mount.type,'volume')
    assert.ok(!mount.read_only)
    assert.equal(mount.target,volume)
    assert.equal(cfg.volumes[mount.source].name,project+'_keydesk-data')
    assert.ok(!cfg.volumes[mount.source].external)
  }
  async function start(recovery=false){
    if(!created){
      assert.ok(!env.DOCKER_HOST,'只允许本机 Docker 上下文')
      const endpoint=run('context','inspect','--format','{{.Endpoints.docker.Host}}')
      assert.ok(endpoint.startsWith('unix:///')||endpoint.startsWith('npipe:////./pipe/'),'需要本机 Docker 上下文')
      assert.equal(run('info','--format','{{.OSType}}'),'linux')
      console.log('[docker] Engine',run('version','--format','{{.Server.Version}}'),'Compose',run('compose','version','--short'))
      configure(false)
      created=true
      compose('up','-d','--build')
    }else if(recovery){
      configure(true)
      compose('up','-d','--no-build','--force-recreate')
    }else compose('restart','keydesk')
    const published=compose('port','keydesk','8787')
    assert.equal(published,'127.0.0.1:'+port)
    for(let i=0;i<120;i++){
      try{
        const r=await fetch(base,{redirect:'error',signal:AbortSignal.timeout(1500)})
        if(r.ok){await r.arrayBuffer();break}
      }catch{}
      if(i===119)throw Error('容器未就绪')
      await delay(250)
    }
    compose('exec','-T','keydesk','node','-e',"if(!process.getuid())process.exit(1)")
    return compose('logs','--no-color','keydesk')
  }
  async function restore(file){
    compose('stop','keydesk')
    const args=[volume+'/backups/'+file,volume+'/keydesk.db.backup.key']
    for(const task of [['verify',...args],['restore',...args,volume+'/recovered']])
      compose('run','--rm','--no-deps','-e','TMPDIR='+volume,'keydesk','node','scripts/restore.mjs',...task)
  }
  async function close(){
    if(created)compose('down','--volumes','--rmi','local')
  }
  return {base,start,restore,close}
}
