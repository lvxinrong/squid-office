import {launch,base,watch,shot} from './browser.mjs'
const b=await launch()
try {
 const p=await b.newPage({viewport:{width:1440,height:812}})
 watch(p)
 await p.goto(base+'proof.html')
 await p.waitForFunction(()=>window.show!==undefined)
 for(const [name,pose,f,z] of [['hall','idle',0,1],['work','write',2,2.1],['cat','pet',1,3.5],['walk','walk',3,2],['keys','type',4,2.7],['sit','sit',2,2.5],['blink','idle',5,2.4]]){
  await p.evaluate(a=>window.show(...a),[pose,f,z])
  await shot(p,'v2/'+name)
  console.log(name)
 }
}finally{await b.close()}
