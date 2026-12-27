import {launch,watch,host,shot,dir} from './browser.mjs'
import {writeFileSync,renameSync} from 'node:fs'
import assert from 'node:assert/strict'
const browser=await launch(),results=[]
const record=process.argv.includes('--record')
const check=(name,result)=>{assert.ok(result,name);results.push(name);console.log(name)}
try{
 for(const dpr of [1,2]){
  const video=record&&dpr===1
  const p=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:dpr,
   ...(video?{recordVideo:{dir:dir+'/v7',size:{width:1440,height:900}}}:{})})
  watch(p)
  await p.addInitScript(()=>{
   const spaces=['诗歌实验室','算法实验室'].map((displayName,i)=>({displayName,workspaceId:'demo-'+i,status:'ready'}))
   let fail=true
   window.squidOffice={workspaces:{
    restoreWorkspaces:async()=>({workspaces:spaces,activeWorkspace:null}),
    listWorkspaces:async()=>{if(fail){fail=false;throw Error('offline')}return spaces},
    openWorkspace:async({workspaceId})=>({ok:true,code:'success',message:'已打开',workspace:spaces.find(w=>w.workspaceId===workspaceId)})
   }}
  })
  const member=i=>p.locator('.conversation-panel__member').nth(i)
  const input=p.getByLabel('消息输入'),messages=p.getByRole('log')
  const send=async s=>{await input.fill(s);await input.press('Enter')}
  const btn=name=>p.getByRole('button',{name,exact:true})
  await p.goto(process.env.TEST_ENTRY||host)
  await p.waitForFunction(()=>!document.body.innerText.includes('准备场景')&&!!document.querySelector('canvas'))
  await p.waitForTimeout(400)
  check('avatars '+dpr,await p.locator('.conversation-panel__member img').count()===3)
  await shot(p,'v7/hall-'+dpr)
  // Archive desk is visible at initial fit. Verify a real canvas hit before
  // exercising the independent roster controls.
  await p.mouse.click(648,305)
  await p.locator('.conversation-panel__context').filter({hasText:'审查员'}).waitFor()
  check('canvas selection '+dpr,await member(2).getAttribute('aria-current')==='true')
  if(video){
   await p.waitForTimeout(650)
   await p.mouse.move(180,645)
   for(let i=0;i<3;i++){await p.mouse.wheel(0,-190);await p.waitForTimeout(280)}
   await p.waitForTimeout(1050)
   await shot(p,'v7/sofa')
   await btn('复位').click()
  }
  await member(1).click()
  await input.fill('尚未发送的实验记录')
  await member(2).click()
  check('draft isolated '+dpr,await input.inputValue()==='')
  await send('请帮我复核这份记录。')
  if(video)await p.waitForTimeout(980)
  await member(1).click()
  await p.waitForTimeout(820)
  check('message isolated '+dpr,!(await messages.innerText()).includes('复核这份')&&(await input.inputValue()).includes('尚未'))
  await input.fill('')
  await btn('工位').click();await p.waitForTimeout(450)
  await shot(p,'v7/station-'+dpr)
  await btn('特写').click();await p.waitForTimeout(video?1400:460)
  if(video){
   await member(0).click();await p.waitForTimeout(1400)
   await shot(p,'v7/detail')
  }
  await btn('复位').click()
  await btn('收起对话').click()
  await p.waitForTimeout(270);await shot(p,'v7/rail-'+dpr)
  if(video){
   await btn('显示设置').click();await p.getByLabel('庭院落雨').check()
   await p.keyboard.press('Escape');await p.waitForTimeout(940)
   await p.locator('.ty-location small').filter({hasText:'庭雨'}).waitFor()
  }
  await btn('展开对话').click();await member(0).click()
  await send('有哪些实验室')
  await p.getByText(/操作暂时无法完成/).waitFor()
  await send('有哪些实验室')
  await p.getByText(/现有 2 间/).waitFor()
  await send('打开诗歌实验室')
  await p.locator('.status-bar__name').getByText('诗歌实验室').or(p.locator('.status-bar__name').filter({hasText:'诗歌实验室'})).first().waitFor()
  await send('这段话留在诗歌实验室')
  await send('打开算法实验室')
  await p.locator('.status-bar__name').filter({hasText:'算法实验室'}).waitFor()
  check('workspace isolated and recovered '+dpr,!(await messages.innerText()).includes('留在诗歌'))
  await p.setViewportSize({width:1024,height:640})
  await member(1).click();await send('长消息与超长路径测试 '+ 'file_name-'.repeat(150))
  await btn('显示设置').click()
  await p.getByLabel('浅色界面').check()
  await shot(p,'v5/settings-'+dpr)
  await p.keyboard.press('Escape')
  check('focus return '+dpr,await btn('显示设置').evaluate(b=>b===document.activeElement))
  check('long message '+dpr,await messages.evaluate(e=>e.scrollWidth<=e.clientWidth+1))
  await shot(p,'v5/narrow-'+dpr)
  const movie=p.video()
  await p.close()
  if(movie)renameSync(await movie.path(),dir+'/v7/office.webm')
 }
}finally{writeFileSync(dir+'/v5/ui.json',JSON.stringify(results,null,2));await browser.close()}
