import './resolve.mjs'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
const root=resolve('src/renderer/src/scene/tingyu')
const {Visits}=await import(root+'/visits.ts')
const {Household}=await import(root+'/motion.ts')
const {exit,gap,clear}=await import(root+'/routes.ts')
const {staff,visitorSeats}=await import(root+'/space.ts')
const {createInitialWorldState}=await import(root+'/../../world/state.ts')
const seed=createInitialWorldState({seed:7,now:0}).snapshot

function exercise(dt,first,mixed){
 const house=new Household(),visits=new Visits(),other=first==='A'?'B':'A'
 const send=(key,kind='arrival')=>visits.event({key,kind})
 const phase=key=>visits.active.get(key)?.phase
 const work=working=>house.snapshot={...seed,employees:Object.fromEntries(staff.map(id=>[id,{
  ...seed.employees[id],activity:'idle',sessionId:'fixture-'+id,sessionState:working?'working':'idle'
 }])),cat:{...seed.cat,state:'wandering'}}
 let time=0,closest=Infinity,farthest=0
 const timeline={}
 function tick(){
  const old=new Map(visits.walkers.map(w=>[w,{...w.body}]))
  if(mixed)house.tick(dt,visits.walkers)
  visits.tick(dt,mixed?house.actors:[])
  time+=dt
  const active=[...visits.active.values()]
  assert.ok(active.length<=2)
  assert.equal(new Set(active.map(v=>v.slot)).size,active.length)
  for(const v of active){
   const b=v.walker.body,prior=old.get(v.walker)
   assert.ok(clear(b),JSON.stringify(b))
   if(prior){
    const distance=gap(prior,b)
    farthest=Math.max(farthest,distance)
    assert.ok(distance<=dt*.195+.001)
   }
   if(v.phase==='review')assert.equal(gap(b,visitorSeats[v.slot]),0)
   for(const {walker} of active)if(walker!==v.walker){
    closest=Math.min(closest,gap(b,walker.body))
    assert.ok(closest>=77.99)
   }
  }
  for(const [w,p] of old)if(!visits.walkers.includes(w)){
   assert.equal(gap(w.body,exit),0)
   assert.ok(gap(p,exit)<=dt*.195+.001)
  }
 }
 // The guard only catches a deadlock. Stage completion comes from events.
 function until(done){
  const deadline=time+90000
  while(!done()){
   tick()
   if(time>deadline)throw Error('stalled '+JSON.stringify(visits.read()))
  }
 }
 work(false)
 for(const key of ['A','B','A','C','D','C'])send(key)
 until(()=>phase('A')==='review'&&phase('B')==='review')
 assert.deepEqual(visits.queue,['C','D'])
 const keep=visits.active.get(other),leaver=visits.active.get(first)
 const start=time
 send('D','cancel');send('D','cancel');send(first,'submit');send(first,'submit')
 assert.equal(phase(first),'deliver')
 work(true)
 until(()=>{
  assert.equal(visits.active.get(other),keep)
  assert.equal(keep.phase,'review')
  if(phase(first)==='leave')timeline.rise??=time-start
  if(leaver.walker.body.pose==='walk')timeline.depart??=time-start
  if(!phase(first))timeline.released??=time-start
  if(phase('C')){
   assert.ok(!phase(first))
   assert.equal(visits.active.get('C').slot,leaver.slot)
   timeline.admitted??=time-start
  }
  if(phase('C')==='sit')timeline.sit??=time-start
  return phase('C')==='review'
 })
 timeline.review=time-start
 const times=['rise','depart','released','admitted','sit','review'].map(k=>timeline[k])
 for(let i=0;i<times.length;i++)assert.ok(i===0?times[i]>0:times[i]>times[i-1],JSON.stringify(timeline))
 send('C','submit');send(other,'cancel');send(other,'cancel');work(false)
 until(()=>visits.active.size===0)
 send(first);send('D');send('E')
 until(()=>phase('E')==='enter')
 send('E','cancel');send('E','cancel')
 until(()=>visits.active.size===0)
 assert.deepEqual(visits.queue,[])
 return {dt,first,mixed,timeline,closest,farthest}
}
for(const dt of [16,25,33,80])for(const first of ['A','B'])for(const mixed of [false,true])
 console.log(JSON.stringify(exercise(dt,first,mixed)))
