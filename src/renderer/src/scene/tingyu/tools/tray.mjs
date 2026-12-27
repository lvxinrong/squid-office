import {launch,base,shot} from './browser.mjs'
const b=await launch()
try{
 const p=await b.newPage({viewport:{width:480,height:220},deviceScaleFactor:2})
 await p.goto(base+'tray.html')
 await shot(p,'v5/tray')
}finally{await b.close()}
