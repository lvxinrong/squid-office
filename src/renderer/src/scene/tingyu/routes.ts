import {pt,furniture,seats,type Point} from './space'

// A 10 px lattice in the approved axonometric projection. Vertical distances
// represent twice as much travel on the ground as horizontal distances.
export const gap=(a:Point,b:Point)=>Math.hypot(a.x-b.x,2*(a.y-b.y))
export const entrance=pt(610,240),exit=pt(700,240),tree=pt(1480,520)
export const clear=(p:Point,owner='',others:Point[]=[])=>{
 const {x,y}=p
 if(x<45||x>1620||y>893)return false
 const throat=x>=585&&x<=715
 if(y<(throat?230:254+.278*Math.abs(x-850)))return false
 if(others.some(q=>gap(q,p)<82))return false
 for(const {rect,name,owner:id} of furniture){
  const [l,t,r,b]=rect as [number,number,number,number]
  // Each resident can enter their own chair along its rear approach only.
  if(id===owner&&y<=seats[id].y)continue
  if(x>=l-31&&x<=r+31&&y>=t-13&&y<=b+13)return false
  if(id&&id!==owner&&gap(p,seats[id])<88)return false
  if(name==='arc'&&y>=490&&y<=568&&(Math.abs(x-675)<47||Math.abs(x-1000)<47))return false
 }
 return true
}
export const grid=(p:Point)=>pt(Math.round(p.x/10)*10,Math.round(p.y/10)*10)
const key=(p:Point)=>p.x+p.y*2000
const steps=[[10,0],[-10,0],[0,10],[0,-10],[10,10],[-10,-10],[-10,10],[10,-10]] as const
export function route(start:Point,to:Point,owner='',others:Point[]=[]):Point[]{
 const from=grid(start),dest=grid(to)
 if(!clear(dest,owner,others))return []
 const queue=[from],seen=new Map<number,Point>()
 for(let i=0;i<queue.length;i++){
  const p=queue[i]!
  if(key(p)===key(dest)){
   const result=[pt(to.x,to.y)]
   let prev=p
   while(key(prev)!==key(from)){
    prev=seen.get(key(prev))!
    if(key(prev)!==key(from))result.push(prev)
   }
   return result.reverse()
  }
  const next:Point[]=[]
  for(const [dx,dy] of steps){
   const n=pt(p.x+dx,p.y+dy)
   if(seen.has(key(n))||key(n)===key(from)||!clear(n,owner,others))continue
   if(dx&&dy&&(!clear(pt(n.x,p.y),owner,others)||!clear(pt(p.x,n.y),owner,others)))continue
   seen.set(key(n),p);next.push(n)
  }
  next.sort((a,b)=>gap(a,to)-gap(b,to))
  queue.push(...next)
 }
 return []
}
export function move(who:Point,path:Point[],distance:number){
 while(path.length&&distance>0){
  const q=path[0]!,d=gap(who,q)
  if(d<=distance){who.x=q.x;who.y=q.y;path.shift();distance-=d}
  else{who.x+=(q.x-who.x)*distance/d;who.y+=(q.y-who.y)*distance/d;break}
 }
}
