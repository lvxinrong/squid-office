import './resolve.mjs'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const {Household}=await import('../motion.ts'),{Visits}=await import('../visits.ts')
const {createWorldSimulation}=await import('../../../world/simulation.ts')
const {createManualScheduler}=await import('../../../world/scheduler.ts')
const {createInitialWorldState}=await import('../../../world/state.ts')
const {gap,clear}=await import('../routes.ts')
const {pt}=await import('../space.ts')
const scheduler=createManualScheduler(),world=createWorldSimulation({seed:937,scheduler}),h=new Household()
const events=[],stats={maxStep:0,blocked:0,illegal:0,mutations:0,stuck:0}
const stalled=[0,0,0,0]
let last=''
world.start()
for(let t=0;t<600000;t+=40){
 scheduler.advance(40)
 const snapshot=h.snapshot=world.getSnapshot(),before=JSON.stringify(snapshot)
 const old=h.cast.map(a=>({...a}))
 h.day.set(22,true,false);h.tick(40)
 if(before!==JSON.stringify(snapshot))stats.mutations++
 const now=h.cast.map((a,i)=>{
  if(i<3&&a.pose==='walk'&&!clear(a,a.id))stats.illegal++
  if(i<3)stats.maxStep=Math.max(stats.maxStep,gap(a,old[i]))
  stalled[i]=!h.actors[i].arrived&&gap(a,old[i])<.01?stalled[i]+40:0
  stats.stuck=Math.max(stats.stuck,stalled[i])
  stats.blocked=Math.max(stats.blocked,h.actors[i].blocked)
  return [a.pose,a.gesture??null]
 })
 const key=JSON.stringify([Object.values(snapshot.employees).map(e=>e.sessionState),now,h.day.trip,h.journal.phase])
 if(key!==last)events.push([t,...JSON.parse(key)])
 last=key
 if(h.journal.occupied)assert.equal(snapshot.employees.assistant.sessionState,'working')
}
world.stop();h.release()
writeFileSync(process.argv[2]+'/ten-minutes.json',JSON.stringify({seed:937,clock:'manual × 15000 steps of 40ms',stats,events},null,1))
console.log(stats,events.length)
assert.equal(scheduler.pendingCount(),0);assert.equal(stats.illegal,0);assert.ok(stats.stuck<3000);assert.equal(stats.mutations,0);assert.ok(stats.maxStep<=7.81)
const seed=createInitialWorldState({seed:937,now:0}).snapshot
for(const [hour,interrupt] of [[7,false],[14,true],[17,false],[17,true],[11,true],[22,false]]){
 const home=new Household(pt(1050,885)),v=new Visits(),seen=new Set()
 home.snapshot={...seed,cat:{...seed.cat,state:[11,22].includes(hour)?'wandering':'sleeping'}}
 let acted=false,returned=false,pushed=false
 for(let t=0;t<36000;t+=40){
  home.day.set(hour,hour===22,!!(v.queue.length||v.active.size))
  home.tick(40,v.walkers);v.tick(40,home.actors)
  if(v.chairs[0]===1)pushed=true
  const [a,r,l,c]=home.cast
  for(const b of home.cast)if(b.gesture!=null)seen.add(b.gesture)
  if(home.day.book===3&&l.x===890)returned=true
  if(interrupt&&!acted&&(hour===17&&l.gesture===72||hour===11&&c.gesture===33||hour===14&&r.gesture===63)){
   acted=true
   if(hour===14)home.snapshot={...home.snapshot,employees:{...seed.employees,researcher:{...seed.employees.researcher,sessionState:'working'}}}
   else v.event({key:'v',kind:'arrival'})
  }
  if(t>23000&&v.active.get('v')?.phase==='review')v.event({key:'v',kind:'submit'})
 }
 console.log({hour,interrupt,seen:[...seen],acted,returned,pushed,active:v.read(),chair:v.chairs})
 assert.ok(seen.has(({7:51,14:63,17:72,11:33,22:23})[hour]))
 assert.equal(acted,interrupt)
 if(hour===17&&!interrupt)assert.ok(returned)
 if(interrupt&&hour!==14){assert.ok(pushed);assert.equal(v.active.size,0);assert.equal(v.chairs[0],0)}
}
