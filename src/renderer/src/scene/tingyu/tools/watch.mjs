import {launch,dir,watch,base} from './browser.mjs'
import {resolve,sep} from 'node:path'
import {renameSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const browser=await launch(),log=[]
async function load(page,path){
 watch(page)
 const root=resolve(path,'out/renderer')
 await page.route('**/*',r=>{
  const u=new URL(r.request().url()),file=resolve(root,'.'+u.pathname)
  return u.host==='127.0.0.1'&&file.startsWith(root+sep)?r.fulfill({path:file}):r.abort()
 })
 await page.clock.setFixedTime(new Date(2026,8,20,10,10))
 await page.goto('http://127.0.0.1/index.html')
 await page.waitForFunction(()=>!!document.querySelector('canvas')&&!document.body.innerText.includes('准备场景'))
}
try{
 for(const before of [true,false]){
  const p=await browser.newPage()
  await load(p,before?process.argv[3]:'.')
  for(const [width,height] of [[1440,900],[1280,720],[960,680]]){
   await p.setViewportSize({width,height})
   const shot=async tag=>{
    await p.waitForTimeout(320)
    await p.screenshot({path:dir+'/'+(before?'before':'after')+'-'+width+'-'+tag+'.png'})
   }
   await shot('expanded')
   await p.getByLabel('收起对话').click()
   await shot('rail')
   if(before){
    const style=await p.addStyleTag({content:'.office-shell{grid-template-rows:1fr!important}.office-shell__body{grid-template-columns:1fr!important}.status-bar,.ty-lens,.ty-location,.conversation-panel{display:none!important}'})
    await shot('quiet-proxy')
    await style.evaluate(el=>el.remove())
   }else{
    await p.getByLabel('静静观看',{exact:true}).click()
    await p.waitForTimeout(2590)
    assert.equal(await p.locator('.ty-exit:visible, .status-bar:visible,.conversation-panel:visible,.ty-lens:visible').count(),0)
    await shot('quiet')
    await p.keyboard.press('Escape')
   }
   await p.getByLabel('展开对话').click()
  }
  await p.close()
 }
 const viewport={width:1440,height:900}
 const p=await browser.newPage({viewport,recordVideo:{dir,size:viewport}})
 await load(p,'.')
 await p.locator('.conversation-panel__member').nth(2).click()
 await p.getByRole('button',{name:'工位',exact:true}).click()
 await p.getByLabel('放大').click()
 await p.mouse.move(432,401);await p.mouse.down();await p.mouse.move(492,427);await p.mouse.up()
 const input=p.locator('textarea')
 await input.fill('先把这句话留在草稿里，晚些再写。')
 await p.waitForTimeout(620)
 const btn=p.getByLabel('静静观看',{exact:true})
 for(let i=0;i<4;i++){
  await btn.focus();await p.keyboard.press('Enter')
  await p.waitForTimeout(i===0?4600:380)
  await p.evaluate(()=>{window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))})
  await p.mouse.move(707+i,411);await p.mouse.click(740,480)
  if(i%2)await p.locator('.ty-exit').click()
  else await p.keyboard.press('Escape')
  await p.waitForTimeout(320)
  assert.equal(await input.inputValue(),'先把这句话留在草稿里，晚些再写。')
  assert.ok(await p.locator('.conversation-panel__member').nth(2).getAttribute('aria-current')==='true')
  assert.equal(await p.getByRole('button',{name:'工位',exact:true}).getAttribute('aria-pressed'),'true')
  log.push({cycle:i,draft:true,reviewer:true,station:true})
 }
 const video=p.video();await p.close();renameSync(await video.path(),dir+'/restore.webm')
 for(const key of ['tea','pages']){
  const pg=await browser.newPage({viewport,recordVideo:{dir,size:viewport}})
  watch(pg);await pg.goto(base+'lab.html');await pg.waitForFunction(()=>!!window.lab)
  await pg.evaluate(()=>lab.pause())
  const seen=new Set()
  for(let t=0;t<3600;t+=100){
   const k=await pg.evaluate(([key,t])=>{lab.take(0,key,t);return lab.api.read().cast[0].gesture},[key,t])
   if(k!==undefined&&!seen.has(k)){seen.add(k);await pg.screenshot({path:dir+'/'+key+'-'+k+'.png'})}
   await pg.waitForTimeout(74)
  }
  assert.equal(seen.size,4)
  const v=pg.video();await pg.close();renameSync(await v.path(),dir+'/'+key+'.webm')
 }
}finally{writeFileSync(dir+'/restore.json',JSON.stringify(log));await browser.close()}
