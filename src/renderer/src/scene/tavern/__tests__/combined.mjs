// Only runs against the instrumented disposable build described in the evidence.
import {session,save} from './fixture.mjs'
import assert from 'node:assert/strict'
const s=await session({width:980,height:570}),{p,click,wait,mode,down,up,shot,key,box}=s
const rows=[]
const read=async name=>{
 const a=await p.evaluate(()=>({home:window.peekHome(),trip:window.peekTrip(),revision:window.peekWorld(),paint:window.painted}))
 rows.push({name,...a});console.log(name,a.revision,a.trip.mode,a.paint?.cat,a.trip.sip,a.trip.sipMs)
 assert.equal(a.home.cast.filter(c=>c.role==='cat').length,1)
 if(a.trip.mode!=='up'){
  assert.deepEqual(a.trip.visible,[false,true])
  assert.equal(a.trip.weather,a.paint.weather)
  if(a.trip.sip>=0){assert.equal(a.paint.cat,-1);assert.equal(a.paint.sip,a.trip.sip)}
 }
 if(a.home.cat){
  assert.deepEqual(a.home.cat,[362,329]);assert.equal(a.home.journal,'free')
  assert.notEqual(a.home.cast[0].pose,'pet');assert.notEqual(a.home.cast[0].gesture,13)
 }
 return a
}
const clock=async t=>{await p.evaluate(t=>window.clock=t,t);await wait(1300)}
const hide=async value=>p.evaluate(value=>{
 for(const [key,v] of [['hidden',true],['visibilityState','hidden']]){
  if(value)Object.defineProperty(document,key,{configurable:true,value:v})
  else delete document[key]
 }
 document.dispatchEvent(new Event('visibilitychange'))
},value)
try{
 await s.load();await mode('up');await wait(700)
 await box.fill('未讲完的想法')
 await click('工位');await click('放大')
 const v=await p.locator('canvas').boundingBox()
 await p.mouse.move(v.x+260,v.y+140);await p.mouse.down();await p.mouse.move(v.x+314,v.y+176);await p.mouse.up()
 const home=await read('home');assert(home.home.cat);assert.deepEqual(home.home.camera,['station',1.25,54,36])
 await down(.01)
 const a=await read('first');assert(a.paint.cat>=0);assert.equal(a.trip.sip,-1)
 await wait(2600);const b=await read('pour');assert(b.revision>a.revision);assert.deepEqual(a.home,b.home)
 await hide(true);const h=await read('hidden');await wait(900);assert.deepEqual(h.trip,(await read('suspended')).trip)
 await hide(false);await wait(650);assert((await read('resumed')).trip.ticks>h.trip.ticks)
 await up();await wait(300);assert.deepEqual((await read('back')).home.camera,home.home.camera)
 await clock('2026-07-13T15:20:00');assert.equal((await read('weekday')).home.cat,null)
 await down(.01);const sun=await read('sun');assert.equal(sun.trip.sip,-1);assert.equal(sun.paint.cat,-1);await up()
 await clock('2026-12-27T19:45:00');await p.emulateMedia({reducedMotion:'reduce'});await down(.01)
 const r=await read('reduced');assert.equal(r.trip.sip,-1);await wait(550);assert.equal((await read('still')).trip.time,r.trip.time)
 await up();await p.emulateMedia({reducedMotion:'no-preference'})
 await down(.01);await click('看大宝')
 await p.waitForFunction(()=>window.painted.sip===5);await shot('water')
 await click('请一格和知墨聊聊挂钟');await mode('table')
 const seat=await read('invited');assert(seat.trip.sip>0)
 await click('显示设置');await p.getByLabel('庭院落雨').click();await key()
 await clock('2026-07-12T21:10:00');await shot('cross')
 const end=await read('rain');assert.equal(end.trip.sipMs,seat.trip.sipMs);assert.deepEqual(seat.home,end.home)
 assert.equal(end.paint.weather,'rain');assert.equal((await s.state()).clock,'21:10')
 await click('先聊到这儿');await mode('bar')
 await p.waitForFunction(t=>window.peekTrip().sipMs>t,seat.trip.sipMs)
 await read('continue');await p.waitForFunction(()=>window.peekTrip().sipMs===7440)
 await wait(900);const done=await read('once');assert.equal(done.trip.sipMs,7440);assert.equal(done.trip.sip,0)
 await click('安全中断');await mode('up');await key();assert.equal(await box.inputValue(),'未讲完的想法')
 await down(.01);const cool=await read('cooldown');assert.equal(cool.trip.sip,-1);assert(cool.paint.cat>=0)
 await up();await wait(650);assert((await read('window')).home.cat)
 assert.deepEqual((await s.state()).calls,[]);console.log('PASS')
}finally{save('combined',rows);await s.close()}
