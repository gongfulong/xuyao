'use strict'
// Fixed QR version 5-L, byte mode, one RS block and mask 0. Generated entirely offline.
function enrollmentQR(uri){
  const payload=new TextEncoder().encode(uri)
  if(payload.length>106)throw Error('验证器地址过长')
  const words=[0x40|(payload.length>>>4)]
  let carry=payload.length<<4
  for(const byte of payload){
    words.push((carry&240)|(byte>>>4))
    carry=byte<<4
  }
  words.push(carry&240)
  for(let i=0;words.length<108;i++)words.push(i%2?17:236)
  function mul(a,b){
    let product=0
    while(b){
      if(b&1)product^=a
      a=(a<<1)^((a&128)?0x11d:0)
      b>>>=1
    }
    return product
  }
  let generator=[1],root=1
  for(let i=0;i<26;i++){
    const next=[...generator,0]
    generator.forEach((k,j)=>{next[j+1]^=mul(k,root)})
    generator=next
    root=mul(root,2)
  }
  const ecc=Array(26).fill(0)
  for(const word of words){
    const factor=word^ecc.shift()
    ecc.push(0)
    for(let i=0;i<26;i++)ecc[i]^=mul(factor,generator[i+1])
  }
  words.push(...ecc)
  const n=37,m=Array.from({length:n},()=>Array(n).fill(null))
  for(let i=0;i<n;i++)m[6][i]=m[i][6]=!(i%2)
  for(const [x,y] of [[3,3],[3,33],[33,3],[30,30]]){
    const r=x===30?2:4
    for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){
      if(m[y+dy]?.[x+dx]===undefined)continue
      const d=Math.max(Math.abs(dx),Math.abs(dy))
      m[y+dy][x+dx]=r===4?d!==2&&d!==4:d!==1
    }
  }
  for(let i=0;i<15;i++){
    const bit=!!(0x77c4&(1<<i))
    if(i<=7)m[i<6?i:i+1][8]=bit
    else m[8][i===8?7:14-i]=bit
    if(i<8)m[8][n-1-i]=bit
    else m[n-15+i][8]=bit
  }
  m[n-8][8]=true
  let index=0,up=true
  for(let col=n-1;col>0;col-=2){
    if(col===6)col--
    for(let i=0;i<n;i++){
      const y=up?n-1-i:i
      for(let x=col;x>=col-1;x--)if(m[y][x]===null){
        const bit=(words[index>>>3]>>>(7-index%8))&1
        m[y][x]=!!(bit^Number((x+y)%2===0))
        index++
      }
    }
    up=!up
  }
  return m
}
