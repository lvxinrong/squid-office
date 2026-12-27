import assert from 'node:assert/strict'
import './resolve.mjs'
const {clear,route,entrance,exit,tree,move,gap}=await import('../routes.ts')
import {pt,rest,seats,visitorSeats,furniture,staff,stroke} from '../space.ts'
const checks=[]
function check(a,b,owner='',avoid=[]){
 const path=route(a,b,owner,avoid)
 assert.ok(path.length,JSON.stringify([a,b,owner]))
 const p={...a}
 const steps=path.length
 while(path.length){
  const prev={...p};move(p,path,4)
  assert.ok(gap(prev,p)<=4.001)
  assert.ok(clear(p,owner,avoid),JSON.stringify([a,b,p]))
 }
 assert.equal(gap(p,b),0)
 checks.push({a,b,owner,steps})
}
for(const id of staff){
 check(seats[id],rest[id],id);check(rest[id],seats[id],id)
 assert.equal(clear(seats[id]),false)
}
check(entrance,pt(600,410),'',[exit])
check(pt(700,370),exit,'',[entrance])
check(pt(400,780),tree,'cat')
check(stroke,seats.assistant,'assistant')
for(const seat of visitorSeats){
 check(entrance,seat);check(seat,exit)
}
for(const y of [410,720])check(pt(510,y),pt(1150,y))
for(const f of furniture){
 const [l,t,r,b]=f.rect
 assert.ok(!clear(pt((l+r)/2,(t+b)/2)),f.name)
}
assert.ok(!route(entrance,pt(840,610)).length)
console.log(JSON.stringify(checks,null,2))
