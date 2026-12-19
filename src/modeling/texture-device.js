import {textureLimits} from '../core/texture-budget.js';

let measured;
export function noteDevice(renderer){
  measured=renderer.capabilities.maxTextureSize;
}
export function textureSide(){
  if(!measured&&typeof document!=='undefined'){
    // A file can be opened before the studio first mounts its viewport.
    const canvas=document.createElement('canvas');
    const gl=canvas.getContext('webgl2',{powerPreference:'high-performance'});
    if(gl){
      measured=gl.getParameter(gl.MAX_TEXTURE_SIZE);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }
  return measured||8192;
}
export async function textureBudget(){
  const ram=globalThis.navigator?.deviceMemory;
  const desktop=await globalThis.window?.electronAPI?.textureMemory?.().catch(()=>null);
  return textureLimits({systemBytes:ram*1024**3,...desktop,maxSide:textureSide()});
}
