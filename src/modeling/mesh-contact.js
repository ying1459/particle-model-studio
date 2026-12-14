import * as THREE from 'three';

// A two-level CPU index for coherent pointer rays. The first level stores
// world-space bounds (including instance transforms). Triangles remain in
// immutable geometry space; instances of the same geometry share an index.
const indices=new WeakMap();
const identity=new THREE.Matrix4();
const a=new THREE.Vector3(),b=a.clone(),c=a.clone(),tmp=a.clone();
const inverse=new THREE.Matrix4(),ray=new THREE.Ray(),box=new THREE.Box3();
const nearHit=(r,data)=>{
  box.min.set(data[0],data[1],data[2]);box.max.set(data[3],data[4],data[5]);
  return box.containsPoint(r.origin)||!!r.intersectBox(box,tmp);
};

function hierarchy(bounds,leaf){
  const count=bounds.length/6,ids=new Uint32Array(count);
  for(let i=0;i<count;i++)ids[i]=i;
  const build=(from,end,depth)=>{
    const limits=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
    for(let i=from;i<end;i++){
      const k=ids[i]*6;
      for(let d=0;d<3;d++){
        limits[d]=Math.min(limits[d],bounds[k+d]);
        limits[d+3]=Math.max(limits[d+3],bounds[k+d+3]);
      }
    }
    const node={limits,from,end};
    if(end-from<=leaf||depth>36)return node;
    let axis=0;
    for(let j=1;j<3;j++)if(limits[j+3]-limits[j]>limits[axis+3]-limits[axis])axis=j;
    const split=limits[axis]+limits[axis+3];
    let mid=from;
    for(let i=from;i<end;i++){
      const k=6*ids[i]+axis;
      if(bounds[k]+bounds[k+3]<split){
        const item=ids[i];ids[i]=ids[mid];ids[mid++]=item;
      }
    }
    if(mid===end||mid===from)mid=(end+from)>>1;
    node.left=build(from,mid,depth+1);node.right=build(mid,end,depth+1);
    return node;
  };
  const root=count?build(0,count,0):null;
  return (r,test)=>{
    if(!root)return;
    const stack=[root];
    while(stack.length){
      const n=stack.pop();
      if(!nearHit(r,n.limits))continue;
      if(n.left)stack.push(n.right,n.left);
      else for(let i=n.from;i<n.end;i++)test(ids[i]);
    }
  };
}

function triangleTree(g){
  const index=g.index,p=g.attributes.position,previous=indices.get(g);
  if(previous&&previous.index===index&&previous.p===p&&previous.iv===index?.version&&previous.pv===p.version)return previous;
  const n=Math.floor((index?.count??p.count)/3);
  if(n>3000000)throw Error('单个感应网格超过 300 万个三角面。请先分簇。');
  function face(t){
    a.fromBufferAttribute(p,index?index.getX(t):t);
    b.fromBufferAttribute(p,index?index.getX(t+1):t+1);
    c.fromBufferAttribute(p,index?index.getX(t+2):t+2);
  }
  const bounds=new Float32Array(6*n);
  for(let i=0;i<n;i++){
    face(3*i);
    const offset=6*i;
    bounds[offset]=Math.min(a.x,b.x,c.x);
    bounds[offset+1]=Math.min(a.y,b.y,c.y);
    bounds[offset+2]=Math.min(a.z,b.z,c.z);
    bounds[offset+3]=Math.max(a.x,b.x,c.x);
    bounds[offset+4]=Math.max(a.y,b.y,c.y);
    bounds[offset+5]=Math.max(a.z,b.z,c.z);
  }
  const tree={visit:hierarchy(bounds,20),face,index,p,pv:p.version,iv:index?.version};
  indices.set(g,tree);
  return tree;
}

export function rigid(mesh){
  return mesh.isMesh&&!mesh.isSkinnedMesh&&!mesh.morphTargetInfluences?.length&&
    !!mesh.geometry?.attributes?.position&&!mesh.userData.helper&&!mesh.userData.mediumCard;
}

