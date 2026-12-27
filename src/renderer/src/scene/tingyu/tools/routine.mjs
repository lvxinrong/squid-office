import './resolve.mjs'
import assert from 'node:assert/strict'
const {Household}=await import('../motion.ts')
const {createWorldSimulation}=await import('../../../world/simulation.ts')
const {createManualScheduler}=await import('../../../world/scheduler.ts')
for(const seed of [130,7,937]){
 const scheduler=createManualScheduler(),world=createWorldSimulation({seed,scheduler}),h=new Household()
 const events=[],poses=h.cast.map(()=>new Set())
 world.start()
 for(let t=0;t<600000;t+=40){
  scheduler.advance(40)
  const before=h.journal.phase
  h.snapshot=world.getSnapshot()
  h.tick(40)
  if(h.journal.phase!==before)events.push([t,h.journal.phase,Math.round(h.cat.body.x),Math.round(h.cat.body.y)])
  h.cast.forEach((a,i)=>{if(a.gesture!==undefined)poses[i].add(a.gesture)})
  if(h.journal.occupied)assert.equal(h.snapshot.employees.assistant.sessionState,'working')
 }
 world.stop();h.release()
 assert.equal(scheduler.pendingCount(),0);assert.equal(h.journal.occupied,false)
 console.log(JSON.stringify({seed,events,poses:poses.map(s=>[...s])}))
}
