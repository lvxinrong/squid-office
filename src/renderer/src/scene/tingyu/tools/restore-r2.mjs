import {launch,watch,dir} from './browser.mjs'
import {readFileSync,writeFileSync,renameSync} from 'node:fs'
import {resolve,sep} from 'node:path'
import assert from 'node:assert/strict'

const b=await launch(),rows=[],viewport={width:1440,height:900}
const root=resolve(dir,'../after/out/renderer')
try{
 const p=await b.newPage({viewport,recordVideo:{dir,size:viewport}})
 watch(p)
 await p.route('**/*',r=>{
  const u=new URL(r.request().url()),path=resolve(root,'.'+u.pathname)
  if(u.host!=='127.0.0.1'||!path.startsWith(root+sep))return r.abort()
  if(/\/index-[^/]+\.js$/.test(path)){
   const js=readFileSync(path,'utf8').replace('options.connect?.(api);',
    'window.officeView={api,cam,frames:0};options.connect?.(api);')
    .replace('application.ticker.add(tick);','application.ticker.add(tick);application.ticker.add(()=>window.officeView.frames++);')
   return r.fulfill({body:js,contentType:'application/javascript'})
  }
  return r.fulfill({path})
 })
 await p.clock.setFixedTime(new Date(2026,11,26,22,10))
 await p.goto('http://127.0.0.1/index.html')
 await p.waitForFunction(()=>window.officeView?.frames>1)
 const snap=()=>p.evaluate(()=>{
  const {api,cam,frames}=officeView
  const {sky,scale}=api.read()
  return {sky,frames,camera:[cam.lens,cam.manual,cam.pan.x,cam.pan.y,scale],hidden:document.hidden,visibility:document.visibilityState,focus:document.hasFocus(),
   selected:document.querySelector('.conversation-panel__member[aria-current=true]')?.title,
   draft:document.querySelector('textarea').value}
 })
 const save=async key=>{const s=await snap();rows.push({key,...s});return s}
 const shot=k=>p.screenshot({path:dir+'/'+k+'.png'})
 // Project the reviewer's desk through the current viewport, including the staff rail.
 const box=await p.locator('canvas').boundingBox()
 const scale=Math.min(box.width/1670,box.height/941)
 await p.mouse.click(box.x+box.width/2+195*scale,box.y+box.height/2-277.5*scale)
 await p.locator('.conversation-panel__context').filter({hasText:'审查员'}).waitFor()
 await p.getByRole('button',{name:'工位',exact:true}).click()
 await p.getByLabel('放大').click()
 await p.mouse.move(421,434);await p.mouse.down();await p.mouse.move(503,479);await p.mouse.up()
 await p.locator('textarea').fill('冬夜观测草稿 · 留到明早核对')
 await p.waitForTimeout(350)
 const a=await save('draft')
 assert.ok(a.camera[1]>1&&a.camera[2]!==0&&a.camera[3]!==0)
 await shot('draft')
 const button=p.getByLabel('静静观看',{exact:true})
 for(let cycle=0;cycle<4;cycle++){
  await button.focus();await p.keyboard.press('Enter')
  await p.waitForSelector('.ty-quiet')
  if(!cycle){
   await p.waitForSelector('.ty-exit',{state:'hidden'})
   await shot('watch')
   await p.evaluate(()=>window.dispatchEvent(new Event('blur')))
   const blurred=await save('blur-event')
   await p.waitForTimeout(700)
   const visible=await save('visible')
   assert.ok(!visible.hidden&&visible.frames>blurred.frames&&visible.sky.phase>blurred.sky.phase)
   await p.evaluate(()=>{
    for(const [key,value] of [['hidden',true],['visibilityState','hidden']])
     Object.defineProperty(document,key,{configurable:true,value})
    document.dispatchEvent(new Event('visibilitychange'))
   })
   const hidden=await save('hidden')
   await p.clock.setFixedTime(new Date(2026,11,26,22,24))
   await p.waitForTimeout(1100)
   const end=await save('hidden-end')
   assert.equal(hidden.frames,end.frames);assert.equal(hidden.sky.phase,end.sky.phase)
   const first=await p.evaluate(async()=>{
    delete document.hidden;delete document.visibilityState
    document.dispatchEvent(new Event('visibilitychange'))
    await new Promise(r=>requestAnimationFrame(r))
    return officeView.api.read().sky
   })
   rows.push({key:'resume',first})
   assert.equal(first.min,24);assert.ok(first.phase-hidden.sky.phase<=101)
   await p.emulateMedia({reducedMotion:'reduce'})
   await p.waitForTimeout(250)
   const reduced=await save('reduced')
   await p.waitForTimeout(500)
   const still=await save('reduced-end')
   assert.ok(still.sky.reduced&&still.sky.phase===reduced.sky.phase)
   await p.emulateMedia({reducedMotion:'no-preference'})
   await p.evaluate(()=>window.dispatchEvent(new Event('focus')))
  }
  await p.mouse.move(580+cycle,406);await p.mouse.click(810,520)
  if(cycle%2)await p.locator('.ty-exit').click()
  else await p.keyboard.press('Escape')
  await p.waitForSelector('.ty-quiet',{state:'detached'})
  await p.waitForTimeout(330)
  const restored=await save('restored-'+cycle)
  for(const key of ['camera','draft','selected'])assert.deepEqual(restored[key],a[key])
 }
 await shot('restored')
 const video=p.video();await p.close();renameSync(await video.path(),dir+'/restore.webm')
 console.log('4 cycles, zoom & both pan axes, selection, draft, hidden tick stop, bounded recovery and motion preference passed')
}finally{writeFileSync(dir+'/restore.json',JSON.stringify(rows,null,2));await b.close()}
