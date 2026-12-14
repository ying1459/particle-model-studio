// A short recording of the emitter, not of all the particles. Each grain
// reads its own *birth* sample. Dragging the brush afterwards cannot drag a
// cloud that is already in the air. The same clock drives render and replay.
export const EMISSION_HZ=60;
export const MAX_FLIGHT=5;
export const EMISSION_TICKS=EMISSION_HZ*MAX_FLIGHT+4;
const secondRow=4*EMISSION_TICKS;
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);

export function createGrainHistory(){
  const data=new Float32Array(secondRow*2);
  const previous=new Float32Array(8),sample=new Float32Array(8);
  let newest=-Infinity,last=-Infinity,until=-Infinity,at=0;
  function clear(){
    data.fill(0);previous.fill(0);
    newest=last=until=-Infinity;at=0;
  }
  function push(time,dt,source,wake,options){
    const now=time*EMISSION_HZ,stop=Math.floor(now+1e-6);
    const start=now-dt*EMISSION_HZ;
    const joined=source&&previous[3]>0&&distance(source.p,previous)<options.radius*.92;
    if(source){
      for(let i=0;i<3;i++){
        sample[i]=source.p[i];
        sample[4+i]=wake[i].x;
      }
      sample[3]=Math.min(1,source.x);
      sample[7]=Math.min(1,source.front.x);
    }else sample.fill(0);
    // Never draw a segment between isolated taps, or fill an empty interval.
    // Input frequencies above and below 60 Hz use the same uniform grid.
    for(let tick=Math.max(Math.floor(start+1e-6)+1,stop-EMISSION_TICKS+1);tick<=stop;tick++){
      const i=tick%EMISSION_TICKS*4;
      const f=joined?Math.max(0,Math.min(1,(tick-start)/Math.max(1e-8,now-start))):1;
      for(let j=0;j<8;j++){
        const slot=i+(j&3)+(j<4?0:secondRow);
        data[slot]=previous[j]+(sample[j]-previous[j])*f;
      }
      if(data[i+3]>.016)last=tick;
    }
    previous.set(sample);newest=stop;at=now%EMISSION_TICKS;
    until=last+options.lifetime*EMISSION_HZ+1;
  }
  return {data,push,clear,
    get tick(){return at;},get active(){return newest<=until&&Number.isFinite(last);}};
}
