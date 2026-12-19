import {hillHorizon} from './lake-window.js';
import {Frustum,Matrix4,Vector3,InstancedBufferAttribute,BufferGeometry,Float32BufferAttribute} from 'three';

// Procedural stems share one prototype and immutable instance transforms.
// The entire possible sway is included; this is not a distance/size LOD.
const envelopes=new WeakMap(),growth=new WeakMap(),deflection=new WeakMap();
export function coverEnvelope(mesh,amplitude,angle=0){
  const bounds=mesh.geometry.boundingBox.clone();
  const h=Math.max(0,bounds.max.y);
  // Maximum recipe.wind = 2. See sway() in land-cover: the three
  // waves sum to <= 1.89 including bias, flutter <= .115 * h.
  const d=2*amplitude*h*h*(1.90+.116*h);
  for(const axis of ['x','z']){bounds.min[axis]-=d;bounds.max[axis]+=d;}
  envelopes.set(mesh,bounds);deflection.set(mesh,d);
  if(amplitude>0&&mesh.material?.map&&mesh.material.alphaTest>0){
    growth.set(mesh,{height:h,amplitude,x:Math.cos(angle),z:Math.sin(angle)});
  }
}

// Overlapping alpha-tested leaves do not share a single motion vector.
// Measure the projected gust at each visible tip. Render the clusters
// with the largest excursions from their real moving vertices; leave
// sub-pixel ripples to the same full-size stationary surface field.
// This never changes the population, topology or shadow casters.
export function movingCanopies(view,patches,land,width,height,wind){
  if(!(wind>0))return [];
  const clip=new Matrix4().multiplyMatrices(view.projectionMatrix,view.matrixWorldInverse);
  const terrain=hillHorizon(view,land,96,54);
  const root=new Matrix4(),lens=new Matrix4(),local=new Matrix4();
  const candidates=[];
  for(const mesh of patches){
    const data=growth.get(mesh);
    if(!data)continue;
    const {amplitude,height:h,x,z}=data;
    const ids=sweptIndices(mesh,clip,terrain,wind);
    if(!ids?.length)continue;
    root.multiplyMatrices(clip,mesh.matrixWorld);
    const axis=wind*amplitude*h*h*(1.41+.115*h);
    let reach=0;
    for(const i of ids){
      local.fromArray(mesh.instanceMatrix.array,16*i);
      const a=local.elements;
      const s=axis*(x*a[0]+z*a[2])/(Math.hypot(a[0],a[1],a[2])||1);
      const t=axis*(x*a[8]+z*a[10])/(Math.hypot(a[8],a[9],a[10])||1);
      lens.multiplyMatrices(root,local);
      const e=lens.elements;
      const w=e[7]*h+e[15],d=s*e[3]+t*e[11];
      if(w<=Math.abs(d)*1.5){reach=Infinity;break;}
      const dx=s*e[0]+t*e[8]-(e[4]*h+e[12])*d/w;
      const dy=s*e[1]+t*e[9]-(e[5]*h+e[13])*d/w;
      reach=Math.max(reach,.5*Math.hypot(width*dx,height*dy)/(w-Math.abs(d)));
    }
    if(reach<.85)continue;
    const g=mesh.geometry;
    candidates.push({mesh,reach,cost:ids.length*(g.index||g.attributes.position).count/3});
  }
  candidates.sort((a,b)=>b.reach-a.reach);
  const result=[];
  let capacity=width*height*.80;
  for(const {mesh,cost} of candidates){
    if(cost>capacity)continue;
    result.push(mesh);capacity-=cost;
  }
  return result;
}

// Project all eight corners, including the maximum wind deflection.
// A near-plane crossing or uncertain footprint never counts as hidden.
export function behindHill(test,clip,m,k,box){
  const e=clip.elements;
  let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity,depth=Infinity;
  for(let i=0;i<8;i++){
    const x=i&1?box.max.x:box.min.x,y=i&2?box.max.y:box.min.y,z=i&4?box.max.z:box.min.z;
    const a=m[k]*x+m[k+4]*y+m[k+8]*z+m[k+12];
    const b=m[k+1]*x+m[k+5]*y+m[k+9]*z+m[k+13];
    const c=m[k+2]*x+m[k+6]*y+m[k+10]*z+m[k+14];
    const w=a*e[3]+b*e[7]+c*e[11]+e[15];
    if(!(w>0))return false;
    const u=(a*e[0]+b*e[4]+c*e[8]+e[12])/w;
    const v=(a*e[1]+b*e[5]+c*e[9]+e[13])/w;
    left=Math.min(left,u);right=Math.max(right,u);bottom=Math.min(bottom,v);top=Math.max(top,v);depth=Math.min(depth,w);
  }
  return test(left,bottom,right,top,depth);
}

