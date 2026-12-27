import {launch,dir,watch,base} from './browser.mjs'
import {renameSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const b=await launch(),rows=[]
const viewport={width:1440,height:962}
try{
 const p=await b.newPage({viewport})
 watch(p);await p.goto(base+'lab.html');await p.waitForFunction(()=>!!window.lab)
 await p.evaluate(()=>{lab.pause();lab.work();lab.watch(true)})
 for(let i=0;i<8;i++){
  for(const h of [10,22]){
   const s=await p.evaluate(async([n,h])=>{
    await lab.api.season(n)
    lab.setTime(h,10);lab.api.climate(n===0,false);lab.advance(600)
    return lab.api.read()
   },[i%4,h])
   assert.equal(s.season.active,i%4)
   assert.equal(s.season.loaded-s.season.freed,1)
   assert.equal(s.sky.rain,i%4===0)
   assert.equal(s.sky.lamps.every(v=>v>.9),h===22)
   rows.push({...s.season,h,lamps:s.sky.lamps})
   if(i<4){
    await p.waitForTimeout(i===0&&h===10?2250:100)
    await p.screenshot({path:dir+'/'+['spring','summer','autumn','winter'][i]+'-'+h+'.png'})
   }
  }
  const n=await p.evaluate(()=>{lab.watch(false);lab.api.view('hall');lab.render();return {p:lab.api.screen({x:1310,y:624}),before:lab.clicks.length}})
  await p.mouse.click(n.p.x,n.p.y+54)
  assert.equal(await p.evaluate(()=>lab.clicks.length),n.before+1)
  await p.evaluate(()=>{lab.watch(true);document.querySelector('#leave').hidden=true})
 }
 const still=await p.evaluate(()=>{lab.api.climate(false,true);const a=lab.api.read().sky.phase;lab.advance(2400);return [a,lab.api.read().sky.phase]})
 assert.equal(still[0],still[1])
 assert.deepEqual(await p.evaluate(()=>lab.stop()),{live:0,bytes:0})
 await p.close()
 const v=await b.newPage({viewport,recordVideo:{dir,size:viewport}})
 watch(v);await v.goto(base+'lab.html');await v.waitForFunction(()=>!!window.lab)
 await v.evaluate(()=>{lab.work();lab.setTime(22,5);lab.watch(true);document.querySelector('#leave').hidden=true})
 await v.waitForTimeout(9400)
 const video=v.video();await v.close();renameSync(await video.path(),dir+'/snow.webm')
 console.log('8 changes, 16 light samples, 8 hits, reduced, disposed')
}finally{writeFileSync(dir+'/cycles.json',JSON.stringify(rows,null,2));await b.close()}
