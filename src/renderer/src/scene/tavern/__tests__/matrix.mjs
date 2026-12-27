import {session,save} from './fixture.mjs'
import assert from 'node:assert/strict'
const s=await session(),{p,load,click,key,shot,wait,down,up,state}=s
const rows=[]
async function check(name,theme){
 await wait(430)
 const a=await state()
 rows.push({name,...a});console.log(name,a.overflow);await shot(name)
 assert.equal(a.theme,theme);assert.deepEqual(a.overflow,[])
 const issues=await p.evaluate(()=>[...document.querySelectorAll('#bar button,.teaRail button,#watch,.ty-location,.camera button')].flatMap(e=>{
  const r=e.getBoundingClientRect()
  if(!r.width||!r.height)return []
  return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))?[]:[e.textContent]
 }))
 assert.deepEqual(issues,[])
}
try{
 await load()
 for(const [width,height] of [[980,570],[1440,900],[1920,1080]]){
  await p.setViewportSize({width,height})
  for(const theme of ['ink','paper']){
   await p.locator('#'+theme).click()
   await check(theme+width+'-home',theme)
   await down();await check(theme+width+'-bar',theme)
   await click('静静观看');await wait(350);assert((await state()).quiet)
   await key();await wait(250);assert(!(await state()).quiet);await up();assert.equal((await state()).theme,theme)
  }
 }
 console.log('PASS')
}finally{save('matrix',rows);await s.close()}
