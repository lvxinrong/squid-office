// No server or Electron needed. Only permit requests inside the built renderer.
import {launch,watch,shot,dir} from './browser.mjs'
import {resolve,sep} from 'node:path'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const b=await launch(),rows=[]
try{
 const p=await b.newPage({viewport:{width:1440,height:900}})
 const root=resolve('out/renderer')
 watch(p)
 await p.route('**/*',r=>{
  const u=new URL(r.request().url())
  const path=resolve(root,'.'+u.pathname)
  if(u.host!=='127.0.0.1'||!path.startsWith(root+sep))return r.abort()
  return r.fulfill({path})
 })
 const cdp=await p.context().newCDPSession(p)
 for(const dpr of [1,2,1]){
  await p.goto('http://127.0.0.1/index.html')
  await p.waitForSelector('.ty-location')
  await p.waitForFunction(()=>document.querySelector('canvas')&&!document.body.innerText.includes('准备场景'))
  await p.getByRole('button',{name:'收起对话'}).click()
  await cdp.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:dpr,mobile:false})
  await p.waitForFunction(k=>{const c=document.querySelector('canvas');return Math.abs(c.width-c.clientWidth*k)<2},dpr)
  await p.waitForTimeout(250)
  const box=await p.locator('canvas').boundingBox()
  const s=Math.min(box.width/1670,box.height/941)
  await p.mouse.click(box.x+box.width/2+(1030-835)*s,box.y+box.height/2+(193-470.5)*s)
  await p.locator('.conversation-panel__context').filter({hasText:'审查员'}).waitFor()
  await p.getByRole('button',{name:'收起对话'}).waitFor()
  const row=await p.evaluate(()=>({dpr:devicePixelRatio,canvases:document.querySelectorAll('canvas').length,avatars:[...document.querySelectorAll('.conversation-panel__member img')].filter(i=>i.naturalWidth>0).length,active:document.querySelector('[aria-current=true]').title}))
  assert.equal(row.canvases,1);assert.equal(row.avatars,3);assert.equal(row.dpr,dpr)
  console.log(row);rows.push(row)
  if(dpr===2)await shot(p,'v7/bundle')
 }
 await p.close()
}finally{writeFileSync(dir+'/v7/bundle.json',JSON.stringify(rows,null,2));await b.close()}
