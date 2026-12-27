import { Container, Graphics, Rectangle, Sprite, Texture } from 'pixi.js'
import type { OfficeSceneFactory, OfficeScene } from '../../contracts'
import type { EmployeeId, WorldSnapshot } from '../../../../shared/world'
import poses from './art/poses.json'

const files = import.meta.glob('./art/*.png',{query:'?url',import:'default',eager:true}) as Record<string,string>
export const url=(id:string)=>files['./art/'+id+'.png']!
export type Action = 'idle'|'walk'|'keys'|'notes'|'pet'
export const actions:Action[]=['idle','walk','keys','notes','pet']
export const ms={idle:[640,430,430,480,80,110,80,950],walk:[120,110,110,110,120,110,110,110],keys:[135,115,130,125,135,125,130,180],notes:[175,145,165,160,190,240,110,340],pet:[230,140,155,170,175,125,115,180]}
export type Point={x:number,y:number}
export type Model={
  action:Action, frame:number, step:number, elapsed:number, time:number, play:boolean,
  size:64|128|256, bounds:boolean, pivot:boolean, light:boolean, track:boolean, sleep:boolean,
  camera:number, pan:Point, manual:number, target:Point|null
}
export const initial=():Model=>({action:'idle',frame:0,step:0,elapsed:0,time:0,play:true,size:256,
 bounds:false,pivot:false,light:true,track:false,sleep:false,camera:0,pan:{x:0,y:0},manual:1,target:null})
