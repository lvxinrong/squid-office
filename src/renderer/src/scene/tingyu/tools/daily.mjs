import {launch,base,watch,dir,shot} from './browser.mjs'
import assert from 'node:assert/strict'
import {renameSync,writeFileSync} from 'node:fs'
const b=await launch(),log=[]
async function reel(name,fn){
 const viewport={width:1440,height:866}
 const p=await b.newPage({viewport,recordVideo:{dir,size:viewport}})
 watch(p);await p.goto(base+'lab.html')
 await p.waitForFunction(()=>!!window.lab)
 await p.evaluate(()=>lab.pause())
 await fn(p)
 const v=p.video();await p.close()
 renameSync(await v.path(),dir+'/'+name+'.webm')
 console.log(name)
}
try{
 for(const stop of [false,true])await reel(stop?'interrupt':'story',async p=>{
  await p.evaluate(()=>lab.story())
  let watchAt,downAt,previous=''
  for(let t=0;t<=5400;t+=40){
   const s=await p.evaluate(([step,abort])=>{
    if(abort)lab.cancel()
    lab.advance(step)
    return lab.status()
   },[t?40:0,stop&&t===watchAt+520])
   if(s.phase!==previous){
    log.push({stop,t,...s});previous=s.phase
    if(s.phase==='watch')watchAt=t
    if(s.phase==='down'){downAt=t;assert.equal(s.owned,false)}
   }
   if(t===1200||t===watchAt+200||t===4800)await shot(p,'v7/'+(stop?'stop':'story')+t)
   if(t===watchAt+200&&!stop){
    for(const lens of ['hall','station','detail']){
     await p.evaluate(k=>{lab.api.view(k);lab.render()},lens)
     await shot(p,'v7/journal-'+lens)
     for(const [x,y,yes] of [[1290,691,0],[1320,712,0],[1270,774,0],[1460,550,0],[1313,627,1]]){
      const r=await p.evaluate(([x,y])=>({n:lab.clicks.length,...lab.api.screen({x,y})}),[x,y])
      await p.mouse.click(r.x,r.y+54)
      const hits=await p.evaluate(()=>lab.clicks.length)
      log.push({lens,x,y,hits:hits-r.n,yes})
      assert.equal(hits-r.n,yes,JSON.stringify({lens,x,y}))
     }
    }
    await p.evaluate(()=>lab.api.view('station'))
   }
   if(t===5400){
    assert.equal(s.owned,false);assert.equal(s.phase,'free')
    assert.equal(s.cast[0].pose,stop?'walk':'write')
   }
   await p.waitForTimeout(34)
  }
  assert.equal(downAt-watchAt,stop?520:2000)
 })
 for(const [i,n,keys] of [[0,'inky',['glasses','tea','chin','window','pages']],[1,'researcher',['screen','eyes','stretch']],[2,'reviewer',['review','rest']],[3,'dabao',['groom','bow','knead','yawn','belly']]]){
  await reel(n,async p=>{
   for(const key of ['',...keys]){
    let prev
    for(let t=0;t<3800;t+=120){
     const k=await p.evaluate(([i,key,t])=>{
      lab.take(i,key,t)
      return lab.api.read().cast[i===3?0:i].gesture
     },[i,key,t])
     if(k!==prev&&k!==undefined)await shot(p,'v7/'+n+'-'+k)
     if(k===undefined&&t>=(key?0:960))break
     prev=k;await p.waitForTimeout(86)
    }
    await p.waitForTimeout(220)
   }
  })
 }
 await reel('visitor',async p=>{
  await p.click('#visit')
  let sent=false,departed=false
  for(let t=0;t<24000;t+=100){
   const v=await p.evaluate(()=>{lab.advance(100);return lab.api.read().visitors})
   if(t===200)await shot(p,'v7/knock')
   if(t%1000===0)log.push({t,v})
   if(v.active.some(a=>a.phase==='deliver')&&await p.evaluate(()=>lab.api.read().cast.some(a=>a.greeting!==undefined&&a.frame===6)))await shot(p,'v7/wave')
   if(!sent&&v.active.length===2&&v.active.every(j=>j.phase==='review')){
    sent=true;await p.waitForTimeout(450);await p.click('#hand')
   }
   if(sent&&v.active.length===1){departed=true;break}
   await p.waitForTimeout(35)
  }
  assert.ok(departed)
 })
}finally{writeFileSync(dir+'/story.json',JSON.stringify(log,null,2));await b.close()}
