import {Box3,Matrix4,Mesh,Vector3} from 'three';
import {solvedMatrices} from './skin-palette.js';

// Convex support, not a simplified mesh. A point with nonnegative
// normalized linear weights lies inside the convex hull of all the joint
// boxes that own it. SDEF adds a rigidly rotated local offset; enclose
// its length before projecting. Test the small set of genuinely nonlinear
// points separately. The original buffers remain the only render source.
const groups=new WeakMap();
const streams=new WeakMap(),corrections=new WeakMap();
export function correctionBounds(attribute,limits,active){
  if(!limits)return;
  let record=corrections.get(attribute);
  if(!record){record={};corrections.set(attribute,record);}
  record.version=attribute.version;
  record.array=attribute.array;
  record.limits=active?limits:zero;
}
const zero=[0,0,0];

// A detached rigid-joint palette (including SDEF) preserves distances
// from the rest shape. Let expressions stream without rebuilding tens
// of thousands of skin supports for a change on one eyelid. The moving
// margin bounds the actual Float32 deltas, not a set of named morphs.
export function rigidExpressionStream(attribute,base,ranges){
  const record={source:{array:base,itemSize:3,count:base.length/3},radius:0,version:attribute.version};
  streams.set(attribute,record);
  return ()=>{
    const data=attribute.array;
    let longest=0;
    for(const r of ranges){
      const end=r.start+r.base.length;
      for(let i=r.start;i<end;i+=3){
        const x=data[i]-base[i],y=data[i+1]-base[i+1],z=data[i+2]-base[i+2];
        const d=x*x+y*y+z*z;
        if(d>longest)longest=d;
      }
    }
    record.radius=Math.sqrt(longest)*1.004;
    record.version=attribute.version;
  };
}
const p=new Vector3(),scratch=new Vector3(),lo=new Vector3(),hi=new Vector3();
const moved=new Box3(),matrix=new Matrix4(),pad=new Vector3();
const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);

function envelope(mesh){
  const g=mesh.geometry;
  const {position:actual,skinIndex,skinWeight,pmsPivot,pmsLeft,pmsRight}=g.attributes;
  const stream=streams.get(actual);
  const position=stream&&actual.version===stream.version?stream.source:actual;
  if(!position)return;
  const skinned=mesh.isSkinnedMesh,shapes=mesh.morphTargetInfluences||[];
  const last=groups.get(mesh);
  if(last&&last.geometry===g&&last.position===position&&last.version===position.version&&
     (!skinned||last.bind.equals(mesh.bindMatrix))&&same(last.shapes,shapes))return last;
  if(skinned&&(!skinIndex||!skinWeight))return;
  const boxes=skinned?mesh.skeleton.bones.map(()=>new Box3()):[new Box3()];
  const sets=[[skinIndex,skinWeight]];
  for(let k=1;g.attributes['weights_'+k]&&g.attributes['joints_'+k];k++){
    sets.push([g.attributes['joints_'+k],g.attributes['weights_'+k]]);
  }
  const nonlinear=[],hasShapes=shapes.some(weight=>weight!==0);
  for(let i=0;i<position.count;i++){
    const mode=pmsPivot?.getW(i)||0;
    if(mode>1.5){nonlinear.push(i);continue;}
    if(hasShapes)Mesh.prototype.getVertexPosition.call(mesh,i,p);
    else if(position===actual)p.fromBufferAttribute(position,i);
    else p.fromArray(position.array,i*3);
    if(!skinned){boxes[0].expandByPoint(p);continue;}
    let radius=0;
    if(mode)radius=scratch.fromBufferAttribute(pmsPivot,i).distanceTo(p)*1.003;
    else p.applyMatrix4(mesh.bindMatrix);
    let total=0;
    for(const [joints,weights] of sets){
      for(let j=0;j<(mode?2:4);j++){
        const w=weights.getComponent(i,j);
        if(!w)continue;
        const box=boxes[joints.getComponent(i,j)];
        if(w<0||!box)return;
        total+=w;
        if(mode){
          const {x,y,z}=scratch.fromBufferAttribute(j?pmsRight:pmsLeft,i);
          box.expandByPoint(lo.set(x-radius,y-radius,z-radius));
          box.expandByPoint(hi.set(x+radius,y+radius,z+radius));
        }else box.expandByPoint(p);
      }
    }
    if(Math.abs(total-1)>1.e-5)nonlinear.push(i);
  }
  const items=boxes.map((box,i)=>({box,i})).filter(e=>!e.box.isEmpty());
  const entry={items,nonlinear,position,version:position.version,geometry:g,
    bind:skinned?mesh.bindMatrix.clone():null,shapes:shapes.slice()};
  groups.set(mesh,entry);
  return entry;
}

