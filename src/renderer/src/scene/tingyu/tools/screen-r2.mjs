// Instrument the local Vite build in memory. Never install hooks in the shipped app.
import {chromium,dir,watch} from './browser.mjs'
import {resolve,sep} from 'node:path'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const b=await chromium.launch({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-precise-memory-info']})
const mode=process.argv[3],rows=[]
function hooks(code){
 function replace(a,b){assert.ok(code.includes(a),a);code=code.replace(a,b)}
 replace('application.ticker.add(tick);',`const draw=application.renderer.render.bind(application.renderer)
 window.stats={frames:[],ticks:0}
 application.renderer.render=(...args)=>{
  const v=draw(...args);window.stats.frames.push(performance.now());return v
 }
 application.ticker.add(tick);`)
 replace('const year = seasons(root)', 'options.seed=937; const year = seasons(root)')
 replace('options.connect?.(api);',`window.fixture={root,api,cam,reset(){
  const s=house.snapshot
  Object.assign(house,new Household({x:1050,y:885}))
  house.snapshot=s
  house.actors[0]=new Walker(actor('assistant',{x:1310,y:790},'write'))
  house.day.set(22,true,false)
  for(let i=0;i<100;i++)house.tick(40)
 }};options.connect?.(api);`)
 replace('house.snapshot = s;',`house.snapshot={...s,cat:{...s.cat,state:'wandering'},employees:Object.fromEntries(Object.entries(s.employees).map(([k,v])=>[k,{...v,sessionState:k==='assistant'?'working':'idle',sessionId:k==='assistant'?'demo':null}]))};`)
 replace('sky.tick(step);','window.stats.ticks++;sky.tick(step);')
 return code
}
async function open(version,dpr){
 const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:dpr})
 watch(p)
 const root=resolve(dir,'..',version,'out/renderer')
 await p.route('**/*',r=>{
  const u=new URL(r.request().url()),path=resolve(root,'.'+u.pathname)
  if(u.host!=='127.0.0.1'||!path.startsWith(root+sep))return r.abort()
  if(/\/index-[^/]+\.js$/.test(path))return r.fulfill({body:hooks(readFileSync(path,'utf8')),contentType:'application/javascript'})
  return r.fulfill({path})
 })
 await p.addInitScript(()=>{
  const Real=Date,fixed=new Real(2026,11,26,22,10).getTime()
  window.Date=class extends Real{constructor(...a){super(...(a.length?a:[fixed]))}}
 })
 await p.goto('http://127.0.0.1/index.html')
 await p.waitForFunction(()=>window.stats?.frames.length>0&&window.fixture&&!document.body.innerText.includes('准备场景'))
 const session=await p.context().newCDPSession(p)
 return {p,session}
}
async function quiet(p){
 await p.getByLabel('静静观看',{exact:true}).click()
 await p.waitForFunction(()=>document.querySelector('.ty-quiet')&&!document.querySelector('.ty-exit'))
}
async function run(version,dpr,round,kind){
 const {p,session}=await open(version,dpr)
 let pick=null
 if(kind==='expanded'){
  const start=await p.evaluate(()=>performance.now())
  // Project the reviewer's desk through the current viewport, including the staff rail.
  const box=await p.locator('canvas').boundingBox()
  const scale=Math.min(box.width/1670,box.height/941)
  await p.mouse.click(box.x+box.width/2+195*scale,box.y+box.height/2-277.5*scale)
  await p.waitForFunction(()=>document.querySelector('.conversation-panel__context')?.textContent.includes('审查员'))
  pick=await p.evaluate(t=>performance.now()-t,start)
 }else await quiet(p)
 if(kind==='blur'){
  await session.send('Emulation.setFocusEmulationEnabled',{enabled:false})
  await p.evaluate(()=>{window.dispatchEvent(new Event('blur'));document.activeElement?.blur()
   // Headless tabs can retain native focus even after blur. Keep both readings.
   window.nativeFocus=document.hasFocus.bind(document)
   if(document.hasFocus())Object.defineProperty(document,'hasFocus',{value:()=>false,configurable:true})
   window.dispatchEvent(new Event('blur'))})
 }
 const states=mode==='cost'?['all','shelves','backdrop','light','bounce','all']:mode==='ablate'?['all','backdrop','hills','shade','light','bounce','snow','hearth','all']:['all']
 for(const layer of states){
  const result=await p.evaluate(async([layer,len])=>{
   const {root,api,reset}=fixture
   const omit={shelves:[3.1],backdrop:[-5],hills:[-4],shade:[980],light:[990],bounce:[981],snow:[2.3],hearth:[982]}[layer]??[]
   const muted=root.children.filter(c=>omit.includes(c.zIndex)&&c.visible)
   muted.forEach(c=>c.visible=false)
   const canvas=document.querySelector('canvas'),gl=canvas.getContext('webgl2')||canvas.getContext('webgl')
   const ext=gl.getExtension('WEBGL_debug_renderer_info')
   const snap=()=>{const {sky,cast,season,scale}=api.read();return {hasFocus:document.hasFocus(),nativeFocus:window.nativeFocus?.()??document.hasFocus(),visibility:document.visibilityState,hidden:document.hidden,
     phase:sky.phase,h:sky.hr,m:sky.min,season:season.active,scale,cast:cast.map(c=>[c.x,c.y,c.pose,c.frame,c.gesture])}}
   const frame=()=>new Promise(r=>requestAnimationFrame(()=>r(performance.now())))
   reset()
   const warm=performance.now()
   while(await frame()-warm<700){}
   const t0=performance.now(),start=snap(),ticks=stats.ticks,index=stats.frames.length
   const raf=[]
   while(performance.now()-t0<len)raf.push(await frame()-t0)
   const elapsed=performance.now()-t0,end=snap()
   const times=stats.frames.slice(index).map(n=>n-t0)
   const deltas=times.slice(1).map((n,i)=>n-times[i])
   const sorted=[...deltas].sort((a,b)=>a-b)
   muted.forEach(c=>c.visible=true)
   return {layer,muted:muted.length,firstDraw:stats.frames[0],start,end,css:[canvas.clientWidth,canvas.clientHeight],buffer:[canvas.width,canvas.height],
    backend:gl.getParameter(gl.VERSION),gpu:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):null,elapsed,draws:times.length,ticks:stats.ticks-ticks,raf,times,deltas,
    p50:sorted[Math.ceil(sorted.length*.5)-1],p95:sorted[Math.ceil(sorted.length*.95)-1]}
  },[layer,mode==='ablate'?1650:2800])
  const heap=await session.send('Runtime.getHeapUsage')
  rows.push({round,version,dpr,kind,pick,...result,heap:heap.usedSize})
  writeFileSync(dir+'/'+mode+'.json',JSON.stringify(rows,null,1))
  console.log(version,round,dpr,kind,layer,result.muted,result.start.hasFocus,result.start.visibility,result.draws,result.p50,result.p95)
  assert.ok(result.draws>2&&result.end.phase>result.start.phase&&!result.start.hidden)
  assert.equal(result.start.h,22);assert.equal(result.start.m,10)
  assert.equal(result.buffer[0],dpr*result.css[0])
  if(layer!=='all')assert.ok(result.muted)
 }
 await p.close()
}
try{
 if(mode==='ablate'||mode==='cost')await run('before',2,0,'quiet')
 else for(const round of [1,2,3])for(const dpr of [1,2])for(const kind of ['expanded','quiet','blur'])
  for(const v of round===2?['after','before']:['before','after'])await run(v,dpr,round,kind)
}finally{await b.close()}
