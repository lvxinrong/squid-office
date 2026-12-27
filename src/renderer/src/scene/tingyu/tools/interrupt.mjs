// Exercise the real presentation tick without changing world/session facts.
import './resolve.mjs'
import assert from 'node:assert/strict'
const {Household,Walker}=await import('../motion.ts')
const {actor,pt,seats}=await import('../space.ts')
const {createInitialWorldState}=await import('../../../world/state.ts')
const seed=createInitialWorldState({seed:130,now:0}).snapshot
const frozen={...seed,employees:{...seed.employees,assistant:{...seed.employees.assistant,sessionId:'offline',turnId:'test',sessionState:'working'}},cat:{...seed.cat,state:'wandering'}}
const before=JSON.stringify(frozen)
for(const phase of ['approach','coil','leap','touch','watch']){
 for(const action of ['turn','session','idle','sleep','reduce','scene','confirmation']){
  const h=new Household(pt(1540,884))
  h.snapshot=frozen
  h.actors[0]=new Walker(actor('assistant',seats.assistant,'write'))
  assert.ok(h.journal.start(h.snapshot,h.cat))
  let t=0
  while(h.journal.phase!==phase&&t<4000){h.tick(40);t+=40}
  assert.equal(h.journal.phase,phase)
  assert.ok(h.journal.occupied)
  h.tick(80)
  const next={...frozen.employees.assistant}
  if(action==='scene')h.release()
  if(action==='reduce')h.reduced=true
  if(action==='idle')next.sessionState='idle'
  if(action==='confirmation')next.sessionState='waiting-confirmation'
  if(action==='turn')next.turnId='other'
  if(action==='session')next.sessionId='other'
  h.snapshot={...frozen,employees:{...frozen.employees,assistant:next},
   cat:{...frozen.cat,state:action==='sleep'?'sleeping':'wandering'}}
  const old={...h.cat.body}
  h.tick(16)
  assert.ok(!h.journal.occupied)
  assert.notEqual(h.actors[0].body.gesture,13)
  assert.ok(Math.hypot(h.cat.body.x-old.x,h.cat.body.y-old.y)<18)
  for(let i=0;i<40;i++)h.tick(16)
  assert.equal(h.journal.phase,'free')
  assert.equal(before,JSON.stringify(frozen))
  console.log(phase,action,'released')
 }
}
