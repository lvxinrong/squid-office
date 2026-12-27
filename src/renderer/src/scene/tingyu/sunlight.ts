import {Container,Graphics,Sprite,Texture} from 'pixi.js'
import {seats,type Actor,type Prop} from './space'

const clamp=(n:number)=>Math.min(1,Math.max(0,n))
export function breeze(t:number){
 return Math.sin(t*.63)*.66+Math.sin(t*1.39+.7)*.24+Math.sin(t*.27)*.32
}
export const smooth=(v:number)=>clamp(v)**2*(3-2*clamp(v))
export function lighting(minute:number,rain:boolean){
 const dark=clamp(Math.max((450-minute)/95,(minute-1010)/135))
 const lamps=[.18,.39,.61].map(k=>smooth((dark-k+.16)/.31))
 const sun=(1-smooth((dark-.08)/.68))*(rain?.085:1)
 return {sun,dark,lamps,drift:clamp((minute-440)/670)*250-80}
}
export type Light=ReturnType<typeof lighting>
const feet:Record<string,number[][]>={
 journal:[[1166,837],[1234,843],[1290,790],[1388,852],[1458,858],[1499,819]],
 window:[[1289,370],[1323,379],[1350,403],[1383,416],[1426,401],[1479,401],[1517,376]],
 chair:[[16,153],[55,164],[106,144]],
 archive:[[950,360],[1022,392],[1202,349]], lab:[[48,504],[142,540],[317,496]],
 couch:[[79,810],[178,850],[374,788]],tower:[[1523,470],[1596,481]],
 arc:[[685,569],[993,569]]
}
export function contact(g:Graphics,p:Prop){
 const base=(x:number,y:number,w:number,h:number,a:number)=>g.ellipse(x,y,w,h).fill({color:0x301326,alpha:a})
 const foot=(x:number,y:number)=>{base(x,y,16,4,.18);base(x,y-1,8,3,.49)}
 for(const [x,y] of feet[p.name]??[])foot(x!,y!)
 if(p.name==='table')base(840,649,66,13,.42)
 if(p.name==='arc'){
  for(let k=-1;k<=1;k+=.2)base(840+k*131,543+23*k*k,48,10,.16)
 }
 if(p.name==='couch')base(226,797,135,36,.31)
 if(p.owner)for(const [x,y] of feet.chair!)foot(seats[p.owner].x-79+x!,seats[p.owner].y-158+y!)
}
export function sole(g:Graphics,c:Actor){
 const cat=c.role==='cat',walking=c.pose==='walk'
 const spread=cat?36:c.pose==='pet'?29:walking?(c.frame%2?8:31):24
 for(const s of [-1,1]){
  const x=c.x+s*spread,y=c.y-(s===(c.left?-1:1)?3:0)
  g.ellipse(x,y,cat?11:16,4).fill({color:0x34162a,alpha:walking?.27:.38})
 }
}
export function sunWindow(root:Container){
 const panes=root.addChild(new Graphics()),leaves=root.addChild(new Graphics())
 panes.zIndex=2.1;leaves.zIndex=2.2
 let last=-999,wind=-999
 function update(day:Light,t:number){
  const {sun,drift}=day
  panes.alpha=sun;leaves.alpha=sun
  if(sun<=.003)return
  // Project the panes along the plank direction. A broken penumbra keeps
  // the edges sharp without covering the darker grain already in the floor.
  const point=(u:number,v:number)=>[Math.round(1279+u*56-v*(373+drift)),Math.round(370+u*15+v*203)]
  const quad=(u:number,v:number,w:number,h:number,a:number,color=0xffe295)=>{
   panes.poly([...point(u,v),...point(u+w,v),...point(u+w,v+h),...point(u,v+h)]).fill({color,alpha:a})
  }
  if(last!==drift){
   last=drift;wind=-999;panes.clear()
   for(let u=0;u<6;u++)for(let j=0;j<3;j++){
    const y=j*.352
    quad(u,y,.925,.323,.115)
    quad(u+.036,y+.009,.86,.301,.175)
    for(let k=0;k<8;k++){
     quad(u+.045,y+k*.038+.009,.835,.008,.028+.041*Math.sin(k*2+u)**2,0xfff7c9)
    }
   }
   panes.poly([279,416,419,379,664,495,615,525,536,525,291,445]).fill({color:0xffeaad,alpha:.115})
   for(let i=0;i<7;i++)panes.poly([299+i*19,421-i*5,310+i*19,418-i*5,560+i*14,522-i*6,552+i*14,524-i*6]).fill({color:0xffe9b2,alpha:.088})
  }
  const next=Math.round(breeze(t)*4)
  if(next===wind)return
  wind=next;leaves.clear()
  for(const [u,v,n] of [[1,.14,6],[1.8,.68,9],[3.5,.23,5],[4.6,.82,10],[5,.38,6]] as const){
   const [px,py]=point(u,v) as [number,number]
   for(let i=0;i<n;i++){
    const a=2.5+Math.sin(i*3.7+v)*.68+wind*.025
    const x=Math.round(px-i*7+wind),y=Math.round(py+i*2.7)
    const w=Math.round((24+(i*17)%37)*Math.cos(a)),h=Math.round((16+i)*Math.sin(a))
    leaves.poly([x,y,x+w*.43,y+h*.45-4,x+w,y+h,x+w*.42,y+h*.61+2]).fill({color:0x54312e,alpha:.19})
   }
  }
 }
 return update
}

// Small reusable glow texture. Each emitter has its own ignition curve.
export function lamplight(root:Container){
 const c=document.createElement('canvas');c.width=c.height=160
 const ctx=c.getContext('2d')!,g=ctx.createRadialGradient(80,80,0,80,80,80)
 g.addColorStop(0,'#ffbc65');g.addColorStop(.35,'rgba(255,152,58,.47)');g.addColorStop(1,'transparent')
 ctx.fillStyle=g;ctx.fillRect(0,0,160,160)
 const tex=Texture.from(c,true)
 const lights=[[1245,625,72,51],[1127,213,67,49],[96,390,40,56]].map(([x,y,w,h])=>{
  const s=root.addChild(new Sprite(tex));s.anchor.set(.5);s.position.set(x!,y!)
  s.width=w!*2;s.height=h!*2;s.zIndex=992;s.blendMode='add';return s
 })
 return {set(day:Light){lights.forEach((s,i)=>s.alpha=day.lamps[i]!*.28)},dispose(){
  lights.forEach(s=>s.destroy());tex.destroy(true)
 }}
}
