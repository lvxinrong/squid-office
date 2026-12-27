import {Container,Graphics,Rectangle,Sprite,Texture} from 'pixi.js'
import {bloomTexture} from './bloom'
import spring from './art/spring.webp'
import summer from './art/summer.webp'
import autumn from './art/autumn.webp'
import winter from './art/winter.webp'
import type {Light} from './sunlight'
const urls=[spring,summer,autumn,winter]
export const quarter=(month:number)=>Math.floor(((month+10)%12)/3)
export const hearth={x:1560,y:762},rug={x:1560,y:832}
export function seasons(root:Container){
 let active=-1,wanted=-1,revision=0,freed=0,loaded=0,last='',flakes=true
 let drop:(()=>void)|undefined
 const fall=root.addChild(new Graphics())
 fall.zIndex=2.3
 let grate:Sprite|undefined
 async function select(n:number,snow=true){
  flakes=snow
  if(wanted===n)return
  wanted=n
  const turn=++revision,img=new Image()
  img.src=urls[n]!
  try{await img.decode()}catch(err){if(turn===revision){wanted=active;throw err}return}
  if(turn!==revision)return
  drop?.();last='';active=n;loaded++
  const base=Texture.from(img,true),nodes:Container[]=[],textures:Texture[]=[]
  base.source.scaleMode='nearest'
  function add<T extends Container>(a:T,z:number){a.zIndex=z;root.addChild(a);nodes.push(a);return a}
  function sprite(col:number,x:number,y:number,w:number,h:number,z:number){
   const u=[0,216,728,876,580][col]!
   const texture=new Texture({source:base.source,frame:new Rectangle(u,0,col===2||col===3?148:w,col===2||col===3?256:h)})
   textures.push(texture)
   const s=add(new Sprite(texture),z)
   s.position.set(x,y);s.width=w;s.height=h;return s
  }
  sprite(0,251,99,206,221,1.3)
  sprite(1,1285,131,346,206,1.3)
  sprite(4,579,68,142,132,1.3)
  const branch=sprite(2,145,-58,345,196,1.6)
  branch.rotation=-.06
  const right=sprite(2,1738,-119,300,245,1.5);right.scale.x*=-1
  const edge=sprite(2,-40,940,246,185,1.5);edge.rotation=-.25
  let halo:Texture|undefined
  const left=add(new Graphics(),3.1)
  if(n===3){
   // Short snow shelves follow the sloping ridges. The drifts sit outside the walkable plane.
   for(let x=0;x<1670;x+=8){
    const y=Math.round(Math.max(0,(295-x)*.34,(x-1250)*.24))
    const size=6+Math.round(3*Math.sin(x*.043)+3*Math.cos(x*.13))
    left.rect(x,y-4,9,8+size).fill(0x98b5cf).rect(x,y-6,9,7+size).fill(0xf4f7fa)
   }
   for(let j=0;j<6;j++)for(let x=0;x<1670;x+=6){
    const drift=Math.cos(x*.008+j*1.73)+.39*Math.sin(x*.03+j)+.12*Math.sin(x*.132)
    const cap=Math.round(4+drift*6+Math.abs(x-835)/240)
    if(cap<2)continue
    const y=947+j*24
    left.rect(x,y,6,cap+3).fill({color:0xa7c2d8,alpha:.8})
     .rect(x,y,6,cap).fill({color:0xecf6ff,alpha:.88})
   }
   // The pool lies on the planks below every moving silhouette. Keep the
   // light at the grate on the stove plane, behind the cat on the rug.
   halo=bloomTexture()
   function light(x:number,y:number,w:number,h:number,z:number,color:number,alpha:number){
    const s=add(new Sprite(halo),z)
    s.anchor.set(.5);s.position.set(x,y);s.width=w;s.height=h
    s.blendMode='add';s.tint=color;s.alpha=alpha
    return s
   }
   light(1553,799,226,163,3.02,0xff611c,.55).rotation=.17
   light(1559,778,107,56,3.03,0xff932e,.25)
   grate=light(1557,728,87,76,808.1,0xff8525,.49)
   left.ellipse(hearth.x,hearth.y,54,14).fill({color:0x2c1532,alpha:.48})
   sprite(3,1502,630,117,146,808)
   const blanket=add(new Graphics(),798)
   blanket.poly([122,773,191,787,190,843,132,830,130,798]).fill(0x853842).stroke({width:3,color:0x532231})
   for(let j=0;j<7;j++)blanket.moveTo(131,789+j*6).lineTo(189,802+j*6).stroke({color:j%2?0xe8ac60:0xbd5350,width:2})
   for(let x=134;x<190;x+=8)blanket.rect(x,828+(x-131)*.22,3,9).fill(0xe3b374)
  }else if(n===0){
   sprite(3,1289,212,52,96,396)
   for(let i=0;i<8;i++)left.ellipse(1278+i*9,273+(i*41)%13,3,2).fill(0xffbece)
  }else if(n===1)sprite(3,857,558,56,63,631)
  else sprite(3,753,552,74,65,631)
  drop=()=>{
   for(const obj of nodes){root.removeChild(obj);obj.destroy()}
   grate=undefined;halo?.destroy(true)
   textures.forEach(t=>t.destroy(false));base.destroy(true);freed++
  }
 }
 function update(time:number,day:Light,rain:boolean){
  const step=Math.floor(time/92),t=step*.092
  const id=[step,day.dark,rain,active,flakes].join('/')
  if(last===id)return
  last=id;fall.clear()
  const winter=active===3
  if(grate)grate.alpha=.49+.035*Math.sin(t*3)
  if(rain&&active!==0||winter&&!flakes)return
  const fire=active===1&&day.dark>.7
  if(active===1&&!fire)return
  const count=winter?310:fire?16:20
  for(let i=0;i<count;i++){
   const a=(i*.61803+.003)%1
   const p=(t*(winter?.14:fire?.041:.084)+i*.3437)%1
   const sw=Math.sin(t*.8+i*43)
   let x=0,y=0
   switch(i%6){
    case 0:x=263+183*a+6*sw;y=114+190*p
     if(((x-354)/94)**2+((y-210)/99)**2>1)continue
     break
    case 1:x=1289+a*339+sw*4;y=142+(x-1289)*.27+p*96
     if((x-1285)%59>48)continue
     break
    case 2:x=592+a*110;y=103+p*70;break
    case 3:x=a*1670;y=947+270*p;break
    default:x=a*1670+sw*9;y=-280+275*p;break
   }
   if(fire)fall.circle(x,y,2).fill({color:0xfaff88,alpha:.55+.44*sw}).circle(x,y,6).fill({color:0xc3ff68,alpha:.1})
   else fall.rect(Math.round(x),Math.round(y),winter?2+i%3:6,winter?3:4).fill({color:winter?0xfaffff:active===0?0xffbace:0xf9892f,alpha:.68+.23*sw})
  }
 }
 return {select,update,get current(){return active},read:()=>({active,loaded,freed,flakes}),destroy(){revision++;drop?.();drop=undefined}}
}
