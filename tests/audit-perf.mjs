import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomBytes} from 'node:crypto'
import {storage} from '../lib/storage.mjs'
import {createAudit} from '../lib/audit.mjs'

const dir=mkdtempSync(join(tmpdir(),'xy-audit-'))
const store=storage(join(dir,'keydesk.db'))
const {transaction,run,all}=store
try{
  let clock=Date.now()
  const key=randomBytes(32)
  const audit=createAudit(store,key,()=>clock++)
  const owner={id:1,name:'tester',identity:'owner'}
  const agent={id:2,name:'tester2',identity:'agent'}
  const rows=20000
  const begin=performance.now()
  transaction(()=>{
    for(let i=0;i<rows;i++)audit.record({user:i%3?owner:agent,app:1+i%10,operation:i%2?'credit':'issue',target:i,
      location:{address:'192.0.2.1',region:i%2?'AA':'BB',geoSource:'offline'}})
  })
  const built=performance.now()-begin
  const plans=[]
  for(const [field,value,index] of [['identity','agent','audit_owner'],['app',2,'audit_app'],['operation','issue','audit_action'],['actor','tester','audit_actor'],['target',800,'audit_target'],['result','ok','audit_result'],['region','AA','audit_region']]){
    const plan=all('EXPLAIN QUERY PLAN SELECT * FROM audit_events WHERE '+field+'=? ORDER BY time DESC,id DESC LIMIT 26',value)
    assert.ok(plan.some(p=>p.detail.includes(index)))
    assert.ok(!plan.some(p=>p.detail.includes('TEMP B-TREE')))
    plans.push(index)
  }
  const personal=all('EXPLAIN QUERY PLAN SELECT * FROM audit_events WHERE identity=? AND region=? ORDER BY time DESC,id DESC LIMIT 26','agent','AA')
  assert.ok(personal.some(r=>r.detail.includes('audit_owner_region')))
  plans.push('audit_owner_region')
  const samples=[]
  let bytes=0
  for(let i=0;i<100;i++){
    const t=performance.now()
    const page=audit.query(i%2?agent:owner,{app:1+i%10,region:i%2?'AA':'BB',size:25,before:{id:rows/2,time:clock-rows/2}})
    samples.push(performance.now()-t)
    assert.equal(page.rows.length,25)
    assert.ok(page.more&&page.rows.every(row=>row.region===(i%2?'AA':'BB')&&row.app===1+i%10&&(!(i%2)||row.actor===agent.name)))
    bytes=Math.max(bytes,Buffer.byteLength(JSON.stringify(page)))
  }
  const verifyStart=performance.now()
  assert.ok((await audit.verify()).valid)
  const checked=performance.now()-verifyStart
  assert.equal((await audit.query(owner,{target:800})).rows[0].target,800)
  run('DELETE FROM audit_events WHERE id=?',rows)
  assert.equal((await audit.verify()).valid,false)
  console.log({rows,buildMs:Math.round(built),p95QueryMs:samples.sort((a,b)=>a-b)[94].toFixed(3),maxPageBytes:bytes,verifyMs:Math.round(checked),plans})
}finally{
  store.close()
  rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
