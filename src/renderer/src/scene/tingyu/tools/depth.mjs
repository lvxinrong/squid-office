import {launch,base,watch,shot} from './browser.mjs'
import assert from 'node:assert/strict'
const b=await launch()
try{
 for(const dpr of [1,2]){
  const p=await b.newPage({viewport:{width:1440,height:812},deviceScaleFactor:dpr})
  watch(p)
  await p.goto(base+'proof.html')
  await p.waitForFunction(()=>!!window.depth)
  for(const [y,id] of [[470,'behind'],[720,'front']]){
   const hit=await p.evaluate(y=>window.depth(y),y)
   console.log(dpr,y,hit)
   await shot(p,'v3/'+id+(dpr===1?'':'-2'))
   assert.equal(hit.head,'assistant')
   assert.equal(hit.feet,y===470?null:'assistant')
  }
  await p.goto(base+'lab.html')
  await p.waitForFunction(()=>!!window.lab)
  await p.evaluate(()=>window.lab.pause())
  for(const y of [470,720]){
   const {point,count}=await p.evaluate(y=>{
    window.lab.depth(y)
    return {point:window.lab.api.screen({x:835,y:y-14}),count:window.lab.clicks.length}
   },y)
   await p.mouse.click(point.x,point.y+54)
   const changed=await p.evaluate(n=>window.lab.clicks.slice(n),count)
   console.log('canvas',dpr,y,changed)
   assert.deepEqual(changed,y===470?[]:['assistant'])
  }
  await p.close()
 }
}finally{await b.close()}
