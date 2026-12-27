// Pixel landmarks in the original trimmed HD frames. The top silhouette
// centroid is a stable pivot even when a hand extends past the hip.
const heads=[
 [69.10,61.28,68.07,61.51],
 [64.10,56.69,62.47,56.77],
 [74.46,58.80,71.59,59.15],
 [73.70,58.13,66.02,57.33]
] as const
// Midpoint between the two opaque edges at the trouser seam (per direction).
const hips=[
 [72,66.5,74,69.5],
 [71.5,64.5,72,68.5],
 [79.5,64,79.5,64],
 [78,61.5,76,68]
] as const
const cuts=[215,215,208,217] as const
export const beatDistance=34
export function stridePose(row:number,frame:number){
 const foot=frame%4
 // The source repeats an extended arm on both contacts. Offset its second
 // swing by a beat, so the upper body now changes sides once per step.
 const arm=[0,1,3,2][foot]!
 const head=heads[row]![arm]!
 const pivot=head+[4,7,3,6][row]!
 const seam=cuts[row]!
 const cut=foot>=2&&row===1?217:seam
 const hip=foot>=2&&row===1?(foot===2?71:70):hips[row]![foot]!
 const lower=pivot+hip-hips[row]![arm]!
 const scale=217/[291,291,286,292][row]!
 const height=217+(foot%2)*2
 // Match trouser widths at the cut. Shorten only the third step below the hip.
 if(row>=2&&foot>=2){
  const both='hem'+row+foot
  const origin=pivot+(foot===2?(row===2?2:8):0)
  return {waist:1,arm:both,leg:both,pivot:origin,lower:origin,scale,height,seam,cut:seam}
 }
 const waist=foot!==3?1:[.94,.92,.96,.98][row]!
 return {waist,arm:'team'+row+arm,leg:'team'+row+foot,pivot,lower,scale,height,seam,cut}
}
