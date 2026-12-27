import {entrance,gap} from './routes'
import {pt,seats,visitorSeats,type Point} from './space'
import {gesture} from './ritual'
import type {Walker} from './motion'
import type {WorldSnapshot} from '../../../../shared/world'

// Local visual time only. Actions never write back into the world.
const shelf=pt(890,340),foot=pt(1240,450),perch=pt(1356,378),warm=pt(1560,832)
export class Day {
 hour=-1
 winter=false
 busy=false
 private morning=false
 private done=new Set<number>()
 private age=[0,0,0]
 book=0
 private wait=0
 private cool=0
 private hop=0
 trip=''
 private time=0
 set(hour:number,winter:boolean,busy:boolean){
  if(hour<this.hour&&hour<6){
   this.done.clear();this.age.fill(0);this.wait=0
  }
  this.hour=hour;this.winter=winter;this.busy=busy
 }
 staff(i:number,w:Walker,s:WorldSnapshot,dt:number,peers:Walker[],still:boolean){
  const b=w.body,id=b.role,h=this.hour
  if(id==='cat'||id==='guest'||h<0)return false
  const slot=i===0?h>=6&&h<9:i===1?h>=13&&h<16:h>=16&&h<19
  const open=slot&&!still&&s.employees[id].sessionState==='idle'&&!this.done.has(i)
  if(i===0&&!this.morning){
   this.morning=true
   if(open){Object.assign(b,entrance);w.goal=entrance;this.age[i]=.01}
  }
  b.book=false
  if(!open||i===2&&this.busy){
   if(this.age[i]||i===2&&this.book){
    this.done.add(i);this.age[i]=0
    if(i===2)this.book=0
   }
   return false
  }
  const travel=(target:Point)=>{
   if(gap(w.goal,target)>1&&!w.go(target))return false
   w.tick(dt,peers)
   return w.arrived&&gap(b,target)<1
  }
  if(i===2){
   this.wait+=dt
   if(this.wait<2200)return false
   this.book||=1
   const reading=this.book===2
   b.book=reading||this.book===3
   if(!travel(reading?visitorSeats[0]!:shelf))return true
   const t=this.age[i]=this.age[i]!+dt
   if(reading){
    b.left=b.back=b.book=false
    if(t<440)w.pose('sit')
    else{w.pose('write');b.frame=0;b.gesture=70+[0,1,2,2,3,2,3,2,1,0][Math.min(9,Math.floor((t-440)/730))]!}
   }else{w.pose('idle');b.back=true;b.left=false;b.book=this.book===1?t>640:t<640}
   if(t>(reading?7650:1280)){
    this.age[i]=0
    if(++this.book===4){this.book=0;this.done.add(i)}
   }
   return true
  }
  if(!travel(seats[id]))return true
  const t=this.age[i]=this.age[i]!+dt
  b.left=b.back=false
  if(i===0&&t<440){w.pose('sit');return true}
  w.pose(i===0?'write':'type');b.frame=0
  if(i===0){
   b.gesture=t<1500?2:gesture('pages',t-1500)
   if(t>=3500)this.done.add(i)
  }else{
   const phase=Math.min(t-2350,14200-t)
   if(phase>=0)b.gesture=phase<420?60:phase<850?61:phase<1350?62:63
   if(t>=14200)this.done.add(i)
  }
  return true
 }
 // The perch is off the walking grid. Retrace the leap before resuming navigation.
 resetTrip(){this.trip='';this.time=this.hop=this.cool=0}
 cat(w:Walker,dt:number,peers:Walker[],allow:boolean,landing:Point){
  if(this.hour<0)return false
  this.cool-=dt
  const b=w.body,fire=this.winter&&(this.hour>=19||this.hour<6)
  if(!this.trip){
   if(this.cool>0||!allow||(!fire&&this.busy)||!w.go(fire?warm:foot))return false
   this.trip=fire?'fire':'window';this.time=0
  }
  const windowSeat=this.trip==='window',release=!allow||windowSeat&&(this.busy||fire)||!windowSeat&&!fire
  if(!release&&!w.arrived){w.tick(dt,peers,235);return true}
  w.pose('loaf');b.left=true;b.back=false
  this.time+=dt
  if(windowSeat){
   this.hop=Math.max(0,Math.min(1,this.hop+(release||this.time>7600?-1:1)*dt/520))
   if(this.hop>0){
    const f=this.hop
    b.x=foot.x+(perch.x-foot.x)*f;b.y=foot.y+(perch.y-foot.y)*f-66*4*f*(1-f)
    b.gesture=f===1?33:31
    return true
   }
  }else if(!release&&this.time<10000){
   b.gesture=this.time<4100?33:gesture('belly',this.time-4100)??33
   return true
  }
  this.cool=187000;this.trip='';this.time=0
  w.path=[];w.goal=pt(b.x,b.y);w.go(landing)
  return false
 }
}
