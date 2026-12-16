import { OrthographicCamera, Vector3, MathUtils } from 'three';
import { WORKPLANES } from '../core/draft-tools.js';

// A temporary drafting camera, never the take's active camera or an
// authored key. Orthographic pan and zoom do not touch the perspective orbit.
export function createDrawingView(canvas,request){
  const camera=new OrthographicCamera(-1,1,1,-1,.01,2400);
  const target=new Vector3(),right=new Vector3(),up=new Vector3(),normal=new Vector3();
  let span=5,guide=null,drag=null;
  const active=()=>!!guide?.orthographic;
  function set(next,orbit,centre){
    if(!next?.orthographic)drag=null;
    if(next?.orthographic&&(!active()||next.plane!==guide?.plane)){
      span=MathUtils.clamp(2*orbit.position.distanceTo(centre)*Math.tan(orbit.fov*Math.PI/360),.1,400);
      target.copy(centre);
    }
    guide=next;
    if(!active())return;
    const {n}=WORKPLANES[next.plane];
    normal.setScalar(0).setComponent(n,1);
    if(n===1)up.set(0,0,-1);else up.set(0,1,0);
    right.crossVectors(up,normal);
    target.setComponent(n,next.level);
  }
  function update(width,height){
    const h=.5*span,w=h*width/height;
    Object.assign(camera,{left:-w,right:w,top:h,bottom:-h});
    camera.position.copy(target).addScaledVector(normal,1100);
    camera.up.copy(up);camera.lookAt(target);camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    return camera;
  }
  const block=e=>{e.preventDefault();e.stopImmediatePropagation();};
  function wheel(e){
    if(!active())return;
    block(e);
    const box=canvas.getBoundingClientRect();
    const factor=Math.exp(MathUtils.clamp(e.deltaY*(e.deltaMode? .033:.0013),-1,1));
    const next=MathUtils.clamp(span*factor,.1,650);
    const dx=(e.clientX-box.left-.5*box.width)/box.height,dy=.5-(e.clientY-box.top)/box.height;
    target.addScaledVector(right,dx*(span-next)).addScaledVector(up,dy*(span-next));
    span=next;request();
  }
  function begin(e){
    if(!active()||!(e.altKey||e.button===1||e.button===2))return;
    block(e);canvas.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY};
  }
  function move(e){
    if(!drag||drag.id!==e.pointerId)return;
    block(e);
    const k=span/Math.max(1,canvas.clientHeight);
    target.addScaledVector(right,k*(drag.x-e.clientX)).addScaledVector(up,k*(e.clientY-drag.y));
    drag.x=e.clientX;drag.y=e.clientY;request();
  }
  function end(e){
    if(drag?.id===e.pointerId){block(e);drag=null;}
  }
  function menu(e){if(active())e.preventDefault();}
  const events={pointerdown:begin,pointermove:move,pointerup:end,pointercancel:end,wheel,contextmenu:menu};
  for(const [type,fn] of Object.entries(events))canvas.addEventListener(type,fn,{passive:false,capture:true});
  return {active,set,update,camera,target,dispose(){
    for(const [type,fn] of Object.entries(events))canvas.removeEventListener(type,fn,true);
  }};
}
