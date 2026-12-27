import './resolve.mjs'
import assert from 'node:assert/strict'
const {Household}=await import('../motion.ts')
const {staff,seats,rest}=await import('../space.ts')
const {gap,tree,clear}=await import('../routes.ts')
const {createInitialWorldState}=await import('../../../world/state.ts')
const seed=createInitialWorldState({seed:7,now:0}).snapshot
const house=new Household(),poses=new Set(),seen=new Set()
function run(working,state,ms){
 const employees=Object.fromEntries(staff.map(id=>[id,{...seed.employees[id],activity:'idle',sessionId:'test-'+id,sessionState:working?'working':'idle'}]))
 const s=house.snapshot={...seed,employees,cat:{...seed.cat,state}}
 const before=JSON.stringify(s)
 for(let i=0;i<ms;i+=40){
  const prev=house.cast.map(a=>({...a}))
  house.tick(40)
  for(const [j,a] of house.cast.entries()){
   poses.add(a.id+'-'+a.pose)
   if(j===3){if(gap(a,tree)<.01)seen.add('tree');continue}
   assert.ok(gap(prev[j],a)<=7.801)
   assert.ok(clear(a,a.id),JSON.stringify(a))
  }
 }
 assert.equal(JSON.stringify(s),before)
 console.log(JSON.stringify(house.cast))
}
run(true,'sleeping',10000)
function at(points){
 for(const [i,id] of staff.entries())assert.equal(gap(house.cast[i],points[id]),0)
}
at(seats)
run(false,'wandering',24000)
assert.ok(poses.has('assistant-pet'));assert.ok(seen.has('tree'))
run(false,'sleeping',20000)
at(rest)
run(true,'sleeping',10000)
at(seats)
for(const id of staff)for(const pose of ['sit','walk','rise'])assert.ok(poses.has(id+'-'+pose))
console.log([...poses], [...seen])
