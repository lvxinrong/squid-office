import {registerHooks} from 'node:module'
registerHooks({resolve(id,ctx,next){
 if(ctx.parentURL?.includes('/src/renderer/src/')&&id.startsWith('.')&&!/\.\w+$/.test(id))return next(id+'.ts',ctx)
 return next(id,ctx)
}})
