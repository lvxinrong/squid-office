import {launch,watch,base,shot,dir} from './browser.mjs'
import {writeFileSync,renameSync} from 'node:fs'
import assert from 'node:assert/strict'
const b=await launch(),rows=[]
try{
 const viewport={width:1440,height:866}
 const p=await b.newPage({viewport,recordVideo:{dir,size:viewport}})
 watch(p);await p.goto(base+'lab.html')
 await p.waitForFunction(()=>!!window.lab)
 await p.evaluate(()=>{lab.pause();lab.work()})
 for(let i=0;i<=84;i++){
  const m=1010+2*i
  const day=await p.evaluate(m=>{lab.setTime(Math.floor(m/60),m%60);lab.advance(60);return lab.api.read().sky},m)
  rows.push(day)
  if(i===0||i===43||i===84)await shot(p,'v6/lamps-'+i)
  await p.waitForTimeout(45)
 }
 const starts=[0,1,2].map(i=>rows.findIndex(r=>r.lamps[i]>.5))
 assert.ok(starts[0]<starts[1]&&starts[1]<starts[2])
 for(const lens of ['station','detail']){
  await p.evaluate(l=>{lab.api.view(l);lab.render()},lens)
  await p.waitForTimeout(500);await shot(p,'v6/'+lens)
 }
 await p.evaluate(()=>{lab.api.view('hall');lab.lightPass(0);lab.api.view('station')})
 for(let i=0;i<110;i++){
  await p.evaluate(()=>lab.lightPass(36))
  if([1,54,108].includes(i))await shot(p,'v6/pass-'+i)
  await p.waitForTimeout(33)
 }
 assert.equal(await p.evaluate(()=>lab.api.read().cast[0].x),1600)
 console.log('lamp thresholds',starts,'walked to 1600')
 const v=p.video();await p.close();renameSync(await v.path(),dir+'/twilight.webm')
}finally{writeFileSync(dir+'/light.json',JSON.stringify(rows));await b.close()}
