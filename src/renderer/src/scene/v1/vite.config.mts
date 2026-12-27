import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readFileSync, existsSync } from 'node:fs'

// Expose just the two standalone HTML files. Neither parent directory is served.
const pages: Record<string,string> = {
  'lab.html':join(process.env.CHARACTER_LAB || join(homedir(),'codex-workspace/experiments/squid-pixel-craft-poc'),'Character-Lab.html'),
  'inky.html':process.env.INKY_P0 || join(homedir(),'Documents/Codex/2026-12-26/poc-poc-ai-squid-office-electron/outputs/Inky-P0/preview.html')
}
export default defineConfig({
  root: fileURLToPath(new URL('./',import.meta.url)),
  base:'./', clearScreen:false,
  server:{host:'127.0.0.1',port:5187,strictPort:true},
  preview:{host:'127.0.0.1',port:5187,strictPort:true},
  cacheDir:'../../../../../node_modules/.cache/of001-vite',
  build:{target:'es2022',outDir:'../../../../../node_modules/.cache/of001-preview'},
  plugins:[{name:'lab-bridge',
    configureServer(server){
      for (const [name,path] of Object.entries(pages)){
        server.middlewares.use('/'+name,(_req,res)=>{
          if(!existsSync(path)){res.statusCode=404;res.end('Standalone preview unavailable');return}
          res.setHeader('Content-Type','text/html; charset=utf-8')
          res.end(readFileSync(path))
        })
      }
    },
    generateBundle(){
      for(const [fileName,path] of Object.entries(pages)){
        if(existsSync(path))this.emitFile({type:'asset',fileName,source:readFileSync(path)})
      }
    }
  }]
})
