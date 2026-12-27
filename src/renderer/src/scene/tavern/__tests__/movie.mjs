import {session,out} from './fixture.mjs'
import {renameSync} from 'node:fs'
const s=await session({video:true}),{p,load,click,box,wait,mode,up}=s
const video=p.video()
try{
 await load();await wait(750);await box.fill('创建延迟实验室');await box.press('Enter')
 await box.fill('还有半句话，等我上楼再写');await wait(900)
 await click('下楼喝茶');await mode('bar')
 await wait(1700);await p.evaluate(()=>window.finish());await wait(2400)
 await click('去炉边看看');await wait(2400)
 await click('请一格和知墨聊聊挂钟');await wait(5600)
 await click('先聊到这儿');await mode('bar');await wait(400);await up();await wait(2000)
 console.log('PASS')
}finally{await s.close();renameSync(await video.path(),out+'/visit.webm')}
