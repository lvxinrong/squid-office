import {Day} from './day'
import {Journal,Habits} from './ritual'
import {beatDistance} from './gait'
import type {EmployeeId,WorldSnapshot} from '../../../../shared/world'
import {WORKSTATIONS} from '../../world/layout'
import {actor,beat,catMark,cushion,opening,pt,rest,seats,staff,stroke,type Actor,type Point,type Pose} from './space'
import {clear,gap,move,route,tree} from './routes'

export class Walker {
 body:Actor
 path:Point[]=[]
 goal:Point
 elapsed=0
 stride=0
 blocked=0
 constructor(body:Actor){this.body=body;this.goal=pt(body.x,body.y)}
 pose(pose:Pose){
  if(this.body.pose!==pose){this.elapsed=0;this.body.pose=pose;this.body.frame=0}
 }
 go(q:Point,avoid:Point[]=[]){
  const path=route(this.body,q,this.body.id,avoid)
  if(!path.length)return false
  this.goal=q;this.path=path
  if(['type','write','submit','sit'].includes(this.body.pose))this.pose('rise')
  return true
 }
 get arrived(){return !this.path.length}
 tick(dt:number,peers:Walker[]=[],speed=195){
  if(dt<=0)return
  const b=this.body
  this.elapsed+=dt
  b.frame=beat(b.pose,this.elapsed)
  if(b.pose==='rise'&&this.elapsed<440)return
  if(!this.path.length)return
  const path=this.path.slice(),next=pt(b.x,b.y)
  move(next,path,dt*speed/1000)
  const blockers=peers.filter(p=>p!==this&&gap(next,p.body)<78&&gap(next,p.body)<gap(b,p.body))
  if(blockers.length){
   this.blocked+=dt
   if(this.blocked>320){
    this.blocked=0
    const alternate=route(b,this.goal,b.id,blockers.map(p=>p.body))
    if(alternate.length)this.path=alternate
   }
   this.pose('idle')
   return
  }
  this.blocked=0
  this.pose('walk')
  const dx=next.x-b.x,dy=next.y-b.y
  this.stride+=gap(b,next)
  if(Math.abs(dx)>.001)b.left=dx<0
  if(Math.abs(dy)>.001)b.back=dy<0
  Object.assign(b,next);this.path=path
  const team=b.role!=='assistant'&&b.role!=='cat'
  const distance=team?beatDistance:b.role==='assistant'?16:28
  b.frame=Math.floor(this.stride/distance)%(team?4:8)
 }
}
const landing=pt(420,800),beside=pt(1420,884)
export class Household {
 actors=opening().map(a=>new Walker(a))
 snapshot:WorldSnapshot|null=null
 readonly day=new Day()
 journal=new Journal()
 private habits=new Habits()
 private cooldown=57000
 reduced=false
 release(){
  this.journal.release(this.cat,this.actors[0]!.body)
  if(this.cooldown<=0)this.cooldown=97000
 }
 private jump=0
 private climbing=false
 private destination=landing
 private stay=0
 private visited=false
 private catTime=0
 private home=true
 constructor(floorStart?:Point,private perch?:Point){
  if(perch){
   // A resting place off the walkable floor. There is only one cat in the cast.
   this.actors[3]=new Walker(actor('cat',perch,'loaf'))
  }else if(floorStart){
   this.home=false;this.destination=floorStart
   this.actors[3]=new Walker(actor('cat',floorStart,'loaf'))
  }
 }
 // Change location only at a day boundary, preserving staff and their desk state.
 setPerch(next?:Point){
  if(this.perch===next)return
  this.release()
  this.perch=next
  this.day.resetTrip()
  this.journal=new Journal()
  this.jump=this.stay=this.catTime=0
  this.home=true;this.visited=this.climbing=false;this.destination=landing
  this.actors[3]=new Walker(actor('cat',next??cushion,next?'loaf':'lounge'))
 }
 get cat(){return this.actors[3]!}
 get cast(){return this.actors.map(w=>w.body)}
 // Keep the simulation's identity, seat ownership and activity semantics. Its
 // legacy tile positions are not pixel coordinates in the new artwork.
 desk(id:EmployeeId){
  const e=this.snapshot?.employees[id]
  if(!e)return id!=='assistant'
  // Before their first turn the two residents wait at their desks with still hands.
  if(id!=='assistant'&&e.sessionState==='idle'&&e.sessionId===null)return true
  const target=e.target??e.tile,seat=WORKSTATIONS[id].seat
  return e.sessionState==='working'||e.sessionState==='waiting-confirmation'||
   (e.activity==='walking'&&target.x===seat.x&&target.y===seat.y)
 }
 tick(dt:number,visitors:Walker[]=[]){
  if(!this.snapshot)return
  const peers=[...this.actors.slice(0,3),...visitors]
  const wantsPet=!this.perch&&!this.desk('assistant')&&this.destination===catMark&&!this.home
  for(const [i,id] of staff.entries()){
   const w=this.actors[i]!,b=w.body
   b.gesture=undefined
   if(this.day.staff(i,w,this.snapshot,dt,peers,this.reduced))continue
   const desk=this.desk(id)
   const q=desk?seats[id]:id==='assistant'&&wantsPet?stroke:rest[id]
   if(gap(w.goal,q)>0.01)w.go(q)
   w.tick(dt,peers)
   if(!w.arrived)continue
   b.left=false;b.back=false
   if(desk){
    if(!['type','write','sit'].includes(b.pose))w.pose('sit')
    if(w.elapsed>=440||b.pose!=='sit')w.pose(id==='researcher'?'type':'write')
    if(this.snapshot.employees[id].sessionState!=='working'&&b.pose!=='sit')b.frame=0
   }else if(id==='assistant'&&wantsPet&&gap(this.cat.body,catMark)<.1){
    w.pose('pet')
   }else w.pose('idle')
   const state=this.snapshot.employees[id].sessionState
   this.habits.tick(i,b,dt,!this.reduced&&(b.pose==='type'||b.pose==='write')&&
    (state==='working'||state==='idle')&&(i!==0||this.journal.phase==='free'))
  }
  if(!this.perch)this.advanceCat(dt,peers)
 }
 private advanceCat(dt:number,people:Walker[]){
  const w=this.cat,b=w.body
  this.catTime+=dt
  this.cooldown-=dt
  b.gesture=undefined
  const s=this.snapshot!,a=this.actors[0]!.body
  // Visit the floor beside the writing desk on a regular ramble. No turn is
  // reserved during the approach. Only jump while the writer is seated.
  if(!this.day.trip&&!this.reduced&&!this.home&&!this.jump&&this.cooldown<=0&&this.journal.phase==='free'&&
    s.cat.state!=='sleeping'&&a.pose!=='pet'&&this.destination!==beside&&w.go(beside)){
   this.destination=beside;this.stay=0;this.visited=false
  }
  if(this.destination===beside&&w.arrived&&gap(b,beside)<1){
   if(!this.reduced&&s.cat.state!=='sleeping'&&s.employees.assistant.sessionState==='working'&&
      a.pose==='write'&&a.gesture===undefined&&this.journal.start(s,w)){
    this.cooldown=123000;this.destination=landing;this.stay=0
   }else if(this.stay>=14000||this.reduced||s.cat.state==='sleeping'){
    this.cooldown=24000;this.destination=landing;this.stay=0
   }else{w.pose('loaf');w.tick(dt);this.stay+=dt;return}
  }
  const phase=this.journal.phase
  const acting=this.journal.step(dt,s,w,a,people,this.reduced)
  if(phase==='coil'&&this.journal.phase==='free')this.cooldown=30000
  if(acting)return
  if(this.jump>0){
   this.jump=Math.max(0,this.jump-dt)
   const t=this.climbing?this.jump/460:1-this.jump/460
   b.x=cushion.x+(landing.x-cushion.x)*t
   b.y=cushion.y+(landing.y-cushion.y)*t-62*Math.sin(t*Math.PI)
   b.left=this.climbing;b.back=false;b.pose='walk';b.frame=Math.floor(t*4)%4
   if(!this.jump){this.home=this.climbing;w.goal=pt(b.x,b.y);this.stay=0}
   return
  }
  const state=this.snapshot!.cat.state
  if(this.home){
   w.pose(state==='sleeping'?'sleep':'lounge')
   w.tick(dt)
   this.habits.tick(3,b,dt,!this.reduced&&state!=='sleeping')
   if(b.gesture===undefined&&this.catTime>4000&&state!=='sleeping'){
    this.climbing=false;this.jump=460;this.destination=catMark
   }
   return
  }
  const trip=this.day.trip
  if(this.day.cat(w,dt,people,!this.reduced&&state!=='sleeping'&&this.destination!==beside&&this.cooldown>0,landing))return
  if(trip){this.destination=landing;this.stay=0;this.visited=false}
  if(!w.arrived){w.tick(dt,people.filter(p=>p.body.role!=='assistant'),235);return}
  if(gap(b,this.destination)>.1){w.go(this.destination);return}
  w.pose('loaf');w.tick(dt)
  if(this.actors[0]!.body.pose==='pet')b.frame=this.actors[0]!.body.frame
  this.stay+=dt
  if(this.destination===landing){
   this.climbing=true;this.jump=460;this.catTime=0
  }else if(this.stay>3600){
   this.stay=0
   if(state==='sleeping'||this.visited){this.destination=landing;this.visited=false}
   else{
    const spots={'watching-agents':pt(380,500),'sitting-on-keyboard':pt(1220,700),
     'knocking-things-over':pt(1280,460),eating:pt(400,650),wandering:tree,'ignoring-everyone':tree}
    const q=spots[state]
    this.destination=clear(q)?q:tree;this.visited=true
   }
  }
 }
}
export {actor}