// Test the oriented support point furthest inside each clip plane.
// Retain objects on a boundary (including near-plane intersections).
export function sweepBounds(mesh){return envelopes.get(mesh);}
export function sweptIndices(mesh,clip,terrain,wind){
  let box=envelopes.get(mesh);
  // Only fixed fields know the amplitude for their entire lifetime.
  // Other views retain the unbounded project slider envelope.
  if(box&&Number.isFinite(wind)&&wind>=0&&wind<2){
    box=mesh.geometry.boundingBox.clone();
    const d=.5*wind*deflection.get(mesh)+1e-5;
    for(const axis of ['x','z']){box.min[axis]-=d;box.max[axis]+=d;}
  }
  return box?insideIndices(mesh,clip,box,terrain):null;
}
export function insideIndices(mesh,clip,box=envelopes.get(mesh),terrain=null){
  const m=mesh.instanceMatrix.array;
  const local=new Matrix4().multiplyMatrices(clip,mesh.matrixWorld);
  const planes=new Frustum().setFromProjectionMatrix(local).planes;
  const {min,max}=box,indices=[];
  outer:for(let i=0,k=0;i<mesh.count;i++,k+=16){
    for(let j=0;j<6;j++){
      const {normal:{x,y,z},constant}=planes[j];
      const a=x*m[k]+y*m[k+1]+z*m[k+2];
      const b=x*m[k+4]+y*m[k+5]+z*m[k+6];
      const c=x*m[k+8]+y*m[k+9]+z*m[k+10];
      const t=x*m[k+12]+y*m[k+13]+z*m[k+14]+constant;
      if(t+a*(a>0?max.x:min.x)+b*(b>0?max.y:min.y)+c*(c>0?max.z:min.z)<-.01)continue outer;
    }
    if(terrain&&behindHill(terrain,local,m,k,box))continue;
    indices.push(i);
  }
  return indices;
}

// A guard window is a conservative broad phase, not a cached image.
// The normal draw still uses the current projection, geometry and wind.
// Validate all eight lens corners in homogeneous coordinates; if one
// escapes (including the near plane), abandon the old compact streams.
export function movingGuard(camera,distance){
  const perspective=camera.isPerspectiveCamera;
  const clip=new Matrix4().makeScale(perspective?.78:.89,perspective?.74:.89,.9);
  clip.multiply(camera.projectionMatrix);
  if(perspective)clip.multiply(new Matrix4().makeTranslation(0,0,-Math.min(20,distance*.5)));
  return clip.multiply(camera.matrixWorldInverse);
}
export function withinGuard(guard,projection){
  const e=projection.clone().invert().premultiply(guard).elements;
  for(let k=0;k<8;k++){
    const a=k&1?1:-1,b=k&2?1:-1,c=k&4?1:-1;
    const w=e[3]*a+e[7]*b+e[11]*c+e[15];
    for(let i=0;i<3;i++){
      const v=e[i]*a+e[i+4]*b+e[i+8]*c+e[i+12];
      if(!(Math.abs(v)<.99999*w))return false;
    }
  }
  return true;
}

