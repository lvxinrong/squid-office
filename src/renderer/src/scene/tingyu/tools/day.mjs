import {launch,dir,watch} from './browser.mjs'
import {renameSync,writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const b=await launch(),rows=[],viewport={width:1440,height:962}
async function open(key,manual){
 const p=await b.newPage({viewport,recordVideo:{dir,size:viewport}})
 watch(p)
 await p.goto(pathToFileURL(dir+'/Tingyu.html').href)
 await p.waitForFunction(()=>!!window.lab)
 await p.evaluate(async([key,manual])=>{
  if(manual)lab.pause()
  await lab.daily(key);lab.watch(true);document.querySelector('#leave').hidden=true
 },[key,manual])
 return p
}
async function close(p,name){
 const video=p.video();await p.close()
 renameSync(await video.path(),dir+'/'+name+'.webm')
}
async function sample(p,k){
 const row=await p.evaluate(()=>{
  const {cast,sky}=lab.api.read()
  return {lamps:sky.lamps,cast:cast.map(c=>[Math.round(c.x),Math.round(c.y),c.pose,c.gesture])}
 })
 rows.push([k,row])
 await p.screenshot({path:dir+'/'+k+'.png'})
 return row
}
try{
 const p=await open('dawn',true)
 for(const [name,duration,still] of [['dawn',11400,9000],['nap',15400,5400],['read',20200,10800],['perch',10300,4500],['late',14000,13200]]){
  await p.evaluate(k=>lab.daily(k),name)
  for(let i=0;i<duration;i+=300){
   await p.evaluate(()=>lab.advance(300))
   if(i+300===still)await sample(p,name)
  }
 }
 await close(p,'accelerated')
 const v=await open('winter',false)
 await v.waitForFunction(()=>lab.api.read().cast[3].gesture===33)
 await v.waitForFunction(()=>lab.api.read().cast[3].gesture===23)
 await sample(v,'winter')
 await v.waitForTimeout(4200);await close(v,'winter')
 const a=await open('nap',false)
 await a.waitForFunction(()=>lab.api.read().cast[1].gesture===63)
 await a.waitForTimeout(1400)
 await a.evaluate(()=>lab.cancel())
 await a.waitForTimeout(1800)
 const wake=await sample(a,'resume')
 await close(a,'interrupt-nap')
 assert.equal(wake.cast[1][3],undefined)
 console.log(JSON.stringify(rows))
}finally{await b.close();writeFileSync(dir+'/day.json',JSON.stringify(rows))}
