import './resolve.mjs'
import assert from 'node:assert/strict'
const {Visits}=await import('../visits.ts')
const {clear,gap}=await import('../routes.ts')
const v=new Visits(),log=[]
const send=(key,kind='arrival')=>v.event({key,kind})
function advance(ms){
 for(let i=0;i<ms;i+=25){
  v.tick(25)
  const a=v.walkers.map(w=>w.body)
  for(const p of a)assert.ok(clear(p),JSON.stringify(p))
  if(a.length===2)assert.ok(gap(...a)>=77)
 }
 log.push(v.read());console.log(JSON.stringify(v.read()))
}
send('A');send('B');send('A');send('C');send('X');send('X','cancel')
advance(14000)
assert.deepEqual(v.queue,['C'])
assert.deepEqual([...v.active.values()].map(p=>p.phase),['review','review'])
const second=v.active.get('B').walker
send('A','submit');send('A','submit')
advance(15000)
assert.equal(v.active.get('B').walker,second)
assert.equal(v.active.get('B').phase,'review')
assert.equal(v.active.get('C')?.slot,0)
assert.equal(v.active.get('C')?.phase,'review')
send('C','cancel');send('B','submit')
advance(14000)
assert.equal(v.active.size,0)
send('A');send('D');advance(1200)
send('D','cancel');send('D','cancel');advance(9000)
assert.equal(v.active.size,0)
assert.equal(v.queue.length,0)
