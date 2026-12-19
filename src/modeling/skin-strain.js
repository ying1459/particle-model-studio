import {correctionBounds} from './skin-support.js';
import {spans,updateDisplacements} from './deform-upload.js';
import {strainKernel} from './strain-kernel.js';
import {Vector3,Mesh,Matrix4,BufferGeometry,BufferAttribute,StreamDrawUsage,MeshDepthMaterial,MeshDistanceMaterial,RGBADepthPacking} from 'three';

// A stretched bridge between two groups can turn a 1 cm edge into a
// 40 cm spike on another rig. Build an adjacency graph of the original
// triangles. Never change the indices, weights, drivers or clip. Only
// solve around stressed seams, in mesh space, independently for every
// sampled time. Do not join nearby disconnected pieces at a UV split.
export function strainTopology(mesh,height){
  const {geometry:g}=mesh,{position,skinWeight,skinIndex}=g.attributes;
  const count=position.count,faces=g.index?.count??count;
  if(!mesh.isSkinnedMesh||!skinWeight||!skinIndex||count<3||count>550000||faces>3000000)return;
  const base=new Float32Array(count*3),rest=new Float32Array(count*3),vertices=[],ids=new Uint32Array(count);
  const neighbors=[],buckets=new Map();
  const v=new Vector3(),sets=[[skinIndex,skinWeight]];
  for(let j=1;g.attributes['weights_'+j];j++)sets.push([g.attributes['joints_'+j],g.attributes['weights_'+j]]);
  const n=sets.length*4;
  const joints=new Uint16Array(count*n),weights=new Float32Array(count*n);
  for(let i=0;i<count;i++){
    Mesh.prototype.getVertexPosition.call(mesh,i,v);
    v.toArray(base,i*3);
    mesh.applyBoneTransform(i,v).toArray(rest,i*3);
    let j=i*n;
    for(const [bone,weight] of sets)for(let k=0;k<4;k++,j++){
      joints[j]=bone.getComponent(i,k);
      weights[j]=weight.getComponent(i,k);
    }
    // Only identical binding and position are welded, including additional
    // influences. The weld is for the correction field, not the source.
    const key=v.x+':'+v.y+':'+v.z+':'+joints[i*n];
    let a=buckets.get(key),same=a!==undefined;
    if(same)for(let k=0;k<n;k++){
      const t=vertices[a]*n+k,s=i*n+k;
      if(weights[s]!==weights[t]||joints[s]!==joints[t]){same=false;break;}
    }
    if(!same){a=vertices.length;vertices.push(i);neighbors.push([]);buckets.set(key,a);}
    ids[i]=a;
  }
  function risk(a,b){
    const u=vertices[a]*n,w=vertices[b]*n;
    let diff=0;
    for(let i=u;i<u+n;i++){
      if(!weights[i])continue;
      let j=w;while(j<w+n&&joints[i]!==joints[j])j++;
      diff+=Math.max(0,weights[i]-(j<w+n?weights[j]:0));
    }
    return diff;
  }
  const from=[],to=[],lengths=[],seams=[],seen=new Set();
  function edge(i,j){
    const a=Math.min(i,j),b=Math.max(i,j);
    const key=a*count+b;
    if(a===b||seen.has(key))return;
    seen.add(key);
    const u=vertices[a]*3,w=vertices[b]*3;
    const length=Math.hypot(rest[u]-rest[w],rest[u+1]-rest[w+1],rest[u+2]-rest[w+2]);
    if(length>height*.12)return;
    const t=from.length;
    neighbors[a].push(t);neighbors[b].push(t);
    from.push(a);to.push(b);lengths.push(length);
    if(risk(a,b)>.36)seams.push(t);
  }
  const at=i=>ids[g.index?g.index.getX(i):i];
  for(let i=0;i+2<faces;i+=3){
    const a=at(i),b=at(i+1),c=at(i+2);
    edge(a,b);edge(b,c);edge(c,a);
  }
  if(!seams.length)return;
  const offsets=new Uint32Array(vertices.length+1);
  for(let i=0;i<vertices.length;i++)offsets[i+1]=neighbors[i].length+offsets[i];
  const adjacent=new Uint32Array(offsets[vertices.length]);
  for(let i=0;i<vertices.length;i++)adjacent.set(neighbors[i],offsets[i]);
  return {seams:new Uint32Array(seams),vertices:new Uint32Array(vertices),from:new Uint32Array(from),
    to:new Uint32Array(to),lengths:new Float32Array(lengths),adjacent,offsets,base,ids,height};
}

