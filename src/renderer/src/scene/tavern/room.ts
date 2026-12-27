import {Container,Graphics,Texture,Sprite,Rectangle} from 'pixi.js'
import drinkUrl from './art/drink.png'
import drink from './art/drink.json'
import url from './art/tavern.png'
import dayUrl from './art/day.webp'
import snowUrl from './art/snow.webp'
import data from './art/tavern.json'
import {bloomTexture} from '../tingyu/bloom'
import {W,H} from '../tingyu/space'
export type Weather='rain'|'sun'|'snow'|'night'
export const floorPlan={
  land:{door:[1345,499],bar:[667,730],table:[824,594]},
  path:[[1345,499],[1210,560],[824,594],[695,625],[667,730]],
  blocks:[[36,610,616,856],[550,330,1134,530],[1346,628,1640,772]],
  clear:[[630,540,1336,900],[1176,465,1450,596],[116,866,650,900],[1220,797,1610,900]]
}
const span=(n:number)=>Math.min(1,Math.max(0,n))
export const ease=(n:number)=>span(n)**2*(3-2*span(n))
export async function room(parent:Container){
 async function decode(src:string){
  const image=new Image();image.src=src;await image.decode();return image
 }
 const [img,cupImage,day,snow]=await Promise.all([decode(url),decode(drinkUrl),decode(dayUrl),decode(snowUrl)])
 const scene=parent.addChild(new Container())
 scene.visible=false
 scene.sortableChildren=true
 const page=Texture.from(img,true),bloom=bloomTexture()
 page.source.scaleMode='nearest'
 const frames=new Map<string,Texture>()
 for(const [k,v] of Object.entries(data)){
  const [x,y,w,h]=v as [number,number,number,number]
  frames.set(k,new Texture({source:page.source,frame:new Rectangle(x,y,w,h)}))
 }
 const cupPage=Texture.from(cupImage,true)
 cupPage.source.scaleMode='nearest'
 drink.frames.forEach(({x,y,w,h},i)=>frames.set('drink'+i,new Texture({source:cupPage.source,frame:new Rectangle(x,y,w,h)})))
 const variants=[day,snow].map(im=>{
  const tex=Texture.from(im,true);tex.source.scaleMode='nearest';return tex
 })
 variants.forEach((v,i)=>frames.set(i?'snow':'sun',v))
 const pool:Sprite[]=[]
 let used=0
 function draw(k:string,x:number,y:number,w:number,h:number,z:number,flip=false){
  const t=k==='glow'?bloom:frames.get(k)!
  const s=pool[used]??(pool[used]=scene.addChild(new Sprite()))
  used++;s.visible=true;s.texture=t;s.alpha=1;s.tint=0xffffff;s.blendMode='normal'
  s.position.set(x+(flip?w:0),y);s.scale.set((flip?-w:w)/t.width,h/t.height)
  s.zIndex=z;return s
 }
 function halo(x:number,y:number,w:number,h:number,z:number,color:number,a:number){
  const s=draw('glow',x-w/2,y-h/2,w,h,z);s.tint=color;s.blendMode='add';s.alpha=a
 }
 const layer=(z:number)=>{const g=scene.addChild(new Graphics());g.zIndex=z;return g}
 const drinkShadow=layer(650)
 const ground=layer(2),top=layer(940),guide=layer(1100),outside=layer(1.5)
 function shade(x:number,y:number,w:number,h:number){
  ground.ellipse(x,y,w,h).fill({color:0x150c21,alpha:.48})
 }
 function prop(k:string,x:number,y:number,w:number,h:number,z:number,flip=false){
  shade(x+w/2,y+h-6,w*.48,h*.091)
  return draw(k,x,y,w,h,z,flip)
 }
 function paint(width:number,height:number,state:{time:number,empty?:boolean,debug?:boolean,cam?:number[],host?:number,cat?:number,sip?:number,weather?:Weather,night?:boolean,meeting?:boolean,beat?:number,fade?:number,board?:number,steam?:boolean}){
  const {time:t,empty,debug,cam=[835,470.5,1],host=0,cat=0}=state
  const scale=Math.min(width/W,height/H)*cam[2]!
  scene.scale.set(scale)
  scene.position.set(Math.round(width/2-cam[0]!*scale),Math.round(height/2-cam[1]!*scale))
  used=0;drinkShadow.clear();ground.clear();top.clear();guide.clear();outside.clear()
  const weather=state.weather??'rain'
  if(weather==='snow'||weather==='sun') draw(weather,0,0,W,H,0)
  else {
  draw('wall',0,0,W,318,0);draw('floor',0,318,W,623,0)
  draw('street',519,91,639,85,1)
  }
  street(outside,t,weather)
  if(!state.night&&weather!=='sun'){
   halo(823,134,1050,385,3,0xaccdff,.24)
   halo(1398,250,430,500,3,0xcae6ff,.24)
  }
  if(weather==='sun')halo(1020,374,980,710,900,0xffcc83,.14)
  if(state.steam!==false)for(let i=0;i<3;i++){
   const p=(i/3+t/2530)%1,x=365+6*Math.sin(p*7),y=594-65*p
   top.moveTo(x,y).quadraticCurveTo(x+8,y-6,x+3,y-16).stroke({width:2.6,color:0xffedda,alpha:.54*(1-p)})
  }
  // The cord continues up to the beam. Reflected light stays on the floor.
  ground.rect(474,28,6,203).fill(0x442318).rect(476,30,2,198).fill(0xb97a3d)
  draw('lamp',414,202,128,173,905)
  halo(478,370,220,150,907,0xff982a,.24)
  halo(237,247,247,160,3,0x20beff,.10)
  prop('sofa',575,235,454,172,325)
  prop('desk',625,341,354,178,466)
  const slide=state.board??0,bx=1044-46*slide,by=269+20*slide
  prop('chair',549-48*slide,379+18*slide,98,137,604)
  prop('chair',943-121*slide,379+78*slide,98,137,602,true)
  prop('board',bx,by,156,172,437)
  if(state.meeting){
   clocks(top,bx,by)
   const beat=state.beat??0
   const yi=[0,1,2,1,2,0,3,0,4,1,2,0][beat]!
   const wh=[3,3,4,4,4,3,3,3,4,4,3,3][beat]!
   const ink=[0,1,1,2,1,1,2,1,1,2,1,1][beat]!
   const a=state.fade??1
   draw('f'+wh,728,212,154,152,471).alpha=a
   draw('y'+yi,yi===3?610:yi===4?611:614,228,143,171,472).alpha=a
   draw('f'+ink,860,222,128,159,473).alpha=a
   draw('cup',753,370,36,28,475)
  }
  const lx=775+35*slide
  draw('light',lx,329+29*slide,44,68,478)
  if(slide<1)draw('vase',839,338,54,57,478).alpha=1-slide
  halo(lx+21,371+29*slide,155,128,491,0xffb36a,.16)
  if(weather==='rain'){
   const rainPhase=(Math.sin(t/493)+1)*.5
   halo(1338,548,116,244,3,0x4071d8,.13+rainPhase*.11)
   halo(931,735,120,298,3,0x3155ae,.07+rainPhase*.08)
  }
  shade(325,755,289,45)
  draw('ledge',31,506,598,139,630)
  draw('bar',31,645,598,134,775)
  for(const [x,y] of [[128,676],[276,702],[423,672]] as const)prop('seat',x,y,100,158,y+158)
  prop('stove',1511,468,138,281,745)
  prop('mat',1344,671,167,97,752)
  halo(1578,661,223,250,790,0xff8012,.26+.04*Math.sin(t*.01))
  if(!empty&&state.sip===undefined&&cat>=0){
   const [w,h]=([[122,84],[122,84],[139,83],[146,89],[157,125],[122,81]][cat]!) as [number,number]
   draw('c'+cat,1427-w/2,738-h,w,h,756)
  }
  // All host drawings use the same contact line. The tilted spout ends at (345,561).
  if(!empty&&!state.meeting){
   const [x,y,w,h]=([[224,383,222,224],[228,385,208,222],[212,383,224,224],[217,384,219,219],[214,385,222,219],[220,388,214,219],
    [207,384,238,224],[213,386,223,216],[185,384,248,222],[202,384,233,219],[212,385,228,219],[220,388,214,219]][host]!) as [number,number,number,number]
   draw(host<6?'h'+host:'r'+(host-6),x,y,w,h,638)
   if(host===4||host===10){
    const x=host===4?345:338,y=host===4?561:565
    top.moveTo(x,y).quadraticCurveTo(359,y-3,365,595).stroke({width:3,color:0xffd776})
    top.ellipse(365,595,5+2*Math.sin(t*.026),1.8).stroke({width:1.4,color:0xffeba4})
   }
  }
  if(empty||state.meeting||[0,1,5,7,11].includes(host))draw('pot',185,534,77,72,644)
  if(empty||state.meeting||host>=2&&host!==6)draw('towel',259,582,72,29,644)
  draw('cup',338,583,62,47,646)
  if(!empty&&state.sip!==undefined){
   // The mug replaces the glass. The small occlusion shadows sit on the bar, behind the paws.
   const contact=drinkShadow
   contact.ellipse(491,582,48,7).ellipse(542,583,30,6).fill({color:0x321423,alpha:.52})
   draw('drink'+state.sip,436,448,144,144,651)
  }else draw('glass',455,543,34,56,644).alpha=.83
  if(debug){
   for(const [x,y,r,b] of floorPlan.blocks as [number,number,number,number][])guide.rect(x,y,r-x,b-y).fill({color:0xff6240,alpha:.3})
   for(const [x,y,r,b] of floorPlan.clear as [number,number,number,number][])guide.rect(x,y,r-x,b-y).fill({color:0x23dfbb,alpha:.3})
   guide.poly(floorPlan.path.flat(),false).stroke({width:5,color:0xffde84})
   for(const p of Object.values(floorPlan.land))guide.circle(p[0]!,p[1]!,12).fill(0xffde84)
   for(const [x,y] of [[345,561],[365,595],[322,607],[1428,738],[804,391]] as const)guide.circle(x,y,8).stroke({width:3,color:0xffffff})
  }
  for(let i=used;i<pool.length;i++)pool[i]!.visible=false
 }
 return {scene,paint,frames,stats:()=>({sprites:pool.length,used,textures:frames.size,bytes:(img.width*img.height+cupImage.width*cupImage.height+2*1672*941)*4}),
  destroy(){scene.destroy({children:true});frames.forEach(t=>t.destroy(variants.includes(t)));cupPage.destroy(true);page.destroy(true);bloom.destroy(true)}}
}

