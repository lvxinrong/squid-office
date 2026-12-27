import { launch } from '../../tingyu/tools/browser.mjs'
import { resolve,sep } from 'node:path'
import { mkdirSync,writeFileSync,statSync } from 'node:fs'
import assert from 'node:assert/strict'

export const out=resolve(process.argv[2]||'/private/tmp/of019-checks')
mkdirSync(out,{recursive:true})
export const save=(name,value)=>writeFileSync(resolve(out,name+'.json'),JSON.stringify(value,null,2))
export async function session({dist=resolve('out/renderer'),video=false,width=1440,height=900,date='2026-12-27T19:45:00'}={}){
 const b=await launch()
 const p=await b.newPage({viewport:{width,height},...(video?{recordVideo:{dir:out,size:{width,height}}}:{})})
 const errors=[],requests=[]
 p.setDefaultTimeout(14000)
 p.on('pageerror',e=>errors.push(e.message))
 await p.route('**/*',r=>{
  const url=new URL(r.request().url()),path=resolve(dist,'.'+url.pathname)
  if(url.origin!=='http://127.0.0.1'||!path.startsWith(dist+sep)){errors.push(url.href);return r.abort()}
  requests.push([url.pathname,statSync(path).size])
  return r.fulfill({path})
 })
 await p.addInitScript(date=>{
  const Real=Date
  window.clock=date
  window.Date=class extends Real {
   constructor(...args){if(args.length)super(...args);else super(window.clock)}
  }
  const ids=new Set(),start=window.setInterval,stop=window.clearInterval
  window.intervals=ids
  window.setInterval=(...args)=>{const id=start(...args);ids.add(id);return id}
  window.clearInterval=id=>{ids.delete(id);stop(id)}
  const spaces=['栀子','竹影'].map((s,i)=>({workspaceId:'ws-'+i,displayName:s+'实验室',isOpen:!i}))
  window.calls=[]
  window.squidOffice={workspaces:{
   restoreWorkspaces:async()=>({workspaces:spaces,activeWorkspace:spaces[0]}),
   prepareCreate:async({displayName})=>{
    window.calls.push(displayName)
    if(displayName==='长卷实验室')return {ok:false,message:'分段阅读记录。'.repeat(540)}
    return new Promise(ok=>{window.finish=()=>ok({ok:false,message:'已回到栀子 · '+displayName})})
   },
   openWorkspace:async({workspaceId})=>{
    window.calls.push(workspaceId)
    return new Promise(ok=>{window.finish=()=>ok({ok:true,message:'已打开竹影',workspace:spaces.find(w=>w.workspaceId===workspaceId)})})
   }
  }}
 },date)
 const key=()=>p.keyboard.press('Escape')
 const btn=name=>p.getByRole('button',{name,exact:true})
 const click=name=>btn(name).click()
 const wait=n=>p.waitForTimeout(n)
 const mode=m=>p.waitForSelector('canvas[data-room="'+m+'"]')
 const shot=name=>p.screenshot({path:resolve(out,name+'.png')})
 const down=async(roll=.9)=>{
  await p.evaluate(n=>{window.original=Math.random;Math.random=()=>n},roll)
  try{await click('下楼喝茶');await mode('bar')}finally{await p.evaluate(()=>{Math.random=window.original})}
 }
 const up=async()=>{await click('回听雨轩');await mode('up')}
 const cdp=await p.context().newCDPSession(p)
 const sample=async()=>{
  await cdp.send('HeapProfiler.collectGarbage')
  const counters=await cdp.send('Memory.getDOMCounters'),heap=await cdp.send('Runtime.getHeapUsage')
  const data=await p.evaluate(()=>({timers:window.intervals.size,canvases:document.querySelectorAll('canvas').length}))
  return {...data,...counters,used:heap.usedSize,resources:requests.length,bytes:requests.reduce((n,a)=>n+a[1],0)}
 }
 const load=async()=>{
  await p.goto('http://127.0.0.1/index.html')
  await p.waitForSelector('canvas')
  await p.waitForSelector('#watch:enabled')
  return p.evaluate(()=>{window.originalCanvas=document.querySelector('canvas');return Math.round(performance.now())})
 }
 const box=p.locator('textarea')
 async function state(){
  return p.evaluate(()=>{
   const q=s=>document.querySelector(s),c=q('canvas'),input=q('textarea')
   const overflow=[...document.querySelectorAll('button,canvas,textarea')].filter(e=>{
    const r=e.getBoundingClientRect()
    return !e.closest(".thread")&&r.width&&r.height&&(r.x< -1||r.y< -1||r.right>innerWidth+1||r.bottom>innerHeight+1)
   }).map(e=>e.id||e.textContent)
   return {mode:c.dataset.room,employee:q('#roster [aria-current]').title,theme:q('.office-shell').dataset.theme,
    clock:q('#clock').textContent,label:q('#weather').textContent,icon:q('#weather path').getAttribute('d'),
    draft:input.value,range:[input.selectionStart,input.selectionEnd],top:q('.thread').scrollTop,zoom:q('#reset').textContent,
    focus:document.activeElement.tagName,same:c===window.originalCanvas,overflow,calls:window.calls,quiet:!!q('.ty-quiet'),
    workspace:q('.workspace')?.textContent,collapsed:!!q('.collapsed')}
  })
 }
 async function close(){
  await p.context().close()
  await b.close()
  assert.deepEqual(errors,[])
 }
 return {p,click,btn,wait,shot,state,key,down,up,mode,sample,load,box,errors,requests,close}
}
