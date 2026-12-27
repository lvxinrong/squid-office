import type {WorldSnapshot} from '../../../../shared/world'
import {pt,type Actor} from './space'
import type {Walker} from './motion'
import {gap} from './routes'

// Frames are held for different lengths. Zero is a valid atlas index.
type Sequence=[number,number][]
export const gestures:Record<string,Sequence>={
 glasses:[[2,300],[1,430],[2,270]],chin:[[2,1740]],window:[[2,280],[3,1970],[2,330]],
 tea:[[40,360],[41,210],[42,290],[43,1050],[42,290],[41,210],[40,410]],pages:[[50,530],[51,300],[52,320],[53,850]],
 screen:[[20,1800]],eyes:[[20,320],[21,340],[22,690],[21,280],[20,360]],
 stretch:[[20,320],[21,260],[23,1510],[21,270],[20,440]],
 review:[[30,750],[31,470],[30,950]],rest:[[32,410],[33,1560],[32,440]],
 groom:[[0,350],[1,480],[2,580],[1,370],[2,460],[0,260]],
 yawn:[[0,460],[3,1100],[0,620]],bow:[[20,270],[11,320],[10,1350],[11,350],[20,430]],
 knead:[[11,300],[12,360],[13,360],[12,330],[13,350],[11,300]],
 belly:[[20,400],[21,430],[22,530],[23,910],[22,580],[21,350],[20,330]]
}
export function gesture(key:string,age:number){
 for(const [frame,ms] of gestures[key]!)if((age-=ms)<0)return frame
 return undefined
}
export class Habits{
 private loops=[['glasses','tea','chin','pages','window'],['screen','eyes','stretch'],['review','rest'],['groom','bow','knead','yawn','belly']]
 private next=[6300,9800,15700,800]; private index=[0,0,0,0]
 tick(i:number,b:Actor,dt:number,allowed:boolean){
  b.gesture=undefined
  const loop=this.loops[i]!,n=this.index[i]!,ms=this.next[i]!
  if(!allowed){if(ms<=0)this.next[i]=i===3?500:3500;return}
  this.next[i]=ms-dt
  if(ms>0)return
  b.gesture=gesture(loop[n%loop.length]!,-ms)
  if(b.gesture===undefined){
   this.index[i]=n+1
   this.next[i]=i===3?700:11500+((i*2417+n*4799)%11900)
  }
 }
}

const floor=pt(1420,884),paper=pt(1334,736)
type Phase='free'|'approach'|'coil'|'leap'|'touch'|'watch'|'down'
export class Journal {
 phase:Phase='free'
 age=0
 private resume=false
 private from=floor
 private owner?:WorldSnapshot['employees']['assistant']
 get occupied(){return !!this.owner}
 private shift(p:Phase){this.phase=p;this.age=0}
 start(s:WorldSnapshot,w:Walker){
  if(this.phase!=='free'||s.employees.assistant.sessionState!=='working'||!w.go(floor))return false
  this.owner=s.employees.assistant;this.shift('approach')
  return true
 }
 release(w:Walker,assistant:Actor){
  this.resume=false
  this.owner=undefined
  assistant.gesture=undefined
  if(this.phase==='down'||this.phase==='free')return
  if(this.phase==='approach'||this.phase==='coil'){
   w.path=[];w.goal=pt(w.body.x,w.body.y);w.body.gesture=undefined;w.pose('loaf')
   this.shift('free')
  }else{
   this.from=pt(w.body.x,w.body.y);this.shift('down')
  }
 }
 step(dt:number,s:WorldSnapshot,w:Walker,a:Actor,peers:Walker[],still:boolean){
  const b=w.body,e=s.employees.assistant
  if(this.owner&&(still||e.sessionState!=='working'||e.sessionId!==this.owner.sessionId||
    e.turnId!==this.owner.turnId||s.cat.state==='sleeping'||a.pose!=='write'||this.age>19000))this.release(w,a)
  if(this.phase==='free')return false
  this.age+=dt
  if(this.phase==='approach'){
   w.tick(dt,peers,235)
   if(w.arrived&&gap(b,floor)<1)this.shift('coil')
   return true
  }
  w.pose('loaf');b.back=false;b.left=this.phase!=='down'
  const arc=(p:typeof floor,q:typeof floor,t:number,h:number)=>{
   b.x=p.x+(q.x-p.x)*t;b.y=p.y+(q.y-p.y)*t-4*h*t*(1-t)
  }
  if(this.phase==='coil'){
   b.gesture=30
   if(this.age>=360)this.shift('leap')
  }else if(this.phase==='leap'){
   const t=Math.min(1,this.age/540)
   arc(floor,paper,t,83);b.gesture=t>.77?32:31
   if(t>.35)a.gesture=13
   if(t===1)this.shift('touch')
  }else if(this.phase==='down'){
   const t=Math.min(1,this.age/520)
   arc(this.from,floor,t,49);b.gesture=t>.72?32:31
   if(this.resume&&t<.38&&a.pose==='write'&&e.sessionState==='working')a.gesture=13
   if(t===1){this.shift('free');w.goal=floor;b.gesture=undefined}
  }else{
   a.gesture=13
   b.gesture=this.phase==='touch'?32:33
   if(this.phase==='touch'&&this.age>=200)this.shift('watch')
   else if(this.phase==='watch'&&this.age>=2000){
    this.release(w,a);this.resume=true;a.gesture=13
   }
  }
  return true
 }
}
