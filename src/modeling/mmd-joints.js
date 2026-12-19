import { Euler,Quaternion,Vector3 } from 'three';

// A joint links two points in *rigid-body* space. At bind time both are at
// the same PMX world position, regardless of parenting or vertex weights.
// Project Bullet's residual stretch in that frame, then convert positions
// back to the ORIGINAL bone-local coordinates. Never synthesize a parent.
export function jointProjection(model,{anchorsOnly=false}={}){
  const {bones,bodies}=model;
  const locks=[],movable=[],pins=[];
  const vector=a=>new Vector3().fromArray(a);
  const lead=bones.map((_,i)=>i),parts=new Map();
  for(const b of bodies)if(b.boneIndex>=0)parts.set(b.boneIndex,b);
  // A six-axis weld is one rigid frame. Solving its incident hinges
  // independently then snapping it back would reopen the other joints.
  function root(i){
    while(lead[i]!==i)i=lead[i];
    return i;
  }
  const mass=i=>parts.get(i).type===1?Math.max(parts.get(i).weight,1e-5):Infinity;
  if(!anchorsOnly)for(const c of model.constraints){
    if(c.translationLimitation1.some(Boolean)||c.translationLimitation2.some(Boolean)||
        c.rotationLimitation1.some(Boolean)||c.rotationLimitation2.some(Boolean))continue;
    const x=bodies[c.rigidBodyIndex1].boneIndex,y=bodies[c.rigidBodyIndex2].boneIndex;
    if(x<0||y<0)continue;
    const i=root(x),j=root(y);
    if(i===j||(!Number.isFinite(mass(i))&&!Number.isFinite(mass(j))))continue;
    if(mass(i)>=mass(j))lead[j]=i;else lead[i]=j;
  }
  const welded=[];
  for(let id=0;id<bones.length;id++)if(root(id)!==id){
    const k=root(id);
    welded.push({id,k,r:vector(bones[id].position).sub(vector(bones[k].position))});
  }
  // Inverse angular compliance around a bone pivot: an offset increases
  // the effective moment arm. This conditions the position projection;
  // Bullet still uses the original shape, inertia, mass and damping.
  function mobility(i){
    const body=parts.get(i);
    const size=body.width**2+(body.height**2+body.depth**2)/3;
    const offset=vector(body.position).distanceToSquared(vector(bones[i].position));
    return .8/Math.max(1e-7,size+offset);
  }
  for(const joint of model.constraints){
    const a=bodies[joint.rigidBodyIndex1].boneIndex,b=bodies[joint.rigidBodyIndex2].boneIndex;
    if(a<0||b<0)continue;
    const i=root(a),j=root(b),x=1/mass(i),y=1/mass(j);
    if(i===j||!(x+y))continue;
    const min=joint.translationLimitation1,max=joint.translationLimitation2;
    const fixed=!min.some(Boolean)&&!max.some(Boolean);
    const pin=fixed&&(!x||!y);
    if(anchorsOnly&&!pin)continue;
    const link={i,j,x:x/(x+y),y:y/(x+y),
      left:vector(joint.position).sub(vector(bones[i].position)),
      right:vector(joint.position).sub(vector(bones[j].position)),
      basis:new Quaternion().setFromEuler(new Euler(...joint.rotation)),
      fixed,lo:joint.rotationLimitation1,hi:joint.rotationLimitation2,
      min,max};
    link.a=link.x*mobility(i);
    link.b=link.y*mobility(j);
    link.inv=link.basis.clone().invert();
    (pin?pins:fixed?locks:movable).push(link);
  }
  // Pins are last, so a freely swinging strand can't pull the seam away
  // from a kinematic hand even during a large movement between two keys.
  const links=[...movable,...locks,...pins];
  const network=lockedNetwork([...pins,...locks]);
  const touched=new Set(welded.map(w=>w.id));
  for(const {i,j,x,y} of links){if(x)touched.add(i);if(y)touched.add(j);}
  const order=model.order.filter(i=>touched.has(i));
  const inverse=new Quaternion(),frame=new Quaternion();
  const start=new Vector3(),gap=new Vector3(),clamped=new Vector3();
  const euler=new Euler(),relative=new Quaternion(),change=new Quaternion(),a=new Quaternion(),b=new Quaternion();
  function bound(v,lower,upper){return lower>upper?v:Math.max(lower,Math.min(upper,v));}
  // Measure relative rotation in the PMX joint frame, not in either
  // parent bone's axes. Split the correction only between free bodies.
  function limit(link,orientation,u=link.x,v=link.y){
    const {i,j,lo,hi,basis}=link;
    a.copy(orientation[i]).multiply(basis);
    b.copy(orientation[j]).multiply(basis);
    relative.copy(a).invert().multiply(b);
    euler.setFromQuaternion(relative);
    const x=bound(euler.x,lo[0],hi[0]),y=bound(euler.y,lo[1],hi[1]),z=bound(euler.z,lo[2],hi[2]);
    const err=Math.max(Math.abs(x-euler.x),Math.abs(y-euler.y),Math.abs(z-euler.z));
    if(err<1e-6)return 0;
    relative.setFromEuler(euler.set(x,y,z));
    if(v)orientation[j].slerp(change.copy(a).multiply(relative).multiply(link.inv),v);
    if(u)orientation[i].slerp(change.copy(b).multiply(relative.invert()).multiply(link.inv),u);
    return err;
  }
  const armA=new Vector3(),armB=new Vector3();
  function rotate(q,t,s){
    const v=t.multiplyScalar(s*.5);
    change.set(v.x,v.y,v.z,1).normalize();
    q.premultiply(change).normalize();
  }
  // Converge separate chains independently. A tight cloth loop should
  // not keep every other settled component iterating for another frame.
  const islands=new Map(),key=bones.map((_,i)=>i);
  function island(i){
    while(key[i]!==i)i=key[i];
    return i;
  }
  for(const {i,j,x,y} of links)if(x&&y)key[island(i)]=island(j);
  if(!anchorsOnly)for(const link of links){
    const id=island(link.x?link.i:link.j);
    if(!islands.has(id))islands.set(id,{constraints:[],guess:[]});
    islands.get(id).constraints.push(link);
  }
  if(!anchorsOnly)for(const i of order)if(lead[i]===i){
    islands.get(island(i)).guess.push({i,p:new Vector3(),q:new Quaternion()});
  }
  function accelerate(guess,position,orientation,it){
    // Extrapolate the change from the previous projection pass, not
    // animation time: no motion lag or temporal dependence when seeking.
    const beta=it/(it+3);
    for(const g of guess){
      const p=position[g.i],q=orientation[g.i];
      if(it===0){g.p.copy(p);g.q.copy(q);continue;}
      start.subVectors(p,g.p);
      g.p.copy(p);p.addScaledVector(start,beta);
      const s=q.dot(g.q)>0?1:-1;
      change.set((1+beta)*q.x-beta*s*g.q.x,(1+beta)*q.y-beta*s*g.q.y,
        (1+beta)*q.z-beta*s*g.q.z,(1+beta)*q.w-beta*s*g.q.w);
      g.q.copy(q);q.copy(change).normalize();
    }
  }
  function solve({constraints,guess},position,orientation,iterations){
    for(let k=0;k<iterations;k++){
      let peak=0,angular=0;
      if(iterations>=10&&k<iterations-2)accelerate(guess,position,orientation,k);
      for(const link of constraints){
        const {i,j,min,max}=link;
        armA.copy(link.left).applyQuaternion(orientation[i]);
        armB.copy(link.right).applyQuaternion(orientation[j]);
        start.copy(armA).add(position[i]);
        gap.copy(armB).add(position[j]).sub(start);
        if(!link.fixed){
          frame.copy(orientation[i]).multiply(link.basis);
          gap.applyQuaternion(inverse.copy(frame).invert());
          for(let d=0;d<3;d++){
            const v=gap.getComponent(d);
            // Bullet uses a reversed interval for a free axis.
            clamped.setComponent(d,bound(v,min[d],max[d]));
          }
          gap.sub(clamped).applyQuaternion(frame);
          armA.add(clamped.applyQuaternion(frame));
        }
        const d2=gap.lengthSq();
        if(d2<1e-13)continue;
        peak=Math.max(peak,d2);
        // A pure translation would stretch the next seam. Include the
        // two rotational Jacobians in the mass-weighted projection.
        const den=link.a*armA.cross(gap).lengthSq()+link.b*armB.cross(gap).lengthSq();
        const s=d2/(d2+den);
        gap.multiplyScalar(s);
        if(link.a)rotate(orientation[i],armA,link.a*s);
        if(link.b)rotate(orientation[j],armB,-link.b*s);
        if(link.x)position[i].addScaledVector(gap,link.x);
        if(link.y)position[j].addScaledVector(gap,-link.y);
      }
      for(const link of constraints)angular=Math.max(angular,limit(link,orientation));
      if(peak<1e-8&&angular<1e-4)iterations=Math.min(iterations,k+3);
    }
  }
  function correct({position,orientation,local,rotation,update},iterations=1){
    if(!order.length)return;
    if(!anchorsOnly)for(const group of islands.values())solve(group,position,orientation,iterations);
    // Sweep outwards from pins. In a chain this enforces each hinge
    // without letting a distal link rotate a solved ancestor again.
    for(const edge of network.tree){
      const l=edge.key;
      limit(l,orientation,Number(l.i===edge.j),Number(l.j===edge.j));
    }
    network.orient(position,orientation);
    network.locate(position,orientation);
    for(const {id,k,r} of welded){
      orientation[id].copy(orientation[k]);
      position[id].copy(r).applyQuaternion(orientation[k]).add(position[k]);
    }
    // Parent first, including intermediate bones without a rigid body.
    for(const id of model.order){
      if(!touched.has(id)){update(id);continue;}
      const parent=bones[id].parent;
      local[id].copy(position[id]);
      rotation[id].copy(orientation[id]);
      if(parent>=0){
        local[id].sub(position[parent]).applyQuaternion(inverse.copy(orientation[parent]).invert());
        rotation[id].premultiply(inverse).normalize();
      }
      update(id);
    }
  }
  return {correct,anchors:pins.length,joints:links.length,cycles:network.cycles};
}

