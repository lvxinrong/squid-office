import {createRequire} from 'node:module'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
const lab=process.env.CHARACTER_LAB||join(homedir(),'codex-workspace/experiments/squid-pixel-craft-poc')
export const {chromium}=createRequire(join(lab,'package.json'))('playwright')
export const dir=process.argv[2]||'/private/tmp/of003-tingyu'
export const host=process.env.TINGYU_TEST_PORT?'http://127.0.0.1:'+Number(process.env.TINGYU_TEST_PORT):'http://127.0.0.1:5196'
export const base=host+'/src/scene/tingyu/'
export const launch=()=>chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']})
export const watch=p=>{
 p.setDefaultTimeout(16000)
 p.on('pageerror',e=>{console.error('page error',p.url(),String(e),e.stack);process.exitCode=1})
 p.on('console',m=>{if(m.type()==='error')console.error(m.text())})
}
export async function shot(p,id){
 mkdirSync(dir+'/'+id.split('/')[0],{recursive:true})
 await p.screenshot({path:dir+'/'+id+'.png',scale:'css'})
}
