import { evaluatedGesture, localCanvasRect, markGesture, plateToScreen, rectFromPoints, screenToPlate, fitStage, addRepair } from '../core/gesture-authoring.js';
import { waterSample, palmSample, normalizeWaterGesture } from '../core/water-gesture.js';
import { spliceTrack } from '../core/gesture-scanner.js';

const clamp=(x,l,h)=>Math.max(l,Math.min(h,x));
function trace(points,from,to,fps,track,view,merge){
  const path=[points[0]],arc=[0];
  for(const p of points.slice(1)){
    const q=path.at(-1),d=Math.hypot(q[0]-p[0],q[1]-p[1]);
    if(d>.7){path.push(p);arc.push(arc.at(-1)+d);}
  }
  if(arc.at(-1)<6 || to-from<1/fps-.0001)throw Error('请在至少两帧的区间内拖出一段笔迹。');
  const count=1+Math.round((to-from)*fps),start=Math.round(from*fps);
  let j=1;
  const tip=Array.from({length:count},(_,i)=>{
    const dst=arc.at(-1)*i/(count-1);
    while(j+1<arc.length&&arc[j]<dst)j++;
    const w=(dst-arc[j-1])/(arc[j]-arc[j-1]);
    const q=path[j-1].map((a,k)=>a+w*(path[j][k]-a));
    // The user draws on a single paused frame. Anchor the complete curve in
    // that view so it stays fixed to the board when the camera moves.
    return screenToPlate(q,view).map(x=>Math.round(x*100)/100);
  });
  const take=normalizeWaterGesture({...track,tip,tipStart:start,tipManual:false,tipKeys:[],practice:false,gaps:[]});
  return merge?spliceTrack(track,take,{start:from,end:to,marker:true}):take;
}

