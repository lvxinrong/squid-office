import {launch,base,watch,dir} from './browser.mjs'
import {renameSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
process.on('exit',code=>console.log('exit',code))
process.on('warning',w=>console.log(w.stack))
const b=await launch()
try{
 for(const version of ['before','after']){
  const url=version==='before'?base.replace(':5196',':5295'):base
  const viewport={width:960,height:680}
  const p=await b.newPage({viewport,recordVideo:{dir,size:viewport}})
  watch(p);await p.goto(url+'tools/gait.html')
  await p.waitForFunction(()=>!!window.drawSheet)
  const at=async(back,left)=>{
   const hits=await p.evaluate(([b,l])=>window.drawSheet(b,l),[back,left])
   const tag=version+(back?'-back':'-front')+(left?'-left':'')
   console.log(tag,JSON.stringify(hits))
   await p.screenshot({path:dir+'/'+tag+'.png'})
   await p.waitForTimeout(340)
   hits.forEach(([head,,empty],i)=>{
    assert.equal(head,i<4?'researcher':'reviewer')
    assert.deepEqual(empty,[],tag+' broken silhouette '+i)
   })
  }
  await at(false,false);await at(true,false);await at(false,true);await at(true,true)
  const series=[]
  for(let n=0;n<83;n++){
   const actors=await p.evaluate(()=>window.drawWalk(40))
   series.push(actors)
   await p.waitForTimeout(36)
  }
  writeFileSync(dir+'/'+version+'-stride.json',JSON.stringify(series))
  console.log('recorded',version,series.length)
  const movie=p.video()
  await p.close()
  renameSync(await movie.path(),dir+'/'+version+'.webm')
 }
 }finally{await b.close();console.log('browser closed')}
