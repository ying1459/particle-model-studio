import {inPlaceOf} from '../core/rig-motion.js';
import { Quaternion,Vector3 } from 'three';
import { inferRig,isUnder } from './rig-map.js';
import { motionReader } from './retarget.js';
import { rigAdjustments,rigHandles,worldRotation,shift } from './rig-adjust.js';

// Keep helper nodes between joints. Their import scale and bind orientation
// are part of the animation even when the nodes are not skin influences.
function hierarchy(root){
  const set=new Set(),nodes=[],parents=[],lookup=new Map();
  root.traverse(node=>{
    if(!node.isBone)return;
    for(let p=node;p&&!set.has(p);p=p.parent){set.add(p);if(p===root)break;}
  });
  root.traverse(node=>{
    if(!set.has(node))return;
    parents.push(lookup.get(node.parent)??-1);lookup.set(node,nodes.length);nodes.push(node);
  });
  return {nodes,parents,lookup};
}
export function glbRig(scene,height,pivot,bindings=[]){
  const {nodes,parents,lookup}=hierarchy(scene);
  if(nodes.length<3||nodes.length>4096)return null;
  const bones=nodes.map((node,id)=>({name:node.userData.name||node.name,parent:parents[id],joint:!!node.isBone,
    position:node.getWorldPosition(new Vector3()).toArray(),
    orientation:node.getWorldQuaternion(new Quaternion()).toArray()}));
  const model={bones,order:bones.map((_,i)=>i)};
  if(!inferRig(model,height,pivot))return null;
  const meshes=[];
  let count=0;
  scene.traverseVisible(node=>{
    if(!node.isSkinnedMesh||!node.geometry.attributes.skinWeight)return;
    meshes.push(node);count+=node.geometry.attributes.position.count;
  });
  // Support sampling is bounded independently of the full rendered mesh.
  const stride=Math.max(1,Math.ceil(count/180000));
  const size=Math.ceil(count/stride)+meshes.length;
  const positions=model.positions=new Float32Array(size*3);
  const weights=model.weights=new Float32Array(size*4);
  const joints=model.joints=new Uint16Array(size*4);
  const v=new Vector3();
  let off=0;
  for(const mesh of meshes){
    const {skinWeight,skinIndex,position}=mesh.geometry.attributes;
    const ids=mesh.skeleton.bones.map(b=>lookup.get(b));
    for(let i=0;i<position.count;i+=stride){
      mesh.getVertexPosition(i,v).applyMatrix4(mesh.matrixWorld).toArray(positions,3*off);
      for(let j=0;j<4;j++){
        const id=ids[skinIndex.getComponent(i,j)];
        if(id===undefined)continue;
        weights[4*off+j]=skinWeight.getComponent(i,j);joints[4*off+j]=id;
      }
      off++;
    }
  }
  const rig=inferRig(model,height,pivot);
  if(!rig)return null;
  const sockets=rigSockets(model,rig,bindings);
  return {rig,model,sockets,followers:rigFollowers(model,rig,bindings)};
}

// COPY_LOCATION/COPY_TRANSFORMS sockets can be siblings of the limb in
// the serialized hierarchy. Preserve the hierarchy, but evaluate its anchor
// in posed space. For plain GLB accept an unambiguous, coincident socket
// under the correct shoulder/pelvis, not just another nearby bone.
export function rigSockets(model,rig,bindings=[]){
  const {bones}=model,sockets=[];
  const p=id=>new Vector3(...bones[id].position);
  const near=rig.height*.002;
  for(const l of rig.limbs){
    const id=bones[l.start].parent;
    if(id<0||p(id).distanceTo(p(l.start))>near||id===rig.named.hips)continue;
    const anchor=l.leg?rig.named.hips:rig.named[l.side].shoulder;
    if(anchor<0||!l.leg&&isUnder(bones,id,anchor))continue;
    const supported=new Set(bindings.filter(b=>b.owner===bones[id].name&&b.kind==='socket').map(b=>b.driver));
    const candidates=bones.map((_,i)=>i).filter(i=>i!==id&&isUnder(bones,i,anchor)&&
      !isUnder(bones,i,id)&&!isUnder(bones,id,i)&&p(id).distanceTo(p(i))<near&&
      (supported.size?supported.has(bones[i].name):/socket|anchor|接続|连接/i.test(bones[i].name)));
    if(candidates.length!==1)continue;
    const driver=candidates[0];
    sockets.push({id,driver,start:l.start,bind:new Quaternion(...bones[id].orientation),
      inverse:new Quaternion(...bones[driver].orientation).invert(),local:p(id).sub(p(driver)).applyQuaternion(new Quaternion(...bones[driver].orientation).invert())});
  }
  return sockets;
}

