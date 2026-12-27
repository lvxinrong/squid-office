// Build the disposable copy with observe-loading.cjs first.
import {session,save} from './fixture.mjs'
import assert from 'node:assert/strict'

const rows=[]
for(const kind of ['button','escape','cancel-only','decode-error','dispose']){
 const {p,box,load,mode,key,click,btn,wait,up,down,state,shot,close}=await session({width:980,height:570})
 const inspect=async step=>{
  const a=await p.evaluate(()=>({...window.inspectOffice(),decodes:window.decodes,calls:window.calls}))
  rows.push({kind,step,...a})
  assert.deepEqual(a.calls,[])
  assert(a.mounts<=1)
  return a
 }
 const expectRoom=async(step,room)=>{
  await mode(room)
  const a=await inspect(step)
  assert.equal(a.mode,room)
  assert.equal(a.upper,room==='up')
  assert.equal(a.mounts,1)
  assert.deepEqual(a.rooms,[false])
  assert.equal(a.layers.length,1)
  assert.deepEqual(a.layers[0].children,[{managed:true,visible:room!=='up'}])
  if(room!=='up')assert(a.layers[0].visible)
  return a
 }
 try{
  await p.addInitScript(()=>{
   const original=HTMLImageElement.prototype.decode
   window.decodes=0
   HTMLImageElement.prototype.decode=async function(){
    const first=/\/tavern-.*\.png/.test(this.src)&&++window.decodes===1
    await original.call(this)
    if(first)await new Promise((ok,fail)=>{
     window.releaseDecode=error=>error?fail(new Error('injected decode failure')):ok()
    })
   }
  })
  await load();await mode('up')
  await box.fill('老鲸，我有一个想法');await box.evaluate(el=>el.setSelectionRange(3,6))
  await click('下楼喝茶');await p.waitForFunction(()=>!!window.releaseDecode)
  const release=()=>p.evaluate(error=>window.releaseDecode(error),kind==='decode-error')
  const pending=await inspect('pending')
  assert(pending.loading&&!pending.seen);assert.equal(pending.mounts,0)
  if(kind==='dispose'){
   await p.evaluate(()=>window.disposeOffice())
   await p.waitForFunction(()=>window.inspectOffice().dead)
   await release()
   await p.waitForFunction(()=>window.inspectOffice().wrappers[0]===true)
   const a=await inspect('disposed')
   assert.deepEqual(a.rooms,[true]);assert.deepEqual(a.wrappers,[true]);assert.equal(a.mounts,0)
   assert.deepEqual(a.layers,[]);assert(!a.seen&&!a.loading)
   assert.equal(await p.locator('canvas').count(),0)
   console.log(kind,'PASS');continue
  }
  if(kind==='decode-error'){
   await release();await btn('重试下楼').waitFor()
   const a=await inspect('failed')
   assert.deepEqual(a.wrappers,[true]);assert.equal(a.mounts,0);assert(!a.seen&&!a.loading)
   await box.focus();await click('重试下楼')
  }else{
   if(kind==='escape')await key()
   else await click('取消下楼')
   await btn('下楼喝茶').waitFor()
   const a=await inspect('cancelled')
   assert(!a.loading&&!a.seen);assert.equal(a.mode,'up')
   if(kind==='cancel-only'){
    await release();await p.waitForFunction(()=>window.inspectOffice().mounts===1)
    await wait(350)
    const stayed=await expectRoom('settled without entry','up')
    assert(!stayed.seen&&!stayed.loading)
    await shot('cancel-only-stayed')
    await box.focus();await click('下楼喝茶')
   }else{
    await box.focus();await click('下楼喝茶')
    await wait(250)
    const retry=await inspect('retry still waiting')
    assert(retry.loading&&!retry.seen);assert.equal(retry.decodes,1);assert.equal(retry.mounts,0)
    await release()
   }
  }
  const first=await expectRoom('first real entry','arrival')
  assert(first.seen);assert.equal(first.decodes,kind==='decode-error'?2:1)
  if(kind==='button')await shot('arrival')
  await expectRoom('bar','bar')
  await up();await expectRoom('back','up');await wait(280)
  const a=await state()
  assert.equal(a.draft,'老鲸，我有一个想法');assert.deepEqual(a.range,[3,6])
  assert.equal(a.focus,'TEXTAREA');assert(a.same)
  await shot(kind+'-back')
  if(kind==='button'){
   for(let i=1;i<=12;i++){
    await down();await expectRoom('enter '+i,'bar')
    await up();await expectRoom('return '+i,'up')
   }
  }
  console.log(kind,'PASS')
 }finally{save('loading',rows);await close()}
}