// Eliminate translations along a spanning forest of locked anchor points.
// Each remaining edge closes a loop: its two paths must give the same
// world point. The unknowns are ONLY the free rigid-body rotations. A
// wrist loop or two pins on the same accessory can otherwise accumulate a
// large stretch even if a per-edge position solver runs many iterations.
function lockedNetwork(links){
  const graph=new Map(),mobile=new Set();
  function edge(i,j,left,right,key){
    if(!graph.has(i))graph.set(i,[]);
    graph.get(i).push({i,j,left,right,key});
  }
  for(const l of links){
    if(l.x)mobile.add(l.i);if(l.y)mobile.add(l.j);
    edge(l.i,l.j,l.left,l.right,l);edge(l.j,l.i,l.right,l.left,l);
  }
  const tree=[],cycles=[],via=new Map(),used=new Set();
  function close(e){
    const values=new Map();
    function add(key,v,sign){
      if(!values.has(key))values.set(key,new Vector3());
      values.get(key).addScaledVector(v,sign);
    }
    function walk(id,sign){
      while(via.get(id)){
        const {i,j,left,right}=via.get(id);
        add(i,left,sign);add(j,right,-sign);id=i;
      }
      return id;
    }
    const a=walk(e.i,1),b=walk(e.j,-1);
    add(e.i,e.left,1);add(e.j,e.right,-1);
    const terms=[];
    for(const [id,r] of values)if(r.lengthSq()>1e-16)
      terms.push({id,r,arm:new Vector3(),free:mobile.has(id),gradient:new Vector3()});
    if(terms.some(t=>t.free))cycles.push({a,b,terms});
  }
  function expand(queue){
    for(const id of queue)via.set(id,null);
    for(const id of queue)for(const e of graph.get(id)){
      if(used.has(e.key))continue;
      used.add(e.key);
      if(via.has(e.j))close(e);
      else{queue.push(e.j);via.set(e.j,e);tree.push(e);}
    }
  }
  expand([...graph.keys()].filter(i=>!mobile.has(i)));
  for(const id of graph.keys())if(!via.has(id))expand([id]);
  const gap=new Vector3(),delta=new Quaternion();
  function orient(position,orientation){
    for(let n=0;n<40&&cycles.length;n++){
      let peak=0;
      for(const {a,b,terms} of cycles){
        gap.subVectors(position[a],position[b]);
        for(const t of terms)gap.add(t.arm.copy(t.r).applyQuaternion(orientation[t.id]));
        const d2=gap.lengthSq();
        if(d2<1e-12)continue;
        peak=Math.max(peak,d2);
        let den=0;
        for(const t of terms)if(t.free)den+=t.gradient.crossVectors(gap,t.arm).lengthSq();
        if(den<1e-22)continue;
        const scale=.47*d2/den;
        for(const t of terms)if(t.free){
          const v=t.gradient.multiplyScalar(scale).clampLength(0,.16);
          delta.set(v.x,v.y,v.z,1).normalize();
          orientation[t.id].premultiply(delta).normalize();
        }
      }
      if(peak<1e-12)break;
    }
  }
  function locate(position,orientation){
    for(const {i,j,left,right} of tree){
      position[j].copy(left).applyQuaternion(orientation[i]).add(position[i])
        .sub(gap.copy(right).applyQuaternion(orientation[j]));
    }
  }
  return {orient,locate,tree,cycles:cycles.length};
}
