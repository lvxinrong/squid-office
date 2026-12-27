import {launch,watch,dir} from './browser.mjs'
import {readFileSync,writeFileSync,renameSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const viewport={width:1440,height:962},clip={x:1248,y:594,width:192,height:240}
const expected=Object.fromEntries(JSON.parse(readFileSync(dir+'/reference.json'))).winter
const b=await launch()
try{
 for(const mode of process.argv.slice(3)){
  const file=pathToFileURL(dir+'/../'+mode+'/Tingyu.html').href
  const page=await b.newPage({viewport})
  watch(page)
  await page.goto(file)
  await page.waitForFunction(()=>window.lab!=null)
  await page.evaluate(async()=>{
   lab.pause();await lab.daily('winter');lab.watch(true);document.querySelector('#leave').hidden=true
  })
  const rows=[]
  let time=0
  for(const [target,key] of [[1600,'approach'],[4040,'loaf'],[8360,'belly'],[9580,'roll'],[13600,'leave']]){
   const row=await page.evaluate(ms=>{
    lab.advance(ms)
    const {cast,sky,scale}=lab.api.read()
    return {cast,sky,scale}
   },target-time)
   rows.push({target,key,...row});time=target
   const id=key==='belly'?mode:mode+'-'+key
   if(mode==='after'||key==='belly')await page.screenshot({path:dir+'/'+id+'-detail.png',clip})
   if(key==='belly')await page.screenshot({path:dir+'/'+id+'.png'})
  }
  if(mode==='after'){
   for(const n of [1,3]){
    await page.evaluate(async n=>{await lab.api.season(n);lab.advance(40)},n)
    await page.screenshot({path:dir+'/switch-'+n+'.png',clip})
   }
  }
  writeFileSync(dir+'/'+mode+'.json',JSON.stringify(rows,null,2))
  const target=rows[2]
  console.log(mode,rows.map(r=>[r.key,r.cast[3].gesture,r.cast[3].x]),target.sky.phase)
  assert.deepEqual(JSON.parse(JSON.stringify(target.cast.map(c=>[c.x,c.y,c.pose,c.gesture]))),expected.cast)
  assert.deepEqual(target.sky.lamps,expected.lamps)
  await page.close()
  if(mode==='after'){
   const v=await b.newPage({viewport,recordVideo:{dir,size:viewport}})
   watch(v);await v.goto(file);await v.waitForFunction(()=>!!window.lab)
   await v.evaluate(async()=>{await lab.daily('winter');lab.watch(true);document.querySelector('#leave').hidden=true})
   for(const frame of [33,23,20])await v.waitForFunction(k=>lab.api.read().cast[3].gesture===k,frame,{timeout:25000})
   await v.waitForTimeout(4600)
   const movie=v.video();await v.close();renameSync(await movie.path(),dir+'/winter.webm')
  }
 }
}finally{await b.close()}
