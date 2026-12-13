import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clothRows } from '../core/form-tools.js';
import { finishSurface, paintGeometry } from './surfaces.js';

function grid(o,factor=1) {
  const nx=o.sim.resolution*factor,ny=clothRows(o)*factor,w=o.shape,h=o.sim.height;
  const g=new THREE.PlaneGeometry(w,h,nx,ny);
  const {position,uv}=g.attributes;
  // Integrate the tangent angle. A pleat consumes real fabric length; the
  // material coordinates and rest edges don't inflate with the fold height.
  const cycles=Math.max(1,Math.min(6,Math.floor(nx/5)));
  const dx=w/nx,strip=[[0,0]];
  for(let i=1;i<=nx;i++){
    const phase=(i-.5)/nx*cycles*2*Math.PI;
    const a=2.45*o.sim.pleat*(Math.sin(phase)+.13*Math.sin(phase*2+.8));
    strip.push([strip.at(-1)[0]+dx*Math.cos(a),strip.at(-1)[1]+dx*Math.sin(a)]);
  }
  const cx=strip.at(-1)[0]/2,cz=strip.reduce((s,p)=>s+p[1],0)/(nx+1);
  for(let v=0;v<=ny;v++)for(let u=0;u<=nx;u++){
    const i=v*(nx+1)+u;
    position.setXYZ(i,strip[u][0]-cx,-v/ny*h,strip[u][1]-cz);
    uv.setXY(i,u/nx,1-v/ny);
  }
  g.computeVertexNormals();
  return g;
}
function shell(o) {
  const source=new THREE.IcosahedronGeometry(o.shape,7);
  source.deleteAttribute('uv');source.deleteAttribute('normal');
  const g=mergeVertices(source,.000005);
  source.dispose();
  g.translate(0,o.shape,0);g.computeVertexNormals();
  return g;
}
export function flexGeometry(o){return o.type==='cloth'?grid(o):shell(o);}

// Interpolating subdivision is a display/export step, not extra masses.
// Sample the same UV lattice in each direction. Separated faces deliberately
// bypass the reconstruction: it must never bridge a torn seam.
function interpolator(o,factor){
  const nx=o.sim.resolution,ny=clothRows(o),sx=nx*factor+1,sy=ny*factor+1;
  const scratch=new Float64Array(sx*(ny+1)*3);
  function span(src,srcStart,srcStep,dst,dstStart,dstStep,count){
    for(let j=0;j<count;j++){
      const b=srcStart+srcStep*j,c=b+srcStep,a=j?b-srcStep:b,d=j+1<count?c+srcStep:c;
      for(let k=0;k<factor;k++){
        const t=k/factor,s=1-t;
        const target=dstStart+(factor*j+k)*dstStep;
        for(let v=0;v<3;v++) {
          const x=src[b+v],y=src[c+v];
          const m=j===0?y-x:.5*(y-src[a+v]),n=j+1===count?y-x:.5*(src[d+v]-x);
          dst[target+v]=s*s*(1+2*t)*x+t*t*(1+2*s)*y+s*t*(s*m-t*n);
        }
      }
    }
    for(let i=0;i<3;i++)dst[dstStart+count*factor*dstStep+i]=src[srcStart+count*srcStep+i];
  }
  return (world,out)=>{
    for(let y=0;y<=ny;y++)span(world,y*(nx+1)*3,3,scratch,y*sx*3,3,nx);
    for(let x=0;x<sx;x++)span(scratch,x*3,sx*3,out,x*3,sx*3,ny);
    const pad=o.sim.floor+o.sim.thickness;
    for(let i=1;i<sx*sy*3;i+=3)out[i]=Math.max(pad,out[i]);
  };
}

export function buildFlexible(o,root) {
  const factor=o.type==='cloth'&&!o.sim.tear?o.sim.subdivision:1;
  const g=paintGeometry(factor>1?grid(o,factor):flexGeometry(o),o.color);
  const refine=factor>1?interpolator(o,factor):null;
  const mesh=new THREE.Mesh(g,new THREE.MeshStandardMaterial({vertexColors:true,roughness:.69}));
  mesh.name=o.name;mesh.receiveShadow=mesh.castShadow=true;
  finishSurface(mesh,o);root.add(mesh);
  const position=g.attributes.position;
  position.setUsage(THREE.DynamicDrawUsage);
  const inverse=new THREE.Matrix4();
  let faces=null;
  return {mesh,draw(world,indices){
    mesh.updateWorldMatrix(true,false);
    inverse.copy(mesh.matrixWorld).invert();
    if(refine)refine(world,position.array);
    else position.array.set(world);
    position.applyMatrix4(inverse);
    position.needsUpdate=true;
    if(!refine&&indices!==faces) {
      // The index buffer is also what the GLB exporter sees; avoid stale
      // drawRange triangles on both sides of a tear or after seeking back.
      g.setIndex(new THREE.BufferAttribute(indices,1));faces=indices;
    }
    g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();
  }};
}

export function anchorMask(o) {
  if(o.type!=='cloth')return new Uint8Array(642);
  const nx=o.sim.resolution,ny=clothRows(o),n=(nx+1)*(ny+1),mask=new Uint8Array(n);
  const {pin,pins}=o.sim;
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
    const side=i===0||i===nx;
    const pinned=pin==='top'&&j===0||pin==='corners'&&side&&!j||pin==='all'&&side&&(j===0||j===ny)||
      pin==='left'&&!i||pin==='sides'&&side||pin==='center'&&!j&&i===Math.round(nx/2);
    if(pinned)mask[j*(nx+1)+i]=1;
  }
  if(pin==='custom')for(const [u,v] of pins)mask[Math.round(v*ny)*(nx+1)+Math.round(u*nx)]=1;
  return mask;
}
