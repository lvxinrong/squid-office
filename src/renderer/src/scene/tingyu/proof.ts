import {Application,Container} from 'pixi.js'
import {painter} from './paint'
import {opening,actor,seats,catMark,stroke,pt,W,H,type Pose} from './space'
const app=new Application()
await app.init({width:innerWidth,height:innerHeight,backgroundAlpha:0,autoStart:false})
document.body.append(app.canvas)
const root=app.stage.addChild(new Container())
const p=await painter(root)
const show=(pose:Pose='idle',frame=0,zoom=1)=>{
 const cast=opening()
 const where=pose==='pet'?stroke:['type','write','sit','rise'].includes(pose)?seats.assistant:pt(510,800)
 cast[0]=actor('assistant',where,pose)
 if(pose==='pet')cast[3]=actor('cat',catMark,'loaf')
 if(pose==='walk')cast[3]=actor('cat',pt(755,820),'walk')
 for(const c of cast)c.frame=frame
 const z=Math.min(innerWidth/W,innerHeight/H)*zoom
 root.scale.set(z)
 const focus=zoom===1?pt(W/2,H/2):pt(where.x+(pose==='pet'?65:0),where.y-105)
 root.position.set(innerWidth/2-focus.x*z,innerHeight/2-focus.y*z)
 p.draw(cast)
 app.render()
}
show()
Object.assign(window,{show})
function depth(y:number){
 const cast=opening()
 cast[0]=actor('assistant',pt(860,y),'idle')
 root.scale.set(Math.min(innerWidth/W,innerHeight/H))
 root.position.set(0,0)
 p.draw(cast);app.render()
 return {head:p.hit(pt(860,y-190)),feet:p.hit(pt(835,y-14))}
}
Object.assign(window,{depth})
