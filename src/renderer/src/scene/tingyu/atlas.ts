import {Rectangle,Texture,Sprite,Container} from 'pixi.js'
import room from './art/room.json'
import actors from './art/actors.json'
import moments from './art/moments.json'
import momentsUrl from './art/moments.png'
import masks from './art/masks.json'
import roomUrl from './art/room.png'
import actorsUrl from './art/actors.png'
import type {Point} from './space'

import type {Light} from './sunlight'
type Data=Record<string,number[]>
export type Pick={id:string|null,s:Sprite,name:string}
export const resources={live:0,bytes:0}
// Decode in parallel with PNG loading. The packed little-endian bits use
// exactly the same alpha >= 128 rule as the offline mask verification.
async function unpack(data:string){
 const raw=atob(data)
 const compressed=new Uint8Array(raw.length)
 for(let i=0;i<raw.length;i++)compressed[i]=raw.charCodeAt(i)
 const stream=new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))
 return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function page(url:string,info:typeof masks.room){
 const img=new Image()
 img.src=url
 const [mask]=await Promise.all([unpack(info.data),img.decode()])
 if(img.naturalWidth!==info.width||img.naturalHeight!==info.height||
    mask.byteLength!==Math.ceil(info.width*info.height/8))throw Error('听雨轩图集与命中掩码不匹配')
 return {img,mask}
}
export async function atlas(root:Container){
 const images=await Promise.all([page(roomUrl,masks.room),page(actorsUrl,masks.actors),page(momentsUrl,masks.moments)])
 const pages=images.map(({img,mask})=>{
  const texture=Texture.from(img,true)
  texture.source.scaleMode='nearest'
  return {texture,mask,w:img.width,bytes:img.width*img.height*4}
 })
 const bytes=pages.reduce((s,p)=>s+p.bytes,0)
 resources.live++;resources.bytes+=bytes
 const frames=new Map<string,Texture>(),pool:Sprite[]=[]
 const data:Data={...room,...actors,...moments}
 let used=0
 const picks:Pick[]=[],castShadows:Sprite[]=[]
 function draw(name:string,x:number,y:number,w:number,h:number,z:number,id:string|null=null,flip=false,selectable=true,top=0,rows?:number){
  const [u,v,a,b]=data[name]! as [number,number,number,number]
  const page=pages[name in room?0:name in moments?2:1]!
  const key=top||rows?name+"@"+top+"+"+rows:name
  let t=frames.get(key)
  if(!t){
   t=new Texture({source:page.texture.source,frame:new Rectangle(u,v+top,a,rows??(b-top))})
   frames.set(key,t)
  }
  const s=pool[used]??(pool[used]=root.addChild(new Sprite()))
  used++;s.skew.set(0,0);s.texture=t;s.visible=true;s.position.set(x+(flip?w:0),y);s.scale.set((flip?-w:w)/a,h/t.frame.height)
  s.zIndex=z;s.tint=0xffffff;s.alpha=1
  if(selectable)picks.push({s,id,name})
  return s
 }
 function tile(name:string,p:Point,scale:number,z:number,id:string|null,flip=false,px=128,py=230){
  const [,,w,h,l,t]=data[name]! as [number,number,number,number,number,number]
  return draw(name,p.x+(flip?px-l-w:l-px)*scale,p.y+(t-py)*scale,w*scale,h*scale,z,id,flip)
 }
 function pick({x,y}:Point,opaquePlane=-Infinity){
  // Back-to-front draw order reversed. An opaque prop or animal consumes the hit.
  for(const {s,id,name} of picks){
   if(s.zIndex<opaquePlane)return null
   const dy=y-s.y
   const u=Math.floor((x-s.x-dy*Math.tan(s.skew.x))/s.scale.x),v=Math.floor(dy/(s.scale.y*Math.cos(s.skew.x)))
   const box=s.texture.frame
   if(u<0||v<0||u>=box.width||v>=box.height)continue
   const page=pages[name in room?0:name in moments?2:1]!,n=(box.y+v)*page.w+box.x+u
   if(page.mask[n>>3]!&(1<<(n&7)))return id
  }
  return null
 }
 return {bytes,data,draw,tile,pick,begin(){used=0;picks.length=0},
 end(day:Light){
  let count=0
  for(const {s,name} of picks){
   if(/^(ritual|daily|feline|cloth|palm|loaf|lounge|sleep|cat2|research|review|type|write)/.test(name))continue
   if(s.texture.frame.height<110)continue
   const h=s.height
   const dx=(-.29-day.drift/1300)*h,dy=.097*h
   const shade=castShadows[count]??(castShadows[count]=root.addChild(new Sprite()))
   count++
   shade.visible=true;shade.texture=s.texture;shade.zIndex=2.6
   const inset=name in room?Math.min(32,h*.14):0
   shade.position.set(s.x+dx,s.y+h+dy-inset)
   shade.scale.set(s.scale.x,-Math.hypot(dx,dy)/s.texture.frame.height)
   shade.skew.x=Math.atan2(dx,dy)
   shade.tint=0x301732;shade.alpha=.115+.085*day.sun
  }
  for(let i=count;i<castShadows.length;i++)castShadows[i]!.visible=false
  for(let i=used;i<pool.length;i++)pool[i]!.visible=false
 picks.reverse().sort((a,b)=>b.s.zIndex-a.s.zIndex)},
 destroy(){
  frames.forEach(t=>t.destroy(false));frames.clear()
  for(const p of pages)p.texture.destroy(true)
  resources.live--;resources.bytes-=bytes
 }}
}
