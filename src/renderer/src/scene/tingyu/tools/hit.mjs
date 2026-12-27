import {launch,base,watch,shot,dir} from './browser.mjs'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const b=await launch(),log=[]
try {
 for(const dpr of [1,2]){
 const p=await b.newPage({viewport:{width:1280,height:810},deviceScaleFactor:dpr})
 watch(p);await p.goto(base+'lab.html')
 await p.waitForFunction(()=>!!window.lab)
 await p.evaluate(()=>window.lab.pause())
 if(dpr===1){
  await p.click('#visit')
  await p.evaluate(()=>window.lab.advance(1000));await shot(p,'v4/door')
  await p.evaluate(()=>window.lab.advance(9000));await shot(p,'v4/review')
  assert.equal(await p.evaluate(()=>window.lab.api.read().visitors.active.filter(v=>v.phase==='review').length),2)
  await p.click('#hand');await p.evaluate(()=>window.lab.advance(320));await shot(p,'v4/deliver')
  await p.evaluate(()=>window.lab.advance(9000))
  assert.equal(await p.evaluate(()=>window.lab.api.read().visitors.active.length),1)
 }
 await p.evaluate(()=>window.lab.pet())
 for(const [lens,width] of [['hall',1280],['detail',1040],['station',684]]){
  await p.setViewportSize({width,height:780})
  await p.evaluate(l=>{window.lab.api.view(l);window.lab.render()},lens)
  await p.waitForTimeout(180)
  for(const [x,y,hit] of [[554,727,false],[579,600,false],[480,667,true]]){
   const r=await p.evaluate(([x,y])=>({p:window.lab.api.screen({x,y}),n:window.lab.clicks.length}),[x,y])
   await p.mouse.click(r.p.x,54+r.p.y)
   const got=await p.evaluate(()=>window.lab.clicks.slice())
   log.push({dpr,width,lens,x,y,hit,got});
   assert.equal(got.length-r.n,Number(hit))
   if(hit)assert.equal(got.at(-1),'assistant')
  }
  if(dpr===2)await shot(p,'v4/pet-'+lens)
 }
 for(let i=0;i<3;i++){
  const left=await p.evaluate(()=>window.lab.cycle())
  assert.deepEqual(left,{live:0,bytes:0})
  console.log('destroy',dpr,i,left)
 }
 assert.deepEqual(await p.evaluate(()=>window.lab.stop()),{live:0,bytes:0})
 await p.close();console.log('completed',dpr,'exit code',process.exitCode??0)
 }
}finally{writeFileSync(dir+'/v4/hits.json',JSON.stringify(log));await b.close()}
