import {spawnSync} from 'node:child_process'
import {appendFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
const out=resolve(process.argv[2]),rounds=Number(process.argv[3]||10)
const suite='src/renderer/src/scene/tingyu/tools'
for(let i=1;i<=rounds;i++){
 const run=join(out,String(i))
 for(const d of ['v4','v7'])mkdirSync(join(run,d),{recursive:true})
 for(const name of ['hit','bundle']){
  const start=Date.now()
  const result=spawnSync(process.execPath,['--unhandled-rejections=strict','--trace-uncaught','--trace-exit',join(suite,name+'.mjs'),run],{
   timeout:120000,encoding:'utf8',maxBuffer:1024*1024*4})
  const {status,signal,stdout,stderr,error}=result
  writeFileSync(join(run,name+'.log'),stdout+'\n--- stderr ---\n'+stderr)
  const record={i,name,pid:result.pid,status,signal,ms:Date.now()-start,
   error:error?.message??null,exceptions:stderr.trim().split('\n').filter(Boolean),
   completed:name==='hit'?stdout.match(/completed/g)?.length:stdout.match(/canvases/g)?.length}
  appendFileSync(join(out,'runs.jsonl'),JSON.stringify(record)+'\n')
  console.log(i,name,status,signal,record.ms)
  if(status!==0||signal||error||record.completed!==(name==='hit'?2:3))process.exitCode=1
 }
}
