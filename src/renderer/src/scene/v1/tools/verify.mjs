// Run from the office checkout with the separate V1 preview online.
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const poc=process.env.CHARACTER_LAB||join(homedir(),'codex-workspace/experiments/squid-pixel-craft-poc')
const {chromium}=createRequire(join(poc,'package.json'))('playwright')
const out=process.argv[2]||'/private/tmp/of001-evidence'
mkdirSync(out,{recursive:true})
const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']})
const address='http://127.0.0.1:5187/'
const log={browser:browser.version(),address,viewport:[1440,930],tests:[],errors:[],samples:[]}
function ok(label,truth){assert.ok(truth,label);log.tests.push(label)}
const dump=()=>writeFileSync(join(out,'browser.json'),JSON.stringify(log,null,2))
try{
 for(const dpr of [1,2]){
  const p=await browser.newPage({viewport:{width:1440,height:930},deviceScaleFactor:dpr})
  p.setDefaultTimeout(12000)
  p.on('pageerror',e=>{console.error(e.stack);log.errors.push(e.message)})
  p.on('response',r=>{if(r.status()>=400)log.errors.push([r.status(),new URL(r.url()).pathname])})
  const read=()=>p.evaluate(()=>window.of001.read())
  const freeze=f=>p.evaluate(i=>window.of001.freeze(i),f)
  const click=q=>p.locator(q).click()
  const mode=async id=>{
    await click('#'+id)
    await p.waitForFunction(id=>window.of001.read().ready&&window.of001.read().mode===id,id)
  }
  const shoot=async name=>{
    await p.waitForTimeout(110)
    await p.screenshot({path:join(out,name+'.png')})
  }
  const lens=async n=>{await click('#lenses button:nth-child('+n+')');await p.waitForTimeout(970)}
  const act=async n=>{await click('#acts button:nth-child('+n+')')}
  await p.goto(address)
  await p.waitForFunction(()=>window.of001?.read().draws>5)
  const state=await read()
  ok('Pixi WebGL DPR '+dpr,state.renderer==='WebGLRenderer'&&state.dpr===dpr)
  const perf=await p.evaluate(async()=>{
    const c=document.querySelector('#stage>canvas'),gl=c.getContext('webgl2')||c.getContext('webgl')
    const dbg=gl.getExtension('WEBGL_debug_renderer_info')
    const gpu=dbg?gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL):'unknown'
    const start=performance.now(),t=[start],before=window.of001.read().draws
    while(t.at(-1)-start<2400) t.push(await new Promise(requestAnimationFrame))
    const delta=t.slice(1).map((n,i)=>n-t[i]).sort((a,b)=>a-b)
    const draws=window.of001.read().draws-before
    return {gpu,backing:[c.width,c.height],duration:t.at(-1)-start,draws,fps:1000*draws/(t.at(-1)-start),median:delta[Math.floor(delta.length/2)],p95:delta[Math.floor(delta.length*.95)]}
  })
  log.samples.push({dpr,ms:state.ms,viewport:state.viewport,scale:state.zoom,rgbaBytes:state.mem,...perf})
  await freeze(0)
  if(dpr===2){
    await mode('compare');await shoot('resolution-2x');await p.close();continue
  }
  const clip=async (name,n)=>{
    await act(n)
    await freeze(0)
    await p.waitForTimeout(850)
    const area={x:348,y:120,width:744,height:680}
    for(let i=0;i<8;i++){
      await freeze(i)
      await p.screenshot({clip:area,path:join(out,name+'-'+i+'.png')})
    }
    ok(name+' 8 帧采样',(await read()).model.frame===7)
  }
  await shoot('panorama')
  const twin=await p.evaluate(()=>window.of001.twin())
  ok('双实例销毁与幂等清理',twin===1)
  const box=await p.locator('#stage>canvas').boundingBox()
  const point=state.point
  for(const [name,dx,dy] of [['assistant',0,0],['researcher',335,-194],['reviewer',537,-118]]){
    await p.mouse.click(box.x+point.x+dx*state.zoom,box.y+point.y+dy*state.zoom)
    await p.waitForTimeout(80)
    ok('点选 '+name,(await read()).selected===name)
  }
  await mode('old');await shoot('legacy')
  ok('旧版视口相同',(await read()).viewport.height===state.viewport.height)
  await mode('new');await freeze(0)
  await lens(3);await shoot('pin')
  ok('人物特写',Math.abs((await read()).zoom/state.zoom-4.45)<.02)
  await click('#tools')
  for(const k of ['bounds','pivot','track'])await click('#'+k)
  for(const n of [64,128,256]){
    await p.selectOption('#resolution',String(n))
    ok('现场切换 '+n,(await read()).model.size===n)
  }
  await click('#tools')
  await act(3);await freeze(0);await lens(2)
  await shoot('station-debug')
  await click('#tools')
  for(const k of ['bounds','pivot','track'])await click('#'+k)
  await click('#tools')
  await shoot('station')
  ok('工位镜头',Math.abs((await read()).zoom/state.zoom-2.45)<.02)
  await lens(3)
  await shoot('typing')
  await act(4);await freeze(3);await shoot('writing')
  await click('#forward');ok('单帧前进',(await read()).model.frame===4)
  await click('#back');ok('单帧回退',(await read()).model.frame===3)
  await click('#reset');await p.waitForTimeout(900)
  ok('全景复位',Math.abs((await read()).zoom-state.zoom)<.005)
  await act(2)
  await p.waitForFunction(()=>window.of001.read().model.step>=4)
  await shoot('walking')
  await p.waitForFunction(()=>window.of001.read().model.action==='pet')
  ok('连续 24 拍后转摸猫',(await read()).model.action==='pet')
  await freeze(3);await lens(3);await shoot('dabao')
  await click('#tools');await click('#sleep');await click('#tools')
  await freeze(2);await p.waitForTimeout(650);await shoot('nap')
  await lens(3)
  await clip('walk',2)
  await clip('type',3)
  await clip('write',4)
  await clip('pet',5)
  await mode('compare')
  await shoot('resolution')
  ok('三档等宽',await p.evaluate(()=>{const n=[...document.querySelectorAll('#samples canvas')];return n.length===3&&new Set(n.map(c=>c.clientWidth)).size===1}))
  await mode('new')
  await p.setViewportSize({width:1100,height:740});await p.waitForTimeout(250)
  ok('运行时缩放',(await read()).viewport.width===1100)
  const lab=await browser.newPage()
  await lab.goto(address+'lab.html')
  await lab.waitForSelector('#toggle')
  for(const t of ['新旧对照','图集检查','微型办公室','角色预览'])await lab.getByRole('button',{name:t,exact:true}).click()
  ok('Character Lab 四视图及逐帧',await lab.locator('#frames button').count()===8)
  await lab.goto(address+'inky.html')
  await lab.waitForSelector('#track button')
  ok('知墨 P0 离线图集',await lab.locator('#track button').count()===8)
  await lab.close();await p.close()
 }
 ok('无脚本及资源加载错误',log.errors.length===0)
}finally{
 dump();console.log(JSON.stringify(log,null,2))
 await browser.close()
}
