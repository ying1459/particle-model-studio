import { actorAt, clamp } from '../core/scene-motion.js';

// X/Z plan view. Holding the projection still for the duration of a drag
// avoids the familiar problem of handles fleeing the pointer during auto-fit.
export function createRouteMap(actor,host,changed) {
  const map=document.createElementNS('http://www.w3.org/2000/svg','svg');
  map.setAttribute('class','mw-route-map');
  map.setAttribute('role','group');
  map.setAttribute('aria-label','运动路线俯视图，拖动起止点或中间的弯曲控制点');
  map.setAttribute('viewBox','0 0 288 142');
  map.innerHTML=`<g class="mw-map-grid"></g><path class="mw-map-axis"></path><path class="mw-map-track"></path>
    <g data-handle="from"><circle r="11"/><text dy="4">起</text></g>
    <g data-handle="to"><circle r="11"/><text dy="4">终</text></g>
    <g data-handle="bend"><rect x="-11" y="-11" width="22" height="22" rx="4"/><path d="M-5 0L0 5 5 0 0 -5Z"/></g>
    <circle class="mw-map-time" r="3.5"/><text class="mw-map-label" x="9" y="14"/>`;
  const $=s=>map.querySelector(s),motion=actor.motion;
  let scale=1,cx=0,cz=0,drag=null;
  const local=(x,z)=>[144+(x-cx)*scale,76+(z-cz)*scale];
  const sample=u=>actorAt(actor,motion.start+(motion.end-motion.start)*u).position;
  const project=p=>local(p[0],p[2]);
  const text=p=>p.map(n=>n.toFixed(2)).join(' ');
  function clock(seconds) {
    const dot=$('.mw-map-time');
    const [x,y]=project(actorAt(actor,seconds).position);
    dot.setAttribute('cx',x);dot.setAttribute('cy',y);
  }
  function redraw() {
    const points=Array.from({length:33},(_,i)=>sample(i/32));
    if (!drag) {
      const xs=points.map(p=>p[0]),zs=points.map(p=>p[2]);
      const xMin=Math.min(...xs),xMax=Math.max(...xs),zMin=Math.min(...zs),zMax=Math.max(...zs);
      cx=(xMin+xMax)*.5;cz=(zMin+zMax)*.5;
      scale=Math.min(224/Math.max(xMax-xMin,2.5),80/Math.max(zMax-zMin,1.4));
      const unit=10**Math.floor(Math.log10(48/scale));
      const step=unit*scale<10?unit*scale*5:unit*scale<18?unit*scale*2:unit*scale;
      const lines=[];
      for(let x=144%step;x<288;x+=step)lines.push('M'+x+' 0v142');
      for(let y=76%step;y<142;y+=step)lines.push('M0 '+y+'h288');
      $('.mw-map-grid').innerHTML='<path d="'+lines.join('')+'"/>';
    }
    const mid=points[16],start=project(points[0]),end=project(points.at(-1));
    const length=actorAt(actor,motion.end).travel;
    const collapsed=Math.hypot(start[0]-end[0],start[1]-end[1])<27;
    $('.mw-map-axis').setAttribute('d','M'+text(start)+' L'+text(end));
    $('.mw-map-track').setAttribute('d','M'+points.map(p=>text(project(p))).join(' L'));
    for (const [name,pos] of [['from',start],['to',end],['bend',project(mid)]]) {
      const handle=$('[data-handle="'+name+'"]');
      handle.style.display=name==='bend'&&collapsed?'none':'';
      const x=pos[0]+(collapsed?(name==='from'?-13:13):0);
      handle.setAttribute('transform','translate('+x+','+pos[1]+')');
    }
    $('.mw-map-label').textContent='俯视   X →  Z ↓     '+length.toFixed(2)+' m    '+(length/(motion.end-motion.start)).toFixed(2)+' m/s';
    clock(host.state().seconds);
  }
  const mouse=e=>new DOMPoint(e.clientX,e.clientY).matrixTransform(map.getScreenCTM().inverse());
  map.onpointerdown=e=>{
    const key=e.target.closest('[data-handle]')?.dataset.handle;
    if(!key||drag||e.button!==0||host.busy())return;
    e.preventDefault();
    host.transport({type:'pause'});
    host.begin('拖动运动路线');
    drag={key,cursor:mouse(e),from:actor.position.slice(),to:motion.to.slice(),bend:motion.bend,pointer:e.pointerId};
    map.setPointerCapture(e.pointerId);
  };
  map.onpointermove=e=>{
    if(drag?.pointer!==e.pointerId)return;
    const point=mouse(e),dx=(point.x-drag.cursor.x)/scale,dz=(point.y-drag.cursor.y)/scale;
    const unit=e.shiftKey?10:100;
    const round=(n,limit)=>clamp(Math.round(n*unit)/unit,-limit,limit);
    if(drag.key==='bend') {
      const x=motion.to[0]-actor.position[0],z=motion.to[2]-actor.position[2];
      motion.bend=round(drag.bend+(dz*x-dx*z)/Math.max(.00001,Math.hypot(x,z)),100);
    } else {
      const pos=drag.key==='from'?actor.position:motion.to;
      pos[0]=round(drag[drag.key][0]+dx,500);
      pos[2]=round(drag[drag.key][2]+dz,500);
    }
    changed();redraw();host.redraw();
  };
  const finish=cancel=>{
    if(!drag)return;
    if(cancel){
      actor.position=drag.from;motion.to=drag.to;motion.bend=drag.bend;
    }
    const id=drag.pointer;drag=null;
    if(map.hasPointerCapture(id))map.releasePointerCapture(id);
    changed();redraw();host.end();host.redraw();
  };
  map.onpointerup=e=>{if(e.pointerId===drag?.pointer)finish(false);};
  map.onpointercancel=map.onlostpointercapture=()=>finish(true);
  redraw();
  return {map,redraw,clock};
}
