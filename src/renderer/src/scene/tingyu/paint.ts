import {stridePose} from './gait'
import {Container, Graphics, type Sprite} from 'pixi.js'
import {contact,sole,lighting} from './sunlight'
import {atlas} from './atlas'
import {furniture,seats,type Actor,type Point,type Role} from './space'

export async function painter(root:Container,perchedCat?:Sprite){
 root.sortableChildren=true
 const a=await atlas(root)
 if(perchedCat)root.addChild(perchedCat)

 const journal=root.addChild(new Graphics()),keys=root.addChild(new Graphics()),ink=root.addChild(new Graphics())
 journal.zIndex=814;keys.zIndex=514;ink.zIndex=376
 const book=root.addChild(new Graphics()),stools=root.addChild(new Graphics())
 stools.zIndex=627
 const sleeves=[root.addChild(new Graphics()),root.addChild(new Graphics())]
 function greet(c:Actor){
  if(c.greeting===undefined)return
  const g=sleeves[c.seat??0]!,bye=c.pose==='submit',side=bye&&c.seat===1?-1:1
  const x=c.x+side*(bye?32:30),y=c.y-(bye?43:95)
  const u=x+side*(bye?19+10*(c.greeting-3):17+7*c.greeting),v=y-(bye?43:39)
  g.zIndex=c.y+4
  for(const [color,width] of [[0x301630,20],[0x852f3d,15]] as const)
   g.moveTo(x,y).lineTo(x+side*13,y-7).lineTo(u,v).stroke({color,width,cap:'round',join:'round'})
  g.roundRect(u-8,v-14,16,18,6).fill(0xffc48c).stroke({color:0x492027,width:2})
  if(bye)for(let i=0;i<4;i++)g.roundRect(u-8+i*4,v-21+Math.abs(i-1)*2,4,14,2).fill(0xffc48c)
 }
 const shadows=root.addChild(new Graphics()),monitor=root.addChild(new Graphics())
 shadows.zIndex=3;monitor.zIndex=516
 // The screen faces the seated researcher. The audience sees the back and stand.
 monitor.poly([248,411,286,404,294,412,256,421]).fill(0x202339)
 .rect(263,381,10,29).fill(0x424258)
 .poly([230,347,312,328,312,391,230,407]).fill(0x302f42).stroke({width:4,color:0x171629})
 .poly([262,369,271,355,281,365,278,371,274,370,272,375,268,371,264,374]).fill(0xffc264)
 function stand(name:string,p:Point,h:number,z:number,id:string|null,flip=false){
  const [,,w,b]=a.data[name]! as [number,number,number,number]
  const width=h*w/b
  return a.draw(name,p.x-width/2,p.y-h,width,h,z,id,flip)
 }
 function paintCast(c:Actor){
  const {role,pose,frame:f,left,back}=c
  const visitor=role==='guest',cat=role==='cat'
  if(cat&&perchedCat?.visible){
   perchedCat.position.set(c.x,c.y)
   return
  }
  const id=cat||visitor?null:c.id
  const scale=role==='assistant'?1.06:.89
  const index:Record<Role,number>={assistant:0,researcher:1,reviewer:2,guest:2,cat:0}
  const row=index[role]
  const seated=pose==='type'||pose==='write'||pose==='submit'
  const z=c.y
  if(c.book){
   const x=c.x+(left?32:-32),y=c.y-85
   book.zIndex=z+1
   book.poly([x-14,y,x+12,y-8,x+16,y+25,x-12,y+33]).fill(0x26574a).stroke({color:0x2e1721,width:3})
    .moveTo(x-10,y+28).lineTo(x+14,y+21).stroke({color:0xf7cf8e,width:3})
    .moveTo(x-7,y+6).lineTo(x+7,y+2).stroke({color:0xf5b954,width:3})
  }
  if(visitor)greet(c)
  if(cat&&c.gesture!==undefined){
   const k=c.gesture,name='feline'+String(k).padStart(2,'0')
   const w=k<10?128:k===31?154:k>=30?124:160,h=w*a.data[name]![3]!/192
   const level=z<490?410:Math.max(810,z,k>=30?822:0)
   if((k===33||k===32)&&z===736)journal.ellipse(c.x,733,61,9).fill({color:0x431e27,alpha:.37})
   a.draw(name,c.x-w/2,c.y-h,w,h,level,null,k>=30&&left)
   return
  }
  if(!seated&&pose!=='lounge'&&pose!=='sleep')sole(shadows,c)
  if(!seated&&pose!=='lounge'&&pose!=='sleep')
   shadows.ellipse(c.x,c.y-1,cat?62:52,cat?12:15).fill({color:0x421d22,alpha:.16})
  if(cat){
   if(pose==='sleep'||pose==='loaf')a.tile((pose==='sleep'?'sleep':'loaf')+f,c,1.11111,z+22,null,false,59,126)
   else if(pose==='lounge')stand('cat2'+(f%4),c,115,810,null)
   else stand('cat'+Number(back)+(f%4),c,back?122:101,z,null,left)
   return
  }
  if(visitor&&c.greeting!==undefined&&!seated){stand('knock',c,scale*244,z,id);return}
  if(seated){
   const label=role==='researcher'?'research':role==='assistant'?pose==='type'?'type':'write':'review'
   const front=visitor?z+2:z+25
   const face=visitor&&c.seat===1
   const pos=visitor||(c.gesture??0)>=70?{x:c.x,y:c.y+30}:c
   a.tile(label+f,pos,scale,z-2,id,face)
   if(visitor&&c.greeting!==undefined){
    const [,,w,h,l,t]=a.data.reviewTop0! as [number,number,number,number,number,number]
    a.draw('wave',pos.x+(face?128-l-w:l-128)*scale,pos.y+(t-230)*scale,w*scale,h*scale,front,null,face)
   }else if(!visitor&&c.gesture!==undefined){
    const k=c.gesture,inky=role==='assistant',lab=role==='researcher'
    const name=k>=40?'ritual'+String(k-40).padStart(2,'0'):'daily'+String(k).padStart(2,'0')
    const x=c.x+(inky?k===12?12:6:lab?1:k===33?12:6)
    if(inky&&k!==12&&k<50){
     journal.ellipse(1335,735,54,12).fill({color:0x461825,alpha:.34})
      .poly([1286,722,1329,709,1371,697,1393,722,1352,741,1317,755]).fill(0x713729).stroke({width:2,color:0x4b2423})
      .poly([1351,735,1358,732,1361,747,1357,744,1354,749]).fill(0xa22e29)
      .poly([1286,722,1329,708,1370,697,1392,718,1353,735,1317,750]).fill(0xffe9c6).stroke({color:0x9e6142,width:2})
      .moveTo(1329,708).lineTo(1353,735).stroke({color:0xcc9c69,width:2})
      .moveTo(1317,746).lineTo(1351,732).lineTo(1387,718).stroke({color:0xe8c298,width:1})
      .moveTo(1290,721).lineTo(1317,746).lineTo(1351,731).lineTo(1388,716).stroke({color:0xfff9df,width:1.5})
      .moveTo(1329,708).lineTo(1354,735).stroke({color:0xb27b59,width:1.4})
      .moveTo(1264,733).lineTo(1298,747).stroke({width:7,color:0x532229})
      .moveTo(1264,733).lineTo(1298,747).stroke({width:5,color:0x862e26})
      .poly([1297,745,1305,750,1296,749]).fill(0xf1ae4a)
    }
    if(lab){
     keys.zIndex=k===23?515.5:514
     keys.poly([168,434,220,408,245,419,192,447]).fill(0x555373).stroke({width:2,color:0x241e39})
     for(let j=0;j<4;j++)for(let i=0;i<10;i++)keys.poly([0,0,4,-2,8,0,4,2].map((v,l)=>v+(l%2?434-i*2.5+j*2.6:171+i*5+j*5))).fill(0xe7e2db)
    }
    const height=k>=60&&k<70?[124,117,104,101][k-60]!:inky?152:125
    stand(name,{x,y:pos.y-(inky?60:lab?58:55)},height,front,id)
   }else{
    a.tile(label+'Top'+f,pos,scale,front,id,face)
    if(role==='reviewer'&&f>0)ink.moveTo(c.x+15,c.y-50).lineTo(c.x+15+Math.min(f,5)*2,c.y-50-Math.min(f,5)).stroke({color:0xad3826,width:2})
   }
   return
  }
  if(pose==='pet'){
   a.tile('pet'+f,c,1,z,id)
   // Only the actual alpha of the moving hand may cross the cat's silhouette.
   a.tile('palm'+f,c,1,z+50,id)
   return
  }
  if(pose==='sit'||pose==='rise'){
   const k=pose==='sit'?f:3-f
   stand('sit'+row+k,c,scale*[244,234,225,211][k]!,z,id,visitor&&c.seat===1)
  }else if(role==='assistant'){
   const k=pose==='walk'?(back?'back':'walk')+f:'idle'+f
   a.tile(k,c,scale,z,id,left,128,pose==='walk'?a.data[k]![3]!+a.data[k]![5]!:249)
  }else if(pose==='walk'){
   const {waist,arm,leg,pivot,lower,scale:unit,height,seam,cut}=stridePose((row-1)*2+Number(back),f)
   const armWidth=a.data[arm]![2]!,legWidth=a.data[leg]![2]!
   const at=(w:number,p:number)=>c.x-(left?w-p:p)*unit
   const hip=c.y-height+seam*unit
   // Split only at the trouser seam. Both slices keep the original page
   // and hit bits. Pin the sole even on the raised passing pose.
   const rows=a.data[leg]![3]!-cut
   const bands=f%4===2?9:1
   for(let i=0;i<bands;i++){
    const start=Math.round(rows*i/bands),end=Math.round(rows*(i+1)/bands)
    const k=waist-.22*i/bands
    const x=at(legWidth,lower)+(left?legWidth-lower:lower)*unit*(1-k)
    const y=hip+(c.y-hip)*start/rows
    a.draw(leg,x,y,legWidth*unit*k,(c.y-hip)*(end-start)/rows,z,id,left,true,cut+start,end-start)
   }
   a.draw(arm,at(armWidth,pivot),c.y-height,armWidth*unit,seam*unit,z,id,left,true,0,seam)
  }else stand('sit'+row+'0',c,scale*244,z,id,left)
 }
 function draw(cast:Actor[],door=0,day=lighting(610,false),wind=0,chairs:number[]=[]){
  a.begin();shadows.clear();journal.clear();keys.clear();ink.clear()
  book.clear();stools.clear()
  chairs.forEach((open,i)=>{
   const x=840+(i?1:-1)*(23+53*open),y=595+5*open
   for(const dx of [-19,19])stools.rect(x+dx-3,y,7,32).fill(0x582d27).rect(x+dx-2,y+3,2,26).fill(0xcb7b43)
   stools.ellipse(x,y+4,31,13).fill(0x52222a).ellipse(x,y,31,12).fill(0xca7940)
    .ellipse(x,y-2,27,10).fill(0x843630).stroke({color:0xe49551,width:2})
  })
  for(const g of sleeves)g.clear()
  a.draw('wall',0,0,1670,445,0,null,false,false)
  a.draw('floor',0,194,1670,747,0,null,false,false)
  a.draw('moon',237,83,232,255,1,null,false,false)
  a.draw('entry',575,38,168,179,1,null,false,false)
  a.draw('bamboo',1273,120,378,249,1,null,false,false)
  const cloth=a.draw('cloth',596,65-42*door,116,120-38*door,284)
  cloth.skew.x=wind*.019*(1-door)
  for(const p of furniture){
   if(p.owner){
    const seat=seats[p.owner]
    a.draw('chair',seat.x-79,seat.y-158,120,167,seat.y-10)
   }
   contact(shadows,p)
   a.draw(p.name,p.x,p.y,p.w,p.h,p.z)
  }
  cast.forEach(paintCast);a.end(day)
 }
 function hit(p:Point){
  // The standalone screen is vector art and has no atlas alpha bit.
  const edge=(p.x-230)/82
  const screen=edge>=0&&edge<=1&&p.y>=347-edge*19&&p.y<=407-edge*16
  const stand=p.x>=263&&p.x<=273&&p.y>=381&&p.y<=409
  return a.pick(p,screen||stand?monitor.zIndex:-Infinity)
 }
 return {draw,hit,bytes:a.bytes,dispose:a.destroy}
}
