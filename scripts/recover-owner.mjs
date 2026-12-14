import {createPrivateKey} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {Writable} from 'node:stream'
import {createInterface} from 'node:readline/promises'
import {protectionKeys} from '../lib/protocol.mjs'
import {createAudit} from '../lib/audit.mjs'
import {clearFactor} from '../lib/mfa.mjs'
import {equal,hash,passwordHash,password} from '../lib/security.mjs'
import {validateSnapshot} from './snapshot.mjs'

// Offline only. The owner password and separately held emergency secret are both required.
export async function recoverOwner(dir,current,emergency){
  validateSnapshot(dir)
  const path=join(dir,'keydesk.db')
  const key=protectionKeys(createPrivateKey(readFileSync(path+'.signing.pem')))
  const db=new DatabaseSync(path)
  const one=(sql,...v)=>db.prepare(sql).get(...v)
  const run=(sql,...v)=>db.prepare(sql).run(...v)
  try{
    const owner=one('SELECT a.name,a.password,s.emergency,s.identity FROM admins a JOIN admin_security s ON a.id=s.admin WHERE a.id=1')
    if(!owner?.emergency)throw Error('Unavailable')
    const proof=await passwordHash(password(current),owner.password.split(':')[0])
    db.exec('BEGIN EXCLUSIVE')
    const valid=equal(proof,owner.password)&&equal(hash(emergency),owner.emergency)&&
      !!one('SELECT 1 FROM admins a JOIN admin_security s ON s.admin=a.id WHERE a.id=1 AND a.password=? AND s.emergency=?',proof,owner.emergency)
    if(valid)clearFactor(run,1)
    createAudit({one,run},key.audit,Date.now).record({user:owner,operation:'emergency',address:'local',result:valid?'ok':'failed'})
    db.exec('COMMIT')
    if(!valid)throw Error('Rejected')
  }finally{db.close()}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(!process.stdin.isTTY||process.argv.length!==3)throw Error('请停服备份后在本机交互终端执行 node scripts/recover-owner.mjs <数据目录>')
  const rl=createInterface({input:process.stdin,output:new Writable({write(chunk,encoding,done){done()}}),terminal:true,historySize:0})
  try{
    process.stdout.write('请确认已停服并备份。输入超级管理员密码（不回显） ')
    const current=await rl.question('')
    process.stdout.write('\n输入离线应急码（不回显） ')
    await recoverOwner(resolve(process.argv[2]),current,(await rl.question('')).trim())
    console.log('\n应急码已作废。请启动服务、使用原密码登录并重新绑定验证器。')
  }catch{
    console.error('\n恢复失败，请检查原库、配套密钥、密码及应急码。')
    process.exitCode=1
  }finally{rl.close()}
}
