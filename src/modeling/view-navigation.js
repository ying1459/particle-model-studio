import {EventDispatcher,MathUtils,Quaternion,Vector3} from 'three';

const X=new Vector3(1,0,0),Y=new Vector3(0,1,0),Z=new Vector3(0,0,1);

// Free view is a turntable, not a polar angle with a hard floor. Preserve
// the camera basis at the poles instead of reorienting with world-up on
// every pointermove. None of these operations change the shot camera.
export class ViewNavigation extends EventDispatcher {
  constructor(camera,canvas){
    super();
    this.camera=camera;
    this.target=new Vector3();
    this.enabled=false;
    this.points=new Map();
    this.remove=[];
    if(canvas)this.attach(canvas);
  }
  changed(){
    const camera=this.camera;
    camera.up.copy(Y).applyQuaternion(camera.quaternion);
    camera.updateMatrixWorld();
    this.dispatchEvent({type:'change'});
  }
  restore({position,target,up,fov}){
    const camera=this.camera;
    this.target.fromArray(target);
    camera.position.fromArray(position);
    if(camera.position.distanceToSquared(this.target)<1e-10)camera.position.z+=.1;
    const back=camera.position.clone().sub(this.target).normalize();
    camera.up.fromArray(up||[0,1,0]).normalize();
    if(camera.up.lengthSq()<.5||Math.abs(back.dot(camera.up))>.999999)
      camera.up.copy(Math.abs(back.y)>.9?Z:Y);
    camera.fov=MathUtils.clamp(fov||42,12,85);
    camera.lookAt(this.target);
    camera.updateProjectionMatrix();
    this.changed();
  }
  pose(){
    const {position,up,fov}=this.camera;
    return {position:position.toArray(),target:this.target.toArray(),up:up.toArray(),fov};
  }
  turn(dx,dy,height,sign=1){
    const camera=this.camera,distance=camera.position.distanceTo(this.target);
    const speed=Math.PI/Math.max(240,height);
    const yaw=new Quaternion().setFromAxisAngle(Y,-dx*speed*sign);
    const pitch=new Quaternion().setFromAxisAngle(X,-dy*speed);
    camera.quaternion.premultiply(yaw).multiply(pitch).normalize();
    camera.position.copy(Z).applyQuaternion(camera.quaternion).multiplyScalar(distance).add(this.target);
    this.changed();
  }
  // Map CSS pixels into the plane through the orbit centre. A zoom keeps
  // the point beneath the cursor there, with no full-scene raycast.
  offset(x,y,height){
    const camera=this.camera;
    const units=2*camera.position.distanceTo(this.target)*Math.tan(MathUtils.degToRad(camera.fov/2))/Math.max(1,height);
    return new Vector3(x*units,-y*units,0).applyQuaternion(camera.quaternion);
  }
  pan(dx,dy,height){
    const shift=this.offset(-dx,-dy,height);
    this.target.add(shift);this.camera.position.add(shift);this.changed();
  }
  zoom(ratio,x,y,rect){
    const {position}=this.camera,distance=position.distanceTo(this.target);
    if(!(distance>0&&ratio>0))return;
    const factor=MathUtils.clamp(distance*ratio,.025,4800)/distance;
    const pivot=this.offset(x-rect.left-rect.width/2,y-rect.top-rect.height/2,rect.height).add(this.target);
    position.sub(pivot).multiplyScalar(factor).add(pivot);
    this.target.sub(pivot).multiplyScalar(factor).add(pivot);
    this.changed();
  }
  align(axis,side){
    const camera=this.camera,distance=camera.position.distanceTo(this.target);
    const direction=[X,Y,Z][axis];
    if(!direction)return;
    camera.position.copy(this.target).addScaledVector(direction,side*distance);
    if(axis===1)camera.up.copy(Z).multiplyScalar(-side);else camera.up.copy(Y);
    camera.lookAt(this.target);
    this.changed();this.dispatchEvent({type:'end'});
  }
  attach(el){
    const on=(target,event,fn,options)=>{
      target.addEventListener(event,fn,options);
      this.remove.push(()=>target.removeEventListener(event,fn,options));
    };
    const pointers=this.points,coords=e=>({x:e.clientX,y:e.clientY});
    let action,sign;
    const start=()=>this.dispatchEvent({type:'start'}),end=()=>this.dispatchEvent({type:'end'});
    const release=e=>{
      if(!pointers.delete(e.pointerId))return;
      if(el.hasPointerCapture?.(e.pointerId))el.releasePointerCapture(e.pointerId);
      if(!pointers.size)end();
    };
    this.cancel=()=>{for(const pointerId of [...pointers.keys()])release({pointerId});};
    this.previousTouch=el.style.touchAction;el.style.touchAction='none';
    on(el,'contextmenu',e=>{if(this.enabled)e.preventDefault();});
    on(el,'pointerdown',e=>{
      if(!this.enabled||e.defaultPrevented||e.button<0||e.button>2)return;
      if(!pointers.size){
        action=e.button===2||e.shiftKey?'pan':e.button===1&&(e.ctrlKey||e.metaKey)?'zoom':'orbit';
        sign=this.camera.up.y<0?-1:1;
        start();
      }
      pointers.set(e.pointerId,coords(e));
      if(el.hasPointerCapture&&!el.hasPointerCapture(e.pointerId)){
        try{el.setPointerCapture(e.pointerId);}catch{/* Synthetic input has no hardware pointer. */}
      }
    });
    on(el,'pointermove',e=>{
      const prior=pointers.get(e.pointerId);
      if(!prior||!this.enabled)return;
      const p=coords(e),dx=p.x-prior.x,dy=p.y-prior.y;
      if(!(dx||dy))return;
      pointers.set(e.pointerId,p);
      const r=el.getBoundingClientRect();
      if(pointers.size>1){
        const other=[...pointers.values()].find(v=>v!==p);
        const dist=a=>Math.max(2,Math.hypot(a.x-other.x,a.y-other.y));
        this.pan(dx/2,dy/2,r.height);
        this.zoom(dist(prior)/dist(p),(p.x+other.x)/2,(p.y+other.y)/2,r);
      }else if(action==='pan')this.pan(dx,dy,r.height);
      else if(action==='zoom')this.zoom(Math.exp(dy*.008),r.left+r.width/2,r.top+r.height/2,r);
      else this.turn(dx,dy,r.height,sign);
    });
    for(const evt of ['pointerup','pointercancel','lostpointercapture'])on(el,evt,release);
    on(window,'blur',this.cancel);
    on(el,'wheel',e=>{
      if(!this.enabled||pointers.size||e.defaultPrevented)return;
      e.preventDefault();
      const r=el.getBoundingClientRect();
      const delta=(e.deltaMode===1?16:e.deltaMode===2?r.height:1)*e.deltaY;
      start();this.zoom(Math.exp(MathUtils.clamp(delta*.00145,-1,1)),e.clientX,e.clientY,r);end();
    },{passive:false});
    this.remove.push(()=>{el.style.touchAction=this.previousTouch;});
  }
  dispose(){this.cancel?.();for(const f of this.remove)f();}
}
