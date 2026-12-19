import loadBullet from 'virtual:studio-bullet';
import wasm from 'three/examples/jsm/libs/ammo.wasm.wasm?url';
import { advanceDynamics } from './secondary-priority.js';
import { dynamicsSteps,dynamicsPlan } from './mmd-dynamics.js';
import { recall,remember,motionStorage } from './motion-vault.js';

let interval=0,until=0;
self.onmessage=async({data})=>{
  if(data.kind==='lead'){
    interval=data.interval;
    until=performance.now()+380;
    return;
  }
  const {model,clip,height,rate,frames,persist=true}=data;
  try{
    const indices=dynamicsPlan(model).indices;
    if(!indices.length){self.postMessage({done:true});return;}
    const policy=clip.hash?await motionStorage():null;
    const key=policy?.enabled&&clip.hash&&['pmx6-attachment-filter',clip.hash,height,rate,frames,indices.length].join(':');
    const length=indices.length*7*frames;
    const cached=await recall(key,length*Float32Array.BYTES_PER_ELEMENT);
    self.postMessage({indices});
    if(cached){
      self.postMessage({start:0,count:frames,slice:cached,reused:true},[cached.buffer]);
      self.postMessage({done:true});return;
    }
    const response=await fetch(wasm);
    if(!response.ok)throw Error('本地物理组件未载入。');
    globalThis.Ammo=await loadBullet.call(globalThis,{wasmBinary:await response.arrayBuffer()});
    const output=key&&persist&&length*4<=policy.limit?new Float32Array(length):null;
    const solver=dynamicsSteps(model,clip,{height,rate,frames},packet=>{
      output?.set(packet.slice,packet.start*indices.length*7);
      self.postMessage(packet,[packet.slice.buffer]);
    });
    await advanceDynamics(solver,now=>now<until?interval:0);
    if(output)await remember(key,output,policy.epoch);
    self.postMessage({done:true});
  }catch(e){self.postMessage({error:e.message||'角色物理计算失败。'});}
};