export const seat={x:508,y:411}
export const scale=.72
const sizes=[64,128,256]
const baseWidth=1536,baseHeight=984
// Match measured landing marks in the SE atlas, including the down phase.
const assistantPath=(k:number)=>{
  const offset=k%4
  return {x:323+(12.5*k+[0,0,-1,0][offset]!)*scale,
    y:486+(5*k+[0,-2,-3,-1][offset]!)*scale}
}
export function subject(m:Model):Point{
  if(m.action==='keys'||m.action==='notes')return seat
  if(m.action==='walk')return assistantPath(m.step)
  if(m.action==='pet')return assistantPath(24)
  return {x:463,y:542}
}
function advance(m:Model,delta:number){
  if(!m.play)return
  m.time+=delta;m.elapsed+=delta
  const seq=ms[m.action]
  while(m.elapsed>=seq[m.frame]!){
    m.elapsed-=seq[m.frame]!
    m.frame=(m.frame+1)%8
    if(m.action==='walk'){
      m.step++
      if(m.step===24){m.action='pet';m.step=0;break}
    }
  }
}
export type Sample=OfficeScene & {where:(id:EmployeeId)=>Point;zoom:()=>number;memory:number;paint:()=>void}
export function buildSample(m:Model):OfficeSceneFactory{
 return async({stage,onSelectEmployee})=>{
  const root=new Container()
  let view={width:1,height:1},selection:EmployeeId|null=null,world:WorldSnapshot|null=null
  let dead=false,zoom=0,ox=0,oy=0
  // Each instance owns its image sources. Destroying one cannot invalidate a twin.
  const tex=new Map<string,Texture>()
  const pieces=new Map<string,Texture>()
  let memory=0
  const ids=['hall','light','dabao','desk',...sizes.flatMap(n=>['cast-'+n,'planes-'+n])]
  await Promise.all(ids.map(async id=>{
    const image=new Image()
    image.src=url(id)
    await image.decode()
    const texture=Texture.from(image,true)
    texture.source.scaleMode='nearest'
    tex.set(id,texture)
    memory+=image.width*image.height*4
  }))
  stage.addChild(root)
  function piece(id:string,r:number,i:number,w:number,h=w){
    const key=id+'-'+r+'-'+i
    if(!pieces.has(key))pieces.set(key,new Texture({source:tex.get(id)!.source,frame:new Rectangle(i*w,r*h,w,h)}))
    return pieces.get(key)!
  }
  function sprite(id:string,x=0,y=0){
    const s=new Sprite(tex.get(id)!)
    root.addChild(s);s.position.set(x,y)
    return s
  }
  sprite('hall')
  const light=sprite('light')
  const marks=root.addChild(new Graphics())
  const others={researcher:{x:798,y:348},reviewer:{x:1000,y:424}}
  const people=['assistant','researcher','reviewer'] as const
  const desks=people.map((id,j)=>{
    const p=id==='assistant'?seat:others[id]
    const back=sprite('desk')
    sprite('desk',p.x-85,p.y-155)
    const front=sprite('desk')
    for(const plane of [back,front]){
      plane.position.set(p.x-128*scale,p.y-230*scale)
    }
    return {back,front,row:j===0?0:j+3}
  })
  const body=sprite('desk')
  const cat=sprite('dabao')
  // The cat sits in front of his knees. Only the hand and cuff cross its silhouette.
  const palm=sprite('desk')
  const guidelines=root.addChild(new Graphics())
  const hit=people.map(id=>{
    const box=new Container()
    box.eventMode='static';box.cursor='pointer'
    box.hitArea=new Rectangle(-48,-152,99,155)
    box.on('pointertap',()=>onSelectEmployee(id));root.addChild(box)
    return box
  })
  function locate(id:EmployeeId){return id==='assistant'?subject(m):others[id]}
  function pose(s:Sprite,source:string,r:number,i:number){
    s.texture=piece(source+'-'+m.size,r,i,m.size)
    s.scale.set(256*scale/m.size)
  }
  function paint(smooth=1){
    if(dead)return
    const p=subject(m), seated=m.action==='keys'||m.action==='notes'
    const fit=Math.min(view.width/baseWidth,view.height/baseHeight)
    const look=m.target??(m.camera===0?{x:768,y:492}:{x:p.x+(m.camera===1?39:m.action==='pet'?48:seated?25:4),y:p.y-(m.action==='pet'?58:seated?71:80)})
    const z=fit*m.manual*[1,2.45,4.45][m.camera]!
    const dx=view.width/2-look.x*z+m.pan.x,dy=view.height/2-look.y*z+m.pan.y
    light.visible=m.light;body.visible=!seated
    // Ease camera only. Pose coordinates and contact landmarks are never interpolated.
    const k=zoom===0?1:smooth
    zoom+=(z-zoom)*k;ox+=(dx-ox)*k;oy+=(dy-oy)*k
    root.position.set(ox,oy);root.scale.set(zoom)
    const catFrame=m.action==='pet'?m.frame:[0,1,2,1,0,0,7,7,1,1,0,0,0,0,0,0][Math.floor(m.time/235)%16]!
    const sleep=m.sleep&&m.action!=='pet'&&m.action!=='walk'
    cat.texture=piece('dabao',Number(sleep),sleep?Math.floor(m.time/365)%8:catFrame,192,144)
    cat.scale.set(.8);cat.position.set((sleep?706:585)-59*.8,(sleep?817:590)-126*.8)
    marks.clear().ellipse(sleep?735:614,sleep?816:590,54,14).fill({color:0x452436,alpha:.36})
    if(!seated)marks.ellipse(p.x,p.y,37,11).fill({color:0x3f2637,alpha:.38})
    body.position.set(p.x-128*scale,p.y-(m.action==='walk'||m.action==='idle'?240:230)*scale)
    if(body.visible)pose(body,'cast',actions.indexOf(m.action),m.frame)
    palm.visible=m.action==='pet'
    if(palm.visible){
      const id='palm-'+m.size+'-'+m.frame
      const unit=m.size/256
      if(!pieces.has(id))pieces.set(id,new Texture({source:tex.get('cast-'+m.size)!.source,
        frame:new Rectangle(m.size*m.frame+148*unit,4*m.size+132*unit,84*unit,44*unit)}))
      palm.texture=pieces.get(id)!
      palm.scale.set(scale/unit)
      palm.position.set(body.x+148*scale,body.y+132*scale)
    }
    desks.forEach(({back,front,row},i)=>{
      const a=i===0
      back.visible=front.visible=!a||seated
      if(!front.visible)return
      const r=a?Number(m.action==='notes'):row
      const f=a?m.frame:Math.floor(m.time/(i===1?165:228)+i*3)%8
      pose(back,'planes',r,f);pose(front,'planes',r+2,f)
    })
    guidelines.clear()
    people.forEach((id,i)=>{
      const q=locate(id)
      hit[i]!.position.set(q.x,q.y)
      if(selection===id&&world?.employees[id]){
        guidelines.ellipse(q.x,q.y+1,44,14).stroke({color:0xffdb82,width:3})
      }
    })
    const info=poses[m.action][m.frame]!
    if(m.bounds){
      const [x,y,r,b]=info.bounds as [number,number,number,number]
      guidelines.rect(body.x+x*scale,body.y+y*scale,(r-x)*scale,(b-y)*scale).stroke({color:0x83ffe1,width:2/zoom})
    }
    if(m.pivot){
      guidelines.moveTo(p.x-12,p.y).lineTo(p.x+12,p.y).moveTo(p.x,p.y-12).lineTo(p.x,p.y+12).stroke({color:0xff5454,width:2/zoom})
    }
    if(m.track){
      const dots:number[][]='feet' in info?info.feet:'tip' in info?[info.tip]:'hands' in info?info.hands:'palm' in info?[info.palm]:[]
      for(const pt of dots)guidelines.circle(body.x+pt[0]!*scale,body.y+pt[1]!*scale,4).stroke({width:1.4,color:0xffe64e})
    }
  }
  const scene:Sample={
    memory,where(id){const q=locate(id);return {x:ox+q.x*zoom,y:oy+(q.y-85)*zoom}},
    zoom:()=>zoom,paint:()=>paint(),
    update(next){world=next;paint()},
    setSelectedEmployee(id){selection=id},
    resize(next){view=next;paint()},
    tick(delta){if(dead)return;advance(m,delta);paint(1-Math.exp(-delta/95))},
    destroy(){
      if(dead)return
      dead=true;root.destroy({children:true})
      for(const t of pieces.values())t.destroy(false)
      for(const t of tex.values())t.destroy(true)
      pieces.clear();tex.clear();world=null
    }
  }
  return scene
 }
}
