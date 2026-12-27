// One roll per eligible visit. No timers, wall-clock polling, or persistence.
export class CupChance {
 private next=0
 constructor(private readonly random=()=>Math.random(),private readonly clock=()=>performance.now()){}
 enter(seen:boolean,weather:string,reduced:boolean,night:boolean){
  if(!seen||!night||reduced||(weather!=='rain'&&weather!=='snow'))return false
  const now=this.clock()
  if(now<this.next)return false
  const hit=this.random()<.08
  this.next=now+(hit?20:1)*60000
  return hit
 }
}
