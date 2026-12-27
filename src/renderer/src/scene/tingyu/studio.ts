import {seasons,quarter} from './seasons'
import {horizon} from './horizon'
import {courtyard,type events} from './courtyard'
import {atmosphere} from './sky'
import {Container,Graphics,Text,type Sprite} from 'pixi.js'
import type {OfficeSceneFactory} from '../../contracts'
import type {EmployeeId} from '../../../../shared/world'
import {painter} from './paint'
import {Camera,type Lens} from './lens'
import {Household} from './motion'
import {Visits,type VisitEvent} from './visits'
import {staff,type Point,type Actor} from './space'
import {resources} from './atlas'

export interface Controls {
 season:(n:number,snow?:boolean)=>Promise<void>
 watch:(on:boolean)=>void
 interrupt:()=>void
 cue:(event:typeof events[number])=>void
 climate:(rain:boolean,still:boolean)=>void
 view:(lens:Lens)=>void
 zoom:(k:number)=>void
 visit:(event:VisitEvent)=>void
 read:()=>{season:ReturnType<ReturnType<typeof seasons>["read"]>,garden:ReturnType<ReturnType<typeof courtyard>['read']>,sky:ReturnType<ReturnType<typeof atmosphere>['read']>,cast:Actor[],visitors:ReturnType<Visits['read']>,resources:typeof resources,scale:number}
 screen:(p:Point)=>Point
}
export interface Options{
 catPerch?:{foot:Point,sprite:Sprite,active:()=>boolean}
 connect?:(c:Controls|null)=>void
 seed?:number
 now?:()=>Date
 household?:()=>Household|undefined
 actors?:()=>Actor[]
}
export function studio(options:Options={}):OfficeSceneFactory{
 return async({stage,canvas,onSelectEmployee})=>{
  const root=new Container(),cam=new Camera(),house=new Household(undefined,options.catPerch?.active()?options.catPerch.foot:undefined),visits=new Visits()
  const year=seasons(root),now=options.now??(()=>new Date())
  const perch=options.catPerch
  if(perch)perch.sprite.visible=perch.active()
  let month=now().getMonth()
  const [art,land]=await Promise.all([painter(root,options.catPerch?.sprite),horizon(root),year.select(quarter(month))])
  stage.addChild(root)
  const sky=atmosphere(root,options.now,year.current===3),garden=courtyard(root,options.seed??Math.floor(Math.random()*4294967295))
  const mark=root.addChild(new Graphics());mark.zIndex=1050
  const badges=new Map<string,Text>()
  let selected:EmployeeId|null=null,dead=false,quiet=false
  const cast=()=>[...(options.actors?.()??house.cast),...visits.walkers.map(w=>w.body)]
  function paint(){
   if(dead||!stage.visible)return
   const people=cast(),focus=people.find(p=>p.id===selected)??people[0]!
   cam.place(focus);land.update(cam,sky.day)
   root.position.set(cam.x,cam.y);root.scale.set(cam.scale)
   const inHand=people[0]?.gesture
   garden.cup(inHand===undefined||inHand<40||inHand>43)
   art.draw(people,garden.door,sky.day,garden.wind,visits.chairs)
   sky.reflect(people);mark.clear()
   const shown=new Set<string>()
   for(const a of people){
    const visitor=a.role==='guest'
    const status=a.role==='guest'||a.role==='cat'?null:house.snapshot?.employees[a.role].sessionState
    const deliver=a.pose==='submit'
    const text=visitor?(deliver?'交卷 · 模拟':'临审 '+a.id.slice(8)+' · 模拟'):
     status==='waiting-confirmation'?'待确认':status==='unknown'?'状态未知':''
    const x=a.x,y=a.y-(visitor&&['write','submit'].includes(a.pose)?150:a.pose==='pet'?185:a.role==='assistant'?278:240)
    if(!quiet&&a.id===selected){
     mark.poly([x-9,y-6,x+9,y-6,x,y+4]).fill(0xffc270).stroke({color:0x4b2b27,width:2})
    }
    if(quiet||!text)continue
    shown.add(a.id)
    let badge=badges.get(a.id)
    if(!badge){
     badge=new Text({text,style:{fontSize:17,fontFamily:'sans-serif',fill:0xffe6bb}})
     badge.resolution=2;badge.anchor.set(.5);badge.zIndex=1051
     root.addChild(badge);badges.set(a.id,badge)
    }
    badge.text=text;badge.position.set(x,Math.max(25,y-31))
    mark.roundRect(x-badge.width/2-10,badge.y-16,badge.width+20,32,9).fill(0x33283a)
    if(deliver){
     const k=Math.min(1,a.frame/4),dx=a.x+(a.seat===1?-46:46)*k,dy=a.y-13+51*k
     mark.poly([dx-25,dy,dx,dy-12,dx+24,dy,dx,dy+12]).fill(0xffe8ae).stroke({color:0x85572e,width:2})
      .moveTo(dx-9,dy+1).lineTo(dx+4,dy-5).stroke({color:0xa2755f,width:2})
      .circle(dx+10,dy+1,3).fill(0xc05136)
    }
   }
   for(const [id,b] of badges)if(!shown.has(id)){b.destroy();badges.delete(id)}
  }
  const unbind=canvas&&cam.bind(canvas,p=>{
   if(quiet)return
   const id=art.hit(p)
   if(id&&staff.includes(id as EmployeeId))onSelectEmployee(id as EmployeeId)
  },paint)
  const api:Controls={season:year.select,watch:on=>{quiet=on;paint()},interrupt:()=>house.release(),cue:garden.force,climate:sky.set,view:l=>{cam.choose(l);paint()},zoom:k=>{cam.zoom(k);paint()},
   visit:e=>visits.event(e),screen:p=>cam.screen(p),
   read:()=>({season:year.read(),garden:garden.read(),sky:sky.read(),cast:cast().map(a=>({...a})),visitors:visits.read(),resources:{...resources},scale:cam.scale})}
  options.connect?.(api)
  return {
   update:s=>{house.snapshot=s},
   setSelectedEmployee:id=>{selected=id;paint()},
   resize:v=>{cam.width=v.width;cam.height=v.height;paint()},
   tick:dt=>{
    if(dead||document.hidden)return
    const step=Math.max(0,Math.min(100,dt))
    if(now().getMonth()!==month){
     month=now().getMonth()
     void year.select(quarter(month)).catch(console.error)
    }
    if(perch){
     perch.sprite.visible=perch.active()
     house.setPerch(perch.sprite.visible?perch.foot:undefined)
    }
    sky.ice=year.current===3
    sky.tick(step)
    const live=options.household?.()??house
    live.reduced=sky.read().reduced
    if(!options.actors||live!==house){
     live.day.set(now().getHours(),year.current===3,!!(visits.walkers.length||visits.queue.length))
     live.tick(step,visits.walkers)
     const snapshot=live.snapshot
     if(snapshot)sky.staff(step,(['assistant','reviewer','researcher'] as const).map(id=>snapshot.employees[id].sessionState==='idle'))
    }
    visits.tick(step,live.actors)
    const state=sky.read()
    garden.update(step,state.rain,state.reduced,sky.day,visits.lift,year.current)
    year.update(state.phase,sky.day,state.rain)
    paint()
   },
   destroy(){
    if(dead)return
    house.release();dead=true;unbind?.();options.connect?.(null)
    year.destroy();sky.destroy();land.destroy();root.destroy({children:true});art.dispose()
   }
  }
 }
}
