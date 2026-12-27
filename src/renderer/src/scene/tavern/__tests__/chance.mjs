import assert from 'node:assert/strict'
import {CupChance} from '../cupChance.ts'
let now=0,roll=.08,calls=0
const c=new CupChance(()=>{calls++;return roll},()=>now)
for(const args of [[false,'rain',false,true],[true,'sun',false,false],[true,'rain',false,false],
 [true,'snow',false,false],[true,'night',false,true],[true,'snow',true,true]]){
 assert(!c.enter(...args))
}
assert.equal(calls,0)
const retry=()=>c.enter(true,'rain',false,true)
assert(!retry());roll=.07999;now=59999;assert(!retry());assert.equal(calls,1)
now++;assert(c.enter(true,'snow',false,true))
now+=1199999;assert(!retry());assert.equal(calls,2)
now++;assert(retry());assert.equal(calls,3)
let hits=0
for(let i=0;i<10000;i++)if(new CupChance(()=>i/10000,()=>0).enter(true,'rain',false,true))hits++
assert.equal(hits,800)
console.log('PASS first / sun / rain day / snow day / clear night / reduced / 60s / 20min / 800 of 10000 deterministic grid')
