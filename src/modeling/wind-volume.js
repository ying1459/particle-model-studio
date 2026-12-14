import * as THREE from 'three';

// One tileable curl volume for the air and its tracers. Sampled smoothly
// in 3D, with no frame-dependent random values or camera-sized noise maps.
// RGB = curl of a periodic vector potential, A = independent scalar.
const period=8, side=64; // Powers of two: periodic neighbours wrap by mask.
export function windData(){
  const cells=period**3;
  const potential=new Float32Array(4*cells);
  let s=3791;
  for(let i=0;i<potential.length;i++){
    s=(Math.imul(1664525,s)+1013904223)>>>0;
    potential[i]=s/4294967296;
  }
  const grid=new Float32Array(side**3*4);
  const index=n=>(x,y,z)=>4*((x&(n-1))+n*((y&(n-1))+n*(z&(n-1))));
  const g=index(period),v=index(side);
  const blend=t=>t*t*(3-2*t);
  const lerp=(a,b,t)=>a+t*(b-a);
  const scale=side/period;
  for(let z=0;z<side;z++)for(let y=0;y<side;y++)for(let x=0;x<side;x++){
    const i=Math.floor(x/scale),j=Math.floor(y/scale),k=Math.floor(z/scale);
    const a=blend(x/scale-i),b=blend(y/scale-j),c=blend(z/scale-k);
    for(let channel=0;channel<4;channel++){
      const layer=h=>lerp(lerp(potential[g(i,j,h)+channel],potential[g(i+1,j,h)+channel],a),
        lerp(potential[g(i,j+1,h)+channel],potential[g(i+1,j+1,h)+channel],a),b);
      grid[v(x,y,z)+channel]=lerp(layer(k),layer(k+1),c);
    }
  }
  // Take central differences on the torus, then quantize. Before
  // quantization the discrete divergence vanishes by construction.
  const data=new Uint8Array(grid.length);
  const encode=t=>Math.round(255*THREE.MathUtils.clamp(t,0,1));
  const speed=d=>encode(.5+d*scale*.125);
  for(let z=0;z<side;z++)for(let y=0;y<side;y++)for(let x=0;x<side;x++){
    const u=v(x,y,z);
    const left=v(x-1,y,z),right=v(x+1,y,z),down=v(x,y-1,z),up=v(x,y+1,z);
    const back=v(x,y,z-1),front=v(x,y,z+1);
    data[u]=speed(grid[up+2]-grid[down+2]-grid[front+1]+grid[back+1]);
    data[u+1]=speed(grid[front]-grid[back]-grid[right+2]+grid[left+2]);
    data[u+2]=speed(grid[right+1]-grid[left+1]-grid[up]+grid[down]);
    data[u+3]=encode(grid[u+3]);
  }
  return {side,data};
}

export function windVolume(){
  const {side,data}=windData();
  const t=new THREE.Data3DTexture(data,side,side,side);
  t.minFilter=t.magFilter=THREE.LinearFilter;
  t.wrapS=t.wrapT=t.wrapR=THREE.RepeatWrapping;
  t.needsUpdate=true;
  return t;
}

export const sampleWind=`
uniform highp sampler3D uWind;
vec4 windAt(vec3 p){
  vec4 value=textureLod(uWind,p/${period.toFixed(1)}+.5/${side.toFixed(1)},0.);
  return vec4((value.xyz-.5)*4.,value.w-.5);
}
`;
