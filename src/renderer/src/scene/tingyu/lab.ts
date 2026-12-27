import {createInitialWorldState} from '../../world/state'
import {gesture} from './ritual'
import {Household,Walker} from './motion'
import {seats,pt} from './space'
import {Application} from 'pixi.js'
import {studio,type Controls} from './studio'
import {opening,beat,actor,catMark,stroke} from './space'
import {resources} from './atlas'
import type {OfficeScene} from '../../contracts'
const app=new Application()
await app.init({autoStart:false,backgroundAlpha:0,resolution:devicePixelRatio,autoDensity:true})
document.body.append(app.canvas)
let api:Controls,scene:OfficeScene,people=opening(),seq=0,paused=false
let stamp=new Date(2026,11,26,10,10),slot=0,age=0
function setTime(h:number,m:number){stamp=new Date(2026,11,26,h,m)}
const clicks:string[]=[]
const bind=(id:string,fn:()=>void)=>{document.getElementById(id)!.onclick=fn}
function render(dt=0){scene.tick(dt);app.render()}
let play:Household|undefined,dailyMode=false
let quiet=false,hide=0
const leave=document.getElementById('leave')!
function wake(){
 if(!quiet)return
 leave.hidden=false;clearTimeout(hide);hide=window.setTimeout(()=>leave.hidden=true,2100)
}
function watch(on:boolean){
 quiet=on;api.watch(on);document.body.classList.toggle('still',on)
 app.canvas.style.pointerEvents=on?'none':'auto';resize();wake()
}
bind('still',()=>watch(true));bind('leave',()=>watch(false))
window.addEventListener('pointermove',wake)
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&quiet)watch(false)})
const months=document.querySelector<HTMLSelectElement>('#season')!
const weather=document.querySelector<HTMLSelectElement>('#weather')!
const clock=document.querySelector<HTMLInputElement>('#clock')!
weather.onchange=months.onchange=async e=>{
 if(e.target===weather&&weather.selectedIndex===3)months.selectedIndex=3
 if(weather.selectedIndex===3&&months.selectedIndex!==3)weather.selectedIndex=0
 await api.season(months.selectedIndex,weather.selectedIndex!==1)
 api.climate(weather.selectedIndex===2||weather.selectedIndex===0&&months.selectedIndex===0,false)
 render()
}
clock.onchange=()=>{if(clock.value){setTime(+clock.value.slice(0,2),+clock.value.slice(3));render()}}
function resize(){
 const height=innerHeight-(quiet?0:54)
 app.renderer.resize(innerWidth,height);scene.resize({width:innerWidth,height});render()
}
async function mount(){
 scene=await studio({seed:937,household:()=>dailyMode?play:undefined,now:()=>stamp,actors:()=>people,connect:c=>{if(c)api=c}})({
  stage:app.stage,canvas:app.canvas,onSelectEmployee:id=>{
   clicks.push(id);scene.setSelectedEmployee(id)
   document.getElementById('selection')!.textContent=id
  }})
 resize()
}
await mount()
window.addEventListener('resize',resize)
function pet(){
 play=undefined;people=opening()
 people[0]=actor('assistant',stroke,'pet')
 people[3]=actor('cat',catMark,'loaf')
 scene.setSelectedEmployee('assistant');render()
}
async function daily(name:string){
 const h=({winter:22,dawn:7,nap:14,read:17,perch:11,late:23} as Record<string,number>)[name]
 if(!h)return
 months.selectedIndex=name==='winter'||name==='late'?3:1
 await api.season(months.selectedIndex)
 weather.selectedIndex=0;clock.value=String(h).padStart(2,'0')+':10'
 setTime(h,10);api.climate(false,false)
 const writing=h>=22
 play=new Household(writing?pt(1050,885):name==='perch'?pt(1140,548):undefined)
 const seed=createInitialWorldState({seed:937,now:0}).snapshot
 play.snapshot={...seed,cat:{...seed.cat,state:name==='perch'||writing?'wandering':'sleeping'}}
 if(writing){
  play.snapshot={...play.snapshot,employees:{...seed.employees,assistant:{...seed.employees.assistant,sessionState:'working',sessionId:'fiction'}}}
  play.actors[0]=new Walker(actor('assistant',seats.assistant,'write'))
 }
 dailyMode=true;people=play.cast
 scene.setSelectedEmployee(null);api.view('hall');render()
}
const reel=document.querySelector<HTMLSelectElement>('#scene')!
reel.onchange=()=>{void daily(reel.value);reel.selectedIndex=0}
function story(){
 dailyMode=false
 play=new Household(pt(1540,884))
 const seed=createInitialWorldState({seed:7,now:0}).snapshot
 play.snapshot={...seed,employees:{...seed.employees,assistant:{...seed.employees.assistant,sessionState:'working',sessionId:'fiction'}},cat:{...seed.cat,state:'wandering'}}
 play.actors[0]=new Walker(actor('assistant',seats.assistant,'write'))
 people=play.cast
 if(!play.journal.start(play.snapshot,play.cat))throw Error('floor approach')
 scene.setSelectedEmployee('assistant');api.view('station');render()
}
function cancel(){
 if(!play?.snapshot)return
 const s=play.snapshot
 if(dailyMode){
  for(const id of ['assistant','researcher','reviewer'] as const){
   const data:typeof s=play.snapshot
   play.snapshot={...data,employees:{...data.employees,[id]:{...s.employees[id],sessionState:'working',sessionId:'demo'}}}
  }
  render();return
 }
 play.snapshot={...s,employees:{...s.employees,assistant:{...s.employees.assistant,sessionState:'idle'}}}
 play.tick(0);render()
}
function take(i:number,key:string,t:number){
 play=undefined;people=opening();people[0]=actor('assistant',seats.assistant,'write')
 const a=people[i]!
 a.frame=beat(a.pose,t)
 a.gesture=key?gesture(key,t):undefined
 scene.setSelectedEmployee(i===3?null:a.role as 'assistant'|'researcher'|'reviewer')
 if(i===3)people.unshift(people.pop()!)
 api.view('detail');render()
}
bind('story',story);bind('cancel',cancel)
function advance(ms:number){for(let t=0;t<ms;t+=40){
 const dt=Math.min(40,ms-t);if(!dailyMode)play?.tick(dt);scene.tick(dt)
}render()}
bind('pet',pet)
bind('sky',()=>{
 slot=(slot+1)%3
 setTime([10,18,22][slot]!,10)
 api.climate(slot===2,false)
 render()
})
bind('detail',()=>api.view('detail'));bind('reset',()=>api.view('hall'))
bind('visit',()=>{for(let i=0;i<2;i++)api.visit({key:'demo'+(++seq),kind:'arrival'})})
bind('hand',()=>{const v=api.read().visitors.active.find(a=>a.phase==='review');if(v)api.visit({key:v.key,kind:'submit'})})
app.ticker.add(()=>{if(!paused){
 if(play){if(!dailyMode)play.tick(Math.min(100,app.ticker.deltaMS));scene.tick(app.ticker.deltaMS);return}
 age+=app.ticker.deltaMS
 for(const p of people)p.frame=beat(p.pose,age)
 if(people[0]!.pose==='pet')people[3]!.frame=people[0]!.frame
 scene.tick(app.ticker.deltaMS)
}})
app.start()
let crossing:Walker|undefined
function lightPass(ms:number){
 if(!crossing){
  crossing=new Walker(actor('assistant',pt(860,885)))
  if(!crossing.go(pt(1600,885)))throw Error('blocked')
  people[0]=crossing.body;scene.setSelectedEmployee('assistant')
 }
 crossing.tick(ms);render()
}
function work(){
 play=undefined;people=opening()
 crossing=undefined
 people[0]=actor('assistant',seats.assistant,'write')
 scene.setSelectedEmployee('assistant');render()
}
Object.assign(window,{lab:{daily,watch,story,cancel,take,status:()=>({phase:play?.journal.phase,owned:play?.journal.occupied,age:play?.journal.age,cast:play?.cast}),setTime,pet,lightPass,work,
 depth(y:number){
  people=opening()
  people[0]=actor('assistant',{x:860,y})
  scene.setSelectedEmployee('reviewer')
  api.view('hall');render()
 },
 advance,clicks,render,get api(){return api},
 pause(){paused=true},async cycle(){scene.destroy();const left={...resources};await mount();return left},
 stop(){scene.destroy();scene.destroy();return {...resources}}
}})
