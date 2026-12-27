// Local, single-file playback of the offline build. Tests never need a desktop.
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {readFileSync,appendFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {dir} from './browser.mjs'
const body=readFileSync(dir+'/../after/Tingyu.html')
const server=createServer((req,res)=>{
 if(req.url!=='/src/scene/tingyu/lab.html'){res.writeHead(204);res.end();return}
 res.writeHead(200,{'content-type':'text/html; charset=UTF-8'});res.end(body)
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
try{
 const env={...process.env,TINGYU_TEST_PORT:String(server.address().port)}
 for(const key of process.argv.slice(3)){
  const script=fileURLToPath(new URL(key+'.mjs',import.meta.url))
  const name=dir+'/'+key+'.log'
  writeFileSync(name,'')
  const child=spawn(process.execPath,[script,dir],{env})
  for(const stream of [child.stdout,child.stderr])stream.on('data',d=>appendFileSync(name,d))
  const code=await new Promise(r=>child.once('exit',r))
  console.log(key,code)
  appendFileSync(dir+'/exit.log',key+'='+code+'\n')
  if(code!==0)process.exitCode=1
 }
}finally{server.close()}
