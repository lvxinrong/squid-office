import {CupChance} from './cupChance'
import drink from './art/drink.json'
import {lighting} from '../tingyu/sunlight'
import {quarter} from '../tingyu/seasons'
import type {Weather} from './room'

export const ease=(v:number)=>{const t=Math.min(1,Math.max(0,v));return t*t*(3-2*t)}
export function conditions(now:Date,rain:boolean){
 const season=quarter(now.getMonth())
 const night=lighting(now.getHours()*60+now.getMinutes(),rain).dark>=.5
 const weather:Weather=rain?'rain':season===3?'snow':night?'night':'sun'
 return {season,night,weather}
}
export function sipStep(ms:number){
 let t=ms%drink.duration
 for(let i=0;i<drink.steps.length;i++)if((t-=drink.steps[i]![1]!)<0)return i
 return 0
}
export type Mode='up'|'arrival'|'bar'|'sit'|'table'|'clear'
export const views={cup:[432,509,3.36],arrival:[1188,272,1.79],bar:[835,470.5,1],table:[815,349,2.14],sit:[411,565,2.08],cat:[1340,735,2.6]}
export function blend(a:number[],b:number[],k:number){return a.map((v,i)=>v+(b[i]!-v)*ease(k))}
// Nonuniform holds in 150 ms beats. The teapot is stationary on frame 8.
export const tea=[0,0,1,1,0,0,1,1,7,8,8,9,3,4,4,4,10,10,10,10,4,4,3,9,8,8,7,11,11,11,5,5,5,5]
export function service(ms:number){
 const p=ms%22400
 if(p<tea.length*150)return tea[Math.floor(p/150)]!
 if(p>11300&&p<13500)return Math.floor(p/470)%2
 if(p>7600&&p<8700||p>14900&&p<16600)return 11
 return 5
}

// One visit owns the camera and the cat's location. The renderer owns the textures.
export class Visit{
 mode:Mode='up';still=false;seen=false
 now=new Date()
 rain=false
 get weather(){return conditions(this.now,this.rain).weather}
 prepare?:()=>Promise<void>
 loading=false
 failed=false
 private request=0
 async enter(){
  if(this.down||!this.prepare||this.loading)return
  const id=++this.request
  this.loading=true;this.failed=false;this.update()
  try{
   await this.prepare()
   if(id===this.request)this.go('arrival')
  }catch{
   if(id===this.request)this.failed=true
  }finally{
   if(id===this.request){this.loading=false;this.update()}
  }
 }
 leave(){
  ++this.request
  this.loading=false
  this.go('up')
 }
 elapsed=0;time=0;age=0;rest=0;cat=0;catDue=5900
 camera=views.bar;from=views.bar;beat=0;near=false
 private chance=new CupChance()
 atCounter=false
 sipping=false
 sipMs=0
 get sip(){return drink.steps[sipStep(this.sipMs)]![0]!}
 closeup(){
  this.from=this.camera;this.elapsed=0;this.sipping=!this.sipping;this.near=false;this.update()
 }
 private notify=()=>{}
 private revision=0
 read=()=>this.revision
 subscribe=(fn:()=>void)=>{this.notify=fn;return ()=>{this.notify=()=>{}}}
 update(){this.revision++;this.notify()}
 get down(){return this.mode!=='up'}
 get invited(){return this.mode==='table'}
 go(mode:Mode){
  if(mode==='arrival'&&this.down)return
  this.from=this.camera;this.elapsed=0;this.mode=mode;this.near=false;this.sipping=false
  if(mode==='up')this.atCounter=false
  if(mode==='arrival'){
   const reduced=this.still||matchMedia('(prefers-reduced-motion: reduce)').matches
   const {night,weather}=conditions(this.now,this.rain)
   this.atCounter=this.chance.enter(this.seen,weather,reduced,night)
   if(this.atCounter)this.sipMs=-1700
   this.mode=this.seen||reduced?'bar':'arrival'
   this.seen=true;this.from=this.camera=this.mode==='bar'?views.bar:views.arrival
   this.age=this.mode==='bar'?0:-2900
  }
  if(mode==='up'){this.camera=views.bar;this.beat=0}
  this.update()
 }
 look(){this.sipping=false;this.from=this.camera;this.near=!this.near;this.elapsed=0;this.update()}
 next(dt:number,reduce:boolean){
  this.elapsed+=dt;this.age+=dt
  if(!reduce){
   this.rest=(this.rest+dt)%48000
   if(this.rest<41200){
    this.time+=dt
    if(this.atCounter&&(this.mode==='bar'||this.mode==='sit'))this.sipMs=Math.min(drink.duration,this.sipMs+dt)
    if(this.atCounter||this.weather==='sun')this.catDue+=dt
    else if(this.time>=this.catDue){
     const step=[1,0,2,3,4,5,0]
     const i=this.catStep
     this.cat=step[i]!
     this.catDue=this.time+[460,1250,2700,810,1460,4300,17500+Math.random()*34000][i]!
     this.catStep=(i+1)%step.length
    }
   }
  }
  const m=this.mode,p=reduce?1:this.elapsed/1450
  if(m==='arrival'&&(reduce||this.elapsed>=2900)){this.go('bar');this.from=views.bar}
  if(m==='clear'&&p>=1){this.go('bar');this.from=views.bar;this.age=6500}
  const at=this.sipping?views.cup:this.near?views.cat:m==='table'?views.table:m==='sit'?views.sit:views.bar
  this.camera=m==='arrival'?blend(views.arrival,views.bar,reduce?1:(this.elapsed-900)/2000):blend(this.from,at,p)
  const b=this.invited?Math.min(11,Math.floor(Math.max(0,this.elapsed-1250)/1250)):0
  if(this.beat!==b){this.beat=b;this.update()}
 }
 private catStep=0
}
