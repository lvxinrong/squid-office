import {session,save} from './fixture.mjs'
import assert from 'node:assert/strict'
const s=await session(),{p,load,click,wait,shot,state,key,down,up,mode,sample,box}=s
const log=[],metrics={}
const record=async name=>{
 await wait(230)
 const row=await state();log.push({name,...row});console.log(name,row.mode,row.focus,row.range,row.top,row.calls)
 assert(row.same);assert.deepEqual(row.overflow,[]);return row
}
const send=async text=>{await box.fill(text);await box.press('Enter')}
const finish=()=>p.evaluate(()=>window.finish())
const invite=()=>click('请一格和知墨聊聊挂钟')
const same=(a,b)=>{for(const k of ['draft','theme','top','range','focus','employee','zoom','collapsed','workspace'])assert.deepEqual(a[k],b[k],k)}
try{
 metrics.ready=await load();await mode('up');await wait(500)
 metrics.start=await sample()
 assert(!s.requests.some(([n])=>n.includes('tavern-')))
 await shot('home')
 await send('创建长卷实验室');await p.waitForSelector('.reportlink')
 await send('创建延迟实验室')
 await box.fill('未落笔的半句话 · 留在楼上')
 await p.evaluate(()=>{
  document.querySelector('.thread').scrollTop=130
  document.querySelector('textarea').setSelectionRange(2,6)
  window.activities=[]
  new MutationObserver(()=>window.activities.push(document.querySelector('#roster').textContent))
    .observe(document.querySelector('#roster'),{subtree:true,characterData:true,childList:true})
 })
 const before=await record('before');assert.equal(before.top,130)
 await click('下楼喝茶');await mode('arrival');await shot('door');await mode('bar')
 await record('first');await finish()
 await p.waitForFunction(()=>document.querySelector('.thread').textContent.includes('已回到栀子'))
 await wait(2100);await shot('bar');await up()
 same(await record('after-pour'),before)
 assert.equal(await p.getByText('已回到栀子 · 延迟实验室',{exact:true}).count(),1)
 assert.equal(await p.locator('.jump').count(),1)
 await shot('reply')
 await down();await invite();await mode('table');await wait(240);await up()
 same(await record('mid-seat'),before)
 await down();await click('去炉边看看');await wait(1660);await shot('fire')
 await click('就坐一会儿');await wait(1600);await shot('sit')
 await invite();await wait(4500);await shot('table')
 assert.match(await p.locator('.teaRail').innerText(),/本地演示/)
 assert(!((await p.locator('body').innerText()).includes(before.draft)))
 await click('先聊到这儿');await mode('bar');await click('静静观看')
 await wait(2560);await shot('quiet');await key()
 const quiet=await record('escape-1');assert(!quiet.quiet);assert.equal(quiet.mode,'bar')
 await key();await mode('up');same(await record('escape-2'),before)
 assert.deepEqual((await state()).calls,before.calls)
 assert.equal(await p.getByText('已回到栀子 · 延迟实验室',{exact:true}).count(),1)
 await click('查看新消息')
 await send('创建中断实验室');await box.fill('中断保留草稿')
 await down();await invite();await click('安全中断');await mode('up')
 await p.waitForSelector('dialog[open]');await key()
 await finish();await p.getByText('已回到栀子 · 中断实验室',{exact:true}).waitFor()
 assert.equal(await box.inputValue(),'中断保留草稿')
 await record('stop')
 await send('打开竹影实验室');await box.fill('不能带去竹影的草稿');await down();await finish()
 await p.waitForFunction(()=>document.querySelector('.workspace').textContent==='竹影实验室')
 await up()
 const switched=await record('new-workspace')
 assert.equal(switched.draft,'');assert.equal(switched.workspace,'竹影实验室')
 assert(!/栀子|延迟实验室/.test(await p.locator('.thread').innerText()))
 assert.deepEqual(switched.calls,['长卷实验室','延迟实验室','中断实验室','ws-1'])
 await shot('switch')
 await p.locator('[data-person="2"]').click();await click('工位');await click('放大')
 const v=await p.locator('canvas').boundingBox()
 await p.mouse.move(v.x+240,v.y+180);await p.mouse.down();await p.mouse.move(v.x+324,v.y+234);await p.mouse.up()
 await box.fill('复核记录');await box.evaluate(el=>el.setSelectionRange(1,3))
 const start=await record('station');await shot('station')
 for(let i=0;i<12;i++){
  await down();await up();same(await record('round-'+i),start)
  if(i===0||i===5||i===11)metrics[i]=await sample()
 }
 await shot('returned')
 assert.equal(metrics[0].timers,metrics[11].timers);assert.equal(metrics[11].canvases,1)
 assert.equal(metrics[0].resources,metrics[11].resources)
 await click('收起对话');await down();await up();assert((await state()).collapsed)
 await click('展开对话');assert.equal(await box.inputValue(),'复核记录')
 metrics.activities=await p.evaluate(()=>new Set(window.activities).size)
 assert(metrics.activities>1)
 console.log('PASS')
}finally{save('formal',{metrics,log,errors:s.errors,requests:s.requests});await s.close()}
