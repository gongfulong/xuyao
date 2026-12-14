import {readFileSync,statSync} from 'node:fs'
import {isIP,SocketAddress} from 'node:net'

// Use the same canonical address for rules, rate limits, lookups and audit.
export function normalizeIP(value){
  if(typeof value!=='string'||value.length>45||value.includes('%'))return ''
  const family=isIP(value)
  if(family===4)return value
  if(family!==6)return ''
  const ip=new SocketAddress({family:'ipv6',address:value}).address
  if(/^::\d+\./.test(ip))return new URL('http://['+ip+']/').hostname.slice(1,-1)
  return ip.replace(/^::ffff:(?=\d+\.)/,'')
}

export function regionCode(value){
  return typeof value==='string'&&/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(value)?value.toUpperCase():''
}

function integer(ip){
  if(!ip.includes(':'))return BigInt(ip.split('.').reduce((n,v)=>n*256+Number(v),0))
  const [left,right]=ip.split('::')
  const hex=part=>part?part.split(':').map(n=>n.padStart(4,'0')).join(''):''
  const a=hex(left),b=hex(right)
  return BigInt('0x'+a.padEnd(32-b.length,'0')+b)
}

function local(ip){
  if(ip.includes(':')){
    if(ip==='::1')return 'loopback'
    if(/^(?:f[cd]..|fe[89ab].):/.test(ip))return 'private'
    if(ip==='::'||ip.startsWith('ff'))return 'reserved'
  }else{
    const [a,b]=ip.split('.').map(Number)
    if(a===127)return 'loopback'
    if(a===10||a===172&&b>=16&&b<=31||a===192&&b===168||a===169&&b===254||a===100&&b>=64&&b<=127)return 'private'
    if(a===0||a>=224)return 'reserved'
  }
}

// UTF-8, one non-overlapping CIDR or inclusive address range per row.
function readRanges(path){
  const file=statSync(path)
  if(!file.isFile()||file.size>64*1024*1024)throw Error('size')
  const ranges={4:[],6:[]}
  let count=0
  for(const line of readFileSync(path,'utf8').split('\n')){
    const text=line.trim()
    if(!text||text.startsWith('#'))continue
    if(++count>1000000)throw Error('size')
    const cells=text.split(',').map(v=>v.trim())
    const region=regionCode(cells.pop())
    if(!cells.length)throw Error('format')
    const [start,prefix,...extra]=cells[0].split('/')
    const first=normalizeIP(start),family=isIP(first)
    if(!region||!family||extra.length||family!==isIP(start))throw Error('format')
    const low=integer(first)
    let high
    if(cells.length===1&&/^(0|[1-9]\d{0,2})$/.test(prefix)){
      const bits=(family===4?32:128)-Number(prefix)
      if(bits<0)throw Error('prefix')
      const mask=(1n<<BigInt(bits))-1n
      if(low&mask)throw Error('alignment')
      high=low+mask
    }else if(cells.length===2&&prefix===undefined){
      const last=normalizeIP(cells[1])
      if(isIP(last)!==family||isIP(cells[1])!==family)throw Error('family')
      high=integer(last)
      if(low>high)throw Error('order')
    }else throw Error('format')
    ranges[family].push({low,high,region})
  }
  if(!count)throw Error('empty')
  for(const list of Object.values(ranges)){
    list.sort((a,b)=>a.low<b.low?-1:a.low>b.low?1:0)
    for(let i=1;i<list.length;i++)if(list[i-1].high>=list[i].low)throw Error('overlap')
  }
  return ranges
}

function find(ranges,address){
  const rows=ranges[isIP(address)]
  if(!rows.length)return ''
  const n=integer(address)
  let i=0,j=rows.length-1
  while(i<=j){
    const mid=(i+j)>>1,row=rows[mid]
    if(n<row.low)j=mid-1
    else if(n>row.high)i=mid+1
    else return row.region
  }
  return ''
}

export function geolocation(path,trustRegion=false){
  let ranges
  if(path){
    try{ranges=readRanges(path)}
    catch{console.error('序钥地区识别提醒：离线库不可用，请检查文件、格式与权限。')}
  }
  const status={database:ranges?'ready':path?'error':'off',proxy:trustRegion,
    ipv4:ranges?.[4].length??0,ipv6:ranges?.[6].length??0}
  function resolve(address,header){
    const scope=local(address)
    if(scope)return {address,region:'',geoSource:scope}
    const trusted=trustRegion&&regionCode(header)
    if(trusted)return {address,region:trusted,geoSource:'proxy'}
    const region=ranges?find(ranges,address):''
    return {address,region,geoSource:region?'offline':status.database==='error'?'error':'unknown'}
  }
  return {resolve,status}
}
