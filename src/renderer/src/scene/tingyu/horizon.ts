import {Container,Texture,Sprite,Rectangle,Graphics} from 'pixi.js'
import hills from './art/hills.webp'
import type {Camera} from './lens'
import type {Light} from './sunlight'
import {W,H} from './space'

export async function horizon(root:Container){
 const img=new Image();img.src=hills;await img.decode()
 const base=Texture.from(img,true)
 base.source.scaleMode='nearest'
 function cut(y:number){
  const s=root.addChild(new Sprite(new Texture({source:base.source,dynamic:true,frame:new Rectangle(0,y,1536,512)})))
  s.zIndex=-4;return s
 }
 const ridge=cut(0),steps=cut(512),back=root.addChild(new Graphics())
 back.zIndex=-5
 back.rect(-6000,-6000,13670,6600).fill(0xc6c9ba).rect(-6000,600,13670,6000).fill(0x384637)
 function update(cam:Camera,day:Light){
  const k=Math.max((W+4)/1536,(cam.width/cam.scale+2)/1536,((cam.height/cam.scale-H)/2+210)/512)
  const top=Math.max(0,cam.y/cam.scale)
  const shade=1-day.dark*.75
  const tint=(r:number,g:number,b:number)=>(Math.round(r*shade)<<16)+(Math.round(g*(shade+.06*day.dark))<<8)+Math.round(b*(shade+.24*day.dark))
  ridge.position.set(W/2-768*k,-Math.max(195,top+15))
  // Cover only the exposed sky, with a small overlap under the roof.
  // Full overscan is still needed outside the side walls on wide viewports.
  back.visible=cam.width>W*cam.scale+.01
  const rows=Math.min(512,Math.ceil((105-ridge.y)/k))
  if(ridge.texture.frame.height!==rows){
   ridge.texture.frame.height=rows;ridge.texture.update()
  }
  steps.position.set(W/2-768*k,H-56)
  ridge.scale.set(k);steps.scale.set(k)
  ridge.tint=tint(235,237,240);steps.tint=tint(208,201,210);back.tint=ridge.tint
 }
 return {update,destroy(){for(const s of [ridge,steps])s.destroy({texture:true});base.destroy(true)}}
}
