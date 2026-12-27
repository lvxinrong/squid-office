// pnpm build, then node src/renderer/src/components/__tests__/desk.mjs <output directory>
import { launch, dir } from '../../scene/tingyu/tools/browser.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import assert from 'node:assert/strict'

mkdirSync(dir,{recursive:true})
const browser=await launch()
const result={passed:[],errors:[],remote:[]}
const pass=name=>{result.passed.push(name);console.log(name)}
const root=resolve('out/renderer')
export function mockBridge(){
 const spaces=['甲','乙'].map((label,i)=>({workspaceId:'ws-'+i,displayName:'演示 · '+label+'实验室',isOpen:!i}))
 const later=(value,delay=180)=>new Promise(resolve=>setTimeout(()=>resolve(value),delay))
 window.calls=[]
 window.squidOffice={workspaces:{
   restoreWorkspaces:()=>later({activeWorkspace:spaces[0],workspaces:spaces},650),
   openWorkspace:({workspaceId})=>{
     const workspace=spaces.find(w=>w.workspaceId===workspaceId)
     return later({ok:true,workspace,message:'演示 · 已切换至'+workspace.displayName})
   },
   listWorkspaces:async()=>{throw new Error('test failure')},
   prepareCreate:({displayName})=>{
     window.calls.push(displayName)
     if(displayName.includes('延迟')) return new Promise(resolve=>{
       window.finishReply=()=>resolve({ok:false,message:'隔离测试 · 延迟回执，仅限甲'})
     })
     return later({ok:false,message:'演示 · '+displayName+' 已存在。\n\n| 序号 | 项目 | 来源 | 处理 |\n| --- | --- | --- | --- |\n| 3 | 实验记录 | 工作区替身 · 仅测试 · 核对范围与第三项读取结果 | 暂未写入 |\n\n```ts\nconst result = "'+'示例'.repeat(55)+'"\n```\n'+'这是一条隔离回执，用于检查长文的阅读位置。'.repeat(32)+'<b>原文</b>'})
   },
   prepareImport:()=>later({ok:true,confirmation:{summary:'演示 · 核对导入范围',operation:'import-workspace',inventory:{sourceName:'隔离样本',files:[{path:'notes.md',size:2048}],skipped:[{path:'build/',reason:'dependency'}]},expiresAt:Date.now()+60000}}),
   cancelOperation:()=>later({ok:true,message:'演示 · 已取消'})
 }}
}
let p
async function open(){
 p=await browser.newPage({viewport:{width:980,height:740}})
 p.setDefaultTimeout(6500)
 p.on('pageerror',e=>result.errors.push(e.message))
 p.on('console',m=>{if(m.type()==='error')result.errors.push(m.text())})
 await p.route('**/*',r=>{
   const url=new URL(r.request().url()),path=resolve(root,'.'+url.pathname)
   if(url.origin!=='http://127.0.0.1'||!path.startsWith(root+sep)){result.remote.push(url.href);return r.abort()}
   return r.fulfill({path})
 })
}
const load=()=>p.goto('http://127.0.0.1/index.html')
const click=s=>p.locator(s).first().click()
const press=key=>p.keyboard.press(key)
const wait=s=>p.locator(s).first().waitFor({state:'visible'})
const shot=name=>p.screenshot({path:dir+'/'+name+'.png'})
const role=n=>click('[data-person="'+n+'"]')
const fill=s=>p.locator('textarea').fill(s)
const draft=()=>p.locator('textarea').inputValue()
const send=async s=>{await fill(s);await press('Enter')}
const text=()=>p.locator('.thread').innerText()
const state=()=>p.evaluate(()=>[document.querySelector('textarea').value,
 document.querySelector('.thread').scrollTop,...Array.from(document.querySelectorAll('.thread pre,.thread .scroll'),x=>x.scrollLeft)])
