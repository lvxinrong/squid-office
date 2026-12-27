// Test copy only. Collect concrete Pixi objects independently of the current tour.
const fs=require('node:fs')
const cwd=fs.realpathSync(process.cwd())
if(!/^\/(private\/)?tmp\/[^/]+\/probe$/.test(cwd)||fs.existsSync('.git'))throw Error('Use a temporary probe copy')
function inject(path,needle,extra){
 const f='src/renderer/src/'+path
 const text=fs.readFileSync(f,'utf8')
 if(text.split(needle).length!==2)throw Error(needle)
 fs.writeFileSync(f,text.replace(needle,needle+'\n'+extra))
}
inject('main.tsx','  </StrictMode>\n);','Object.assign(window,{disposeOffice:()=>testRoot.unmount()})')
const f='src/renderer/src/main.tsx'
fs.writeFileSync(f,fs.readFileSync(f,'utf8').replace('createRoot(rootElement).render(', 'const testRoot=createRoot(rootElement)\ntestRoot.render('))
const path='scene/tavern/floors.ts'
inject(path,'  let pendingResize=false',`
  const wrappers:Container[]=[],rooms:Tavern[]=[]
  let mounts=0
  Object.assign(window,{inspectOffice:()=>({
   dead,seen:v.seen,mode:v.mode,loading:v.loading,mounts,
   wrappers:wrappers.map(layer=>layer.destroyed),rooms:rooms.map(room=>room.scene.destroyed),
   upper:upper.visible, layers:opts.stage.children.filter(root=>root!==upper).map(root=>({
    visible:root.visible,children:root.children.map(c=>({managed:c===tour?.scene,visible:c.visible}))
   }))
  })})`)
inject(path,'   const layer=new Container()', '   wrappers.push(layer)')
inject(path,'    built=await room(layer)', '    rooms.push(built)')
inject(path,'    opts.stage.addChild(layer)', '    mounts++')
