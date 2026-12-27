import {session,save} from './fixture.mjs'
import {readdirSync,statSync} from 'node:fs'
import {resolve} from 'node:path'
const rows=[]
for(let n=0;n<3;n++)for(const name of ['base','after']){
 const dist=resolve('..',name,'out/renderer'),files=readdirSync(dist,{recursive:true}).filter(f=>statSync(resolve(dist,f)).isFile())
 const s=await session({dist})
 try{
  const ready=await s.load()
  await s.wait(300)
  const data={name,ready,assets:files.length,total:files.reduce((n,f)=>n+statSync(resolve(dist,f)).size,0),...await s.sample()}
  console.log(name,ready,data.bytes,data.total);rows.push(data)
 }finally{await s.close()}
}
save('measure',rows)
