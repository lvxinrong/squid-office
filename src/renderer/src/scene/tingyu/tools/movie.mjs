import {launch,dir} from './browser.mjs'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const b=await launch()
try{
 const p=await b.newPage()
 await p.route('**/office.webm',r=>r.fulfill({path:dir+'/v7/office.webm',contentType:'video/webm'}))
 await p.setContent('<video muted playsinline></video>')
 const s=await p.evaluate(async()=>{
  const v=document.querySelector('video')
  v.src='http://127.0.0.1/office.webm'
  v.playbackRate=4
  await v.play()
  await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('playback timeout')),45000)
   v.onended=()=>{clearTimeout(timer);resolve()}
   v.onerror=()=>reject(Error('decode failure'))
  })
  return {width:v.videoWidth,height:v.videoHeight,seconds:v.currentTime,decoded:v.getVideoPlaybackQuality().totalVideoFrames}
 })
 assert.ok(s.width===1440&&s.height===900&&s.seconds>5&&s.decoded>80)
 console.log(s);writeFileSync(dir+'/v7/movie.json',JSON.stringify(s));await p.close()
}finally{await b.close()}
