import {workerData,parentPort} from 'node:worker_threads'
import {makeArchive} from './archive.mjs'

try{parentPort.postMessage(await makeArchive(workerData))}
catch(e){
  const reason=e.message==='space'||e.code==='ENOSPC'?'space':e.message==='ledger'?'ledger':'failed'
  parentPort.postMessage({reason})
}
