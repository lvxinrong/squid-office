import {W,H,pt,type Point} from './space'
export type Lens='hall'|'station'|'detail'
const limit=(v:number,min:number,max:number)=>Math.min(max,Math.max(min,v))
export class Camera {
 width=1;height=1;scale=1;x=0;y=0
 lens:Lens='hall'
 manual=1
 pan=pt(0,0)
 choose(lens:Lens){this.lens=lens;this.pan=pt(0,0);this.manual=1}
 place(focus:Point){
  const k=this.lens==='hall'?1:this.lens==='station'?2.05:3.5
  const cx=k===1?W/2:focus.x,cy=k===1?H/2:focus.y-112
  const s=this.scale=Math.min(this.width/W,this.height/H)*this.manual*k
  const align=(n:number,space:number)=>space>=0?space/2:limit(n,space,0)
  this.x=align(this.width/2-cx*s+this.pan.x,this.width-W*s)
  this.y=align(this.height/2-cy*s+this.pan.y,this.height-H*s)
 }
 world(x:number,y:number){return pt((x-this.x)/this.scale,(y-this.y)/this.scale)}
 screen(p:Point){return pt(this.x+this.scale*p.x,this.y+this.scale*p.y)}
 zoom(factor:number,x=this.width/2,y=this.height/2){
  const k=limit(this.manual*factor,this.lens==='hall'?1:.6,5)/this.manual
  this.manual*=k
  this.pan=pt(this.pan.x*k+(x-this.width/2)*(1-k),this.pan.y*k+(y-this.height/2)*(1-k))
 }
 bind(canvas:HTMLCanvasElement,click:(p:Point)=>void,paint:()=>void){
  const abort=new AbortController(),opts={signal:abort.signal}
  let drag:{x:number,y:number,id:number,pan:Point,moved:boolean}|null=null
  const point=(e:MouseEvent)=>{
   const r=canvas.getBoundingClientRect()
   return pt((e.clientX-r.left)*this.width/r.width,(e.clientY-r.top)*this.height/r.height)
  }
  canvas.style.touchAction='none'
  canvas.addEventListener('pointerdown',e=>{
   if(e.button||drag)return
   canvas.setPointerCapture(e.pointerId)
   drag={...point(e),id:e.pointerId,pan:this.pan,moved:false}
  },opts)
  canvas.addEventListener('pointermove',e=>{
   if(!drag||e.pointerId!==drag.id)return
   const p=point(e),dx=p.x-drag.x,dy=p.y-drag.y
   if(drag.moved||Math.hypot(dx,dy)>4){
    drag.moved=true;this.pan=pt(drag.pan.x+dx,drag.pan.y+dy);paint()
   }
  },opts)
  canvas.addEventListener('pointerup',e=>{
   if(!drag||e.pointerId!==drag.id)return
   const p=point(e),tap=!drag.moved
   drag=null
   if(tap)click(this.world(p.x,p.y))
  },opts)
  canvas.addEventListener('lostpointercapture',()=>{drag=null},opts)
  canvas.addEventListener('wheel',e=>{
   e.preventDefault()
   const p=point(e);this.zoom(Math.exp(-limit(e.deltaY,-200,200)*.0025),p.x,p.y);paint()
  },{...opts,passive:false})
  return ()=>abort.abort()
 }
}
