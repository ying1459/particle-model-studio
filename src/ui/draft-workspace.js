import { Box, Cylinder, Pentagon, Spline, Undo2, X, Check, Magnet } from 'lucide';
import { DRAFT_TOOLS, WORKPLANES, draftPart, planePoint } from '../core/draft-tools.js';
import { button } from './studio-controls.js';

const shapes={box:Box,cylinder:Cylinder,extrude:Pentagon,sweep:Spline};
const same=(a,b)=>a&&b&&Math.hypot(a[0]-b[0],a[1]-b[1])<.0001;
const number=(input,fallback)=>Number.isFinite(input.valueAsNumber)?input.valueAsNumber:fallback;
const metric=n=>String(+n.toFixed(3));
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const ns='http://www.w3.org/2000/svg';

export function createDraftWorkspace({root,canvas,stage,engine,current,commit,report,redraw}){
  const inspector=root.querySelector('.mw-inspector');
  const panel=document.createElement('section');
  panel.className='mw-draft-panel';
  panel.hidden=true;
  panel.innerHTML=`<div class="mw-heading"><strong>在视图中绘制</strong></div>
    <div class="mw-draft-types"></div>
    <label class="mw-select">工作面<select aria-label="工作面"></select></label>
    <label class="mw-ortho"><input type="checkbox">正交绘制 · 正对工作面</label>
    <div class="mw-row-base"><label>基准面 / 米<input aria-label="工作面位置" type="number" min="-500" max="500" value="0" step="0.1"></label></div>
    <label class="mw-depth"><span>拉伸 / 米</span><input type="number" aria-label="拉伸尺寸" min="0.04" max="60" value="1" step="0.05"></label>
    <label class="mw-radius">路径半径 / 米<input type="number" aria-label="路径半径" min="0.002" max="20" value="0.045" step="0.005"></label>
    <label class="mw-smooth"><input type="checkbox" checked>平滑路径</label>
    <label class="mw-select">吸附<select aria-label="绘制吸附">
      <option value="0">自由</option><option value=".01">1 厘米</option><option value=".05">5 厘米</option>
      <option value=".1" selected>10 厘米</option><option value=".25">25 厘米</option><option value=".5">50 厘米</option>
      <option value="1">1 米</option></select></label>
    <label class="mw-name">颜色<input type="color" value="#b7cbdf" aria-label="绘制颜色"></label>
    <label class="mw-more"><input type="checkbox">连续绘制</label>
    <p class="mw-instructions"></p><div class="mw-draft-actions"></div>
    <p class="mw-hint">Shift 暂停吸附 · Alt 拖动旋转视图<br>滚轮缩放 · Esc 退出绘制</p>`;
  inspector.append(panel);
  const svg=document.createElementNS(ns,'svg');
  svg.setAttribute('class','mw-draft-lines');svg.setAttribute('aria-hidden','true');
  const label=document.createElement('output');label.className='mw-draft-coords';label.hidden=true;
  stage.append(svg,label);
  const get=s=>panel.querySelector(s),plane=get('select'),base=get('.mw-row-base input'),depth=get('.mw-depth input');
  const snap=get('[aria-label="绘制吸附"]'),radius=get('.mw-radius input'),smooth=get('.mw-smooth input');
  const color=get('input[type=color]'),more=get('.mw-more input'),ortho=get('.mw-ortho input');
  for(const [id,axes] of Object.entries(WORKPLANES))plane.add(new Option(axes.label,id));
  const tools=new Map();
  let kind='',points=[],hover=null,pointer=null,altDrag=false;
  const simple=()=>kind==='box'||kind==='cylinder';
  const height=()=>number(depth,1),level=()=>number(base,0);
  const guide=()=>({plane:plane.value,level:level(),snap:+snap.value,orthographic:ortho.checked});
  const projected=world=>{
    const [x,y,z]=engine().projectWork(world);
    if(z< -1||z>1||!Number.isFinite(x+y))return null;
    return [(x+1)*.5*stage.clientWidth,(1-y)*.5*stage.clientHeight];
  };
  function shape(tag,attrs){
    const el=document.createElementNS(ns,tag);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
    svg.append(el);
  }
  function refresh(){
    if(!kind||!engine())return;
    svg.replaceChildren();
    const proj=(p,h=0)=>projected(planePoint(plane.value,...p,level()+h));
    const curve=(coords,h,closed,css)=>{
      const pixels=coords.map(p=>proj(p,h));
      if(pixels.some(p=>!p))return;
      shape(closed?'polygon':'polyline',{points:pixels.map(p=>p.join(',')).join(' '),class:css});
    };
    const line=(a,b)=>{if(a&&b)shape('line',{x1:a[0],y1:a[1],x2:b[0],y2:b[1]});};
    let outline=[...points],dims='';
    if(hover&&!same(hover,points.at(-1)))outline.push(hover);
    if(simple()&&outline.length===2){
      const [[a,b],[c,d]]=outline;
      if(kind==='box'){
        outline=[[a,b],[c,b],[c,d],[a,d]];
        dims=[Math.abs(c-a),Math.abs(d-b),height()].map(metric).join(' × ')+' m';
      }else{
        const r=distance(...outline);
        outline=Array.from({length:48},(_,i)=>[a+r*Math.cos(i*Math.PI/24),b+r*Math.sin(i*Math.PI/24)]);
        dims='R '+metric(r)+' · '+metric(height())+' m';
      }
    }
    if(outline.length>=2){
      const closed=outline.length>=3&&kind!=='sweep';
      curve(outline,0,closed,'base');
      if(closed){
        curve(outline,height(),true,'roof');
        for(let i=0;i<outline.length;i+=kind==='cylinder'?12:1)line(proj(outline[i]),proj(outline[i],height()));
      }
    }
    for(const point of points){
      const p=proj(point);
      if(p)shape('circle',{cx:p[0],cy:p[1],r:3.2});
    }
    const p=hover&&proj(hover);
    if(p){
      shape('circle',{cx:p[0],cy:p[1],r:4.4,class:'cursor'});
      const visible=WORKPLANES[plane.value];
      label.textContent=dims||[visible.u,visible.v].map((k,i)=>'XYZ'[k]+' '+metric(hover[i])).join('   ')+' m';
      label.hidden=false;
      label.style.left=Math.max(5,Math.min(stage.clientWidth-label.offsetWidth-8,p[0]+17))+'px';
      label.style.top=Math.max(5,Math.min(stage.clientHeight-38,p[1]+14))+'px';
    }else label.hidden=true;
    back.disabled=!points.length;
    apply.disabled=points.length<(kind==='extrude'?3:2);
  }
  function reset(){
    if(pointer!==null&&canvas.hasPointerCapture(pointer))canvas.releasePointerCapture(pointer);
    points=[];hover=pointer=null;altDrag=false;
    refresh();
  }
  function close(){
    if(!kind)return;
    reset();kind='';panel.hidden=label.hidden=true;
    delete root.dataset.sketch;engine()?.setGuide(null);
    root.querySelector('[data-studio-action=model-draft]')?.setAttribute('aria-pressed','false');
    svg.replaceChildren();redraw();
  }
  function end(){
    if(!kind)return;
    try{
      const part=draftPart({id:'part-'+crypto.randomUUID(),kind,points,plane:plane.value,level:level(),
        height:height(),radius:number(radius,.045),smooth:smooth.checked,color:color.value});
      if(!commit(part))return;
      if(more.checked){reset();report('已添加 · 继续绘制，Esc 完成');}
      else{close();report('已添加可编辑部件 · Ctrl+Z 撤销');}
    }catch(e){report(e.message,null,true);if(simple())reset();}
  }
  function undoPoint(){points.pop();refresh();}
  const back=button('draft-back','回退一点',undoPoint,Undo2,'退一点');
  const apply=button('draft-apply','完成绘制 · Enter',end,Check,'完成');
  get('.mw-draft-actions').append(back,apply);
  const stop=button('draft-close','结束绘制 · Esc',()=>{close();report('已退出绘制');},X);
  get('.mw-heading').append(stop);
  const support=button('draft-face','将工作面放到选中部件包围盒的正轴一侧',()=>{
    const bounds=engine()?.worldBounds(current()?.id);
    if(!bounds)return report('先选择作为支撑的可见部件。',null,true);
    base.value=+bounds.max[WORKPLANES[plane.value].n].toFixed(5);
    updateGuide();report('工作面已对齐选中部件的外边界');
  },Magnet,'对齐选中');
  get('.mw-row-base').append(support);
  for(const [id,title] of Object.entries(DRAFT_TOOLS)){
    const tool=button('draft-'+id,title,()=>start(id),shapes[id],title);
    get('.mw-draft-types').append(tool);tools.set(id,tool);
  }
  function updateGuide(){
    if(!kind)return;
    for(const i of [base,depth,radius]){
      const fallback=i===base?0:i===depth?1:.045;
      i.value=Math.min(Number(i.max),Math.max(Number(i.min),number(i,fallback)));
    }
    engine()?.setGuide(guide());refresh();
  }
  plane.onchange=()=>{reset();base.value=0;updateGuide();};
  for(const item of [base,snap,depth,radius])item.onchange=updateGuide;
  ortho.onchange=()=>{hover=null;updateGuide();
    get('.mw-hint').innerHTML=ortho.checked?'右键拖动平移 · 滚轮缩放<br>Shift 暂停吸附 · Esc 退出绘制':'Shift 暂停吸附 · Alt 拖动旋转视图<br>滚轮缩放 · Esc 退出绘制';
  };
  function start(next='box'){
    const first=!kind;
    reset();kind=next;
    if(first){base.value=0;plane.value='xz';}
    panel.hidden=false;root.dataset.sketch=kind;
    root.querySelector('[data-studio-action=model-draft]')?.setAttribute('aria-pressed','true');
    support.disabled=!current()?.visible;
    get('.mw-depth').hidden=kind==='sweep';
    get('.mw-depth span').textContent=kind==='extrude'?'拉伸 / 米':'高度 / 米';
    get('.mw-smooth').hidden=get('.mw-radius').hidden=kind!=='sweep';
    back.hidden=apply.hidden=simple();
    for(const [key,el] of tools)el.setAttribute('aria-pressed',String(key===kind));
    get('.mw-instructions').textContent={
      box:'按住左键拖出底面，松开完成。',cylinder:'从圆心往外拖出半径，松开完成。',
      extrude:'依次点击轮廓的各个角，点回起点或按 Enter 拉伸。',sweep:'依次点击路径控制点，双击或按 Enter 生成实体。'
    }[kind];
    updateGuide();report('正在绘制 · '+DRAFT_TOOLS[kind]);canvas.focus({preventScroll:true});
  }
  const point=e=>{
    const r=canvas.getBoundingClientRect();
    return engine()?.workPoint(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height,plane.value,level(),e.shiftKey?0:+snap.value);
  };
  const stopEvent=e=>{e.preventDefault();e.stopImmediatePropagation();};
  canvas.addEventListener('pointerdown',e=>{
    if(!kind||e.button!==0)return;
    altDrag=e.altKey;
    if(altDrag)return;
    stopEvent(e);
    const p=point(e);
    if(!p)return report('请在工作面上绘制，或按住 Alt 调整视角。',null,true);
    hover=p;
    if(simple()){
      points=[p];pointer=e.pointerId;canvas.setPointerCapture(pointer);
    }else{
      if(kind==='extrude'&&points.length>=3&&same(points[0],p)){end();return;}
      if(!same(p,points.at(-1))&&points.length<96)points.push(p);
    }
    refresh();
  },true);
  canvas.addEventListener('pointermove',e=>{
    if(!kind||altDrag||(e.buttons&6))return;
    stopEvent(e);hover=point(e);refresh();
  },true);
  canvas.addEventListener('pointerup',e=>{
    if(!kind||e.button!==0)return;
    if(altDrag){altDrag=false;return;}
    stopEvent(e);
    if(simple()&&e.pointerId===pointer){
      const p=point(e);pointer=null;
      if(!p||same(p,points[0])){reset();report('请按住左键拖出尺寸');return;}
      points.push(p);end();
    }
  },true);
  canvas.addEventListener('pointerleave',()=>{if(kind&&pointer===null){hover=null;refresh();}});
  canvas.addEventListener('pointercancel',()=>{if(kind)reset();});
  canvas.addEventListener('dblclick',e=>{if(kind&&!simple()){stopEvent(e);end();}},true);
  function key(e){
    if(!kind||document.querySelector('dialog[open]')||e.isComposing)return;
    if(e.key==='Escape'){stopEvent(e);close();report('已退出绘制');return;}
    if(e.target.closest?.('select,input,textarea,button'))return;
    if(e.key==='Enter'&&!simple()){stopEvent(e);end();}
    if(e.key==='Backspace'||points.length&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){
      stopEvent(e);undoPoint();
    }
  }
  window.addEventListener('keydown',key,true);
  return {start,close,refresh,active:()=>!!kind,dispose(){close();window.removeEventListener('keydown',key,true);}};
}