try{
 await open()
 await p.addInitScript(mockBridge)
 await load()
 await p.waitForSelector('#send:disabled')
 await wait('.workspace')
 await p.waitForSelector('canvas')
 await p.waitForSelector('#watch:enabled')
 assert.match(await text(),/已恢复/)
 assert.equal(await p.locator('.workspace').textContent(),'演示 · 甲实验室')
 await shot('workspace')
 pass('bridge restore')
 await fill('创建输入法实验室')
 const ime=async()=>p.locator('textarea').evaluate(input=>{
   input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'shi'}))
   input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,isComposing:true,bubbles:true,cancelable:true}))
   input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'室'}))
   input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))
 })
 await ime()
 assert.equal(await draft(),'创建输入法实验室')
 assert.deepEqual(await p.evaluate(()=>window.calls),[])
 await p.evaluate(()=>{const b=document.querySelector('#send');b.click();b.click()})
 await wait('.thread .reportlink')
 assert.deepEqual(await p.evaluate(()=>window.calls),['输入法实验室'])
 assert.equal(await draft(),'')
 pass('IME confirmation Enter ignored, immediate explicit click accepted exactly once')
 await p.locator('.thread').evaluate(log=>{
   log.scrollTop=260
   for(const e of log.querySelectorAll('pre,.scroll'))e.scrollLeft=69
 })
 await p.waitForTimeout(160)
 assert.equal(await p.locator('.thread b').count(),0)
 assert.ok((await state()).slice(2).every(n=>n===69))
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth===innerWidth&&document.querySelector('.thread').scrollWidth===document.querySelector('.thread').clientWidth))
 await shot('long')
 await fill('甲一');await press('Shift+Enter');await p.keyboard.insertText('甲二')
 const a=await state()
 assert.equal(a[0],'甲一\n甲二')
 await role(1);await fill('甲研发');await role(2);assert.equal(await draft(),'')
 await role(0);assert.deepEqual(await state(),a)
 pass('multi-line drafts, per-employee position, code/table scroll and text escaping')
 await p.locator('#watch').focus();await press('Enter');await wait('.ty-quiet');await press('Escape')
 assert.ok(await p.locator('#watch').evaluate(e=>e===document.activeElement))
 assert.deepEqual(await state(),a)
 await click('#fold');await click('#watch');await press('Escape')
 await wait('.collapsed #expand');await click('#expand')
 assert.deepEqual(await state(),a)
 pass('quiet, folded state, vertical and horizontal restoration')
 await click('.thread .reportlink')
 await click('dialog .reportlink')
 await shot('evidence')
 await click('dialog button:has-text("黑板")');await shot('board');await press('Escape')
 await wait('#docTitle:text("原始证据")')
 await click('dialog button:has-text("信笺")');await press('Escape')
 await wait('#docTitle:text("原始证据")')
 await press('Escape');await wait('#docTitle:text("工作区回执")')
 await press('Escape');await p.waitForSelector('dialog[open]',{state:'detached'})
 assert.equal(await draft(),a[0])
 assert.ok(await p.locator('.thread .reportlink').evaluate(b=>document.activeElement===b))
 pass('receipt, raw evidence, board/letter, Esc stack and focus')
 await send('创建延迟实验室')
 await p.waitForFunction(()=>!!window.finishReply)
 await fill('尚未发送的第二份草稿')
 assert.ok(await p.locator('#send').isDisabled())
 await click('#watch')
 await p.evaluate(()=>window.finishReply())
 await p.waitForFunction(()=>document.querySelector('.thread').textContent.includes('延迟回执'))
 await p.setViewportSize({width:1024,height:594})
 await press('Escape')
 assert.equal(await draft(),'尚未发送的第二份草稿')
 assert.match(await text(),/延迟回执/)
 pass('busy, late receipt while watching, resize, new draft retained')
 await send('创建延迟实验室')
 await p.waitForFunction(()=>document.querySelector('#who').textContent.includes('处理中'))
 await role(1)
 await p.evaluate(()=>window.finishReply())
 await wait('[data-person="0"] .unread')
 assert.doesNotMatch(await text(),/延迟回执/)
 assert.equal(await draft(),'甲研发')
 await send('只对甲研发员提问')
 await fill('甲研发')
 await role(0)
 await send('打开演示 · 乙实验室')
 await wait('.workspace:text("演示 · 乙实验室")')
 assert.doesNotMatch(await text(),/仅限甲|输入法实验室/)
 await role(1)
 await p.waitForTimeout(820)
 assert.equal(await draft(),'')
 assert.equal(await p.locator('.thread .reply').count(),0)
 await fill('乙研发')
 await role(0);await send('打开演示 · 甲实验室')
 await wait('.workspace:text("演示 · 甲实验室")')
 await role(1)
 assert.equal(await draft(),'甲研发')
 assert.equal(await p.locator('.thread .reply').count(),1)
 await role(0)
 assert.match(await text(),/仅限甲/)
 pass('late reply while another employee selected, workspace A/B/A isolation')
 await send('有哪些实验室')
 await wait('.thread [role=alert]')
 assert.equal(await draft(),'有哪些实验室')
 assert.match(await text(),/操作暂时无法完成/)
 await send('导入实验室');await wait('#who .status:has-text("等待确认")')
 await click('nav button:has-text("交付报告")');await shot('report')
 assert.ok(await p.locator('dialog').getByText('待院长确认').count())
 assert.match(await p.locator('dialog[open]').innerText(),/notes.md/)
 assert.equal(await p.locator('dialog[open] tbody tr').count(),2)
 await press('Escape')
 await send('取消');await wait('.thread p:text("演示 · 已取消")')
 pass('controller error retains draft, confirmation and cancellation by conversation')
 await p.close()
 await open();await load();await wait('#watch:enabled')
 assert.equal(await p.locator('.workspace').count(),0)
 await role(2);await send('中断演示');await click('#stop');await press('Escape');await p.waitForTimeout(800)
 assert.equal(await p.locator('.thread .reply').count(),0)
 await send('静观不中断');await click('#watch');await p.waitForTimeout(850);await press('Escape')
 assert.equal(await p.locator('.thread .reply').count(),1)
 pass('demo mode, independent stop and quiet exit')
 await p.close()
 await open()
 await p.addInitScript(()=>{window.squidOffice={workspaces:{restoreWorkspaces:async()=>{throw Error('offline')}}}})
 await load();await wait('.thread [role=alert]');assert.ok(await p.locator('#send').isDisabled())
 pass('restore rejection, sending disabled')
 assert.deepEqual(result.errors,[]);assert.deepEqual(result.remote,[])
} catch(e) {
 if(p&&!p.isClosed()){await shot('failure');console.error(await state())}
 throw e
} finally {
 writeFileSync(dir+'/desk.json',JSON.stringify(result,null,2))
 await browser.close()
}