// Upload compact attributes on the existing zero-vertex marker, never on
// the editable scene geometry. Each lens has an independent window;
// the colour and depth passes use identical lists.
export function coverWindow(marker){
  const view=new Matrix4(),next=new Matrix4(),restore=[];
  const entries=new Map();
  let guard,screenTest,dirty=false,prepared=false,culled=0,spent=0,serial=0,horizon,key,frames=0;
  const release=()=>{dirty=true;};
  function reset(){
    for(const mesh of entries.keys())mesh.removeEventListener('dispose',release);
    entries.clear();
    marker.geometry.dispose();
    marker.geometry=new BufferGeometry().setAttribute('position',new Float32BufferAttribute([],3));
    dirty=false;serial=0;horizon=null;frames=0;
  }
  function begin(camera,land=[],target=null,hidden=null,motion=0){
    next.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    const crop=target?.scissorTest&&target.scissor;
    if(crop){
      const {width,height}=target,{x,y,z:w,w:h}=crop;
      next.premultiply(new Matrix4().set(width/w,0,0,(width-w-2*x)/w,
        0,height/h,0,(height-h-2*y)/h,0,0,1,0,0,0,0,1));
    }
    if(motion>0&&!crop&&!hidden){
      if(!guard||!withinGuard(guard,next))guard=movingGuard(camera,motion);
      next.copy(guard);
      // A depth proof from another point of view is not transferable.
      land=[];
    }else guard=null;
    const ids=land.map(o=>[o.id,o.matrixWorld.elements,o.geometry.id,o.geometry.attributes.position.version,
      o.material.id,o.material.version,o.material.opacity,o.material.transparent].join(',')).join(';');
    prepared=next.equals(view)&&ids===key&&hidden===screenTest;
    screenTest=hidden;
    key=ids;
    if(!prepared&&(entries.size||horizon))dirty=true;
    if(dirty)prepared=false;
    view.copy(next);culled=0;spent=0;
    if(!prepared)frames=0;
    if(prepared&&frames++===0&&(land.length||hidden)){
      const map=land.length?hillHorizon(camera,land):null;
      const full=hidden?(l,b,r,t,d)=>hidden(l,b,r,t)||map?.(l,b,r,t,d):map;
      if(!crop||!full)horizon=full;
      else{
        const w=crop.z/target.width,h=crop.w/target.height;
        const x=(2*crop.x+crop.z)/target.width-1,y=(2*crop.y+crop.w)/target.height-1;
        horizon=(l,b,r,t,d)=>full(x+l*w,y+b*h,x+r*w,y+t*h,d);
      }
    }
  }
  function apply(mesh){
    if(!prepared||!envelopes.has(mesh)||mesh.count<1)return;
    let item=entries.get(mesh);
    if(!item){
      // Charge only our CPU work. Between two batches the driver can
      // stall on an earlier draw or shader compilation.
      if(spent>=2)return;
      const start=performance.now();
      const visible=insideIndices(mesh,view,undefined,horizon);
      item={count:visible.length,all:mesh.count,world:mesh.matrixWorld.clone(),ready:0,
        source:mesh.instanceMatrix,version:mesh.instanceMatrix.version,tint:mesh.instanceColor,colorVersion:mesh.instanceColor?.version};
      entries.set(mesh,item);mesh.addEventListener('dispose',release);
      const compact=source=>{
        const n=source.itemSize;
        const buffer=new Float32Array(visible.length*n);
        for(let i=0;i<visible.length;i++)for(let j=0;j<n;j++)buffer[n*i+j]=source.array[visible[i]*n+j];
        const attr=new InstancedBufferAttribute(buffer,n);
        item.ready++;
        attr.onUpload(()=>{item.ready--;});
        marker.geometry.setAttribute('cover'+(serial++),attr);
        return attr;
      };
      if(visible.length&&visible.length<mesh.count){
        item.matrices=compact(mesh.instanceMatrix);
        if(mesh.instanceColor)item.colors=compact(mesh.instanceColor);
      }
      spent+=performance.now()-start;
    }
    if(item.all!==mesh.count||!item.world.equals(mesh.matrixWorld)||item.source!==mesh.instanceMatrix||
        item.version!==mesh.instanceMatrix.version||item.tint!==mesh.instanceColor||item.colorVersion!==mesh.instanceColor?.version){
      dirty=true;return;
    }
    if(item.ready||item.count>=mesh.count)return;
    restore.push(mesh,mesh.count,mesh.instanceMatrix,mesh.instanceColor);
    culled+=(mesh.count-item.count)*(mesh.geometry.index||mesh.geometry.attributes.position).count/3;
    mesh.count=item.count;
    if(item.matrices)mesh.instanceMatrix=item.matrices;
    if(item.colors)mesh.instanceColor=item.colors;
  }
  function restoreStreams(){
    for(let i=0;i<restore.length;i+=4){
      const mesh=restore[i];
      mesh.count=restore[i+1];mesh.instanceMatrix=restore[i+2];mesh.instanceColor=restore[i+3];
    }
    restore.length=0;
  }
  function end(){
    restoreStreams();
    if(dirty)reset();
  }
  return {begin,apply,end,restoreStreams,dispose:reset,stats:()=>({batches:entries.size,culled})};
}