// In exported control rigs the deforming bend chain may be a sibling
// of the FK chain rather than a descendant. Confirm a matching bind
// position and semantic name. Preserve the helper's own bind rotation.
export function rigFollowers(model,rig,bindings=[]){
  const {bones}=model,links=[];
  const clean=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'');
  const p=i=>new Vector3(...bones[i].position);
  const add=(id,driver)=>links.push({id,driver,offset:p(id).sub(p(driver)),bind:new Quaternion(...bones[id].orientation),
    inverse:new Quaternion(...bones[driver].orientation).invert()});
  const claimed=new Set();
  for(const limb of rig.limbs)for(const source of [limb.start,limb.mid]){
    const tag=clean(bones[source].name);
    const targets=new Set(bindings.filter(b=>b.kind==='bend'&&b.driver===bones[source].name).map(b=>b.owner));
    for(const [i,b] of bones.entries()){
      const name=clean(b.name);
      if(i===source||claimed.has(i)||isUnder(bones,source,i))continue;
      if(!targets.has(b.name)&&(!/(bend|deform)/.test(name)||name.replace(/bend|deform/,'')!==tag))continue;
      if(p(source).distanceTo(p(i))>rig.height*.005)continue;
      claimed.add(i);add(i,source);
      const next=source===limb.start?limb.mid:limb.end;
      const twist=bones.findIndex((b,j)=>b.parent===i&&clean(b.name).includes('twist')&&
        (targets.has(bones[i].name)||clean(b.name).replace('twist','')===tag)&&
        p(j).distanceTo(p(i))<p(next).distanceTo(p(i)));
      if(twist>=0&&b.parent>=0){
        const axis=p(next).sub(p(source)).normalize();
        Object.assign(links.at(-1),{axis,parent:b.parent,inverseParent:new Quaternion(...bones[b.parent].orientation).invert(),
          twist,bindTwist:new Quaternion(...bones[twist].orientation)});
      }
    }
  }
  // An independent hair armature often loses object-level parenting in
  // glTF. Follow the head only for an otherwise separate, nearby root.
  const {head}=rig.named;
  if(head>=0){
    const branch=i=>{while(bones[i].parent>=0&&bones[bones[i].parent].parent>=0)i=bones[i].parent;return i;};
    const visited=new Set([branch(head)]);
    for(const [i,b] of bones.entries()){
      if(!b.joint||!/hair|ponytail|髪|发束/i.test(b.name)||p(i).distanceTo(p(head))>rig.height*.15)continue;
      const id=branch(i);if(visited.has(id))continue;
      visited.add(id);add(id,head);
    }
  }
  return links;
}

export function glbPose(root,frame,data,take=null){
  const {rig,model}=data,{nodes,parents}=hierarchy(root);
  if(nodes.length!==model.bones.length)return null;
  const adjust=rigAdjustments(model,rig);
  const mapped=take?motionReader(model,rig,take):null;
  const local=nodes.map(b=>b.position),rotation=nodes.map(b=>b.quaternion);
  const position=nodes.map(()=>new Vector3()),orientation=nodes.map(()=>new Quaternion()),scale=nodes.map(()=>new Vector3());
  const saved=nodes.map(()=>({p:new Vector3(),q:new Quaternion()}));
  const children=nodes.map(()=>[]);
  for(let i=0;i<parents.length;i++)if(parents[i]>=0)children[parents[i]].push(i);
  function update(i){
    const parent=parents[i];
    position[i].copy(local[i]);orientation[i].copy(rotation[i]);scale[i].copy(nodes[i].scale);
    if(parent>=0){
      position[i].multiply(scale[parent]).applyQuaternion(orientation[parent]).add(position[parent]);
      orientation[i].premultiply(orientation[parent]);
      scale[i].multiply(scale[parent]);
    }
  }
  function branch(i){update(i);for(const id of children[i])branch(id);}
  const pose={position,orientation,rotation,scale,local,update,branch};
  let modified=false;
  return {
    handles:rigHandles(rig,pose,frame,model),
    reset(){
      if(!modified)return;
      for(let i=0;i<nodes.length;i++){
        local[i].copy(saved[i].p);rotation[i].copy(saved[i].q);
      }
      modified=false;
    },
    apply(o,scene,seconds,placement,active,phase=0){
      for(let i=0;i<nodes.length;i++){
        update(i);saved[i].p.copy(local[i]);saved[i].q.copy(rotation[i]);
      }
      if(mapped){
        mapped(pose,phase,!!inPlaceOf(o));
        for(const {id,driver,local,start,bind,inverse} of data.sockets){
          const d=local.clone().applyQuaternion(orientation[driver]).add(position[driver]).sub(position[id]);
          shift(model,pose,id,d);
          const keep=orientation[start].clone();
          worldRotation(model,pose,id,orientation[driver].clone().multiply(inverse).multiply(bind));
          worldRotation(model,pose,start,keep);
        }
      }
      if(active||mapped||o.poseKeys?.length)modified=adjust.apply(pose,o,scene,seconds,placement)||!!mapped;
      if(modified)for(const link of data.followers){
        const {id,driver,bind,offset,inverse}=link;
        const dq=orientation[driver].clone().multiply(inverse);
        const d=offset.clone().applyQuaternion(dq).add(position[driver]).sub(position[id]);
        shift(model,pose,id,d);
        if(link.axis){
          // Split bend from axial twist. Aim the proximal deformer along
          // the animated segment and give the distal one the complete turn.
          const parentDelta=orientation[link.parent].clone().multiply(link.inverseParent);
          const from=link.axis.clone().applyQuaternion(parentDelta);
          const to=link.axis.clone().applyQuaternion(dq);
          const swing=new Quaternion().setFromUnitVectors(from,to).multiply(parentDelta);
          // Ease only a bounded axial correction. A shortest-path slerp
          // jumps by half a turn as twist crosses ±180°. The sine remains
          // continuous at this branch and fades at antiparallel segments.
          const correction=dq.clone().invert().multiply(swing),a=link.axis;
          const sine=2*correction.w*(a.x*correction.x+a.y*correction.y+a.z*correction.z);
          const f=Math.min(1,Math.max(0,(1+from.dot(to))/.48));
          const turn=correction.setFromAxisAngle(a,sine*f*f*(3-2*f));
          worldRotation(model,pose,id,turn.premultiply(dq).multiply(bind));
          worldRotation(model,pose,link.twist,dq.multiply(link.bindTwist));
        }else worldRotation(model,pose,id,dq.multiply(bind));
      }
    }
  };
}