export function createGestureOverlay({stage,read,commit,notice,pause,dirty}) {
  const base=stage.querySelector('canvas');
  const surface=document.createElement('canvas');
  surface.className='gs-overlay';surface.hidden=true;surface.tabIndex=-1;surface.setAttribute('aria-label','手势轨迹编辑画面');
  const screen=surface.getContext('2d');
  const handle=document.createElement('input');
  handle.type='range';handle.className='gs-compare';handle.min='0';handle.max='1000';handle.value='500';handle.hidden=true;
  handle.setAttribute('aria-label','原片与特效对比位置');
  stage.append(surface,handle);
  const split=document.createElement('div');split.className='gs-split';split.hidden=true;stage.append(split);
  let tool='',show=false,scope='',drag=null,editCache,raw,rect;
  let hover=null;
  const repair={radius:14,frames:0,follow:true};
  const repairing=()=>tool==='cover'||tool==='reveal';
  const fine=()=>['tip','palm','anchors'].includes(tool);
  // A magnifier reads the displayed GL frame, not the video element. Its
  // position stays correct under fit, camera motion, DPR and letterboxing.
  function magnify(q){
    if(!base.width||!base.height||rect.width<210||rect.height<160)return;
    const x=q[0]*rect.width/1280,y=q[1]*rect.height/720;
    const r=Math.min(58,rect.width/6),zoom=3.2;
    const cx=x+2*r+25>rect.width?x-r-21:x+r+21;
    const cy=clamp(y-28,r+4,rect.height-r-4);
    screen.save();
    screen.beginPath();screen.arc(cx,cy,r,0,2*Math.PI);
    screen.fillStyle='#15202a';screen.fill();screen.clip();
    screen.drawImage(base,cx-x*zoom,cy-y*zoom,rect.width*zoom,rect.height*zoom);
    screen.setLineDash([]);
    screen.beginPath();
    for(const [dx,dy] of [[1,0],[-1,0],[0,-1],[0,1]]){
      screen.moveTo(cx+dx*3,cy+dy*3);screen.lineTo(cx+dx*17,cy+dy*17);
    }
    screen.lineWidth=3;screen.strokeStyle='#08171c';screen.stroke();
    screen.lineWidth=1.35;screen.strokeStyle='#9ffffb';screen.stroke();
    screen.restore();
    screen.beginPath();screen.arc(cx,cy,r,0,2*Math.PI);
    screen.lineWidth=4;screen.strokeStyle='#0b191d96';screen.stroke();
    screen.lineWidth=1.5;screen.strokeStyle='#9ffffb';screen.stroke();
  }
  const oldColor=base.style.background;
  const fit=()=>{
    const s=read().state;
    rect=localCanvasRect(stage.getBoundingClientRect(),s.width/s.height);
    for(const el of [surface,handle])Object.assign(el.style,{left:rect.x+'px',top:rect.y+'px',width:rect.width+'px',height:rect.height+'px'});
    Object.assign(split.style,{height:rect.height+'px',top:rect.y+'px',left:(rect.x+Number(handle.value)*rect.width/1000)+'px'});
    const dpr=Math.min(2,window.devicePixelRatio||1);
    const w=Math.max(1,Math.round(rect.width*dpr)),h=Math.max(1,Math.round(rect.height*dpr));
    if(surface.width!==w||surface.height!==h){surface.width=w;surface.height=h;}
    screen.setTransform(dpr,0,0,dpr,0,0);
    paint();
  };
  function paint(){
    const {node,state}=read();
    if(!rect||!node||surface.hidden)return;
    screen.clearRect(0,0,rect.width,rect.height);
    const source=node.params.gesture;
    if(source!==raw){raw=source;editCache=evaluatedGesture(raw);}
    const g=editCache, t=state.time+node.params.offset,mat=waterSample(g,'plane',t);
    const px=p=>[p[0]*rect.width/1280,p[1]*rect.height/720];
    const map=p=>px(plateToScreen(p,mat));
    function line(points,color,thickness=1.25,dash=[]){
      if(!points.length)return;
      screen.beginPath();points.forEach(([x,y],i)=>i?screen.lineTo(x,y):screen.moveTo(x,y));
      screen.lineWidth=thickness;screen.strokeStyle=color;screen.setLineDash(dash);screen.stroke();screen.setLineDash([]);
    }
    function mark([x,y],color,r=5,focus=false){
      screen.beginPath();screen.arc(x,y,r,0,Math.PI*2);
      screen.fillStyle=focus?'#18242a':color;screen.fill();
      screen.lineWidth=focus?2:1.4;screen.strokeStyle=focus?color:'#111922';screen.stroke();
      if(focus){line([[x-12,y],[x+12,y]],color);line([[x,y-12],[x,y+12]],color);}
    }
    const cyan='#59f1ec',gold='#ffd08e',faint='rgba(92,235,255,.75)';
    if(tool==='anchors'||(show&&g.anchors)){
      if(drag&&tool==='anchors'){
        const a=px(drag.path[0]),b=px(drag.path.at(-1));
        line([a,b],gold,2,[6,4]);mark(a,gold,6,true);mark(b,gold,6,true);
      }else if(g.anchors){
        const [time,x,y,u,v]=g.anchors,initial=waterSample(g,'plane',time);
        const pair=[[x,y],[u,v]].map(p=>map(screenToPlate(p,initial)));
        line(pair,gold,1.35,[6,4]);
        for(const q of pair)mark(q,gold,5,true);
      }
      if(tool==='anchors'){if(hover)magnify(hover);return;}
    }
    if(repairing()){
      const r=repair.radius*Math.min(rect.width/1280,rect.height/720);
      const color=tool==='cover'?cyan:'#ff896f';
      screen.save();
      screen.lineJoin=screen.lineCap='round';
      if(drag){
        const points=drag.path.map(px);
        screen.globalAlpha=.66;
        if(points.length===1)mark(points[0],color,r);
        else line(points,color,2*r);
      }
      if(hover){
        const [x,y]=px(hover);
        screen.globalAlpha=1;screen.beginPath();screen.arc(x,y,r,0,2*Math.PI);
        screen.strokeStyle='#142d37';screen.lineWidth=3;screen.stroke();
        screen.strokeStyle=color;screen.lineWidth=1.5;screen.stroke();
      }
      screen.restore();return;
    }
    if(!g.tipManual||g.tipKeys?.length){
      const path=g.tip.map(map);
      line(path,'#11212b80',3);line(path,faint);
      for(const [a,b] of g.gaps||[]){
        const run=path.slice(Math.max(0,Math.floor(a*g.fps-g.tipStart)-1),Math.ceil(b*g.fps-g.tipStart)+2);
        line(run,'#ff7965',2.4,[5,3]);
      }
      mark(map(waterSample(g,'tip',t)),cyan,7,true);
    }
    if(tool==='palm'||g.palmKeys?.length){
      line(g.palm.map(r=>map(r.slice(1))),gold,1.6);
      if(!g.palmManual||g.palmKeys?.length)mark(map(palmSample(g,t)),gold,7,true);
    }
    for(const part of ['palm','tip'])for(const key of g[part+'Keys']||[])mark(map(key.slice(1)),part==='tip'?cyan:gold,4);
    if(tool==='bounds'||(show&&g.stage)){
      const [x,y,r,b]=g.bounds;
      const corners=[[x,y],[r,y],[r,b],[x,b],[x,y]].map(map);
      line(corners,'#171c26',2.75);line(corners,gold,1.3,[6,4]);for(const q of corners)mark(q,gold,3);
    }
    if(tool==='orbit'){
      const [x,y,w,h]=g.orbit;
      line(Array.from({length:97},(_,i)=>map([x+w*Math.cos(Math.PI*i/48),y+h*Math.sin(Math.PI*i/48)])),gold,1.8,[6,4]);
    }
    if(drag){
      const a=px(drag.path[0]),b=px(drag.path.at(-1));
      if(tool==='path')line(drag.path.map(px),cyan,2.7);
      else if(['bounds','orbit'].includes(tool)){
        screen.beginPath();
        if(tool==='bounds')screen.rect(a[0],a[1],b[0]-a[0],b[1]-a[1]);
        else screen.ellipse((a[0]+b[0])/2,(a[1]+b[1])/2,Math.abs(a[0]-b[0])/2,Math.abs(a[1]-b[1])/2,0,0,Math.PI*2);
        screen.fillStyle='#55edff22';screen.fill();screen.strokeStyle=cyan;screen.lineWidth=2;screen.stroke();
      }else mark(b,tool==='palm'?gold:cyan,7,true);
    }
    if(fine()&&hover)magnify(hover);
  }
  function point(e) {
    const b=surface.getBoundingClientRect();
    return [clamp((e.clientX-b.left)*1280/b.width,0,1280),clamp((e.clientY-b.top)*720/b.height,0,720)];
  }
  function update(){
    surface.hidden=!(tool||show)||!read().node;
    surface.style.pointerEvents=tool?'auto':'none';
    handle.hidden=split.hidden=scope!=='split';
    base.style.background=scope==='white'?'#fff':scope==='black'?'#000':oldColor;
    if(!surface.hidden||scope==='split')fit();
  }
  function setTool(v){tool=v;drag=hover=null;if(v&&scope==='split')scope='';update();}
  surface.addEventListener('pointerdown',e=>{
    const {busy,node,state}=read();
    if(!tool||busy||e.button!==0||drag||!node)return;
    e.preventDefault();pause();surface.focus({preventScroll:true});
    drag={id:e.pointerId,node,t:state.time,path:[point(e)]};
    surface.setPointerCapture(e.pointerId);paint();
  });
  surface.addEventListener('pointermove',e=>{
    if(repairing()||fine()){hover=point(e);if(!drag)paint();}
    if(!drag||drag.id!==e.pointerId)return;
    if(drag.path.length<16384)drag.path.push(point(e));paint();
  });
  surface.addEventListener('pointerup',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const active=drag;drag=null;
    const {node,busy,range}=read();
    if(busy||active.node!==node||!node)return;
    const g=node.params.gesture,offset=node.params.offset,t=active.t+offset,mat=waterSample(g,'plane',t);
    const q=point(e),p=screenToPlate(q,mat),first=screenToPlate(active.path[0],mat);
    try{
      let next;
      if(tool==='anchors'){
        next=normalizeWaterGesture({...g,anchors:[t,...active.path[0],...q]});
      }else if(repairing()){
        next=addRepair(g,tool,[...active.path,q],t,{...repair,span:repair.frames/read().state.fps});
      }else if(tool==='bounds')next=fitStage(g,rectFromPoints(first,p));
      else if(tool==='orbit'){
        const [l,y,r,b]=rectFromPoints(first,p);
        next=normalizeWaterGesture({...g,orbit:[(l+r)/2,(y+b)/2,(r-l)/2,(b-y)/2]});
      }else if(tool==='path'){
        next=trace([...active.path,q],range.start+offset,range.end+offset,g.fps,g,mat,!!read().state.workRange);
      }else next=markGesture(g,tool,t,p);
      const part=tool;
      if(['bounds','orbit','path'].includes(tool)){setTool('');show=false;update();}
      commit({gesture:next,...(part==='path'?{mode:'follow'}:{})});
      if(repairing())return;
      if(part==='anchors'){notice('已记住两个锚点，点击「跟踪画布」分析至出点。');return;}
      notice(part==='path'?'手绘笔迹已铺满工作段。':part==='bounds'?'已限定画布，并重新适配浪形。':part==='orbit'?'已更新环流范围。':'标记已保存。移到下一帧或下一处再点。');
    }catch(error){notice(error.message,true)}
    paint();
  });
  surface.addEventListener('pointerleave',()=>{hover=null;paint()});
  surface.addEventListener('pointercancel',()=>{drag=hover=null;paint()});
  handle.addEventListener('input',()=>{fit();dirty()});
  const observer=new ResizeObserver(fit);observer.observe(stage);
  return {
    paint,fit,update,setTool,repair,
    nudge(dx,dy){
      const {node,state,busy}=read();
      if(!node||busy||drag||!['tip','palm'].includes(tool))return;
      pause();
      const g=node.params.gesture,t=state.time+node.params.offset,mat=waterSample(g,'plane',t);
      const evaluated=evaluatedGesture(g);
      const p=tool==='tip'?waterSample(evaluated,'tip',t):palmSample(evaluated,t);
      const [x,y]=plateToScreen(p,mat);
      hover=[clamp(x+dx*1280/state.width,0,1280),clamp(y+dy*720/state.height,0,720)];
      commit({gesture:markGesture(g,tool,t,screenToPlate(hover,mat))});
    },
    get tool(){return tool},get scope(){return scope},get show(){return show},
    setShow(v){show=v;update()},
    setScope(mode){if(mode){tool='';show=false;}drag=hover=null;scope=mode;update();dirty();},
    proof(){return ['split','mask','alpha'].includes(scope)?{mode:scope,x:Number(handle.value)/1000,id:read().node?.id}:null;},
    target(fallback){if(scope==='split'||scope==='mask')return 'output';if(scope)return read().node?.id||fallback;return fallback},
    reset(){scope='';tool='';drag=null;show=false;editCache=raw=null;update();},
    dispose(){observer.disconnect();surface.remove();handle.remove();split.remove();}
  };
}