// A directional shadow can reach the eye from outside the camera
// frustum. Project the entire infinite view cone onto the sunlight plane
// and reject only boxes strictly beyond a supporting line of that cone.
// Retain PCF, blocker search, normal offsets and the full penumbra. If
// looking toward the sun, the cone can cover the entire light plane.
export function shadowReceivers(lens,sun){
  if(!lens?.isPerspectiveCamera||!sun?.isOrthographicCamera||!(sun.right>0)||
     sun.right!==-sun.left||sun.top!==sun.right||sun.bottom!==-sun.top)return null;
  const toLight=new Matrix4().multiplyMatrices(sun.matrixWorldInverse,lens.matrixWorld);
  const eye=new Vector3().setFromMatrixPosition(toLight).multiplyScalar(1/sun.right);
  const g=lens.projectionMatrix.elements;
  if(g[1]||g[4]||g[11]!==-1||g[0]<=0||g[5]<=0)return null;
  const rays=[];
  for(const x of [-1.02,1.02])for(const y of [-1.02,1.02]){
    // The oblique water lens changes the depth row only.
    const d=new Vector3((x+g[8])/g[0],(y+g[9])/g[5],-1).transformDirection(toLight);
    if(!(Math.hypot(d.x,d.y)>.00001))return null;
    rays.push(d);
  }
  // In NDC, the widest supported filter is max(2*.035,
  // 2*.30*tan(8°)). Add a guard band for derivatives and normal bias.
  const guard=.1+.004/sun.right;
  const lines=[];
  for(const ray of rays){
    const others=rays.filter(d=>d!==ray);
    let a=-ray.y,b=ray.x;
    if(others.every(d=>a*d.x+b*d.y<-.000001)){a=-a;b=-b;}
    if(!others.every(d=>a*d.x+b*d.y>.000001))continue;
    lines.push({a,b,c:a*eye.x+b*eye.y-guard*(Math.abs(a)+Math.abs(b))});
  }
  if(!lines.length)return null;
  return (left,bottom,right,top)=>{
    for(const {a,b,c} of lines)if(a*(a>0?right:left)+b*(b>0?top:bottom)<c)return true;
    return false;
  };
}

// Three populates the shadow camera immediately before rendering casters.
// Select its independent instance window here, never from the main lens.
const shadowViews=new WeakMap();
export function shadowClip(camera,mesh,eye){shadowViews.get(camera)?.draw(mesh,eye);}
export function shadowRestore(camera){shadowViews.get(camera)?.restoreStreams();}
export function shadowWindow(marker){
  const window=coverWindow(marker);
  let camera,ready=false,expected,signature,hidden,motion=0;
  const entry={draw(mesh,eye){
    if(!ready){
      // When the lake draws first the same shadow map serves both eyes.
      // Keep every caster that might reach either receiver cone.
      const a=motion?null:expected,b=a&&eye!==a?eye:null;
      const key=a?[camera.matrixWorldInverse.elements,camera.projectionMatrix.elements,
        a.matrixWorld.elements,a.projectionMatrix.elements,b?.matrixWorld.elements,b?.projectionMatrix.elements].join('/'):'';
      if(key!==signature){
        signature=key;
        const main=shadowReceivers(a,camera),mirror=shadowReceivers(b,camera);
        hidden=b?(main&&mirror?(l,y,r,t)=>main(l,y,r,t)&&mirror(l,y,r,t):null):main;
      }
      window.begin(camera,[],null,hidden,motion);ready=true;
    }
    window.apply(mesh);
  },restoreStreams:window.restoreStreams};
  function begin(view,eye,distance=0){
    camera=view;expected=eye;motion=distance;ready=false;
    marker.visible=true;shadowViews.set(view,entry);
  }
  function end(){
    if(!camera)return;
    shadowViews.delete(camera);camera=expected=null;marker.visible=false;
    window.end();
  }
  return {begin,end,stats:window.stats,dispose(){end();window.dispose();}};
}
