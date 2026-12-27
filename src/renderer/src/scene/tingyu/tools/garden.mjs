import {launch,watch,base,dir} from './browser.mjs'
import {renameSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const b=await launch(),rows=[]
try{
 for(const quiet of [false,true]){
  const viewport={width:1440,height:866}
  const p=await b.newPage({viewport,recordVideo:{dir,size:viewport}})
  watch(p);await p.goto(base+'lab.html')
  await p.waitForFunction(()=>!!window.lab)
  const read=()=>p.evaluate(()=>lab.api.read().garden)
  if(quiet){
   await p.waitForTimeout(20500)
   rows.push(await read())
  }else{
   await p.evaluate(()=>lab.pause())
   for(const name of ['koi','leaf','bird','glass','steam','dust']){
    await p.evaluate(k=>{lab.api.cue(k);document.getElementById('selection').textContent='夹具触发 · '+k},name)
    const n=({koi:6400,leaf:4600,bird:2100,glass:1680,steam:5300,dust:6900})[name]
    for(let i=0;i<22;i++){
     await p.evaluate(ms=>lab.advance(ms),Math.floor(n/22))
     if(i===11){
      const state=await read();assert.equal(state.active,name);rows.push(state)
      await p.screenshot({path:dir+'/'+name+'.png'})
     }
     await p.waitForTimeout(38)
    }
   }
   await p.evaluate(()=>{lab.api.climate(true,true);lab.render()})
   const still=await read()
   await p.evaluate(()=>lab.advance(2000));assert.deepEqual(await read(),still)
   await p.evaluate(()=>{lab.api.climate(true,false);Object.defineProperty(document,'hidden',{value:true,configurable:true});lab.advance(9000)})
   assert.deepEqual(await read(),still)
   await p.evaluate(()=>{delete document.hidden;lab.advance(40)})
   assert.equal((await read()).seen,still.seen)
   await p.evaluate(()=>{document.getElementById('selection').textContent='模拟来客 · 雨夜';lab.setTime(22,15)})
   await p.click('#visit')
   for(let i=0;i<90;i++){
    await p.evaluate(()=>lab.advance(90));await p.waitForTimeout(32)
    if(i%10===0)rows.push(await read())
   }
   assert.ok(rows.some(x=>x.lift>.5));assert.ok((await read()).lift<.1)
  }
  const v=p.video();await p.close();renameSync(await v.path(),dir+'/'+(quiet?'quiet':'cues')+'.webm')
 }
 console.log('six cues, pause, no catch-up, curtain and natural speed complete')
}finally{writeFileSync(dir+'/garden.json',JSON.stringify(rows,null,2));await b.close()}
