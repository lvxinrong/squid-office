import {Container,Graphics} from 'pixi.js'
import {breeze,type Light} from './sunlight'

const tau=Math.PI*2
export const events=['koi','leaf','bird','steam','glass','dust'] as const
type EventName=typeof events[number]
const durations={koi:6400,leaf:4600,bird:2100,steam:5300,glass:1680,dust:6900}
function leaf(g:Graphics,x:number,y:number,u:number,v:number,color:number,a:number){
 const mx=Math.round(x+u*.51),my=Math.round(y+v*.51)
 g.poly([x,y,mx,my-3,x+u,y+v,mx,my+3]).fill({color,alpha:a})
}
function ring(g:Graphics,x:number,y:number,f:number){
 if(f>=0&&f<1)g.ellipse(x,y,2+16*f,1+5*f).stroke({width:1.2,color:0xdfefc9,alpha:(1-f)*.85})
}
export function courtyard(root:Container,seed=937){
 const layer=(z:number)=>{const g=root.addChild(new Graphics());g.zIndex=z;return g}
 const outside=layer(1.7),green=layer(503),tea=layer(814),dust=layer(3.2)
 let state=seed>>>0
 function random(){state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296}
 let active:EventName='koi',next=7000+random()*8000,index=0,age=-1,elapsed=0,frame=-1,seen=0,lift=0
 const sequence:EventName[]=['koi','steam','glass','leaf','dust','bird']
 function force(name:EventName){active=name;age=0;seen++;frame=-1}
 function update(dt:number,rain:boolean,still:boolean,day:Light,door:number,season=0){
  const goal=door
  lift=still?goal:lift+(goal-lift)*(1-Math.exp(-dt/(goal>lift?100:360)))
  if(!still){
   elapsed+=dt
   if(age>=0){
    age+=dt
    if(age>=durations[active]){age=-1;next=elapsed+14000+random()*29000}
   }else if(elapsed>=next){
    const k=sequence[(index++)%sequence.length]!
    if((k==='dust'||k==='bird')&&(rain||day.sun<.5))next=elapsed+10000
    else force(k)
   }
  }
  const step=Math.floor(elapsed/100)
  const key=step*16+season*4+Number(rain)*2+Number(still)
  if(frame===key)return
  frame=key
  const t=step*.1,wind=breeze(t),f=age<0?0:age/durations[active]
  const envelope=Math.sin(Math.PI*f)
  const g=outside.clear()
  tea.clear();green.clear();dust.clear()
  // Keep every branch inside its own pane, behind furniture and rain.
  for(let i=0;i<(season>1?0:6);i++){
   const x=1292+i*57,y=236+i*15
   const dx=Math.round(wind*(3+i%3)),dir=i%2?1:-1
   g.moveTo(x+15,y+7).lineTo(x+13+dx,y-37).lineTo(x+14+2*dx,y-76).stroke({width:2,color:0x345435,alpha:.54})
   for(let j=0;j<4;j++){
    const X=x+14+dx,Y=y-22-j*14
    leaf(g,X,Y,(12+dx)*dir*(j%2?1:-1),-7+dx,0x40682b,.86)
    leaf(g,X,Y,(10-dx)*dir,7+dx,0x94b933,.87)
   }
  }
  if(rain){
   for(const [x,y,n] of [[301,124,61],[379,108,52],[597,130,38],[1300,155,80],[1380,178,74],[1558,226,78]] as const){
    const p=(t*.54+x*.17)%1
    const fall=Math.max(0,(p-.39)/.45)
    if(p<.84)g.ellipse(x,y+fall*fall*n,1.45,p<.39?1+p*6:4).fill({color:0xc0edff,alpha:.8})
    else{
     const q=(p-.84)/.16
     for(const s of [-1,1])g.rect(x+s*(1+5*q),y+n-12*q*(1-q),2,2).fill({color:0xbbeaff,alpha:1-q})
    }
   }
  }
  if(season!==3&&age>=0&&active==='koi'){
   const a=f*tau-.9,x=354+43*Math.sin(a),y=286+11*Math.cos(a)
   const th=Math.atan2(-11*Math.sin(a),43*Math.cos(a))
   for(let i=9;i>=0;i--){
    const bend=2*Math.sin(t*5-i*.55)*i/8
    const X=Math.round(x-i*2*Math.cos(th)-bend*Math.sin(th)),Y=Math.round(y-i*2*Math.sin(th)+bend*Math.cos(th))
    const w=i>7?3:Math.max(1,4-i*.37)
    g.ellipse(X,Y,w,w*.8).fill({color:[2,3,6].includes(i)?0xffefbd:0xff8136,alpha:envelope})
   }
   ring(g,396,285,(f-.39)*4);ring(g,313,287,(f-.81)*5)
  }
  if(season!==3&&age>=0&&active==='leaf'){
   const s=Math.min(1,f/.67)
   const x=336+Math.round(20*Math.sin(9*s)+8*s),y=137+Math.round(151*s)
   leaf(g,x,y,10,Math.round(7*Math.cos(s*13)),0xffac35,Math.min(1,envelope*3))
   ring(g,353,288,(f-.67)*3)
  }
  if(age>=0&&active==='bird'&&!rain){
   const x=313+f*102,y=167-14*Math.sin(f*Math.PI),a=5*Math.sin(t*15)
   g.moveTo(x-9,y+a).lineTo(x-4,y+a*.45).lineTo(x,y+2).lineTo(x+5,y+a*.45).lineTo(x+10,y+a)
    .stroke({color:0x283c53,width:2,alpha:envelope})
  }
  const sway=Math.round(wind*2)
  leaf(green,78,460,-22+sway,-8,0x83a21e,.87)
  leaf(green,76,462,18+sway,-13,0xc0ce3d,.82)
  if(age>=0&&active==='glass'){
   const x=89+Math.round(f*9),y=396
   green.rect(x,y,2,13).fill({color:0xfffbd9,alpha:envelope*.84})
  }
  tea.ellipse(1400,726,16,5).fill({color:0x632c21,alpha:.45})
   .ellipse(1388,716,5,5).stroke({width:5,color:0x381e23})
   .ellipse(1388,716,5,5).stroke({width:2,color:0xe8a340})
   .roundRect(1393,721,14,6,2).fill(0xffbc43).stroke({color:0x35212b,width:2})
   .roundRect(1389,709,22,15,6).fill(0x06405a).stroke({color:0x261922,width:2})
   .roundRect(1390,710,16,11,4).fill(0x00778a)
   .rect(1392,713,3,6).fill(0x6ed7cc)
   .ellipse(1400,710,11,4).fill(0xffecbd).stroke({color:0x371b26,width:2})
   .ellipse(1400,710,9,2).fill(season===1?0x8caa54:0x9a5429)
   .rect(1393,709,7,1).fill(0xffcd7d)
   .rect(1391,714,18,1).fill(0xfbad32)
  if(season!==1&&age>=0&&active==='steam')for(let j=0;j<2;j++)for(let i=0;i<17;i++){
   const x=1397+j*6+Math.round((1+i/5)*Math.sin(i*.53-t*3+j))
   tea.rect(x,705-i*2,2,2).fill({color:0xfff3cf,alpha:(1-i/18)*envelope*.62})
  }
  if(age>=0&&active==='dust'&&day.sun>.45&&!rain)for(let j=0;j<9;j++){
   dust.rect(1190+j*17+wind*4-day.drift*.45,469+(j*41)%62-f*30,2,2)
    .fill({color:0xfff5ca,alpha:envelope*day.sun*.66})
  }
 }
 return {cup:(visible:boolean)=>{tea.visible=visible},update,force,get door(){return lift},get wind(){return breeze(elapsed/1000)},
  read:()=>({active:age<0?null:active,seen,age,elapsed,lift})}
}
