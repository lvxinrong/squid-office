// Optional, self-contained evidence viewer. No Electron preload or network.
import {build} from 'vite'
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
const root=resolve('src/renderer/src/scene/tingyu')
const result=await build({root,configFile:false,publicDir:false,build:{write:false,
 target:'es2022',assetsInlineLimit:30_000_000,rolldownOptions:{
 input:root+'/lab.ts',output:{format:'es',codeSplitting:false}
 }}})
const chunks=(Array.isArray(result)?result[0]:result).output
if(chunks.length!==1||chunks[0].type!=='chunk')throw Error('not self-contained')
const page=readFileSync(root+'/lab.html','utf8')
 .replace('听雨轩 · 模拟来客与光照夹具','听雨轩 · 大宝占了《墨迹》')
 .replace('header{','select{background:#31263a;color:#ffdea3;padding:6px;border-radius:6px}header{overflow:auto;white-space:nowrap;')
 .replace('gap:12px','gap:7px')
 .replace('<span id="selection">','<select id="act" aria-label="动作预览"><option value="">动作预览</option><option>知墨</option><option>研发员</option><option>审查员</option><option>大宝</option></select><span id="selection">')
const controls=`
let reelTimer;
const menu=document.querySelector('#act');
function stopReel(){clearInterval(reelTimer);menu.selectedIndex=0}
document.querySelector('header').addEventListener('click',e=>{
 if(e.target.tagName==='BUTTON')stopReel()
},true);
menu.onchange=()=>{
 clearInterval(reelTimer);
 const i=menu.selectedIndex-1
 if(i<0)return
 const poses=[['glasses','tea','chin','pages','window'],['screen','eyes','stretch'],['review','rest'],['groom','bow','knead','yawn','belly']][i]
 const begin=performance.now()
 function play(){
  const elapsed=performance.now()-begin,j=Math.floor(elapsed/3100)
  if(j>=poses.length){stopReel();return}
  window.lab.take(i,poses[j],elapsed%3100)
 }
 play();reelTimer=setInterval(play,100)
}
`
writeFileSync(process.argv[2]+'/Tingyu.html',page.replace(/<script[^>]*><\/script>/,()=>'<script type="module">'+chunks[0].code.replace(/<\/script/gi,'<\\/script')+'\n;{'+controls+'}</script>'))
