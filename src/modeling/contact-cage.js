import {Vector3} from 'three';
import {cageKernel} from './cage-kernel.js';

// A separate contact field sampled on the full rest mesh. Keep all skin
// influences and indices. The cage carries corrections only, never shape.
export function contactCage(model,plan){
  const {positions}=model,meta=plan.response;
  const cellSize=kind=>plan.cells?.[kind]||plan.height*.015;
  const grid=new Map(),nodes=[],items=[];
  const k=(kind,x,y,z)=>((kind*2048+x)*2048+y)*2048+z;
  for(let i=0;i<positions.length/3;i++){
    const kind=meta[4*i+3];
    if(!kind)continue;
    items.push(i);
    const unit=cellSize(kind);
    const x=Math.round(positions[3*i]/unit),y=Math.round(positions[3*i+1]/unit),z=Math.round(positions[3*i+2]/unit);
    const cell=k(kind,x,y,z);
    let node=grid.get(cell);
    if(!node){
      node={idx:nodes.length,i,x,y,z,kind,rest:new Vector3(),p:new Vector3(),delta:new Vector3(),size:0,nearest:Infinity};
      grid.set(cell,node);nodes.push(node);
    }
    node.size++;
    node.rest.x+=positions[3*i];node.rest.y+=positions[3*i+1];node.rest.z+=positions[3*i+2];
  }
  const nearby=nodes.map(()=>[]),edges=[];
  for(const n of nodes)n.rest.multiplyScalar(1/n.size);
  for(const a of nodes){
    for(let u=-1;u<=1;u++)for(let v=-1;v<=1;v++)for(let w=-1;w<=1;w++){
      const b=grid.get(k(a.kind,a.x+u,a.y+v,a.z+w));if(!b)continue;
      const dist=a.rest.distanceTo(b.rest);
      if(dist>cellSize(a.kind)*1.75)continue;
      nearby[a.idx].push(b);
      if(b.idx>a.idx)edges.push({a,b,dist,bound:0});
    }
  }
  const ids=new Uint32Array(items.length*4),factors=new Float32Array(items.length*4);
  const p=new Vector3();
  for(let j=0;j<items.length;j++){
    const id=items[j],at=id*4,unit=cellSize(meta[at+3]);
    p.fromArray(positions,3*id);
    const n=grid.get(k(meta[at+3],Math.round(p.x/unit),Math.round(p.y/unit),Math.round(p.z/unit)));
    const d=p.distanceToSquared(n.rest);
    if(d<n.nearest){n.nearest=d;n.i=id;}
    const ns=nearby[n.idx].slice().sort((a,b)=>p.distanceToSquared(a.rest)-p.distanceToSquared(b.rest));
    const limit=Math.min(ns.length,4),weight=Math.hypot(meta[at],meta[at+1],meta[at+2]);
    let sum=0;
    for(let t=0;t<limit;t++){
      const node=ns[t];ids[4*j+t]=node.idx;
      const w=Math.max(.001,1-p.distanceTo(node.rest)/(1.4*unit));
      sum+=factors[4*j+t]=w*w;
    }
    for(let t=0;t<limit;t++)factors[4*j+t]*=weight/sum;
  }
  const projection=new Vector3(),out=new Float32Array(positions.length);
  const graph=correctionGraph(model,plan,items);
  const kernel=cageKernel(nodes,edges,items,ids,factors,out,graph,plan);
  const limit=!kernel&&correctionLimit(out,items,graph);
  const backing=backingContacts(model,plan,nodes);
  function project(field,read){
    for(const n of nodes){
      read(n.i,n.p);
      n.delta.copy(n.p);
      field.project(n.i,n.delta);
      n.delta.sub(n.p).clampLength(0,plan.height*(n.kind===3?.097:.052));
    }
    for(let iter=0;iter<3;iter++){
      if(kernel){
        const end=iter<2?2:3;
        kernel.relax(iter,end);
        iter=end-1;
      }else for(const e of edges){
        // This loop is shared by soft accessories and clothing. Keep the
        // same double-precision order as the vector operations, without
        // allocating or dispatching scratch vectors per edge.
        const a=e.a.delta,b=e.b.delta;
        if((a.x*a.x+a.y*a.y+a.z*a.z)+(b.x*b.x+b.y*b.y+b.z*b.z)<1e-12){
          if(!iter)e.bound=0;
          continue;
        }
        const p=e.a.p,q=e.b.p;
        const x=p.x-q.x,y=p.y-q.y,z=p.z-q.z;
        if(!iter||!e.bound)e.bound=Math.max(e.dist,Math.sqrt(x*x+y*y+z*z))*1.12;
        let dx=a.x-b.x,dy=a.y-b.y,dz=a.z-b.z;
        const px=x+dx,py=y+dy,pz=z+dz;
        const d=Math.sqrt(px*px+py*py+pz*pz);
        dx*=.055;dy*=.055;dz*=.055;
        if(d>e.bound){
          const move=.37*(d-e.bound)/d;
          dx+=px*move;dy+=py*move;dz+=pz*move;
        }
        a.x-=dx;a.y-=dy;a.z-=dz;b.x+=dx;b.y+=dy;b.z+=dz;
      }
      if(iter===1)for(const n of nodes){
        projection.addVectors(n.p,n.delta);
        field.project(n.i,projection);
        n.delta.lerp(projection.sub(n.p),.55).clampLength(0,plan.height*(n.kind===3?.104:.058));
      }
    }
  }
  function solve(field,read){
    if(!kernel?.project(field,read))project(field,read);
    backing?.(field,read);
    if(kernel){kernel.finish(!!backing);return out;}
    // Keep the same four products in the same order. Avoid the highly
    // polymorphic Vector3.toArray path in a loaded editor.
    for(let j=0,l=0;j<items.length;j++,l+=4){
      const i=items[j]*3;
      const a=nodes[ids[l]].delta,b=nodes[ids[l+1]].delta,c=nodes[ids[l+2]].delta,d=nodes[ids[l+3]].delta;
      const f=factors[l],g=factors[l+1],h=factors[l+2],k=factors[l+3];
      out[i]=a.x*f+b.x*g+c.x*h+d.x*k;
      out[i+1]=a.y*f+b.y*g+c.y*h+d.y*k;
      out[i+2]=a.z*f+b.z*g+c.z*h+d.z*k;
    }
    limit();return out;
  }
  return {solve,items,nodes,out,edges,fast:!!kernel,bounds:kernel?.bounds,ranges:kernel?.ranges||[]};
}

