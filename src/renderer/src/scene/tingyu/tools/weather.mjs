import {launch,watch,base,shot,dir} from './browser.mjs'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const b=await launch(),rows=[]
try{
 const p=await b.newPage({viewport:{width:1440,height:866}})
 watch(p);await p.goto(base+'lab.html')
 await p.waitForFunction(()=>!!window.lab)
 const start=await p.evaluate(()=>{lab.pause();return lab.api.read()})
 for(const [id,h,m,r] of [['sun',10,10,false],['evening',18,10,false],['rain',22,15,true]]){
  const s=await p.evaluate(([h,m,r])=>{lab.setTime(h,m);lab.api.climate(r,false);lab.render();return lab.api.read()},[h,m,r])
  assert.deepEqual(s.cast,start.cast)
  assert.deepEqual([s.sky.hr,s.sky.min,s.sky.rain,s.scale],[h,m,r,start.scale])
  await shot(p,'v6/'+id);rows.push([id,s.sky])
 }
 const step=()=>p.evaluate(()=>{lab.advance(400);return lab.api.read().sky})
 const a=await step()
 assert.ok(a.phase>start.sky.phase)
 await p.emulateMedia({reducedMotion:'reduce'})
 const c=await step();assert.equal(a.phase,c.phase);assert.ok(c.reduced)
 await p.emulateMedia({reducedMotion:'no-preference'})
 const d=await step();assert.ok(d.phase>c.phase)
 const [hidden,restored]=await p.evaluate(()=>{
  Object.defineProperty(document,'hidden',{configurable:true,value:true})
  document.dispatchEvent(new Event('visibilitychange'));lab.setTime(7,52);lab.advance(500)
  const old=lab.api.read().sky
  delete document.hidden
  document.dispatchEvent(new Event('visibilitychange'));lab.render()
  return [old,lab.api.read().sky]
 })
 assert.deepEqual(hidden,d);assert.equal(restored.hr,7);assert.equal(restored.min,52)
 assert.equal(restored.dark,0);assert.equal(restored.phase,d.phase)
 await p.evaluate(()=>lab.api.climate(true,true))
 assert.equal((await step()).phase,d.phase)
 rows.push({a,c,d,hidden,restored});console.log('stationary cast, clocks, visibility and both reduced-motion paths passed')
 await p.close()
}finally{writeFileSync(dir+'/v6/weather.json',JSON.stringify(rows,null,2));await b.close()}
