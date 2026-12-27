import {actor,visitorSeats,pt} from './space'
import {Walker} from './motion'
import {entrance,exit,gap} from './routes'

export type VisitEvent={key:string,kind:'arrival'|'submit'|'cancel'}
type Phase='enter'|'sit'|'review'|'deliver'|'leave'
type Visit={walker:Walker,phase:Phase,slot:number,key:string,knock:number}
export class Visits {
 readonly chairs=[0,0]
 readonly active=new Map<string,Visit>()
 readonly queue:string[]=[]
 private closed=new Set<string>()
 private next=0
 event({key,kind}:VisitEvent){
  if(!key||this.closed.has(key))return
  const v=this.active.get(key)
  const i=this.queue.indexOf(key)
  if(kind==='arrival'){
   if(!v&&i<0)this.queue.push(key)
  }else if(kind==='cancel'){
   if(i>=0)this.queue.splice(i,1)
   if(!v)this.closed.add(key)
   else this.depart(v)
  }else if(v?.phase==='review'){
   v.phase='deliver';v.walker.pose('submit')
  }
 }
 private depart(v:Visit){
  if(v.phase==='leave')return
  if(v.walker.go(exit)){v.phase='leave'}
 }
 get walkers(){return [...this.active.values()].map(v=>v.walker)}
 get lift(){return [...this.active.values()].filter(v=>!v.knock||v.phase!=='enter').map(v=>v.walker).reduce((n,w)=>Math.max(n,Math.min(1,Math.max(0,(360-w.body.y)/100))),0)}
 tick(dt:number,residents:Walker[]=[]){
  for(let i=0;i<2;i++){
   const seated=[...this.active.values()].some(v=>v.slot===i&&v.phase!=='enter'&&(v.phase!=='leave'||v.walker.body.pose==='rise'))
   this.chairs[i]=Math.max(0,Math.min(1,this.chairs[i]!+(seated?dt:-dt)/740))
  }
  const slot=visitorSeats.findIndex((_,i)=>![...this.active.values()].some(v=>v.slot===i))
  if(this.queue.length&&slot>=0&&[...this.walkers,...residents].every(w=>gap(w.body,entrance)>108)){
   const key=this.queue.shift()!
   const walker=new Walker(actor('guest',entrance,'idle','visitor-'+(++this.next)))
   walker.body.seat=slot
   this.active.set(key,{walker,slot,knock:520,phase:'enter',key})
   walker.go(visitorSeats[slot]!)
  }
  const peers=[...this.walkers,...residents]
  for(const v of this.active.values()){
   const w=v.walker
   w.body.greeting=undefined
   if(v.phase==='enter'&&v.knock>0){
    w.body.greeting=Math.cos(v.knock*.024)
    v.knock=Math.max(0,v.knock-dt);continue
   }
   if(v.phase==='deliver'&&w.elapsed>=440)w.body.greeting=3+Math.sin(w.elapsed*.018)
   w.tick(dt,peers)
   if(v.phase==='deliver')w.body.frame=Math.min(7,Math.floor(w.elapsed/100))
   if(!w.arrived)continue
   if(v.phase==='enter'){v.phase='sit';w.pose('sit')}
   if(v.phase==='sit'&&w.elapsed>=440){v.phase='review';w.pose('write')}
   if(v.phase==='deliver'&&w.elapsed>=900)this.depart(v)
   if(v.phase==='leave'&&gap(w.body,exit)<1){
    this.active.delete(v.key);this.closed.add(v.key)
   }
  }
 }
 read(){
  return {queue:[...this.queue],active:[...this.active.values()].map(v=>({
   key:v.key,slot:v.slot,phase:v.phase,position:pt(v.walker.body.x,v.walker.body.y),id:v.walker.body.id}))}
 }
}