// Fine one-sided contacts for hair and trim sitting close to a skinned
// backing. A torso capsule alone cannot represent a collar or a fringe.
// Use the authored side of the local tangent plane, not mesh winding.
// Fade a stale contact as the strand slides away; this is not a new pin.
function backingContacts(model,plan,nodes){
  const {positions,normals}=model,{backing,height:h}=plan;
  if(!backing||!normals)return;
  const unit=h*.018,cells=new Map(),targets=[];
  const key=(x,y,z)=>(x*4096+y)*4096+z;
  const p=new Vector3(),delta=new Vector3(),normal=new Vector3(),hit=new Vector3();
  for(let i=0;i<backing.length;i++){
    if(backing[i]<0)continue;
    const id=key(Math.floor(positions[3*i]/unit),Math.floor(positions[3*i+1]/unit),Math.floor(positions[3*i+2]/unit));
    let cell=cells.get(id);
    if(!cell){cell=[];cells.set(id,cell);}
    cell.push(i);
  }
  for(const node of nodes){
    if(node.kind!==1&&node.kind!==4)continue;
    p.fromArray(positions,3*node.i);
    const x=Math.floor(p.x/unit),y=Math.floor(p.y/unit),z=Math.floor(p.z/unit);
    let closest=unit*unit,index=-1;
    for(let i=x-1;i<=x+1;i++)for(let j=y-1;j<=y+1;j++)for(let k=z-1;k<=z+1;k++){
      const ids=cells.get(key(i,j,k));
      if(ids)for(const id of ids){
        const d=hit.fromArray(positions,id*3).distanceToSquared(p);
        if(d<closest){closest=d;index=id;}
      }
    }
    if(index<0)continue;
    delta.subVectors(p,hit.fromArray(positions,index*3));
    normal.fromArray(normals,index*3).normalize();
    const gap=delta.dot(normal);
    if(Math.abs(gap)<h*.0002)continue;
    targets.push({node,index,driver:backing[index],direction:normal.clone().multiplyScalar(Math.sign(gap)),gap:Math.abs(gap)});
  }
  if(!targets.length)return;
  return (field,read)=>{
    for(const {node,index,driver,direction,gap} of targets){
      read(index,hit);
      delta.copy(node.p).add(node.delta).sub(hit);
      normal.copy(direction).applyQuaternion(field.rotation(driver));
      const d=delta.dot(normal);
      if(d>=gap)continue;
      const lateral=Math.max(0,delta.lengthSq()-d*d);
      const weight=Math.max(0,1-lateral/(h*h*.0025));
      node.delta.addScaledVector(normal,Math.min(h*.016,gap-d)*weight);
    }
  };
}

