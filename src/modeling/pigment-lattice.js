import * as THREE from 'three';

// One shared, uncoloured scalar lattice, not a material atlas. Lookups are
// in object metres and all procedural masks, pigment, patina, normals and
// roughness are still evaluated at the surface. Sharing the corners avoids
// inlining hundreds of hash expressions into each lit program.
let lattice;
export function pigmentLattice(){
  if(lattice)return lattice;
  const size=512,bytes=new Uint8Array(size*size*4);
  let state=0x77b7c9e1;
  for(let i=0;i<bytes.length;i+=4){
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    bytes[i]=state>>>24;
  }
  const corner=(i,j)=>bytes[4*((i&63)+size*(j&63))];
  function field(x,y){
    const i=Math.floor(x),j=Math.floor(y),dx=x-i,dy=y-j;
    const s=dx*dx*(3-2*dx),t=dy*dy*(3-2*dy);
    return (corner(i,j)*(1-s)+corner(i+1,j)*s)*(1-t)+(corner(i,j+1)*(1-s)+corner(i+1,j+1)*s)*t;
  }
  // Each integer rotation/scale maps the same 64-cell square to itself.
  // Border texels wrap continuously, even on the high octaves.
  const f=Math.fround,fract=x=>x-Math.floor(x),bias=f(33.33);
  // Match the cloud-placement lattice at the world origin. The cloud
  // lookup is shared by water, plant, rock and volume programs.
  function weather(x,y){
    const r=fract(f(x*f(.1031))),g=fract(f(y*f(.103))),b=fract(f(x*f(.0973)));
    const n=f(f(f(r*f(g+bias))+f(g*f(b+bias)))+f(b*f(r+bias)));
    return fract(f(f(f(r+n)+f(g+n))*f(b+n)));
  }
  const weights=[.48,.27,.155,.095];
  for(let j=0,k=1;j<size;j++)for(let i=0;i<size;i++,k+=4){
    let x=i/8,y=j/8,sum=0;
    for(const gain of weights){
      sum+=gain*field(x,y);
      const old=x;
      x=2*x-y+9.4;y=old+2*y+3.6;
    }
    bytes[k]=Math.round(sum);
    bytes[k+1]=Math.round(255*weather(i<256?i:i-512,j<256?j:j-512));bytes[k+2]=255;
  }
  lattice=new THREE.DataTexture(bytes,size,size,THREE.RGBAFormat);
  lattice.name='Scalar pigment lattice';
  lattice.minFilter=lattice.magFilter=THREE.LinearFilter;
  lattice.wrapS=lattice.wrapT=THREE.RepeatWrapping;
  lattice.generateMipmaps=false;
  lattice.needsUpdate=true;
  return lattice;
}
export const latticeUniform=`
#ifndef STUDIO_LATTICE
#define STUDIO_LATTICE
  uniform highp sampler2D uMineral;
#endif
`;
export const pigmentGLSL=latticeUniform+`
  float grainFbm(vec2 p){return textureLod(uMineral,p/64.+(.5/512.),0.).g;}
  float scalarNoise(vec2 p){
    vec2 f=fract(p);
    return textureLod(uMineral,(floor(p)+f*f*(3.-2.*f)+.5)/512.,0.).r;
  }
`;
