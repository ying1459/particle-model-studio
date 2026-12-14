import * as THREE from 'three';
import { CONTACTS } from '../core/surface-response.js';

// Sparse Lagrangian trails. A ribbon starts at a real barycentric site of the
// particle buffer (including its seed and RGBA); the moving grain evaluates
// the same trajectory. No emitter plane or fixed set of brush splines.
// Only expand nearby roots into strips. Drawing 80 segments for every sample
// in a million-point model would cost 160 million triangles per view.
const CAPACITY=2688,STEPS=96;
export function createStrands(samples){
  const {position,aSeed,aTint}=samples.geometry.attributes;
  const total=position.count,capacity=Math.min(total,CAPACITY);
  const geometry=new THREE.InstancedBufferGeometry();
  const strip=[],index=[];
  for(let i=0;i<=STEPS;i++){
    strip.push(i/STEPS,-1,0,i/STEPS,1,0);
    const k=2*i;
    if(i)index.push(k-2,k-1,k,k,k-1,k+1);
  }
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(strip,3));
  geometry.setIndex(index);
  const roots=new THREE.InstancedBufferAttribute(new Float32Array(capacity*4),4);
  const tints=new THREE.InstancedBufferAttribute(new Uint8Array(capacity*4),4,true);
  for(const [name,attr] of [['aRoot',roots],['aTint',tints]]){
    attr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name,attr);
  }
  geometry.instanceCount=0;
  // Use a fixed permutation instead of picking a new random subset each frame.
  // Prefixes stay spatially distributed when an effect reaches its budget.
  let stride=Math.round(total*.61803398875);
  const gcd=(a,b)=>b?gcd(b,a%b):a;
  while(gcd(total,stride)>1)stride++;
  const coverage=new Float64Array(CONTACTS);
  let gain=1,mass=0;
  function gather(sites,n,axis,radius,depth){
    coverage.fill(0);
    const scans=Math.min(total,65536,Math.max(480,Math.ceil(48*samples.area/(radius*radius))));
    const limit=radius*radius,along=1/(depth*depth)-1;
    const bound=limit*Math.max(1,depth*depth);
    const p=position.array,rgba=aTint.array;
    let used=0;
    // Grow a second prefix only for low-area subjects. Each new trajectory
    // fades in over a band of occupancy, so crossing a rail cannot flash.
    let length=scans,extra=0;
    for(let i=0,at=0;i<length;i++,at=(at+stride)%total){
      if(i===scans-1&&used>0&&used<570){
        extra=THREE.MathUtils.smoothstep(570-used,0,390);
        length=Math.min(total,scans*3,92160);
      }
      const px=p[3*at],py=p[3*at+1],pz=p[3*at+2];
      if(!rgba[4*at+3])continue;
      let near=false;
      for(let j=0;j<n;j++){
        const s=sites[j],x=px-s.x,y=py-s.y,z=pz-s.z;
        const d=x*x+y*y+z*z;
        if(d>bound)continue;
        const axial=axis.x*x+axis.y*y+axis.z*z;
        const dist=d+axial*axial*along;
        if(dist>=limit)continue;
        // Estimate emitting area at each contact, not the sum of the whole
        // wake. A thin handrail should read as clearly as a dense façade.
        const weight=1.-dist/limit;
        if(i<scans)coverage[j]+=weight*weight*rgba[4*at+3]/255;
        if(near||used>=capacity||weight*s.w<.005)continue;
        near=true;
        roots.setXYZW(used,px,py,pz,aSeed.array[at]);
        for(let c=0;c<4;c++)tints.array[4*used+c]=rgba[4*at+c];
        if(i>=scans)tints.array[4*used+3]=Math.round(rgba[4*at+3]*extra*.84);
        used++;
      }
    }
    let sum=0,weights=0;
    for(let i=0;i<n;i++){
      const w=sites[i].w**4;
      sum+=w*coverage[i];weights+=w;
    }
    mass=sum/Math.max(1e-14,weights);
    gain=THREE.MathUtils.clamp(Math.pow(412/(74+mass),.61),.64,2.45);
    if(used)for(const attr of [roots,tints]){
      attr.clearUpdateRanges();
      attr.addUpdateRange(0,used*4);
      attr.needsUpdate=true;
    }
    geometry.instanceCount=used;
    return used;
  }
  return {geometry,gather,get gain(){return gain;},get mass(){return mass;}};
}
