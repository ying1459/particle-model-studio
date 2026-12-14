import * as THREE from 'three';

// Split at hard edges, never simply round every shared vertex. A smooth group
// is an edge-connected fan of corners, not all faces touching the same point.
// Leave the input (which can be shared by several GLB instances) untouched.
const next=i=>i%3===2?i-2:i+1;
export function weightedGeometry(source,angle=50,weight=.8){
  const p=source.attributes.position;
  const size=source.index?.count??p.count;
  if(size%3||size>9000000||p.count>4000000)throw Error('法线修改器需要预算内的三角网格。');
  const index=source.index?.array??Uint32Array.from({length:size},(_,i)=>i);
  // A triangle soup has no shared index. Infer neighbours at exactly matching
  // positions while retaining the original corners and their UV/colour seams.
  const shared=source.index?index:new Uint32Array(size);
  if(!source.index){
    const same=new Map();
    for(let i=0;i<size;i++){
      const key=p.getX(i)+','+p.getY(i)+','+p.getZ(i);
      if(!same.has(key))same.set(key,i);
      shared[i]=same.get(key);
    }
  }
  const normals=new Float32Array(size);
  const weights=new Float32Array(size/3);
  const parent=new Uint32Array(size);
  const heads=new Int32Array(p.count).fill(-1),chain=new Int32Array(size);
  const curvature=new Float32Array(p.count);
  const a=new THREE.Vector3(),b=a.clone(),c=a.clone();
  const threshold=Math.cos(angle*Math.PI/180);
  function find(i){
    while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}
    return i;
  }
  function join(i,j){
    i=find(i);j=find(j);
    if(i!==j)parent[Math.max(i,j)]=Math.min(i,j);
  }
  for(let i=0;i<size;i+=3){
    a.fromBufferAttribute(p,index[i]);b.fromBufferAttribute(p,index[i+1]);c.fromBufferAttribute(p,index[i+2]);
    b.sub(a).cross(c.sub(a));
    const area=b.length();
    if(!Number.isFinite(area))throw Error('网格含无效坐标或面索引。');
    if(area>1e-16){
      weights[i/3]=Math.pow(area,weight);
      b.multiplyScalar(1/area).toArray(normals,i);
    }
    // Initialise all corners before any edge can join its next endpoint.
    parent[i]=i;parent[i+1]=i+1;parent[i+2]=i+2;
    for(let j=i;j<i+3;j++){
      const u=shared[j],v=shared[next(j)];
      if(u===v||area<=1e-16)continue;
      const low=Math.min(u,v);
      // Bound pathological non-manifold input. A normal welded edge has
      // exactly two incident faces; never bridge a long stack of them.
      let limit=96;
      for(let e=heads[low];e!==-1&&limit-->0;e=chain[e]){
        if(shared[e]!==v||shared[next(e)]!==u)continue;
        const k=e-e%3;
        const dot=b.x*normals[k]+b.y*normals[k+1]+b.z*normals[k+2];
        const crease=Math.sqrt(Math.max(0,(1-dot)*.5));
        curvature[u]=Math.max(curvature[u],crease);
        curvature[v]=Math.max(curvature[v],crease);
        if(angle>0&&dot>=threshold-1e-6){
          join(j,next(e));join(next(j),e);
        }
        break;
      }
      chain[j]=heads[low];heads[low]=j;
    }
  }
  const output=new THREE.BufferGeometry(),groups=new Int32Array(size).fill(-1);
  const sourceVertex=new Uint32Array(size),outIndex=new Uint32Array(size),sums=new Float32Array(size*3);
  let count=0;
  for(let i=0;i<size;i++){
    const root=find(i),offset=3*root,j=i-i%3,w=weights[j/3];
    sums[offset]+=normals[j]*w;sums[offset+1]+=normals[j+1]*w;sums[offset+2]+=normals[j+2]*w;
    const slot=source.index?root:i;
    if(groups[slot]<0){
      groups[slot]=count;
      sourceVertex[count++]=index[i];
    }
    outIndex[i]=groups[slot];
  }
  const normal=new Float32Array(count*3),bend=new Float32Array(count);
  for(let i=0;i<size;i++){
    const id=outIndex[i];
    if(source.index&&i!==parent[i])continue;
    a.fromArray(sums,3*find(i));
    if(a.lengthSq()<1e-23)a.fromArray(normals,i-i%3);
    if(a.lengthSq()<1e-23)a.set(0,1,0);
    a.normalize().toArray(normal,id*3);
    bend[id]=curvature[shared[i]];
  }
  for(const [name,attribute] of Object.entries(source.attributes)){
    if(['normal','tangent'].includes(name))continue;
    const components=attribute.itemSize;
    const copy=new Float32Array(count*components);
    for(let i=0;i<count;i++)
      for(let d=0;d<components;d++)copy[i*components+d]=attribute.getComponent(sourceVertex[i],d);
    output.setAttribute(name,new THREE.BufferAttribute(copy,components));
  }
  output.setAttribute('normal',new THREE.BufferAttribute(normal,3));
  output.setIndex(new THREE.BufferAttribute(count<65535?new Uint16Array(outIndex):outIndex,1));
  source.groups.forEach(({start,count,materialIndex})=>output.addGroup(start,count,materialIndex));
  output.setDrawRange(source.drawRange.start,source.drawRange.count);
  output.computeBoundingBox();output.computeBoundingSphere();
  return {geometry:output,sourceVertex:sourceVertex.subarray(0,count),bend};
}