// Lazily form each requested bone palette entry once per draw. This uses
// every weight set and the actual inverse bind matrices. No second skeleton.
export function paletteReader(mesh){
  const {skeleton,geometry}=mesh,{bones,boneInverses}=skeleton;
  const sets=[[geometry.attributes.skinIndex,geometry.attributes.skinWeight]];
  for(let i=1;geometry.attributes['weights_'+i];i++)
    sets.push([geometry.attributes['joints_'+i],geometry.attributes['weights_'+i]]);
  const seen=new Uint32Array(bones.length),matrices=bones.map(()=>new Matrix4());
  let stamp=0;
  function read(i,v){
    v.applyMatrix4(mesh.bindMatrix);
    const {x,y,z}=v;
    let u=0,w=0,r=0;
    for(let n=0;n<sets.length;n++)for(let k=0;k<4;k++){
      const f=sets[n][1].getComponent(i,k);if(!f)continue;
      const j=sets[n][0].getComponent(i,k);
      if(seen[j]!==stamp){
        matrices[j].multiplyMatrices(bones[j].matrixWorld,boneInverses[j]);seen[j]=stamp;
      }
      const m=matrices[j].elements;
      u+=f*(m[0]*x+m[4]*y+m[8]*z+m[12]);
      w+=f*(m[1]*x+m[5]*y+m[9]*z+m[13]);
      r+=f*(m[2]*x+m[6]*y+m[10]*z+m[14]);
    }
    return v.set(u,w,r).applyMatrix4(mesh.bindMatrixInverse);
  }
  return ()=>{stamp++;return read;};
}

export function strainSolver(topology){
  const {vertices,from,to,seams,offsets,adjacent,base,ids,lengths,height}=topology;
  const n=vertices.length,used=new Int32Array(n),edgeStamp=new Int32Array(from.length);
  const source=new Float32Array(3*n),points=new Float32Array(3*n),delta=new Float32Array(base.length);
  const active=new Uint32Array(n),changed=new Uint8Array(n);
  let scan=new Uint32Array(from.length),pending=new Uint32Array(from.length);
  let stamp=0,cycle=0,size=0,num=0,last=false,read,pushed;
  const v=new Vector3();
  function get(i){
    if(used[i]===stamp)return;
    const id=vertices[i];
    read(id,v.fromArray(base,3*id));
    used[i]=stamp;
    v.toArray(source,i*3);v.toArray(points,i*3);
  }
  function affect(i){
    if(!changed[i]){active[size++]=i;changed[i]=1;}
    for(let j=offsets[i];j<offsets[i+1];j++){
      const k=adjacent[j];
      if(edgeStamp[k]===cycle)continue;
      edgeStamp[k]=cycle;pending[pushed++]=k;
    }
  }
  function solve(sample){
    stamp++;size=num=0;read=sample;
    if(last)delta.fill(0);
    last=false;
    let count=seams.length;
    scan.set(seams);
    const tolerance=height*.00003;
    for(let iter=0;count&&iter<36;iter++){
      pushed=0;cycle++;
      for(let t=0;t<count;t++){
        const k=scan[t],i=from[k],j=to[k],a=i*3,b=j*3;
        get(i);get(j);
        const dx=points[a]-points[b],dy=points[a+1]-points[b+1],dz=points[a+2]-points[b+2];
        const max=lengths[k]*1.3+.0008*height,d=dx*dx+dy*dy+dz*dz;
        if(d<=(max+tolerance)*(max+tolerance))continue;
        const move=.82*(1-max/Math.sqrt(d));
        points[a]-=dx*move;points[a+1]-=dy*move;points[a+2]-=dz*move;
        points[b]+=dx*move;points[b+1]+=dy*move;points[b+2]+=dz*move;
        affect(i);affect(j);
        num++;
      }
      count=pushed;
      const prior=scan;scan=pending;pending=prior;
    }
    if(!size)return delta;
    last=true;
    for(let i=0;i<ids.length;i++){
      const j=ids[i];if(!changed[j])continue;
      const a=j*3,b=i*3;
      delta[b]=points[a]-source[a];delta[b+1]=points[a+1]-source[a+1];delta[b+2]=points[a+2]-source[a+2];
    }
    for(let i=0;i<size;i++)changed[active[i]]=0;
    return delta;
  }
  return {solve,delta,stats:()=>({vertices:size,edges:num,seams:seams.length})};
}

