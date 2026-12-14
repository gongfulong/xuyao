// Offline publisher tool. Never put a release key in the repository or installation.
import {createPrivateKey} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {bundle,check,readFile,sha} from './windows-package.mjs'

try{
  const [keyFile,out]=process.argv.slice(2)
  check(process.argv.length===4,'用法 node scripts/sign-update.mjs 专用发布私钥.pem 新包.xyu')
  const key=createPrivateKey(readFile(keyFile,8192))
  const bytes=bundle(resolve(import.meta.dirname,'..'),key)
  writeFileSync(out,bytes,{flag:'wx',flush:true})
  console.log('更新包 SHA-256',sha(bytes))
}catch{
  console.error('签名失败，请检查发布目录、专用 Ed25519 私钥和新的输出路径')
  process.exitCode=1
}
