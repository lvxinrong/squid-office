// Run from the repository, pointing at a disposable build tree. Never launch
// the normal entry. Refuse any change to the hidden-window assumptions.
import {mkdtempSync,readFileSync,writeFileSync,mkdirSync,copyFileSync,appendFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {createRequire} from 'node:module'
const binary=createRequire(import.meta.url)('electron')
const [dest,mode,...trees]=process.argv.slice(2)
if(!['sample','compare','soak'].includes(mode)||!trees.length)throw Error('desktop.mjs output sample|compare|soak build-tree [...]')
const count=mode==='compare'?5:1
for(let n=0;n<count;n++)for(const [index,tree] of (n%2?[...trees.entries()].reverse():trees.entries())){
 const main=resolve(tree,'out/main'),raw=readFileSync(join(main,'index.js'),'utf8')
 const marker='window.once("ready-to-show", () => window.show());'
 const flags=process.env.OF_OFFSCREEN==='1'?'offscreen: true, backgroundThrottling: false,':process.env.OF_UNTHROTTLED==='1'?'backgroundThrottling: false,':''
 const safe=raw.replace('webPreferences: {','webPreferences: { '+flags).replace(/else window\.loadFile\(.*?;(?=\n)/,'else window.loadURL("about:blank");').replace(marker,'require("./of004.cjs")(window);').replace('show: false,','show: false, focusable: false, skipTaskbar: true, useContentSize: true,')
 if(!safe.includes('about:blank')||!raw.includes(marker)||!safe.includes('focusable: false')||/\.show\(|\.focus\(|\.activate\(/.test(safe)||!safe.includes('sandbox: true'))throw Error('unexpected window entry')
 const entry=join(main,'hidden-of004.cjs')
 writeFileSync(entry,'require("./of004.cjs");\n'+safe)
 copyFileSync(new URL('./desktop-hook.cjs',import.meta.url),join(main,'of004.cjs'))
 const profile=mkdtempSync(join(tmpdir(),'of004-isolated-'))
 const folder=resolve(dest,(index?'candidate':'base')+'-'+(n+1))
 mkdirSync(folder,{recursive:true})
 const env={...process.env,OF_DIR:folder,OF_DATA:profile,OF_MODE:mode,SQUID_OFFICE_WORKSPACE_ROOT:join(profile,'workspaces')}
 delete env.ELECTRON_RENDERER_URL
 delete env.ELECTRON_RUN_AS_NODE
 const r=spawnSync(binary,['--user-data-dir='+profile,'--disable-background-networking',entry],{
  env,timeout:mode==='soak'?720000:60000,encoding:'utf8',maxBuffer:4000000})
 writeFileSync(join(folder,'process.log'),r.stdout+'\n'+r.stderr)
 const result={index,round:n+1,status:r.status,signal:r.signal,error:r.error?.message??null}
 appendFileSync(resolve(dest,'status.jsonl'),JSON.stringify(result)+'\n')
 console.log(result)
 if(r.status!==0){console.error(r.stderr?.slice(-800));process.exitCode=1;break}
}
