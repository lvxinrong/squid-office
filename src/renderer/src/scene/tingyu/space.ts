import type { EmployeeId } from '../../../../shared/world'

export type Point={x:number,y:number}
export type Role=EmployeeId|'guest'|'cat'
export type Pose='idle'|'walk'|'sit'|'rise'|'type'|'write'|'pet'|'sleep'|'lounge'|'loaf'|'submit'
export type Actor=Point & {id:string,role:Role,pose:Pose,frame:number,left:boolean,back:boolean,book?:boolean,seat?:number,gesture?:number,greeting?:number}
export const W=1670,H=941
export const pt=(x:number,y:number):Point=>({x,y})
export const staff:EmployeeId[]=['assistant','researcher','reviewer']
export const seats={assistant:pt(1310,790),researcher:pt(180,490),reviewer:pt(1030,350)}
export const rest={assistant:pt(500,800),researcher:pt(400,560),reviewer:pt(1140,540)}
export const visitorSeats=[pt(760,560),pt(920,560)]
export const cushion=pt(270,785),stroke=pt(480,770)
export const catMark=pt(stroke.x+64,stroke.y+24.444)
export type Prop={name:string,x:number,y:number,w:number,h:number,z:number,rect:number[],owner?:EmployeeId}
// Visual bounds, sort plane and physical contact box share the same drawing space.
function item(name:string,x:number,y:number,w:number,h:number,z:number,rect:number[],owner?:EmployeeId):Prop{
 return {name,x,y,w,h,z,rect,owner}
}
export const furniture=[
 item('arc',641,433,397,144,504,[650,485,1030,519]),
 item('table',751,558,178,102,628,[775,597,905,652]),
 item('couch',67,618,318,235,794,[85,738,369,840]),
 item('window',1280,219,244,198,388,[1290,341,1514,416]),
 item('tower',1513,250,132,236,447,[1528,408,1630,481]),
 item('lab',34,343,296,204,502,[43,460,310,535],'researcher'),
 item('archive',940,198,272,198,365,[951,327,1199,384],'reviewer'),
 item('journal',1149,596,379,271,811,[1160,764,1511,859],'assistant')
]
export function actor(role:Role,p:Point,pose:Pose='idle',id:string=role):Actor{
 return {...p,id,role,pose,left:false,back:false,frame:0}
}
export const opening=()=>[actor('assistant',rest.assistant),actor('researcher',seats.researcher,'type'),
 actor('reviewer',seats.reviewer,'write'),actor('cat',cushion,'lounge')]
export const durations={idle:[640,430,430,480,80,110,80,950],type:[135,115,130,125,135,125,130,180],write:[175,145,165,160,190,240,110,340],pet:[230,140,155,170,175,125,115,180]}
export function beat(pose:Pose,time:number){
 if(pose==='sit'||pose==='rise')return Math.min(3,Math.floor(time/110))
 if(pose==='lounge')return [0,1,2,1,3,3,3,0][Math.floor(time/145)%8]!
 if(pose==='sleep'||pose==='loaf')return Math.floor(time/300)%8
 if(pose==='walk'||pose==='submit')return Math.floor(time/100)%8
 const seq=durations[pose]
 let t=time%seq.reduce((a,b)=>a+b)
 return seq.findIndex(n=>(t-=n)<0)
}
