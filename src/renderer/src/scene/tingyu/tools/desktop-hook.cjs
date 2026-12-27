const {app}=require('electron')
const fs=require('node:fs'),path=require('node:path')
const {OF_DIR:out,OF_DATA:profile,OF_MODE:mode}=process.env
if(!profile||!out)throw Error('isolated paths required')
if(process.platform==='darwin')app.setActivationPolicy('prohibited')
app.setPath('userData',profile)
app.commandLine.appendSwitch('enable-precise-memory-info')
const log=o=>fs.appendFileSync(path.join(out,'metrics.jsonl'),JSON.stringify({...o,at:Date.now()})+'\n')
const fail=e=>{log({error:String(e),stack:e?.stack});app.exit(1)}
for(const event of ['activate','browser-window-focus'])app.on(event,()=>fail(event))
const delay=ms=>new Promise(r=>setTimeout(r,ms))
const setup=`(()=>{
 Date.prototype.getHours=()=>22
 Date.prototype.getMinutes=()=>15
 const times=window.frameProbe={frames:[],last:0,readbacks:[]}
 const context=CanvasRenderingContext2D.prototype
 const read=context.getImageData
 context.getImageData=function(...args){
  const t=performance.now()
  const pixels=read.apply(this,args)
  if(args[2]>1000)times.readbacks.push({width:args[2],height:args[3],ms:performance.now()-t})
  return pixels
 }
 const sample=t=>{
  if(times.last)times.frames.push(t-times.last)
  times.last=t
  if(!times.ready&&document.querySelector('.ty-location small')?.textContent==='晴朗'&&document.querySelector('canvas')?.width){
   times.ready=performance.now()
   requestAnimationFrame(()=>times.presented=performance.now())
  }
  requestAnimationFrame(sample)
 }
 requestAnimationFrame(sample)
})()`
module.exports=win=>{
 const wc=win.webContents,dbg=wc.debugger
 for(const event of ['show','focus'])win.on(event,()=>fail(event))
 wc.on('render-process-gone',(_,d)=>fail(JSON.stringify(d)))
 wc.on('console-message',d=>{if(d.level==='error')log({browserError:d.message})})
 dbg.attach('1.3')
 const send=(name,params={})=>dbg.sendCommand(name,params)
 const js=code=>wc.executeJavaScript(code)
 if(wc.isOffscreen()){
  wc.setFrameRate(60)
  wc.on('paint',()=>{})
 }
 const ready=send('Page.enable').then(()=>send('Page.addScriptToEvaluateOnNewDocument',{source:setup}))
 const check=()=>{if(win.isVisible()||win.isFocused()||win.isFocusable())throw Error('window safety')}
 const capture=async file=>{
  check()
  const image=await wc.capturePage()
  if(image.isEmpty())throw Error('empty capture')
  fs.writeFileSync(path.join(out,file+'.png'),image.toPNG())
 }
 async function load(label){
  const loaded=new Promise(resolve=>wc.once('did-finish-load',resolve))
  if(label==='cold')await wc.loadFile(path.join(__dirname,'../renderer/index.html'))
  else wc.reload()
  await loaded
  const until=performance.now()+15000
  while(!await js('window.frameProbe?.presented||false')){
   if(performance.now()>until)throw Error('frame timeout')
   await delay(8)
  }
  const state=await js(`(()=>{
   const c=document.querySelector('canvas'),g=c.getContext('webgl2')||c.getContext('webgl')
   const info=g.getExtension('WEBGL_debug_renderer_info')
   const box=c.getBoundingClientRect(),s=Math.min(box.width/1670,box.height/941)
   return {width:innerWidth,height:innerHeight,dpr:devicePixelRatio,hidden:document.hidden,
    renderer:info?g.getParameter(info.UNMASKED_RENDERER_WEBGL):g.getParameter(g.RENDERER),
    readbacks:frameProbe.readbacks,ready:frameProbe.ready,presented:frameProbe.presented,
    x:box.x+box.width/2+195*s,y:box.y+box.height/2-275*s}
  })()`)
  check()
  const click={x:state.x,y:state.y,button:'left',clickCount:1}
  for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{...click,type})
  const selected=await js(`new Promise((resolve,reject)=>{
    const poll=()=>document.querySelector('.conversation-panel__context')?.textContent==='审查员'
     ?resolve(performance.now()):performance.now()>frameProbe.presented+1800?reject(Error('selection timeout')):requestAnimationFrame(poll)
    poll()
  })`)
  const count=await js('window.squidOffice.workspaces.listWorkspaces().then(a=>a.length)')
  if(count!==0)throw Error('profile is not empty')
  log({label,offscreen:wc.isOffscreen(),...state,selected,count,shown:win.isVisible(),focus:win.isFocused(),webgl:app.getGPUFeatureStatus().webgl})
  await js('frameProbe.frames=[]')
 }
 async function sample(elapsed,cycle){
  check()
  const timing=await js(`(()=>{
   const a=frameProbe.frames.splice(0).sort((x,y)=>x-y)
   return {frames:a.length,p50:a[Math.floor(a.length*.5)],p95:a[Math.floor(a.length*.95)],heap:performance.memory.usedJSHeapSize,
    weather:document.querySelector('.ty-location small')?.textContent,role:document.querySelector('[aria-current=true]')?.title,
    lens:document.querySelector('.ty-lens [aria-pressed=true]')?.textContent,
    pageHidden:document.hidden,
    canvas:document.querySelectorAll('canvas').length,collapsed:!!document.querySelector('.conversation-panel--collapsed')}
  })()`)
  const processes=app.getAppMetrics().map(p=>({type:p.type,pid:p.pid,rssKiB:p.memory.workingSetSize}))
  log({elapsed,cycle,shown:win.isVisible(),focus:win.isFocused(),...timing,processes})
 }
 async function interact(i){
  await js(`(()=>{
   const b=l=>document.querySelector('button[aria-label="'+l+'"]')
   document.querySelectorAll('.conversation-panel__member')[${(i+Math.floor(i/3))%3}].click()
   document.querySelectorAll('.ty-lens button')[${(i+Math.floor(i/3))%3}].click()
   b('${i%2?'放大':'缩小'}').click()
   const rain=document.querySelectorAll('.ty-dialog input')[1]
   if(rain.checked!==${i%5!==0})rain.click()
   if(${i%2===0})b('收起对话')?.click()
  })()`)
 }
 async function run(){
  await ready
  // Blank navigation precedes the measured cold load. No office assets have loaded.
  await load('cold')
  await delay(1250);await sample(0,0)
  if(mode!=='soak'){
   await load('warm');await delay(1250);await sample(0,1);await capture('warm')
  }else{
   const t=performance.now()
   for(let i=0;i<=120;i++){
    await delay(Math.max(0,t+i*5000-performance.now()))
    if(i%3===0&&i)await sample(performance.now()-t,i)
    if(i&&i%20===0&&i<120)await load('rebuild-'+i)
    await interact(i)
    if(i===3||i===59||i===119){await delay(400);await capture('cycle-'+i)}
   }
   await delay(500);await sample(performance.now()-t,121)
  }
  check();log({done:true,visible:win.isVisible(),focused:win.isFocused()})
  dbg.detach();app.quit()
 }
 wc.once('did-finish-load',()=>run().catch(fail))
}
