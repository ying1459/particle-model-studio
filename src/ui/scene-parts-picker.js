import { X, Check, Scan } from 'lucide';
import { button } from './studio-controls.js';
import { shotAt } from '../core/scene-motion.js';
import { MODEL_TYPES } from '../core/modeling-recipe.js';
import { selectionGraph, takeParts, LAYER_LABELS } from '../core/scene-parts.js';
import { worldLayers } from '../core/world-layers.js';
import { clipProject } from '../core/reel.js';

function node(tag,text,cls){
  const result=document.createElement(tag);
  if(text!==undefined)result.textContent=text;
  if(cls)result.className=cls;
  return result;
}

export function openPartsPicker({source,base,name,avoid,accept,mesh=null}){
  const extracting=!base;
  const dialog=node('dialog',undefined,'mw-parts-dialog');
  const title=mesh?'选择多件':extracting?'导出选件':'从工程取件';
  dialog.setAttribute('aria-label',title);
  dialog.innerHTML=`<header><strong></strong><span></span></header>
    <main><aside><input type="search" placeholder="搜索名称或 ID" aria-label="搜索可取部件">
      <div class="mp-bulk"></div><div class="mp-list"></div></aside>
    <section><div class="mp-title"><b>合入预览</b></div>
      <div class="mp-preview"><canvas hidden></canvas><span>勾选左侧部件或环境层</span></div>
      <div class="mp-offset"><span>整体偏移 / 米</span></div>
      <div class="mp-summary"></div><p>关联路径、牵引点、组件和内嵌模型会随选件带入。相同编号自动区分。保留目标工程的镜头和时间轴。</p></section></main>
    <footer><output role="status"></output></footer>`;
  const get=s=>dialog.querySelector(s);
  get('strong').textContent=title;get('header span').textContent=name;get('header span').title=name;
  const left=get('.mp-list'),footer=get('footer'),status=get('output'),preview=get('canvas'),note=get('.mp-preview span');
  const chosen={ids:new Set(),lights:new Set(),volumes:new Set(),layers:new Set()};
  if(source.selected&&(!mesh||source.objects.some(o=>o.id===source.selected&&o.visible)))chosen.ids.add(source.selected);
  let job=0,timer,candidate,working=false,engine,framed=true,queue=Promise.resolve();
  const blocked=value=>{
    working=value;get('main').inert=value;
    for(const b of dialog.querySelectorAll('button'))b.disabled=value;
  };
  const close=()=>{if(!working)dialog.close();};
  function failed(message){
    status.textContent=message;status.classList.add('mp-error');status.title=message;
  }
  const anchor=node('select');
  anchor.setAttribute('aria-label','网格原点');
  for(const [id,text] of [['base','底部中心 · 适合落地'],['center','几何中心 · 适合旋转'],['world','工程坐标 · 适合拼接']])anchor.add(new Option(text,id));
  async function submit(particle=false){
    if(working||!candidate)return;
    blocked(true);
    try{
      if(mesh){
        status.textContent='正在生成 '+chosen.ids.size+' 件网格…';
        if(!await mesh([...chosen.ids],anchor.value,particle)){
          blocked(false);status.textContent='已取消，选择已保留';return;
        }
      }else if(extracting){
        const data=JSON.stringify(clipProject({model:candidate.scene}));
        const a=node('a');a.download='选件_'+(candidate.scene.objects.find(o=>o.id===candidate.scene.selected)?.name||'环境').replace(/[\\/:*?"<>|]/g,'_')+'.pms';
        a.href=URL.createObjectURL(new Blob([data],{type:'application/json'}));a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),5500);
      }else await accept(candidate);
      dialog.close();
    }catch(e){blocked(false);failed(e.message);}
  }
  const ok=button('parts-apply',mesh?'导出所选 GLB':title,()=>submit(),Check,mesh?'导出 GLB':extracting?'下载 .pms':'加入当前场景');
  const copy=mesh?button('parts-particles','复制这些部件为粒子，保留建模工程',()=>submit(true),null,'复制为粒子'):null;
  get('header').append(button('parts-close','关闭',close,X));
  footer.append(button('parts-cancel','取消',close,null,'取消'),ok);
  if(copy)footer.insertBefore(copy,ok);
  const camera=button('parts-frame','在选件构图与目标镜头间切换',()=>{framed=!framed;refresh();},Scan,'定位部件');
  get('.mp-title').append(camera);
  if(mesh){
    get('section p').textContent='只输出勾选的可见网格。计算位置会使用原工程的关联部件，不自动导出它们。当前帧为静态快照，灯光、雾和动画不写入 GLB。';
    get('aside input').setAttribute('aria-label','搜索可见部件');
  }else if(extracting){
    get('.mp-title b').textContent='独立工程预览';
    get('section p').textContent='只导出选中部分及其直接依赖，另存为可编辑的 .pms。新文件使用空工程的机位与光照，不带原工程的镜头、全局曲线或光照缓存。';
  }
  const sliders=['X','Y','Z'].map(axis=>{
    const input=node('input'),label=node('label',axis);
    Object.assign(input,{type:'number',step:'.1',min:-1000,max:1000,value:0});
    input.setAttribute('aria-label','取件偏移 '+axis);
    input.oninput=()=>refresh();label.append(input);get('.mp-offset').append(label);
    return input;
  });
  let bounds;
  const centre=button('parts-origin','按选中部件实际边界居中，底部贴合当前地表',()=>{
    if(!bounds)return;
    const {min,max}=bounds;
    const shift=[-(min[0]+max[0])/2,worldLayers(candidate.scene).level-min[1],-(min[2]+max[2])/2];
    sliders.forEach((s,i)=>{s.value=+(s.valueAsNumber+shift[i]).toFixed(5);});
    refresh();
  },null,'居中落地');
  get('.mp-offset').append(centre,button('parts-restore','恢复来源工程里的位置',()=>{
    for(const s of sliders)s.value=0;
    refresh();
  },null,'原位'));
  if(mesh)get('.mp-offset').replaceChildren(node('span','网格原点'),anchor);
  let initial;
  if(mesh){
    const shot=shotAt(source,source.seconds);
    const [x,y,z]=shot.position.map((v,i)=>v-shot.target[i]);
    initial={position:[x,Math.max(y,Math.hypot(x,z)*.23),z],target:[0,0,0]};
    preview.style.touchAction='none';preview.style.cursor='grab';
    preview.title='拖动旋转 · 滚轮缩放 · 双击复位';
    get('.mp-title').append(button('parts-reset-view','还原选件视角',()=>engine?.turnParts(0,0,0,true),Scan,'复位视角'));
    let drag;
    preview.onpointerdown=e=>{
      if(e.button!==0||working)return;
      drag={x:e.clientX,y:e.clientY,id:e.pointerId};preview.setPointerCapture(e.pointerId);preview.style.cursor='grabbing';
    };
    preview.onpointermove=e=>{
      if(!drag||drag.id!==e.pointerId||working)return;
      engine?.turnParts(e.clientX-drag.x,e.clientY-drag.y);
      drag.x=e.clientX;drag.y=e.clientY;
    };
    preview.onlostpointercapture=()=>{drag=null;preview.style.cursor='grab';};
    preview.ondblclick=()=>engine?.turnParts(0,0,0,true);
    preview.addEventListener('wheel',e=>{
      e.preventDefault();
      if(!working)engine?.turnParts(0,0,Math.max(-300,Math.min(300,e.deltaY)));
    },{passive:false});
  }
  const rows=[];
  function group(key,label,data,desc){
    if(!data.length)return;
    const header=node('h4',label);left.append(header);
    for(const item of data){
      const row=node('label'),box=node('input'),label=node('span',item.name),tag=node('small');
      box.type='checkbox';box.value=item.id;box.checked=chosen[key].has(item.id);box.dataset.pick=key;
      label.title=item.name+' · '+item.id;
      const detail=desc(item);
      row.append(box,label,tag);left.append(row);
      rows.push({key,item,box,row,header,tag,detail});
      box.onchange=()=>{
        if(box.checked)chosen[key].add(item.id);else chosen[key].delete(item.id);
        refresh();
      };
    }
  }
  if(mesh)group('ids','可见部件',source.objects.filter(o=>o.visible),o=>MODEL_TYPES[o.type]);
  else{
    group('ids','部件',source.objects,o=>(o.visible?'':'隐藏 · ')+MODEL_TYPES[o.type]);
    group('lights','独立灯具',source.fixtures||[],l=>l.kind==='panel'?'面光':l.kind==='point'?'点光':'聚光');
    group('volumes','局部体积',source.volumes||[],()=> '雾体');
    const world=worldLayers(source);
    group('layers','环境层',Object.entries(LAYER_LABELS).map(([id,name])=>({id,name})),o=>
      o.id==='lighting'?'灯光':o.id==='transport'?(source.daylight?'日光':'非日光'):(world[o.id]===false?'关闭':'参数'));
  }
  const search=get('aside input');
  search.oninput=()=>{
    const q=search.value.trim().toLowerCase();
    const visible=new Set();
    for(const r of rows){
      r.row.hidden=![r.item.id,r.item.name,r.detail].join(' ').toLowerCase().includes(q);
      if(!r.row.hidden)visible.add(r.header);
    }
    for(const r of rows)r.header.hidden=!visible.has(r.header);
  };
  get('.mp-bulk').append(button('parts-all','选中筛选到的部件，不含环境',()=>{
    for(const {key,row,item} of rows)if(key==='ids'&&!row.hidden)chosen.ids.add(item.id);
    refresh();
  },null,'全选部件'),button('parts-clear','清空选择',()=>{
    Object.values(chosen).forEach(group=>group.clear());refresh();
  },null,'清空'));
  function refresh(){
    const version=++job;
    clearTimeout(timer);
    ok.disabled=centre.disabled=true;candidate=bounds=null;
    if(copy)copy.disabled=true;
    status.classList.remove('mp-error');status.textContent=status.title='';
    get('.mp-summary').textContent='';
    const options=Object.fromEntries(Object.entries(chosen).map(([key,set])=>[key,[...set]]));
    const graph=selectionGraph(source,options);
    const required=mesh?new Set():graph.required;
    for(const r of rows){
      const auto=r.key==='ids'&&required.has(r.item.id);
      r.box.disabled=auto;r.box.checked=auto||chosen[r.key].has(r.item.id);
      r.tag.textContent=auto?'关联带入':r.detail;r.row.classList.toggle('mp-auto',auto);
    }
    preview.hidden=true;note.hidden=false;
    if(!Object.values(chosen).some(set=>set.size)){
      note.textContent=mesh?'请勾选可见部件':'勾选左侧部件或环境层';return;
    }
    try{
      options.offset=sliders.map(s=>s.valueAsNumber);
      candidate=takeParts(base,source,options,avoid);
      if(mesh){
        const {scene,report}=candidate;
        // This inexpensive construction view is not the bake. Preserve
        // the source clock but omit unselected support geometry. The
        // actual GLB is baked from the workspace with all drivers live.
        const selected=new Set(options.ids.map(id=>report.ids[id]));
        for(const o of scene.objects)if(!selected.has(o.id))o.visible=false;
        Object.assign(scene,{fps:source.fps,duration:source.duration,seconds:source.seconds,pace:source.pace});
      }
    }catch(e){note.textContent='请调整选件或位置';failed(e.message);return;}
    const {scene,report}=candidate;
    const {objects,dependencies,renamed,addedAssets,addedComponents,layers,lights,volumes}=report;
    const stats=[objects+' 件（含 '+dependencies.length+' 件关联）'];
    for(const [count,label] of [[lights,'灯具'],[volumes,'雾体'],[layers.length,'环境层'],[addedComponents,'新组件'],[addedAssets,'新模型']]){
      if(count)stats.push(label+' '+count);
    }
    get('.mp-summary').textContent=stats.join('   ·   ');
    status.textContent=renamed?renamed+' 个重复部件编号已自动区分':extracting?'原工程保持不变':'仅预览 · 加入后可一次撤销';
    const ids=options.ids.map(id=>report.ids[id]).filter(id=>scene.objects.some(o=>o.id===id&&o.visible));
    camera.hidden=!!mesh||!ids.length;
    camera.setAttribute('aria-pressed',String(framed));
    get('.mp-title b').textContent=framed&&ids.length?'自由视图 · 定位选件':extracting?'新工程的成片镜头':'合入后 · 当前成片镜头';
    camera.lastChild.textContent=framed?'看成片镜头':'定位选件';
    if(mesh){
      get('.mp-title b').textContent='预览 · 拖动旋转，滚轮缩放';
      get('.mp-summary').textContent='已选 '+ids.length+' 件  ·  F'+(1+Math.round(source.seconds*source.fps))+'  ·  保留相对位置';
      status.textContent='不更改原工程和可见性';
      copy.disabled=false;
    }
    note.textContent='正在预览…';
    ok.disabled=false;
    timer=setTimeout(()=>{
      queue=queue.then(async()=>{
        const {createReelRenderer}=await import('./reel-render.js');
        if(!dialog.open||version!==job)return;
        engine??=createReelRenderer();
        const box=await engine.previewParts(scene,preview,ids,framed,initial);
        if(version===job&&dialog.open){
          bounds=box;centre.disabled=!box;
          if(mesh&&box){
            const size=box.max.map((v,i)=>+(v-box.min[i]).toFixed(2)).join(' × ');
            get('.mp-summary').textContent='已选 '+ids.length+' 件  ·  F'+(1+Math.round(source.seconds*source.fps))+'  ·  '+size+' 米';
          }
          note.hidden=true;preview.hidden=false;
        }
      }).catch(e=>{
        if(version===job&&dialog.open){note.textContent='预览未完成';failed(e.message);}
      });
    },155);
  }
  dialog.oncancel=e=>{if(working)e.preventDefault();};
  dialog.onclose=()=>{job++;clearTimeout(timer);engine?.dispose();dialog.remove();};
  document.body.append(dialog);dialog.showModal();refresh();
}
