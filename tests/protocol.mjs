import {generateKeyPairSync} from 'node:crypto'
import {signedRequest} from '../clients/keydesk.mjs'

export function clientFor(server,pin,clock=Date.now,key=generateKeyPairSync('ed25519').privateKey){
  return async(op,data)=>{
    const request=signedRequest(op,data,pin,key,clock())
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/v2/'+op,{
      method:'POST',headers:{'Content-Type':'application/json'},body:request.body})
    return request.open(await res.json())
  }
}
