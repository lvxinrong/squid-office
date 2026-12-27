import {chromium,dir,watch} from './browser.mjs'
import {statSync,readdirSync,writeFileSync} from 'node:fs'
import {resolve,sep} from 'node:path'
const b=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader','--enable-precise-memory-info']})
const rows=[]
try{
 for(const dpr of [1,2])for(const version of ['before','final','final','before','before','final']){
  const root=resolve(version==='before'?process.argv[3]:'.','out/renderer')
  const size=(folder)=>readdirSync(folder,{recursive:true}).reduce((n,f)=>{
   const item=statSync(folder+'/'+f)
   return n+(item.isFile()?item.size:0)
  },0)
  const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:dpr})
  watch(p)
  await p.route('**/*',r=>{
   const u=new URL(r.request().url()),file=resolve(root,'.'+u.pathname)
   return u.host==='127.0.0.1'&&file.startsWith(root+sep)?r.fulfill({path:file}):r.abort()
  })
  await p.clock.setFixedTime(new Date(2026,11,26,22,10))
  await p.goto('http://127.0.0.1/index.html')
  await p.waitForFunction(()=>document.querySelector('canvas')&&!document.body.innerText.includes('准备场景'))
  const ready=await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(performance.now())))))
  const begin=await p.evaluate(()=>performance.now())
  await p.mouse.click(648,305)
  await p.waitForFunction(()=>document.querySelector('.conversation-panel__context')?.textContent.includes('审查员'))
  const stats=await p.evaluate(async begin=>{
   const frame=()=>new Promise(r=>requestAnimationFrame(r))
   const pick=performance.now()-begin
   await new Promise(r=>setTimeout(r,350))
   let t=await frame()
   const times=[]
   for(let i=0;i<48;i++){
    const n=await frame();times.push(n-t);t=n
   }
   times.sort((a,b)=>a-b)
   const c=document.querySelector('canvas')
   return {pick,width:c.width,height:c.height,p50:times[23],p95:times[45],heap:performance.memory.usedJSHeapSize,times}
  },begin)
  const cdp=await p.context().newCDPSession(p)
  const usage=await cdp.send('Runtime.getHeapUsage')
  stats.heap=usage.usedSize
  stats.backing=usage.backingStorageSize
  await p.close()
  rows.push({version,dpr,ready,bytes:size(root),...stats})
  console.log(version,dpr,ready,stats.pick,stats.p50,stats.p95)
  writeFileSync(dir+'/bench.json',JSON.stringify(rows))
 }
}finally{await b.close()}
