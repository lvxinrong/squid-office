import {chromium,host,dir,watch} from './browser.mjs'
import {writeFileSync,readFileSync,readdirSync} from 'node:fs'
import assert from 'node:assert/strict'
const b=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader','--enable-precise-memory-info']})
const runs=[]
function bytes(name){
 const base=new URL('../../'+name+'/art/',import.meta.url)
 let png=0,rgba=0
 const files=readdirSync(base).filter(f=>f.endsWith('.png')&&!f.startsWith('frame-'))
 for(const file of files){
  const data=readFileSync(new URL(file,base))
  png+=data.length
  rgba+=data.readUInt32BE(16)*data.readUInt32BE(20)*4
 }
 return {files,png,rgba}
}
try{
 for(const name of ['v1','tingyu','tingyu','v1']){
  const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1})
  watch(p)
  await p.goto(name==='v1'?'http://127.0.0.1:5187/':host)
  await p.waitForFunction(v=>v?window.of001?.read().ready:!!document.querySelector('.ty-location small')&&!document.body.innerText.includes('准备场景')&&!!document.querySelector('canvas'),name==='v1')
  const result=await p.evaluate(async()=>{
   const frame=()=>new Promise(r=>requestAnimationFrame(r))
   await frame();await frame()
   const ready=performance.now()
   const c=document.querySelector('canvas'),g=c.getContext('webgl2')||c.getContext('webgl')
   const info=g?.getExtension('WEBGL_debug_renderer_info')
   const renderer=info?g.getParameter(info.UNMASKED_RENDERER_WEBGL):'unavailable'
   await new Promise(r=>setTimeout(r,1200))
   let t=await frame()
   const samples=[]
   for(let i=0;i<90;i++){
    const n=await frame()
    samples.push(n-t);t=n
   }
   const sorted=[...samples].sort((a,b)=>a-b)
   return {renderer,readyMs:ready,width:c.width,height:c.height,p50:sorted[44],p95:sorted[85],heapJS:performance.memory.usedJSHeapSize,samples}
  })
  assert.ok(result.width>0)
  const run={name,...result}
  runs.push(run);console.log(name,result.readyMs,result.p50,result.p95,result.heapJS,result.renderer)
  await p.close()
 }
}finally{
 writeFileSync(dir+'/v7/bench.json',JSON.stringify({version:b.version(),v1:bytes('v1'),tingyu:bytes('tingyu'),runs},null,2))
 await b.close()
}