function patch(material){
  const compile=material.onBeforeCompile,key=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>key+'-strain-1';
  material.onBeforeCompile=function(shader,renderer){
    compile.call(this,shader,renderer);
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\nattribute vec3 pmsStrain;')
      .replace('#include <project_vertex>','transformed+=pmsStrain;\n#include <project_vertex>');
  };
}

// Keep a private attribute for this actor, share all source vertex buffers
// and morph streams. The library and other copies never see these offsets.
const graphs=new WeakMap();
export function attachStrain(mesh,reference,height){
  if(!mesh.isSkinnedMesh||mesh.userData.studioModified||!reference)return;
  if(!graphs.has(reference)){
    const s=reference.getWorldScale(new Vector3());
    if(Math.min(Math.abs(s.x),Math.abs(s.y),Math.abs(s.z))<1e-8)return;
    graphs.set(reference,strainTopology(reference,height/Math.abs(s.y)));
  }
  const topology=graphs.get(reference);
  if(!topology)return;
  const source=mesh.geometry,g=new BufferGeometry();
  g.name=source.name;g.userData=source.userData;
  g.index=source.index;g.groups=source.groups;g.drawRange=source.drawRange;
  g.attributes={...source.attributes};g.morphAttributes=source.morphAttributes;
  g.morphTargetsRelative=source.morphTargetsRelative;
  g.boundingBox=source.boundingBox?.clone()??null;g.boundingSphere=source.boundingSphere?.clone()??null;
  mesh.geometry=g;mesh.userData.studioStrain=true;
  if(!mesh.userData.studioRigMaterial){
    mesh.userData.studioRigMaterial=true;
    mesh.material=Array.isArray(mesh.material)?mesh.material.map(m=>m.clone()):mesh.material.clone();
  }
  mesh.customDepthMaterial??=new MeshDepthMaterial({depthPacking:RGBADepthPacking});
  mesh.customDistanceMaterial??=new MeshDistanceMaterial();
  for(const m of [...[].concat(mesh.material),mesh.customDepthMaterial,mesh.customDistanceMaterial])patch(m);
  const fast=strainKernel(topology,mesh);
  const solver=fast||strainSolver(topology),palette=fast?null:paletteReader(mesh);
  const attr=new BufferAttribute(solver.delta,3).setUsage(StreamDrawUsage);
  // A hidden or reflected mesh can be solved more than once before it
  // reaches a GPU draw. Only the actual upload may retire dirty pages.
  if(fast)attr.onUpload(()=>fast.dirty.fill(0));
  g.setAttribute('pmsStrain',attr);
  const original=mesh.applyBoneTransform.bind(mesh),v=new Vector3();
  mesh.applyBoneTransform=(i,p)=>original(i,p).add(v.fromArray(solver.delta,3*i));
  let moved=false;
  return {
    update(enabled,frame){
      const was=moved;
      if(enabled){solver.solve(fast?frame:palette());moved=solver.stats().vertices>0;}
      else if(was){solver.delta.fill(0);fast?.dirty.fill(1);moved=false;}
      if(was||moved)updateDisplacements(attr,spans(fast?.dirty,attr.count));
      correctionBounds(attr,solver.bounds,moved);
    },
    count:()=>moved?solver.stats().vertices:0
  };
}
