import {Container,Graphics,Sprite,Texture} from 'pixi.js'
import {lighting,lamplight,sunWindow} from './sunlight'
import {bloomTexture} from './bloom'
import {W,H} from './space'


const tau=2*Math.PI
const lamps=[
 // centre, horizontal and vertical spread, fraction of shade displaced
 [1127,249,318,231,.88],[1250,696,355,260,.96],[142,398,276,245,.73],
 [828,541,257,203,.49],[281,722,291,168,.49],[842,108,161,165,.42]
] as const

function field(root:Container,warm:boolean,winter=false){
 const c=document.createElement('canvas')
 c.width=Math.ceil(W/2);c.height=Math.ceil(H/2)
 const ctx=c.getContext('2d')!
 ctx.scale(.5,.5)
 if(!warm){
  ctx.fillStyle='#071137';ctx.fillRect(0,0,W,H)
  ctx.globalCompositeOperation='destination-out'
 }
 function bloom(x:number,y:number,w:number,h:number,weight:number){
  ctx.save();ctx.translate(x,y);ctx.scale(w,h)
  ctx.globalAlpha=weight
  const g=ctx.createRadialGradient(0,0,0,0,0,1)
  g.addColorStop(0,warm?'rgba(255,177,75,.54)':'black')
  g.addColorStop(.42,warm?'rgba(244,109,21,.23)':'rgba(0,0,0,.70)')
  g.addColorStop(1,'transparent')
  ctx.fillStyle=g;ctx.fillRect(-1,-1,2,2);ctx.restore()
 }
 for(const [x,y,w,h,a] of lamps)bloom(x,y,w,h,a)
 if(!warm)bloom(495,635,300,185,.24)
 // The grate displaces a little night shade, preserving the underlying
 // fur values instead of adding a coloured veil over a moving foreground.
 if(winter&&!warm){
  bloom(1557,720,91,93,.76)
  bloom(1548,795,149,116,.53)
 }
 
 const tex=Texture.from(c,true),s=root.addChild(new Sprite(tex))
 s.width=W;s.height=H;s.zIndex=warm?990:980
 if(warm)s.blendMode='add'
 return s
}
export function atmosphere(root:Container,now=()=>new Date(),ice=false){
 const windows=root.addChild(new Graphics()),clock=root.addChild(new Graphics())
 windows.zIndex=2;clock.zIndex=2
 const dusk=root.addChild(new Graphics().rect(0,0,W,H).fill(0xa13e38))
 dusk.zIndex=977
 let shade=field(root,false,ice)
 const light=field(root,true)
 const rim=bloomTexture(),bounce:Sprite[]=[]
 function reflection(){
  const s=root.addChild(new Sprite(rim))
  s.anchor.set(.5);s.tint=0x97bcff;s.zIndex=981;s.blendMode='add'
  return s
 }
 const beams=sunWindow(root),emitters=lamplight(root)
 const dim=[1,1,1],elapsed=[0,0,0]
 const pools=[lamps[1],lamps[0],lamps[2]].map(([x,y,w,h])=>{
  const g=root.addChild(new Graphics());g.zIndex=991;g.alpha=0
  for(let i=1;i<=12;i++)g.ellipse(x,y,w*i/12,h*i/12).fill({color:0x081732,alpha:.082})
  return g
 })
 function staff(dt:number,idle:boolean[]){
  const base=lighting(minute,rain)
  pools.forEach((s,i)=>{
   const night=hr>=23||hr<5
   elapsed[i]=night&&idle[i]?elapsed[i]!+dt:0
   const target=elapsed[i]!>[9600,6100,2500][i]!?0:1
   const k=reduced()?1:Math.min(1,dt/(target?180:570))
   dim[i]=dim[i]!+(target-dim[i]!)*k
   day.lamps[i]=base.lamps[i]!*dim[i]!
   s.alpha=(1-dim[i]!)*dark
  })
  emitters.set(day)
 }
 let day=lighting(610,false)
 const media=window.matchMedia('(prefers-reduced-motion: reduce)')
 let rain=false,still=false,minute=-1,phase=0,prev=-1,dark=0,hr=0,min=0
 const reduced=()=>still||media.matches
 function dial(){
  clock.clear()
  function hand(turn:number,len:number,width:number,color:number){
   const dx=Math.sin(tau*turn),dy=-Math.cos(tau*turn)
   clock.moveTo(840-dx*4,96-dy*4).lineTo(840+dx*len,96+dy*len).stroke({color,width,cap:'round'})
  }
  hand((hr+min/60)/12,15,4,0x44202b)
  hand(min/60,23,2.8,0x2a192c)
  clock.circle(840,96,3).fill(0xb3391e)
 }
 function outside(t:number){
  const g=windows.clear(),blue=0x0b254b,opacity=.31*dark+(rain?.17:0)
  g.ellipse(354,210,105,113).fill({color:blue,alpha:opacity})
  .poly([578,90,721,60,721,192,578,211]).fill({color:blue,alpha:opacity})
  .poly([1276,126,1646,229,1646,360,1276,262]).fill({color:blue,alpha:opacity})
  if(rain){
   for(let i=0;i<6;i++){
    const x=1292+i*57,y=152+i*15
    g.poly([x,y+9,x+8,y+12,x+36,y+98,x+27,y+96]).fill({color:0xffdeb2,alpha:.09})
    g.ellipse(x+20,y+61,7,12).fill({color:0xffac62,alpha:.13*dark})
   }
   // Short streaks live inside inset openings, behind the cloth and furniture.
   for(let i=0;i<215;i++){
    const a=(i*.61803399)%1,b=(i*.35183+t*(.8+.1*(i%5)))%1
    const moon=i<92,door=i>=185
    const x=moon?260+187*a:door?588+126*a:1286+349*a
    const y=moon?112+184*b:door?107+64*b:139+97*a+95*b
    if(moon&&((x-355)/93)**2+((y-205)/96)**2>1)continue
    if(!moon&&!door&&((x-1286)%57)<11)continue
    g.moveTo(x,y).lineTo(x-3,y+9+i%6)
   }
   g.stroke({width:1.8,color:0xcbf1ff,alpha:.73})
  }
  for(let i=0;i<(ice?0:rain?12:4);i++){
   const k=(t*(rain?1.3:.43)+i*.237)%1
   const x=304+(i*61)%98,y=278+(i*31)%26
   g.ellipse(x,y,2+12*k,.9+3*k).stroke({width:1.35,alpha:(1-k)*.8,color:0xd4ffff})
  }
  for(let i=0;i<21;i++){
   const x=322+(i*43)%101,y=186+(i*7)%40
   g.rect(x,y,3,2).fill({color:0xffca77,alpha:dark*(.74+.25*Math.cos(t+i))})
  }
 }
 function tick(dt:number){
  const d=now();hr=d.getHours();min=d.getMinutes()
  const m=hr*60+min
  if(m!==minute){
   minute=m;dial();prev=-1
   day=lighting(m,rain);dark=day.dark;emitters.set(day)
   dusk.alpha=(1-Math.abs(2*dark-1))*.17
   shade.alpha=dark*.57+(rain?.055:0)
   light.alpha=(dark+(rain?.18:0))*.53
  }
  if(!reduced())phase+=dt
  const f=Math.floor(phase/80)
  if(f!==prev){outside(f*.08);beams(day,f*.08);prev=f}
 }
 function resume(){if(!document.hidden)tick(0)}
 document.addEventListener('visibilitychange',resume)
 tick(0)
 return {staff,set ice(v:boolean){if(v!==ice){
   ice=v;prev=-1
   const old=shade
   shade=field(root,false,v);shade.alpha=old.alpha
   old.destroy({texture:true,textureSource:true})
  }},reflect(cast:readonly {x:number,y:number,role:string,pose:string}[]){
  for(let i=0;i<bounce.length;i++)bounce[i]!.visible=dark>=.1&&i<cast.length
  if(dark<.1)return
  cast.forEach((a,i)=>{
   const cat=a.role==='cat',sit=['write','type','submit','pet'].includes(a.pose)
   const s=bounce[i]??(bounce[i]=reflection())
   s.position.set(a.x,a.y-(cat?60:sit?134:179))
   s.width=144;s.height=cat?102:204;s.alpha=dark*(cat?.12:.125)
  })
 },tick,get day(){return day},read:()=>({hr,min,dark,rain,phase,reduced:reduced(),...{sun:day.sun,lamps:day.lamps}}),
  set(r:boolean,s:boolean){rain=r;still=s;minute=-1;tick(0)},
  destroy(){
   document.removeEventListener('visibilitychange',resume)
   emitters.dispose();bounce.forEach(s=>s.destroy());rim.destroy(true)
   for(const s of [shade,light])s.destroy({texture:true,textureSource:true})
  }}
}
