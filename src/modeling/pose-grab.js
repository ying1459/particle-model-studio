import { Plane,Raycaster,Vector3 } from 'three';

// Only the active part contributes hit regions. Handle positions come from
// the current pose, not a rest mesh, screen coordinates or a fixed camera.
export function createPoseGrab(canvas,{active,handles,camera,hooks}){
  let drag=null,hover='';
  const unbind=[];
  function on(name,fn){
    canvas.addEventListener(name,fn,true);
    unbind.push(()=>canvas.removeEventListener(name,fn,true));
  }
  function project(){
    const h=handles(),cam=camera();
    if(!h||!cam||!active())return [];
    const {frame,rig}=h;
    frame.updateWorldMatrix(true,false);
    const rect=canvas.getBoundingClientRect(),points=[];
    const axis=new Vector3().setFromMatrixColumn(cam.matrixWorld,1);
    const screen=p=>{
      const q=p.clone().project(cam);
      return {x:rect.left+(1+q.x)*rect.width/2,y:rect.top+(1-q.y)*rect.height/2,z:q.z};
    };
    const scale=frame.getWorldScale(new Vector3()).y*rig.height;
    for(const {point,at,edge} of h.points()){
      frame.localToWorld(at);
      const a=screen(at);
      if(a.z>1||a.z< -1)continue;
      const b=edge?screen(frame.localToWorld(edge)):a;
      const radius=point==='head'||point==='hips'?.085:/Hand|Foot/.test(point)?.06:.044;
      const r=Math.max(10,Math.min(72,a.y-screen(at.clone().addScaledVector(axis,radius*scale)).y));
      points.push({point,world:at,a,b,r,frame,height:rig.height});
    }
    return points;
  }
  function nearest(e){
    let best=null,dist=Infinity;
    for(const hit of project()){
      const {a,b,r}=hit,x=b.x-a.x,y=b.y-a.y,dx=e.clientX-a.x,dy=e.clientY-a.y;
      const t=Math.min(1,Math.max(0,(x*dx+y*dy)/(x*x+y*y||1)));
      const d=Math.hypot(dx-t*x,dy-t*y)/r;
      if(d<=1&&d<dist){best=hit;dist=d;}
    }
    return best;
  }
  function ray(e){
    const {left,top,width,height}=canvas.getBoundingClientRect(),r=new Raycaster();
    r.setFromCamera({x:2*(e.clientX-left)/width-1,y:1-2*(e.clientY-top)/height},camera());
    return r.ray;
  }
  function show(point,e){
    if(hover===point&&!point)return;
    hover=point;hooks.hover?.(point,e,!!drag);
  }
  function finish(cancel){
    if(!drag)return false;
    const {id}=drag;
    drag=null;
    if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
    hooks.end(cancel);show('',null);
    return true;
  }
  function take(e){e.preventDefault();e.stopImmediatePropagation();}
  on('pointerdown',e=>{
    if(!active()||drag||e.button!==0||e.altKey)return;
    const hit=nearest(e);
    if(!hit)return;
    const dir=camera().getWorldDirection(new Vector3());
    const plane=new Plane().setFromNormalAndCoplanarPoint(dir,hit.world);
    const start=ray(e).intersectPlane(plane,new Vector3());
    if(!start||!hooks.begin(hit.point))return;
    take(e);canvas.focus({preventScroll:true});
    drag={id:e.pointerId,hit,start,plane,dir,downX:e.clientX,downY:e.clientY,depth:e.shiftKey};
    try{canvas.setPointerCapture(e.pointerId);}catch{/* synthetic pointer */}
    show(hit.point,e);
  });
  on('pointermove',e=>{
    if(!drag){
      const point=active()&&!e.buttons?nearest(e)?.point:'';
      show(point||'',e);return;
    }
    if(e.pointerId!==drag.id)return;
    take(e);
    const {plane,start,hit,dir,depth}=drag;
    const point=ray(e).intersectPlane(plane,new Vector3());
    if(!point)return;
    if(depth){
      const up=new Vector3().setFromMatrixColumn(camera().matrixWorld,1);
      const vertical=up.dot(point.clone().sub(start));
      point.addScaledVector(up,-vertical).addScaledVector(dir,vertical);
    }
    const inverse=hit.frame.matrixWorld.clone().invert();
    const delta=point.applyMatrix4(inverse).sub(start.clone().applyMatrix4(inverse)).multiplyScalar(1/hit.height);
    if(Math.hypot(e.clientX-drag.downX,e.clientY-drag.downY)>1||drag.moved){
      drag.moved=true;hooks.move(delta.toArray());
    }
    show(hit.point,e);
  });
  on('pointerup',e=>{if(drag?.id===e.pointerId){take(e);finish(false);}});
  for(const event of ['lostpointercapture','pointercancel'])on(event,e=>{if(drag?.id===e.pointerId)finish(true);});
  on('pointerleave',()=>{if(!drag)show('',null);});
  on('wheel',e=>{if(drag)take(e);});
  return {
    dragging:()=>!!drag,
    cancel:()=>finish(true),commit:()=>finish(false),
    clear(){finish(true);show('',null);},
    stats:()=>project().map(({point,a,b,r})=>({point,x:a.x,y:a.y,tipX:b.x,tipY:b.y,r})),
    dispose(){for(const f of unbind)f();finish(true);}
  };
}
