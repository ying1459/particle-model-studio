import * as THREE from 'three';
import { occurrences,faceMaterial } from './mesh-contact.js';

// Deterministic area-stratified barycentric sites. Positions are in the
// owning part's coordinates, never screen space. Keep the authored solid
// and this immutable home buffer separate from transient simulation state.
const pixelCache=new WeakMap();
function pixels(map){
  if(pixelCache.has(map))return pixelCache.get(map);
  const img=map.image;
  let result=null;
  try {
    if(img?.width>0&&img?.height>0){
      if(img.data instanceof Uint8Array&&img.data.length===img.width*img.height*4)result=img;
      else if(typeof document!=='undefined'){
        const c=document.createElement('canvas');
        const ratio=Math.min(1,1024/Math.max(img.width,img.height));
        c.width=Math.max(1,Math.round(img.width*ratio));c.height=Math.max(1,Math.round(img.height*ratio));
        const ctx=c.getContext('2d',{willReadFrequently:true});
        ctx.drawImage(img,0,0,c.width,c.height);
        result=ctx.getImageData(0,0,c.width,c.height);
      }
    }
  }catch{/* Unsupported texture source: keep the vertex tint. */}
  pixelCache.set(map,result);
  return result;
}
const A=new THREE.Vector3(),B=A.clone(),C=A.clone();
function triangle(entry,offset){
  const {p,index,transform}=entry;
  const a=index?index.getX(offset):offset,b=index?index.getX(offset+1):offset+1,c=index?index.getX(offset+2):offset+2;
  A.fromBufferAttribute(p,a).applyMatrix4(transform);
  B.fromBufferAttribute(p,b).applyMatrix4(transform);
  C.fromBufferAttribute(p,c).applyMatrix4(transform);
  entry.a=a;entry.b=b;entry.c=c;
}
const attr=(v,k,e,x,y,z)=>v.getComponent(e.a,k)*x+v.getComponent(e.b,k)*y+v.getComponent(e.c,k)*z;
// The take's footprint is known in advance. Spend the same sample budget
// near the recorded gesture, not on the unseen rear of a large building.
// For a fixed transport basis the support of an oriented ellipsoid projected
// on axis j is r * sqrt(1 + (depth² - 1) * axis[j]²).
export function takeBounds({track,radius,depth},axis){
  const b=new THREE.Box3(),p=new THREE.Vector3();
  for(const k of track)if(k.point)b.expandByPoint(p.fromArray(k.point));
  if(b.isEmpty())return null;
  const support=x=>1.002*radius*Math.sqrt(Math.max(.0001,1+(depth*depth-1)*x*x));
  return b.expandByVector(p.set(support(axis.x),support(axis.y),support(axis.z)));
}
function outside({min,max}){
  return Math.max(A.x,B.x,C.x)<min.x||Math.min(A.x,B.x,C.x)>max.x||
    Math.max(A.y,B.y,C.y)<min.y||Math.min(A.y,B.y,C.y)>max.y||
    Math.max(A.z,B.z,C.z)<min.z||Math.min(A.z,B.z,C.z)>max.z;
}
export function surfaceSeeds(root,count,seed,bounds=null){
  const home=new Float32Array(count*3),normals=new Int16Array(count*3);
  const colors=new Uint8Array(count*4),seeds=new Float32Array(count);
  const matrix=root.matrixWorld.clone().invert();
  const entries=[];
  let area=0,nfaces=0;
  occurrences(root,(mesh,toWorld,instance)=>{
    const g=mesh.geometry,p=g.attributes.position,index=g.index;
    const start=g.drawRange.start;
    const n=Math.floor((Math.min(index?.count??p.count,start+g.drawRange.count)-start)/3);
    if(n<=0)return;
    nfaces+=n;
    if(nfaces>5000000)throw Error('感应部件展开后超过 500 万三角面，请减少重复数量。');
    const transform=new THREE.Matrix4().multiplyMatrices(matrix,toWorld);
    const cdf=new Float64Array(n);
    const entry={p,mesh,index,start,cdf,transform,normal:new THREE.Matrix3().getNormalMatrix(transform),tint:new THREE.Color()};
    if(mesh.isInstancedMesh&&mesh.instanceColor)mesh.getColorAt(instance,entry.tint);
    for(let i=0;i<n;i++){
      triangle(entry,start+3*i);
      const value=bounds&&outside(bounds)?0:B.sub(A).cross(C.sub(A)).length()*.5;
      if(Number.isFinite(value))area+=value;
      cdf[i]=area;
    }
    entries.push(entry);
  });
  if(!(area>0)&&bounds)return null;
  if(!(area>0))throw Error('该部件缺少可采样的刚性三角面。请先导出静态姿态。');
  let s=seed>>>0;
  const random=()=>{s=(Math.imul(1664525,s)+1013904223)>>>0;return s/4294967296;};
  const normal=new THREE.Vector3(),point=normal.clone();
  const base=new THREE.Color(),ink=new THREE.Color(),uv=new THREE.Vector2();
  let j=0,t=0;
  for(let i=0;i<count;i++){
    const site=area*(i+random())/count;
    while(j+1<entries.length&&site>=entries[j].cdf.at(-1)){j++;t=0;}
    const entry=entries[j];
    while(t<entry.cdf.length-1&&site>=entry.cdf[t])t++;
    const k=entry.start+t*3;
    triangle(entry,k);
    const rootU=Math.sqrt(random()),x=1-rootU,y=rootU*(1-random()),z=1-x-y;
    point.copy(A).multiplyScalar(x).addScaledVector(B,y).addScaledVector(C,z).toArray(home,3*i);
    const at=entry.mesh.geometry.attributes,n=at.normal,color=at.color;
    if(n)normal.set(attr(n,0,entry,x,y,z),attr(n,1,entry,x,y,z),attr(n,2,entry,x,y,z)).applyNormalMatrix(entry.normal);
    else normal.subVectors(B,A).cross(C.sub(A)).normalize();
    normal.multiplyScalar(32767).toArray(normals,i*3);
    const mat=faceMaterial(entry.mesh,k);
    base.copy(entry.tint);
    if(mat?.color)base.multiply(mat.color);
    if(color)base.multiply(ink.setRGB(attr(color,0,entry,x,y,z),attr(color,1,entry,x,y,z),attr(color,2,entry,x,y,z)));
    let alpha=mat?.visible===false?0:(mat?.opacity??1);
    if(color?.itemSize===4)alpha*=attr(color,3,entry,x,y,z);
    const tex=mat?.map;
    if(tex&&at.uv){
      const img=pixels(tex);
      if(img){
        const vt=at[tex.channel?'uv'+tex.channel:'uv']||at.uv;
        uv.set(attr(vt,0,entry,x,y,z),attr(vt,1,entry,x,y,z));
        tex.transformUv(uv);
        const ix=Math.max(0,Math.min(img.width-1,Math.floor(uv.x*img.width)));
        const iy=Math.max(0,Math.min(img.height-1,Math.floor(uv.y*img.height)));
        const d=img.data,m=4*(iy*img.width+ix);
        ink.setRGB(d[m]/255,d[m+1]/255,d[m+2]/255,tex.colorSpace===THREE.SRGBColorSpace?THREE.SRGBColorSpace:THREE.LinearSRGBColorSpace);
        base.multiply(ink);alpha*=d[m+3]/255;
      }
    }
    colors[i*4]=Math.round(Math.max(0,Math.min(1,base.r))*255);
    colors[i*4+1]=Math.round(Math.max(0,Math.min(1,base.g))*255);
    colors[i*4+2]=Math.round(Math.max(0,Math.min(1,base.b))*255);
    colors[i*4+3]=alpha<(mat?.alphaTest||0)?0:Math.round(Math.max(0,Math.min(1,alpha))*255);
    seeds[i]=random();
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(home,3));
  g.setAttribute('aNormal',new THREE.BufferAttribute(normals,3,true));
  g.setAttribute('aTint',new THREE.BufferAttribute(colors,4,true));
  g.setAttribute('aSeed',new THREE.BufferAttribute(seeds,1));
  return {geometry:g,area,faces:nfaces};
}

export function streamGeometry(grains,segments=23){
  const attrs=grains.attributes;
  const n=attrs.position.count;
  const count=Math.min(5800,Math.max(64,Math.ceil(n*.014)));
  const geometry=new THREE.InstancedBufferGeometry();
  const vertices=new Float32Array(segments*6);
  for(let i=0;i<segments;i++){
    vertices[6*i]=i/segments;
    vertices[6*i+3]=(i+1)/segments;
  }
  geometry.setAttribute('position',new THREE.BufferAttribute(vertices,3));
  for(const [name,source] of Object.entries(attrs)){
    const size=source.itemSize,copy=new source.array.constructor(count*size);
    for(let i=0;i<count;i++){
      const offset=Math.floor((i+.5)*n/count)*size;
      for(let k=0;k<size;k++)copy[size*i+k]=source.array[offset+k];
    }
    geometry.setAttribute(name==='position'?'aHome':name,new THREE.InstancedBufferAttribute(copy,size,source.normalized));
  }
  geometry.instanceCount=count;
  return geometry;
}
