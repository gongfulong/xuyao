import {recover} from '../lib/archive.mjs'
import {resolve} from 'node:path'

const [action,file,key,target]=process.argv.slice(2)
if(!file||!key||!['verify','restore'].includes(action)||!!target!==(action==='restore')||process.argv.length>6){
  console.error('用法 node scripts/restore.mjs verify <备份文件> <恢复密钥文件> 或 restore <备份文件> <恢复密钥文件> <新目录>')
  process.exitCode=2
}else{
  try{
    if(process.platform!=='win32')process.umask(0o077)
    recover(resolve(file),resolve(key),target&&resolve(target))
    console.log(target?'已校验并恢复到新目录。定时任务已暂停，切换服务前请核对交易、签名身份和重放时间窗。':'备份解密及恢复验证通过')
  }catch{
    console.error('验证或恢复失败。请检查备份文件、恢复密钥、磁盘空间、写入权限及目标目录是否已存在。')
    process.exitCode=1
  }
}