// Include strain and cloth corrections applied after skinning. For a
// camera inside a bound the caller falls back to an ordinary full draw.
export function visitSupport(mesh,include,aggregate=false){
  if(mesh.isInstancedMesh||mesh.isBatchedMesh)return false;
  const {pmsContactDelta,pmsStrain}=mesh.geometry.attributes;
  const info=envelope(mesh);
  if(!info)return false;
  const {items,nonlinear}=info;
  const whole=aggregate?new Box3():null;
  const streamDelta=pmsContactDelta||pmsStrain,d=streamDelta?.array;
  const record=streamDelta&&corrections.get(streamDelta);
  let x=0,y=0,z=0;
  if(record&&record.version===streamDelta.version&&record.array===d){
    x=record.limits[0];y=record.limits[1];z=record.limits[2];
  }else if(d)for(let k=0;k<d.length;k+=3){
    x=Math.max(x,Math.abs(d[k]));y=Math.max(y,Math.abs(d[k+1]));z=Math.max(z,Math.abs(d[k+2]));
  }
  const stream=streams.get(mesh.geometry.attributes.position);
  const delta=stream&&info.position===stream.source?stream.radius:0;
  pad.set(x+delta,y+delta,z+delta);
  const ready=mesh.isSkinnedMesh&&solvedMatrices(mesh.skeleton);
  for(const {box,i} of items){
    moved.copy(box);
    if(mesh.isSkinnedMesh){
      const s=mesh.skeleton;
      if(ready)matrix.multiplyMatrices(mesh.bindMatrixInverse,ready[i]);
      else matrix.multiplyMatrices(s.bones[i].matrixWorld,s.boneInverses[i]).premultiply(mesh.bindMatrixInverse);
      const e=matrix.elements;
      if(!aggregate||e[3]||e[7]||e[11]||e[15]!==1)moved.applyMatrix4(matrix);
      else{
        // A signed support function gives the exact extrema of an
        // affine box. In a rolling take the whole part's enclosing box
        // suffices for both the light and lens guard, not 8*N projections.
        const {min:a,max:b}=box;
        for(let axis=0;axis<3;axis++){
          const u=e[axis],v=e[axis+4],w=e[axis+8],t=e[axis+12];
          moved.min.setComponent(axis,u*(u<0?b.x:a.x)+v*(v<0?b.y:a.y)+w*(w<0?b.z:a.z)+t);
          moved.max.setComponent(axis,u*(u<0?a.x:b.x)+v*(v<0?a.y:b.y)+w*(w<0?a.z:b.z)+t);
        }
      }
    }
    if(whole){whole.union(moved);continue;}
    moved.expandByVector(pad);
    const {min,max}=moved;
    for(let v=0;v<8;v++)include((v&1?max:min).x,(v&2?max:min).y,(v&4?max:min).z);
  }
  for(const i of nonlinear){
    mesh.getVertexPosition(i,p);
    if(whole)whole.expandByPoint(p);else include(p.x,p.y,p.z);
  }
  if(whole&&!whole.isEmpty()){
    const {min,max}=whole.expandByVector(pad);
    for(let v=0;v<8;v++)include((v&1?max:min).x,(v&2?max:min).y,(v&4?max:min).z);
  }
  return true;
}
