import { EMISSION_TICKS } from '../core/grain-history.js';

// Project the emitter as it was at birth, not the changing bounding box
// of the entire gesture. Opening a second gap cannot thin out or reseed
// particles already travelling from the first.
export function projectedBounds(matrix,axis,site,radius,depth){
  const m=matrix.elements;
  // Support of an ellipsoid with radii (r,r,r*depth) in the view basis.
  const extent=(i,jitter=0)=>{
    const x=m[i]-jitter*m[3],y=m[i+4]-jitter*m[7],z=m[i+8]-jitter*m[11];
    const n=axis.x*x+axis.y*y+axis.z*z;
    return radius*Math.sqrt(Math.max(0,x*x+y*y+z*z+(depth*depth-1)*n*n));
  };
  const at=i=>m[i]*site.x+m[i+4]*site.y+m[i+8]*site.z+m[i+12];
  const w=at(3),reach=extent(3);
  if(w+reach<=0)return null;
  if(w-reach<1e-5)return [0,0,1,1];
  const x=at(0)/w,y=at(1)/w;
  const u=extent(0,x)/(w-reach),v=extent(1,y)/(w-reach);
  if(x+u< -1||y+v< -1||x-u>1||y-v>1)return null;
  return [Math.max(0,(1+x-u)*.5),Math.max(0,(1+y-v)*.5),Math.min(1,(1+x+u)*.5),Math.min(1,(1+y+v)*.5)];
}

// Two history rows followed by (originUV, extentUV). This small texture
// is independent of the number of grains; depth never leaves the GPU.
export function projectEmissions(data,lens,axis,radius,depth){
  const row=EMISSION_TICKS*4;
  const site={x:0,y:0,z:0,w:1};
  let bounds;
  for(let i=0;i<row;i+=4){
    const j=i+row*2;
    if(data[i+3]<=.016){
      data.fill(0,j,j+4);continue;
    }
    if(!bounds||site.x!==data[i]||site.y!==data[i+1]||site.z!==data[i+2]){
      site.x=data[i];site.y=data[i+1];site.z=data[i+2];
      bounds=projectedBounds(lens,axis,site,radius,depth);
    }
    if(!bounds){data.fill(0,j,j+4);continue;}
    data[j]=bounds[0];data[j+1]=bounds[1];
    data[j+2]=bounds[2]-bounds[0];data[j+3]=bounds[3]-bounds[1];
  }
}
