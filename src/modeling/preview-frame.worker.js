import {frameLane} from '../core/frame-packet.js';

const processFrame=frameLane();
self.onmessage=({data})=>{
  try{
    const out=processFrame(data);
    self.postMessage(out,[out.frame,out.packet,out.anchor].filter(Boolean));
  }catch(e){self.postMessage({id:data.id,error:e.message});}
};
