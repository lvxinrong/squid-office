import {Texture} from 'pixi.js'

// Smooth falloff in the sprite's local coordinates. Build once, reuse at all scales.
export function bloomTexture(){
 const c=document.createElement('canvas')
 c.width=c.height=192
 const ctx=c.getContext('2d')!,g=ctx.createRadialGradient(96,96,0,96,96,96)
 g.addColorStop(0,'white')
 g.addColorStop(.26,'rgba(255,255,255,.88)')
 g.addColorStop(.64,'rgba(255,255,255,.33)')
 g.addColorStop(1,'rgba(255,255,255,0)')
 ctx.fillStyle=g;ctx.fillRect(0,0,c.width,c.height)
 return Texture.from(c,true)
}
