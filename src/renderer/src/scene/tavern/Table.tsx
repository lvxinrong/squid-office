import {Ink} from '../../components/Ink'
import type {Visit} from './visit'
import './visit.css'

const lines=[
 ['院长','请一格和知墨聊聊挂钟。只聊分针走一格，够不够证明修好了？'],
 ['老鲸','要是有两个人，每分钟把针拨到同一个位置呢？'],
 ['一格','我画两列。左边记读数，右边记这一分钟是谁动的手。'],
 ['知墨','表盘走得准，和重开后只剩一个计时器，得分开看。'],
 ['一格','先别下结论。没重开过的那组对照还空着。'],
 ['一格','有了！两组都等一分钟，再比这一格。']
]

export function Dialogue({trip}:{trip:Visit}) {
 if(trip.mode!=='sit'&&!trip.invited)return null
 const b=trip.beat
 const [who,words]=lines[b<1?0:b<3?1:b<5?2:b<6?3:b<8?4:5]!
 return <div className="glass dialogue" aria-live="polite">
  <b>{trip.invited?who:'老鲸'}</b>{trip.invited?words:'好，茶在手边。你慢慢坐。'}
 </div>
}

export function TeaRail({trip}:{trip:Visit}){
 const {mode,invited,atCounter,sipping,near}=trip
 const seated=mode==='sit'&&!near&&!sipping
 return <div className="teaRail">
  <div><strong>{invited?'圆桌 · 挂钟':seated?'吧台 · 老鲸':'半潜酒馆'}</strong>
   <small>{invited?'本地演示 · 老鲸、一格、知墨':'本地演示 · 不留记录'}</small></div>
  {invited?<button className="invite" onClick={()=>trip.go('clear')}>先聊到这儿</button>:<>
   <button onClick={()=>atCounter?trip.closeup():trip.look()} disabled={mode==='arrival'||mode==='clear'}>
    {atCounter?(sipping?'离开近景':'看大宝'):near?'离开炉边':'去炉边看看'}
   </button>
   <button onClick={()=>trip.go(seated?'bar':'sit')}>{seated?'回到全景':'就坐一会儿'}</button>
   <button className="invite" onClick={()=>trip.go('table')}><Ink name="chat"/>请一格和知墨聊聊挂钟</button>
  </>}
 </div>
}
