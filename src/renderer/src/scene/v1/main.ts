import './style.css'
import { Application } from 'pixi.js'
import type { EmployeeId } from '../../../../shared/world'
import type { OfficeScene } from '../../contracts'
import { createInitialWorldState } from '../../world/state'
import { actions, buildSample, initial, url, type Sample, type Model } from './scene'

const el=(s:string)=>document.getElementById(s)!
const stage=el('stage'), m=initial()
const app=new Application()
const snapshot=createInitialWorldState({seed:7,now:0}).snapshot
const dpr=Math.min(2,window.devicePixelRatio||1)
const width=()=>stage.clientWidth,height=()=>stage.clientHeight
const viewport=()=>({width:width(),height:height()})
const stat={ready:false,ms:0,mode:'new',selected:'',draws:0,renderer:'',error:'',mem:0}
let scene:OfficeScene, sample:Sample|null=null
let moved=false
function onSelectEmployee(id:EmployeeId){
 if(moved)return
 stat.selected=id;scene.setSelectedEmployee(id)
 el('selected').hidden=false
 el('selected').textContent=(id==='assistant'?'知墨 · ':'')+snapshot.employees[id].displayName+'　/　'+snapshot.employees[id].title+'　·　模拟'
}
function resetView(index=0){
 m.camera=index;m.pan={x:0,y:0};m.manual=1;m.target=null
 highlight('lenses',index)
}
function highlight(id:string,n:number){
 Array.from(el(id).children).forEach((b,i)=>b.classList.toggle('on',i===n))
}
let request=0
async function swap(mode:string){
 const token=++request
 stat.ready=false
 const factory=mode==='old'?(await import('../createOfficeScene')).createOfficeScene:buildSample(m)
 const next=await factory({stage:app.stage,onSelectEmployee})
 if(token!==request){next.destroy();return}
 scene?.destroy();scene=next
 sample=mode==='old'?null:scene as Sample
 stat.mem=sample?.memory??0
 stat.mode=mode;document.body.dataset.mode=mode
 el('selected').hidden=true;stat.selected=''
 el('comparison').hidden=mode!=='compare'
 if(mode==='compare'){await compare();if(token!==request)return}
 resetView()
 scene.resize(viewport());scene.update(snapshot);scene.tick(0)
 app.render()
 for(const b of ['new','old','compare'])el(b).classList.toggle('on',b===mode)
 el('message').hidden=true;stat.ready=true
}
let compareRequest=0
async function compare(){
 const id=++compareRequest,items=document.createDocumentFragment()
 const n=Math.min(512,Math.floor(Math.min(width()*.303,height()-155)/64)*64)
 const side=Math.max(n,128)

 for(const size of [64,128,256]){
  const f=document.createElement('figure'),c=document.createElement('canvas'),caption=document.createElement('figcaption')
  c.width=c.height=Math.round(side*dpr)
  c.style.width=c.style.height=side+'px'
  const context=c.getContext('2d')!
  context.imageSmoothingEnabled=false
  const sheet=new Image();sheet.src=url('cast-'+size);await sheet.decode()
  context.drawImage(sheet,0,0,size,size,0,0,c.width,c.height)
  caption.textContent=size+' × '+size+'　/　'+(c.width/size).toFixed(2)+'×'
  f.append(c,caption);items.append(f)
 }
 if(id!==compareRequest)return
 el('samples').replaceChildren(items)
 el('legend').textContent='每格 '+side+' CSS px　·　设备像素比 '+window.devicePixelRatio+'　·　渲染倍率 '+dpr
}
function updateUI(){
 const playing=m.play
 el('play').textContent=playing?'Ⅱ':'▶'
 el('play').setAttribute('aria-label',playing?'暂停':'播放')
 highlight('acts',actions.indexOf(m.action))
 el('frame').textContent='0'+(m.frame+1)+' / 08'
}
function step(n:number){
 m.play=false;m.elapsed=0
 m.frame=(m.frame+n+8)%8
 m.step=(m.step+n+24)%24
 sample?.paint();updateUI()
}
function action(i:number){
 if(i===1||i===4){
   m.sleep=false
   ;(el('sleep') as HTMLInputElement).checked=false
 }
 m.target=null
 m.action=actions[i]!;m.elapsed=m.frame=m.step=0
 m.pan={x:0,y:0};m.play=true;el('selected').hidden=true
 scene.setSelectedEmployee(null);stat.selected=''
 updateUI()
}
function zoom(amount:number){
 const v=m.manual
 m.manual=Math.max(.7,Math.min(6,m.manual*amount))
 m.pan={x:m.pan.x*m.manual/v,y:m.pan.y*m.manual/v}
}
function bind(){
 for(const id of ['new','old','compare'])el(id).onclick=()=>void swap(id).catch(fail)
 el('play').onclick=()=>{m.play=!m.play;updateUI()}
 el('back').onclick=()=>step(-1);el('forward').onclick=()=>step(1)
 el('more').onclick=()=>zoom(1.2);el('less').onclick=()=>zoom(1/1.2)
 el('reset').onclick=()=>resetView()
 el('tools').onclick=()=>{
  const v=el('options');v.hidden=!v.hidden
  el('tools').textContent='显示检查　'+(v.hidden?'＋':'−')
 }
 for(const name of ['bounds','pivot','track','light','sleep'] as const){
  const control=el(name) as HTMLInputElement
  control.onchange=()=>{
    m[name]=control.checked
    if(name==='sleep'){
      if(control.checked){
        action(0);resetView(1);m.target={x:736,y:742}
      }else resetView()
    }
  }
 }
 el('resolution').onchange=()=>{m.size=Number((el('resolution') as HTMLSelectElement).value) as Model['size']}
 Array.from(el('lenses').children).forEach((b,i)=>b.addEventListener('click',()=>resetView(i)))
 Array.from(el('acts').children).forEach((b,i)=>b.addEventListener('click',()=>action(i)))
 let drag:{x:number;y:number}|null=null
 const c=app.canvas
 c.addEventListener('pointerdown',e=>{
  moved=false
  if(!sample)return
  drag={x:e.clientX-m.pan.x,y:e.clientY-m.pan.y};c.setPointerCapture(e.pointerId)
 })
 c.addEventListener('pointermove',e=>{
  if(!drag)return
  const x=e.clientX-drag.x,y=e.clientY-drag.y
  if(Math.hypot(x-m.pan.x,y-m.pan.y)>3)moved=true
  if(moved)m.pan={x,y}
 })
 c.addEventListener('lostpointercapture',()=>drag=null)
 c.addEventListener('wheel',e=>{if(!sample)return;e.preventDefault();zoom(Math.exp(-e.deltaY*.0015))},{passive:false})
 window.addEventListener('keydown',e=>{
  if(stat.mode!=='new'||e.target instanceof HTMLSelectElement)return
  if(e.key==='Escape')resetView()
  if(e.code==='Space'){e.preventDefault();el('play').click()}
  if(e.key==='['||e.key===']')step(e.key==='['?-1:1)
 })
 const ro=new ResizeObserver(()=>{
   if(!scene)return
   app.renderer.resize(width(),height());scene.resize(viewport())
   if(stat.mode==='compare')void compare()
 })
 ro.observe(stage)
 window.addEventListener('pagehide',()=>{request++;compareRequest++;ro.disconnect();scene?.destroy();app.destroy(true,{children:true})},{once:true})
}
async function run(){
 await app.init({width:width(),height:height(),resolution:dpr,autoDensity:true,backgroundAlpha:0,antialias:false,preference:'webgl',autoStart:false})
 stat.renderer=app.renderer.constructor.name
 stage.prepend(app.canvas)
 bind()
 await swap('new')
 if(!stat.ready)return
 stat.ms=performance.now()
 updateUI()
 app.ticker.add(t=>{
   if(!stat.ready||stat.mode==='compare')return
   const f=m.frame
   scene.tick(t.deltaMS)
   if(f!==m.frame)updateUI()
   if(sample)el('zoom').textContent=Math.round(sample.zoom()/Math.min(width()/1536,height()/984)*100)+'%'
   stage.classList.toggle('close',Boolean(sample&&sample.zoom()>1.1))
   stat.draws++
 })
 app.start()
 // Local inspection API for the headless fixture. No IPC or command dispatch.
 Object.assign(window,{of001:{
   read:()=>({...stat,model:m,viewport:viewport(),dpr,zoom:sample?.zoom(),point:sample?.where('assistant')}),
   freeze:(f:number)=>{m.play=false;m.frame=f;m.step=f;m.elapsed=0;sample?.paint();updateUI();app.render()},
   twin:async()=>{
     const twin=await buildSample(initial())({stage:app.stage,onSelectEmployee})
     twin.resize(viewport());twin.update(snapshot);twin.tick(50);app.render()
     twin.destroy();twin.destroy();scene.tick(0);app.render()
     return app.stage.children.length
   }
 }})
}
function fail(reason:unknown){stat.error=String(reason);el('message').hidden=false;el('message').textContent='场景加载失败 · '+stat.error;console.error(reason)}
void run().catch(fail)