// Bound the gradient of the contact correction, not the length of the
// original skin. Hard-pinned neighbours never move. Identical UV seams
// share a correction without welding or editing any original mesh.
function correctionGraph(model,plan,items){
  const {positions,indices}=model,{height:h,response}=plan;
  if(!indices)return;
  const cells=new Map(),welded=[],owners=new Int32Array(positions.length/3).fill(-1);
  const adjacency=[],seen=new Map(),a=[],b=[],bound=[];
  for(const id of items){
    const i=id*3;
    const key=[positions[i],positions[i+1],positions[i+2],response[id*4+3],model.joints?.[id*4]].join(':');
    let j=cells.get(key);
    if(j===undefined){
      j=adjacency.length;cells.set(key,j);adjacency.push([]);
      welded.push(id*3);
    }
    owners[id]=j;
  }
  const mass=new Float32Array(welded.length);
  for(let i=0;i<welded.length;i++){
    const t=welded[i]/3*4;
    mass[i]=Math.hypot(response[t],response[t+1],response[t+2]);
  }
  for(let t=0;t<indices.length;t++){
    const x=indices[t],y=indices[t-t%3+(t+1)%3];
    if(model.visibleVertices&&(!model.visibleVertices[x]||!model.visibleVertices[y]))continue;
    const i=owners[x],j=owners[y];
    if(i===j)continue;
    const dx=positions[3*x]-positions[3*y],dy=positions[3*x+1]-positions[3*y+1],dz=positions[3*x+2]-positions[3*y+2];
    const u=Math.max(i,j),v=Math.min(i,j),key=u*(welded.length+1)+v;
    const limit=.38*Math.sqrt(dx*dx+dy*dy+dz*dz)+h*.00065;
    if(seen.has(key)){bound[seen.get(key)]=Math.min(bound[seen.get(key)],limit);continue;}
    seen.set(key,a.length);
    adjacency[u].push(a.length);if(v>=0)adjacency[v].push(a.length);
    a.push(u);b.push(v);bound.push(limit);
  }
  const index=Int32Array.from(welded),first=Uint32Array.from(a),second=Int32Array.from(b),span=Float32Array.from(bound);
  const offsets=new Uint32Array(index.length+1);
  for(let i=0;i<adjacency.length;i++)offsets[i+1]=offsets[i]+adjacency[i].length;
  const neighbors=Uint32Array.from(adjacency.flat());
  return {index,owners,mass,first,second,span,offsets,neighbors};
}
function correctionLimit(out,items,graph){
  if(!graph)return ()=>{};
  const {index,owners,mass,first,second,span,offsets,neighbors}=graph;
  const tagged=new Uint32Array(first.length);
  let wave=new Uint32Array(first.length),next=new Uint32Array(first.length),stamp=0,count=0;
  function push(i){
    for(let u=offsets[i];u<offsets[i+1];u++){
      const j=neighbors[u];
      if(tagged[j]!==stamp){tagged[j]=stamp;next[count++]=j;}
    }
  }
  return ()=>{
    let n=first.length;
    for(let pass=0;n&&pass<14;pass++){
      stamp++;count=0;
      for(let k=0;k<n;k++){
        const edge=pass?wave[k]:k,x=first[edge],y=second[edge],i=index[x],j=y<0?-1:index[y];
        const dx=out[i]-(j<0?0:out[j]),dy=out[i+1]-(j<0?0:out[j+1]),dz=out[i+2]-(j<0?0:out[j+2]);
        const mag=dx*dx+dy*dy+dz*dz,lim=span[edge];
        if(mag<=lim*lim)continue;
        const t=1-lim/Math.sqrt(mag);
        const u=j<0?t:t*1.27*mass[x]/(mass[x]+mass[y]);
        out[i]-=u*dx;out[i+1]-=u*dy;out[i+2]-=u*dz;
        push(x);
        if(j>=0){
          const v=t*1.27-u;
          out[j]+=v*dx;out[j+1]+=v*dy;out[j+2]+=v*dz;
          push(y);
        }
      }
      const prior=wave;wave=next;next=prior;n=count;
    }
    for(const id of items){
      const i=id*3,j=index[owners[id]];
      if(i===j)continue;
      out[i]=out[j];out[i+1]=out[j+1];out[i+2]=out[j+2];
    }
  };
}