export function occurrences(group,fn){
  const instance=new THREE.Matrix4();
  group.traverseVisible(mesh=>{
    if(!rigid(mesh))return;
    if(mesh.isInstancedMesh){
      for(let i=0;i<mesh.count;i++){
        mesh.getMatrixAt(i,instance);
        fn(mesh,instance.premultiply(mesh.matrixWorld),i);
      }
    }else fn(mesh,mesh.matrixWorld,-1);
  });
}

export function faceMaterial(mesh,offset){
  if(!Array.isArray(mesh.material))return mesh.material;
  const group=mesh.geometry.groups.find(g=>g.start<=offset&&offset<g.start+g.count);
  return group&&mesh.material[group.materialIndex];
}

export function createContactPicker(){
  const entries=[];
  const cast=new THREE.Raycaster();
  let visit=null,total=0,changed=true,checks=0;
  function sync(parts){
    let used=0;
    for(const [id,part] of parts){
      if(!part.group.visible)continue;
      occurrences(part.group,(mesh,matrix,instance)=>{
        const g=mesh.geometry,p=g.attributes.position;
        if(!g.boundingBox)g.computeBoundingBox();
        const slot=entries[used];
        if(!slot||slot.mesh!==mesh||slot.instance!==instance||slot.g!==g||slot.version!==p.version||!slot.matrix.equals(matrix)){
          changed=true;
          entries[used]={id,mesh,instance,g,version:p.version,matrix:matrix.clone(),root:part.group};
        }
        used++;
      });
    }
    if(used!==entries.length){entries.length=used;changed=true;}
    if(!changed)return;
    const bounds=new Float64Array(6*used);
    for(const [i,it] of entries.entries()){
      box.copy(it.g.boundingBox).applyMatrix4(it.matrix);
      box.min.toArray(bounds,6*i);box.max.toArray(bounds,6*i+3);
    }
    visit=hierarchy(bounds,2);
    changed=false;
  }
  // Build large static indices during scene preparation, never on the
  // first exploratory stroke. Geometry instances share the same tree.
  function prepare(parts){
    let left=3000000;
    const seen=new Set();
    for(const part of parts.values())part.group.traverseVisible(mesh=>{
      if(!rigid(mesh)||seen.has(mesh.geometry))return;
      const g=mesh.geometry;
      seen.add(g);
      const faces=Math.floor((g.index?.count??g.attributes.position.count)/3);
      if(faces<512||faces>left)return;
      left-=faces;
      if(!g.boundingBox)g.computeBoundingBox();
      triangleTree(g);
    });
  }
  function hit(parts,camera,xy){
    sync(parts);cast.setFromCamera(xy,camera);
    let best=null,distance=Infinity;
    total++;checks=0;
    visit(cast.ray,i=>{
      const it=entries[i],g=it.g;
      inverse.copy(it.matrix).invert();
      ray.copy(cast.ray).applyMatrix4(inverse);
      if(!ray.intersectsBox(g.boundingBox))return;
      const tree=triangleTree(g);
      tree.visit(ray,face=>{
        const k=face*3;
        if(k<g.drawRange.start||k>=g.drawRange.start+g.drawRange.count)return;
        const m=faceMaterial(it.mesh,k);
        if(!m||m.visible===false||m.opacity<.04)return;
        tree.face(k);
        checks++;
        const point=m.side===THREE.BackSide?ray.intersectTriangle(c,b,a,true,tmp):
          ray.intersectTriangle(a,b,c,m.side!==THREE.DoubleSide,tmp);
        if(!point)return;
        point.applyMatrix4(it.matrix);
        const dist=cast.ray.origin.distanceTo(point);
        if(dist>=distance||dist<camera.near||dist>camera.far)return;
        distance=dist;
        best={id:it.id,instance:it.instance,face,distance:dist,world:point.toArray(),
          point:point.applyMatrix4(inverse.copy(it.root.matrixWorld||identity).invert()).toArray()};
      });
    });
    return best;
  }
  return {hit,prepare,clear(){entries.length=0;visit=null;changed=true;},stats:()=>({instances:entries.length,rays:total,trianglesTested:checks})};
}
