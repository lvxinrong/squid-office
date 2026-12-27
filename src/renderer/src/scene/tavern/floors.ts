import {Container, Sprite, Texture} from 'pixi.js'
import type {OfficeSceneFactory} from '../../contracts'
import type {ViewportSize} from '../../../../shared/world'
import {studio, type Controls} from '../tingyu/studio'
import {conditions, ease, service, Visit} from './visit'
import catUrl from './art/c5.png'
import teaUrl from './art/y5.png'
import sipUrl from './art/f5.png'

type Tavern = Awaited<ReturnType<typeof import('./room').room>>

// Keep the full tavern atlas off the first screen. Only the Sunday poses are needed upstairs.
async function pose(url:string) {
 const image=new Image()
 image.src=url
 await image.decode()
 const texture=Texture.from(image,true)
 texture.source.scaleMode='nearest'
 return texture
}

export function floors(v:Visit,connect:(c:Controls|null)=>void):OfficeSceneFactory {
 return async opts=>{
  const upper=opts.stage.addChild(new Container())
  const [loaf,rest,sip]=await Promise.all([pose(catUrl),pose(teaUrl),pose(sipUrl)])
  const cat=new Sprite(loaf)
  cat.anchor.set(.5,1);cat.width=94;cat.height=64;cat.zIndex=268
  const sunday=()=>v.now.getDay()===0
  const catPerch={foot:{x:362,y:329},sprite:cat,active:sunday}
  const home=await studio({connect,now:()=>v.now,catPerch})({...opts,stage:upper})
  const guest=upper.children[0]!.addChild(new Sprite(rest))
  guest.position.set(1282,150);guest.zIndex=387;guest.visible=sunday()
  const media=matchMedia('(prefers-reduced-motion: reduce)')
  let tour:Tavern|undefined,dead=false,elapsed=0,view:ViewportSize|undefined
  let pendingResize=false
  // Cancellation invalidates the visit, but retries on this stage share its pending load.
  let preparing:Promise<void>|undefined
  async function loadTavern(){
   const {room}=await import('./room')
   if(dead)return
   const layer=new Container()
   let built:Tavern|undefined
   try{
    built=await room(layer)
    if(dead)return
    opts.stage.addChild(layer)
    tour=built
   }finally{
    if(!tour){
     built?.destroy()
     layer.destroy({children:true})
    }
   }
  }
  function prepare(){
   if(tour||dead)return Promise.resolve()
   return preparing??=loadTavern().finally(()=>{preparing=undefined})
  }
  v.prepare=prepare
  function render(dt:number){
   if(dead||document.hidden||!view)return
   const reduced=media.matches||v.still
   const down=v.down&&!!tour
   upper.visible=!down
   if(tour)tour.scene.visible=down
   if(!down){
    if(pendingResize){home.resize(view);pendingResize=false}
    home.tick(dt)
    guest.visible=sunday()
    if(guest.visible){
     if(!reduced)elapsed=(elapsed+dt)%9900
     guest.texture=!reduced&&elapsed>8050?sip:rest
     guest.width=108;guest.height=146
    }
   }else if(tour){
    v.next(dt,reduced)
    const u=reduced?1:ease(v.elapsed/1120)
    const board=v.mode==='clear'?1-u:v.invited?u:0
    const host=reduced||v.rest>=41200?5:service(Math.max(v.age,0))
    const {weather,night}=conditions(v.now,v.rain)
    tour.paint(view.width,view.height,{
     time:v.time,cam:v.camera,host,weather,night,
     sip:v.atCounter?v.sip:undefined,cat:v.atCounter||weather==='sun'?-1:v.cat,
     meeting:board>.36,beat:v.beat,board,fade:ease((board-.36)/.64),steam:host!==4&&host!==10
    })
   }
   if(opts.canvas&&opts.canvas.dataset.room!==v.mode)opts.canvas.dataset.room=v.mode
  }
  return {
   update:home.update,setSelectedEmployee:home.setSelectedEmployee,
   resize(next){view=next;pendingResize=true;render(0)},
   tick(dt){render(Math.min(100,Math.max(0,dt)))},
   destroy(){
    dead=true
    if(v.prepare===prepare){v.prepare=undefined;v.leave()}
    const layer=tour?.scene.parent
    tour?.destroy();layer?.destroy()
    home.destroy();upper.destroy({children:true})
    for(const texture of [loaf,rest,sip])texture.destroy(true)
   }
  }
 }
}
