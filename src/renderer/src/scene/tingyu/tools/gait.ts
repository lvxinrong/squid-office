import {Application,Container} from 'pixi.js'
import {painter} from '../paint'
import {actor,pt,type Role} from '../space'
import {Walker} from '../motion'
const app=new Application()
await app.init({width:innerWidth,height:innerHeight-44,autoStart:false,resolution:devicePixelRatio,autoDensity:true})
document.body.append(app.canvas)
const root=app.stage.addChild(new Container()),p=await painter(root)
const zoom=Math.min(innerWidth/803,(innerHeight-44)/525)
root.scale.set(zoom)
root.position.set(innerWidth/2-765*zoom,(innerHeight-44)/2-589*zoom)
const walkers=[new Walker(actor('researcher',pt(450,700))),new Walker(actor('reviewer',pt(1090,820)))]
walkers[0]!.go(pt(1090,700))
walkers[1]!.go(pt(450,820))
function drawSheet(back=false,left=false){
 const roles:Role[]=['researcher','reviewer']
 const people=roles.flatMap((role,row)=>[0,1,2,3].map(f=>({
  ...actor(role,pt(470+f*193,556+row*261),'walk'),back,left,frame:f
 })))
 p.draw(people);app.render()
 return people.map(a=>{
  const empty=[]
  for(let dy=3;dy<210;dy++){
   let solid=false
   for(let x=-62;x<=62&&!solid;x++)solid=p.hit(pt(a.x+x,a.y-dy))===a.role
   if(!solid)empty.push(dy)
  }
  return [p.hit(pt(a.x,a.y-160)),p.hit(pt(a.x,a.y-32)),empty]
 })
}
function drawWalk(ms:number){
 for(let t=0;t<ms;t+=16)for(const w of walkers)w.tick(Math.min(16,ms-t))
 p.draw(walkers.map(w=>w.body));app.render()
 return walkers.map(w=>({...w.body}))
}
drawSheet()
Object.assign(window,{drawSheet,drawWalk})
