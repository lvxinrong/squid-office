import {session,save} from './fixture.mjs'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const sharp=createRequire(import.meta.url)('sharp')
const icons=readFileSync('src/renderer/src/components/Ink.tsx','utf8')
const presets={rain:['2026-07-12T21:10:00','夏 · 庭雨'],snow:['2026-12-27T19:45:00','冬 · 落雪'],sun:['2026-07-12T15:20:00','夏 · 晴朗']}
const sample=(src,up)=>sharp(src).extract(up?{left:320,top:81,width:410,height:110}:{left:1015,top:138,width:225,height:259}).removeAlpha().resize(56,48,{fit:'fill'}).raw().toBuffer()
const rows=[],refs={}
for(const w in presets)for(const up of [false,true]){
 const key=(up?'up-':'')+w
 refs[key]=await sample(process.argv[3]+'/'+key+'.png',up)
}
const s=await session(),{p,click,wait,key,down,up,state,shot}=s
async function check(name,w,room='bar'){
 const [date,label]=presets[w]
 if((await state()).label.includes('庭雨')!==(w==='rain')){
  await click('显示设置');await p.getByLabel('庭院落雨').click();await key()
 }
 await p.evaluate(t=>window.clock=t,date)
 await p.waitForFunction(t=>document.querySelector('#clock').textContent===t,date.slice(11,16))
 await wait(1200)
 const a=await state(),home=room==='up'
 for(const sel of ['#weather','#clock','#weather svg path','.ty-location strong'])assert(await p.locator(sel).first().isVisible())
 assert.equal(await p.locator('.ty-location strong').innerText(),home?'听雨轩':'半潜酒馆')
 assert.equal(a.mode,room);assert.equal(a.label,label);assert(icons.includes(w+":'"+a.icon+"'"))
 const actual=await sample(await shot(name),home)
 const mae=Object.keys(presets).map(k=>{
  const ref=refs[(home?'up-':'')+k]
  return [k,Number((actual.reduce((s,v,i)=>s+Math.abs(v-ref[i]),0)/actual.length).toFixed(2))]
 }).sort((a,b)=>a[1]-b[1])
 rows.push({name,...a,mae});console.log(name,a.label,a.clock,mae)
}
try{
 await s.load();await check('up-snow','snow','up')
 await down();await check('snow','snow');await check('sun','sun');await check('rain','rain')
 await check('winter-again','snow');await check('rain-again','rain')
 await up();await check('up-rain','rain','up');await check('up-sun','sun','up')
 for(const {mae,name} of rows){assert(name.includes(mae[0][0])||name==='winter-again'&&mae[0][0]==='snow',name);assert(mae[0][1]+2<mae[1][1],name)}
 console.log('PASS')
}finally{save('weather',rows);await s.close()}
