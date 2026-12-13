import { button } from './studio-controls.js';
import { SHAPE_FIELDS, MODEL_TYPES, makeModelObject } from '../core/modeling-recipe.js';
import { estimatePart } from '../core/form-tools.js';
import { sampleRail } from '../core/scene-motion.js';
import { parseProfile, serializeProfile, roundCoord, pathBounds } from '../core/profile-path.js';
import { exportSvg, readSvg } from '../core/vector-import.js';

const ns='http://www.w3.org/2000/svg';
const mid=(a,b)=>a.map((v,i)=>roundCoord((v+b[i])*.5));
const node=(tag,attrs={})=>{
  const el=document.createElementNS(ns,tag);
  for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
  return el;
};
const fixed=v=>Number(v.toFixed(4));
const dimensions={xy:[0,1],xz:[0,2],yz:[2,1]};
export function saveData(content,name,type='application/json'){
  const url=URL.createObjectURL(new Blob([content],{type}));
  const a=document.createElement('a');a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
}

// A cancellable local draft. Edits, imports and local undo never touch the
// workspace recipe until the user accepts one validated transaction.
export function openProfileEditor(object,commit,{rail=false}={}) {
  const dialog=document.createElement('dialog');
  dialog.className='forge-draft forge-dialog';
  dialog.setAttribute('aria-label','造型编辑器');
  dialog.innerHTML=`<header><div><strong></strong><span>拖动节点或手柄 · Shift 对齐网格 · 滚轮缩放</span></div>
      <div data-zone="history"></div></header>
    <div class="forge-split">
      <section class="forge-drawing">
        <div class="forge-bar" data-zone="tools"></div>
        <svg class="forge-pad" viewBox="0 0 680 480" tabindex="0" aria-label="造型绘图区"></svg>
        <div class="forge-coordinates"><span class="grip-id"></span><div data-zone="numbers"></div>
          <label>网格 <select aria-label="绘图网格间距"><option>.01</option><option selected>.05</option><option>.1</option><option>.5</option><option>1</option></select> m</label></div>
      </section>
      <section class="forge-shape">
        <div class="forge-side-head"><strong>三维预览</strong><span>拖动旋转</span></div>
        <canvas aria-label="几何预览"></canvas>
        <div class="forge-spec"><label>成形<select aria-label="成形方式"></select></label><label class="dim"><span></span><input type="number" aria-label="成形尺寸"></label></div>
        <div class="forge-bar" data-zone="method"></div>
        <details><summary>源数据</summary><textarea spellcheck="false" aria-label="路径源数据" maxlength="24576"></textarea><div data-zone="raw"></div></details>
      </section>
    </div>
    <footer><output role="status"></output><div data-zone="submit"></div></footer>`;
  const $=q=>dialog.querySelector(q);
  const pad=$('svg'),preview=$('canvas'),output=$('output'),raw=$('textarea'),dim=$('.dim input'),kind=$('.forge-spec select');
  const source=structuredClone(object);
  let paths=parseProfile(source.profile),points=source.rail?.map(p=>p.slice())||[];
  let selection={l:0,i:0,j:0},plane='xy',factor=160,cx=0,cy=.5,drawing=false,drag,focus3d=true;
  let model=source,raf=0,view,applying=false,dirtyText=false;
  const undo=[],redo=[];
  const start=(zone,name,text,action,title=text)=>{
    const item=button('draft-'+name,title,action,null,text);
    $('[data-zone="'+zone+'"]').append(item);
    return item;
  };
  const info=(text,error=false)=>{output.textContent=text;output.classList.toggle('error',error);};
  function checkpoint(){
    undo.push(structuredClone({paths,points,selection}));
    if(undo.length>50)undo.shift();redo.length=0;
  }
  function restore(back){
    const from=back?undo:redo,to=back?redo:undo;
    if(!from.length)return;
    to.push(structuredClone({paths,points,selection}));
    ({paths,points,selection}=from.pop());
    drawing=false;fit();draw();
  }
  const undoBtn=start('history','undo','撤销',()=>restore(true));
  const redoBtn=start('history','redo','重做',()=>restore(false));
  start('history','fit','适合窗口',()=>{fit();focus3d=true;draw();});
  const axes=()=>rail?dimensions[plane]:[0,1];
  const project=p=>{
    const [x,y]=axes();return [340+(p[x]-cx)*factor,240-(p[y]-cy)*factor];
  };
  const units=([x,y])=>[cx+(x-340)/factor,cy-(y-240)/factor];
  const all=()=>rail?points:paths.flatMap(loop=>loop.flatMap(c=>c.points));
  function fit(){
    const [u,v]=axes(),list=all().map(p=>[p[u],p[v]]);
    if(!list.length)return;
    const bounds=pathBounds([list]);
    cx=(bounds.min[0]+bounds.max[0])*.5;cy=(bounds.min[1]+bounds.max[1])*.5;
    factor=Math.min(550/Math.max(bounds.width,.005),370/Math.max(bounds.height,.005));
  }
  function locate(event){
    const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(pad.getScreenCTM().inverse());
    const coords=units([p.x,p.y]),snap=Number($('.forge-coordinates select').value);
    return coords.map(v=>roundCoord(event.shiftKey?Math.round(v/snap)*snap:v));
  }
  const active=()=>rail?points[selection.i]:paths[selection.l]?.[selection.i]?.points[selection.j];
  function place(p,xy){axes().forEach((k,i)=>p[k]=xy[i]);}
  function moveTo(p){
    const saved=active();if(!saved)return;
    const old=saved.slice();
    saved.splice(0,p.length,...p);
    // A closed Bezier ring may explicitly repeat its start point. Move both
    // ends together rather than creating an unnoticed closing chord.
    if(!rail) {
      const loop=paths[selection.l],first=loop[0].points[0],last=loop.at(-1).points.at(-1);
      if(saved===first||saved===last){
        const other=saved===first?last:first;
        if(other!==saved&&old.every((v,i)=>Math.abs(v-other[i])<1e-7))other.splice(0,p.length,...p);
      }
    }
  }
  const addBtn=start('tools','append','加点',()=>{drawing=!drawing;draw();},'点击空白处添加节点，完成后再按一次');
  start('tools','new','重画',()=>{
    checkpoint();paths=rail?paths:[[]];points=rail?[]:points;
    selection={l:0,i:-1,j:0};drawing=true;draw();
  });
  if(!rail){
    start('tools','hole','子轮廓',()=>{
      checkpoint();paths.push([]);selection={l:paths.length-1,i:-1,j:0};drawing=true;draw();
    },'在轮廓内画孔，或在外部画另一片形体');
    for(const [op,label] of [['L','直线'],['Q','弧线'],['C','贝塞尔']])start('tools','to-'+op,label,()=>{
      const {l,i}=selection;
      const loop=paths[l];
      if(!loop||loop.length<2||i<0)return;
      checkpoint();
      const index=i===0?loop.length:i;
      const from=loop[index-1].points.at(-1),to=loop[i].points.at(-1).slice();
      if(from.every((n,k)=>n===to[k]))return;
      const c=mid(from,to),normal=[(from[1]-to[1])*.16,(to[0]-from[0])*.16];
      const shift=p=>p.map((v,k)=>roundCoord(v+normal[k]));
      const values=op==='L'?[to]:op==='Q'?[shift(c),to]:[shift(mid(from,c)),shift(mid(c,to)),to];
      loop[index]={op,points:values};
      selection={l,i:index,j:values.length-1};drawing=false;draw();
    },'将进入所选节点的边改成'+label);
  }else{
    const select=document.createElement('select');
    select.setAttribute('aria-label','路径投影');
    for(const [key,label] of [['xy','正视 XY'],['xz','俯视 XZ'],['yz','侧视 ZY']])select.add(new Option(label,key));
    select.onchange=()=>{plane=select.value;fit();draw();};
    $('[data-zone=tools]').append(select);
  }
  start('tools','split','插点',()=>{
    const {l,i}=selection;
    if(!active())return;
    checkpoint();
    if(rail){
      if(points.length<2)return;
      const index=Math.min(i+1,points.length-1);
      points.splice(index,0,mid(points[index-1],points[index]));selection.i=index;
    } else {
      const loop=paths[l],a=loop[i].points.at(-1);
      const next=loop[i+1]||{op:'L',points:[loop[0].points[0]]};
      const [b,c,d]=next.points;
      const commands=[];
      if(next.op==='C'){
        const p=mid(a,b),q=mid(b,c),r=mid(c,d),s=mid(p,q),t=mid(q,r);
        commands.push({op:'C',points:[p,s,mid(s,t)]},{op:'C',points:[t,r,d]});
      } else if(next.op==='Q'){
        const p=mid(a,b),q=mid(b,c);commands.push({op:'Q',points:[p,mid(p,q)]},{op:'Q',points:[q,c]});
      } else commands.push({op:'L',points:[mid(a,b)]},next);
      if(i+1===loop.length)commands.pop();
      loop.splice(i+1,1,...commands);selection={l,i:i+1,j:commands[0].points.length-1};
    }
    drawing=false;draw();
  });
  function remove(){
    const {l,i}=selection;
    if(!active())return;
    checkpoint();
    if(rail){points.splice(i,1);selection.i=Math.min(i,points.length-1);}
    else {
      const loop=paths[l];loop.splice(i,1);
      if(loop.length)loop[0]={op:'M',points:[loop[0].points.at(-1)]};
      else if(paths.length>1)paths.splice(l,1);
      selection={l:Math.min(l,paths.length-1),i:Math.max(0,Math.min(i-1,loop.length-1)),j:0};
    }
    draw();
  }
  start('tools','delete','删点',remove);
  if(!rail)start('tools','remove-loop','删轮廓',()=>{
    checkpoint();paths.splice(selection.l,1);if(!paths.length)paths=[[]];selection={l:0,i:0,j:0};draw();
  });
  for(const type of rail?['sweep']:['extrude','revolve','sweep'])kind.add(new Option(MODEL_TYPES[type],type));
  kind.value=source.type;kind.disabled=rail;
  function dimension(value){
    const [text,min,max,step]=SHAPE_FIELDS[kind.value];
    $('.dim span').textContent=text;
    Object.assign(dim,{min,max,step,value});
  }
  dimension(source.shape);
  kind.onchange=()=>{
    dimension(kind.value===source.type?source.shape:SHAPE_FIELDS[kind.value][4]);
    focus3d=true;draw();
  };
  dim.onchange=()=>{focus3d=true;draw();};
  if(!rail){
    const input=document.createElement('input');
    input.type='file';input.hidden=true;input.accept='.svg';dialog.append(input);
    input.onchange=async()=>{
      const file=input.files[0];input.value='';if(!file)return;
      try{
        if(file.size>262144)throw Error('SVG 超过 256 KiB。');
        const result=parseProfile(readSvg(await file.text()));
        checkpoint();paths=result;selection={l:0,i:0,j:0};fit();focus3d=true;draw();
      }catch(e){info(e.message,true);}
    };
    start('method','import','读入 SVG',()=>input.click());
    start('method','save','导出 SVG',()=>{
      try{saveData(exportSvg(serializeProfile(paths)),source.id+'.svg','image/svg+xml');}catch(e){info(e.message,true);}
    });
    start('method','flip','左右翻转',()=>{
      const bounds=pathBounds([all()]);checkpoint();
      for(const p of all())p[0]=roundCoord(bounds.max[0]+bounds.min[0]-p[0]);draw();
    });
  } else {
    start('method','reverse','反向',()=>{checkpoint();points.reverse();selection.i=0;draw();});
  }
  raw.oninput=()=>{dirtyText=true;ok.disabled=true;info('点击「读取源数据」更新预览。');};
  start('raw','raw','读取源数据',()=>{
    try{
      if(rail){
        const value=JSON.parse(raw.value);
        makeModelObject('sweep',source.id,{...source,rail:value});
        checkpoint();points=value;
      }else{const next=parseProfile(raw.value);checkpoint();paths=next;}
      selection={l:0,i:0,j:0};dirtyText=false;focus3d=true;fit();draw();
    }catch(e){info(e.message,true);}
  });
  start('submit','cancel','取消',()=>dialog.close());
  const ok=start('submit','accept','应用造型',async()=>{
    if(!model||applying||dirtyText)return;
    applying=true;
    try{if(await commit(model)!==false)dialog.close();}
    catch(e){info(e.message,true);}
    finally{applying=false;}
  });
  const coordinates=$('[data-zone=numbers]');
  for(let i=0;i<(rail?3:2);i++){
    const label=document.createElement('label'),input=document.createElement('input');
    label.textContent='XYZ'[i];
    input.setAttribute('aria-label','节点'+'XYZ'[i]);input.type='number';input.step='.01';
    input.onchange=()=>{
      if(!active()||!Number.isFinite(input.valueAsNumber))return draw();
      checkpoint();const p=active().slice();p[i]=input.valueAsNumber;moveTo(p);draw();
    };
    label.append(input);coordinates.append(label);
  }

  function refresh(){
    raf=0;
    try{
      const type=kind.value;
      if(!rail&&paths.some(loop=>loop.length<2))throw Error('在画板上点击添加节点，轮廓会自动闭合。');
      const shape=dim.valueAsNumber,[,min,max,step]=SHAPE_FIELDS[type];
      if(!Number.isFinite(shape)||shape<min||shape>max||step===1&&!Number.isInteger(shape))throw Error('成形尺寸范围：'+min+'～'+max);
      const edit={...source,profile:serializeProfile(paths),shape};
      if(type==='sweep'&&(rail||points.length))edit.rail=points;
      const next=makeModelObject(type,source.id,edit);
      if(estimatePart(next)>1500000)throw Error('细节过多，请简化轮廓。');
      const tris=view?.show(next,focus3d);focus3d=false;
      model=next;
      ok.disabled=dirtyText;
      const n=rail?points.length+' 个路径点':paths.length+' 条轮廓';
      info(dirtyText?'请读取修改后的源数据。':drawing?'点击继续加点，再按「加点」结束绘制。':n+(tris?' · '+tris.toLocaleString()+' 个三角面':''));
    }catch(e){model=null;ok.disabled=true;info(e.message,true);}
  }
  function draw(){
    pad.replaceChildren();
    const unit=Number($('.forge-coordinates select').value);
    let step=factor*unit;while(step<15)step*=2;
    const origin=project([0,0,0]);
    for(let i=0;i<2;i++)for(let x=(origin[i]%step+step)%step;x<=(i?480:680);x+=step){
      pad.append(node('path',{d:i?'M0 '+x+'H680':'M'+x+' 0V480',class:'forge-gridline'}));
    }
    pad.append(node('path',{d:'M0 '+origin[1]+'H680 M'+origin[0]+' 0V480',class:'forge-axes'}));
    function grip(pt,l,i,j,control=false){
      const [cx,cy]=project(pt);
      const chosen=selection.l===l&&selection.i===i&&selection.j===j;
      pad.append(node('circle',{cx,cy,r:chosen?6.5:control?4:5,class:'forge-grip'+(control?' handle':'')+(chosen?' active':''),'data-grip':[l,i,j].join(':')}));
    }
    if(rail){
      const xy=points.map(project);
      if(points.length>=2){
        pad.append(node('polyline',{points:xy.join(' '),class:'forge-guide'}));
        pad.append(node('polyline',{points:sampleRail({...source,rail:points}).map(project).join(' '),class:'forge-edge'}));
      }
      points.forEach((p,i)=>grip(p,0,i,0));
    }else{
      const d=paths.filter(l=>l.length).map(loop=>loop.map(c=>c.op+c.points.map(project).join(' ')).join(' ')+'Z').join(' ');
      if(d)pad.append(node('path',{d,class:'forge-fill','fill-rule':'evenodd'}));
      for(const [l,loop] of paths.entries())for(const [i,c] of loop.entries()){
        if(c.points.length>1)pad.append(node('polyline',{class:'forge-guide',points:[loop[i-1].points.at(-1),...c.points].map(project).join(' ')}));
        c.points.forEach((p,j)=>grip(p,l,i,j,j+1<c.points.length));
      }
    }
    const selected=active();
    $('.grip-id').textContent=selected?(rail?'路径':(selection.l+1)+' 号轮廓')+' · '+(selection.i+1):'未选点';
    coordinates.querySelectorAll('input').forEach((input,i)=>{input.disabled=!selected;input.value=selected?fixed(selected[i]):'';});
    if(!dirtyText)raw.value=rail?JSON.stringify(points):serializeProfile(paths);
    undoBtn.disabled=!undo.length;redoBtn.disabled=!redo.length;
    pad.classList.toggle('drawing',drawing);addBtn.setAttribute('aria-pressed',String(drawing));
    ok.disabled=true;
    if(!raf)raf=requestAnimationFrame(refresh);
  }
  pad.onpointerdown=e=>{
    if(e.button!==0&&e.button!==1)return;
    const grip=e.target.dataset.grip;
    if(grip&&e.button===0){
      const [l,i,j]=grip.split(':').map(Number);selection={l,i,j};drag={grip:true,changed:false};
    }else if(drawing&&e.button===0){
      checkpoint();const xy=locate(e);
      if(rail){
        const p=points.at(-1)?.slice()||[0,0,0];place(p,xy);points.push(p);
        selection={l:0,i:points.length-1,j:0};
      }else{
        const loop=paths[selection.l];loop.push({op:loop.length?'L':'M',points:[xy]});
        selection.i=loop.length-1;selection.j=0;
      }
    }else drag={pan:true,xy:locate(e)};
    pad.setPointerCapture(e.pointerId);pad.focus();draw();
  };
  pad.onpointermove=e=>{
    if(!drag||!pad.hasPointerCapture(e.pointerId))return;
    const xy=locate(e);
    if(drag.pan){cx+=drag.xy[0]-xy[0];cy+=drag.xy[1]-xy[1];}
    if(drag.grip&&active()){
      if(!drag.changed){checkpoint();drag.changed=true;}
      const p=active().slice();place(p,xy);moveTo(p);
    }
    draw();
  };
  pad.onlostpointercapture=pad.onpointercancel=pad.onpointerup=()=>{drag=null;};
  pad.onwheel=e=>{
    e.preventDefault();
    const before=locate(e);factor=Math.max(.28,Math.min(250000,factor*Math.exp(-e.deltaY*.0015)));
    const after=locate(e);cx+=before[0]-after[0];cy+=before[1]-after[1];draw();
  };
  $('.forge-coordinates select').onchange=draw;
  dialog.onkeydown=e=>{
    if(e.target.matches('textarea,input'))return;
    if((e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){
      e.preventDefault();restore(e.key.toLowerCase()==='z'&&!e.shiftKey);
    }else if(e.key==='Delete')remove();
    else if(e.key==='Enter'&&drawing){e.preventDefault();drawing=false;draw();}
  };
  dialog.onclose=()=>{cancelAnimationFrame(raf);view?.dispose();dialog.remove();};
  $('header strong').textContent=rail?'编辑空间路径':'绘制截面';
  document.body.append(dialog);dialog.showModal();fit();draw();
  import('./form-preview.js').then(({createFormPreview})=>{
    if(dialog.open){view=createFormPreview(preview);focus3d=true;draw();}
  }).catch(e=>info('预览启动失败：'+e.message,true));
  return dialog;
}