function clocks(g:Graphics,x:number,y:number){
 g.poly([x+27,y+12,x+137,y+22,x+121,y+129,x+9,y+118]).fill(0x292638)
 for(let i=0;i<2;i++){
  const cx=x+48+52*i,cy=y+62+i*5
  g.circle(cx,cy,23).stroke({width:1.7,color:0xffefd4})
  for(let j=0;j<12;j++){
   const a=j*Math.PI/6
   g.circle(cx+19*Math.sin(a),cy-19*Math.cos(a),1).fill(0xffefd4)
  }
  g.moveTo(cx-5,cy-10).lineTo(cx,cy).lineTo(cx+14,cy-7+i*2).stroke({width:2,color:0xffefd4})
 }
}
// Draw shoe silhouettes in the three narrow street apertures. During stance
// the planted shoe cancels the forward speed of its hip.
function street(g:Graphics,t:number,w:Weather){
 const u=(t+1310)%12800
 if(u<5100){
  const hip=440+u*.155
  for(let k=0;k<2;k++){
   const p=(u/900+k*.5)%1,dx=p<.5?35-140*p:-35+140*(p-.5)
   const x=Math.floor(hip+dx),y=Math.round(156+k*5-(p<.5?0:16*Math.sin(p*2*Math.PI-Math.PI)))
   if(x<532||x>1093||hip<539||hip>1114)continue
   g.poly([hip-19,92,hip+17,92,x+14,y-11,x-12,y-10]).fill(k?0x26233a:0x18192c)
   g.moveTo(hip+11,93).lineTo(x+10,y-15).stroke({width:3,color:0x47435b})
   g.poly([x-11,y-14,x+11,y-15,x+19,y-9,x+33,y-7,x+35,y,x-12,y]).fill(0x100f1d)
   g.rect(x+17,y-8,13,2).fill(0x946655).rect(x-9,y-3,41,2).fill(0x4d3433)
  }
 }
 for(const x of [712,917])g.rect(x,89,17,88).fill(0x241420).rect(x+2,90,3,86).fill(0x603423)
 if(w==='sun'||w==='night')return
 const snow=w==='snow'
 for(let i=0;i<125;i++){
  const a=i*.618%1,p=(i*.343+t/(snow?2300:385))%1
  const x=Math.round(i<75?524+a*599:1310+a*153),y=Math.round(i<75?94+p*69:146+p*130)
  if(i<75&&(Math.abs(x-720)<13||Math.abs(x-924)<13))continue
  if(snow)g.rect(x+5*Math.cos(p*6+i),y,3,3).fill({color:0xfafcff,alpha:.9})
  else g.moveTo(x,y).lineTo(x-2,y+9)
 }
 if(!snow)g.stroke({width:1.3,color:0xcce5fc,alpha:.65})
}
