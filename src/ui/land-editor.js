import { Check, X, Plus, Copy, Trash2, Undo2, Redo2, Mountain, Camera, Map, Eye, EyeOff } from 'lucide';
import { button, icon } from './studio-controls.js';
import { measuredLandBudget } from '../core/elevation.js';
import {prepareGround} from '../modeling/ground-images.js';
import { changeCoverKind, growCover, COVER_FIELDS, GROWTH_FIELDS, LEAF_FORMS, isTree, isBranchingTree, ZONE_FIELDS, coverZone, remainingShare, GROWTH, LAND_FIELDS, LAND_LIMITS, PAD_FIELDS, PATH_FIELDS, normalizeLand, landCover } from '../core/landform.js';
import { stampHeight, resizeHeights, coverFeedback } from '../core/elevation.js';
import { SHAPE_FIELDS } from '../core/modeling-recipe.js';
import { createLandMap } from './land-map.js';
import './land-editor.css';

const el=(tag,cls='',text='')=>{
  const node=document.createElement(tag);node.className=cls;node.textContent=text;return node;
};
const tabs={heights:'高程',material:'岩土与雪',pads:'整地',paths:'路径',layers:'覆盖'};
const types={pads:'场地',paths:'路径',layers:'覆盖层'};
const fmt=x=>+x.toFixed(4);
const short=x=>Math.round(x).toLocaleString('zh-CN');
export function landInfo(o){
  const {heights,pads,paths,layers}=o.terrain;
  return heights[0].length+' × '+heights.length+' 高程点 · '+pads.length+' 处整地 · '+paths.length+' 条路径 · '+layers.length+' 层覆盖';
}

export function editLand(host,part,initial='heights',selected=0){
  host.pause();host.end();
  const scene=host.state(),others=scene.objects.filter(p=>p.id!==part.id);
  const dlg=el('dialog','land-editor');
  dlg.setAttribute('aria-label','地形编辑器');
  dlg.innerHTML=`<header><div class="le-title"><strong>地形编辑器</strong><span></span></div>
      <div class="le-history"></div><nav></nav></header>
    <main><section class="le-work"><div class="le-tools"></div>
      <div class="le-board"><canvas aria-label="地形俯视图"></canvas><img alt="当前镜头预览" hidden></div>
      <div class="le-readout"><span></span><output></output></div>
    </section><aside><div class="le-tabs" role="tablist"></div><div class="le-inspect"></div></aside></main>
    <footer><div class="le-stats"></div><output role="status"></output></footer>`;
  const q=s=>dlg.querySelector(s),canvas=q('canvas'),screen=q('img'),tools=q('.le-tools'),panel=q('.le-inspect'),status=q('footer output');
  q('.le-title').prepend(icon(Mountain,19));q('.le-title span').textContent=part.name;
  let draft=structuredClone(part),tab=initial,index=selected,tool='raise',radius=1.65,strength=.5,level=0,point=0;
  let cell=[0,0],drag=null,preview=false,refreshing=false,stamp=0;
  const undo=[],redo=[];
  const map=createLandMap(canvas,()=>({draft,tab,index,tool,radius,cell,point,sculpting:!!drag&&tab==='heights'}),scene,q('.le-readout output'),metric=>{
    const output=q('.le-forecast');
    if(!output)return;
    output.classList.toggle('le-empty',!!metric&&!metric.placed);
    output.textContent=metric?'生成 '+short(metric.placed)+' / '+short(metric.attempts)+'　'+coverFeedback(metric):'覆盖层已关闭';
    output.title='使用实际三角面和散布种子，图中最多标出前 1,300 个落点。';
    const report=q('.le-zone-report'),zone=metric?.zones?.[point];
    if(report)report.textContent=zone?'选区 '+short(zone.placed)+' / '+short(zone.attempts):'';
  });
  const make=(key,title,fn,shape=null,value=title)=>button('land-'+key,title,fn,shape,value);
  const save=make('apply','应用地形',commit,Check),close=make('cancel','取消',()=>dlg.close());
  const back=make('undo','撤销本次编辑中的上一步',()=>travel(undo,redo),Undo2,'');
  const forward=make('redo','重做',()=>travel(redo,undo),Redo2,'');
  const top=make('top','俯视编辑',()=>setPreview(false),Map);
  const camera=make('preview','试渲成片镜头',proof,Camera);
  const fit=make('fit','复位俯视图 · 滚轮缩放，Alt 或中键拖动平移',()=>map.reset(),null,'复位');
  q('.le-readout').append(fit);
  q('header nav').append(top,camera,make('close','关闭',()=>dlg.close(),X,''));
  q('.le-history').append(back,forward);
  q('footer').append(close,save);
  for(const [id,title] of Object.entries(tabs)){
    const b=make('tab-'+id,title,()=>{tab=id;index=0;point=0;setPreview(false);render();});
    b.setAttribute('role','tab');b.dataset.tab=id;q('.le-tabs').append(b);
  }
  function getList(){return draft.terrain[tab];}
  function snapshot(){return {draft:structuredClone(draft),tab,index,point,cell:cell.slice()};}
  function push(item){
    undo.push(item);if(undo.length>48)undo.shift();redo.length=0;
  }
  function travel(from,to){
    if(!from.length||refreshing)return;
    to.push(snapshot());({draft,tab,index,point,cell}=from.pop());setPreview(false);changed(true,false);
  }
  function changed(refresh=true,keep=true){
    stamp++;status.textContent='';back.disabled=!undo.length;forward.disabled=!redo.length;
    const {terrain:t}=draft;
    try{
      const sum=measuredLandBudget([...others,draft]).landscape;
      const stats=q('.le-stats');
      stats.textContent='地形  '+short(sum.samples)+' 顶点  /  '+short(sum.triangles)+' 面'+(sum.candidateTriangles?' · 按落点':'上限');
      stats.title=(sum.candidateTriangles?'已按 '+sum.placed+' 个实际落点复核，':'')+'地形面数余量至少 '+(LAND_LIMITS.triangles-sum.triangles)+'。';
      save.disabled=false;
    }catch(e){status.textContent=e.message;save.disabled=true;}
    if(preview)setPreview(false);
    if(refresh)render(keep);else map.update(true);
    q('.le-readout span').textContent='XZ 俯视   '+fmt(draft.shape)+' × '+fmt(t.length)+' m';
  }
  function change(fn,refresh=true,keep=true){
    const before=snapshot();
    try{
      fn();push(before);changed(refresh,keep);
    }catch(e){draft=before.draft;status.textContent=e.message;render(true);}
  }
  function checkSource(){
    if(host.state()!==scene||host.current()?.id!==part.id)throw Error('工程已变化，请重新打开地形编辑器。');
  }
  function request(){
    checkSource();
    return {objects:[{id:draft.id,shape:draft.shape,color:draft.color,terrain:normalizeLand(draft.terrain)}]};
  }
  async function commit(){
    if(refreshing||save.disabled)return;
    const revision=stamp;
    try{
      const plan=request();
      if(draft.terrain.microDetail){
        refreshing=true;status.textContent='加载本地地表材质…';
        await prepareGround(plan);
        if(!dlg.open||revision!==stamp)return;
        checkSource();
      }
      host.patch(plan,'编辑地形',{raise:true});dlg.close();
    }catch(e){status.textContent=e.message;}
    finally{refreshing=false;}
  }
  function setPreview(show){
    preview=show;canvas.hidden=show;screen.hidden=!show;
    fit.hidden=show;q('.le-readout output').hidden=show;
    q('.le-readout span').textContent=show?'当前成片镜头 · 修改参数后重新试渲':'XZ 俯视   '+fmt(draft.shape)+' × '+fmt(draft.terrain.length)+' m';
    tools.hidden=show;dlg.classList.toggle('has-proof',show);
    top.classList.toggle('is-on',!show);camera.classList.toggle('is-on',show);
    if(!show)map.update(true);
  }
  async function proof(){
    if(refreshing)return;
    const revision=stamp;
    try{
      const plan=request();refreshing=true;camera.disabled=true;status.textContent='正在试渲当前镜头…';
      const result=await host.landPreview(plan);
      if(!dlg.open||revision!==stamp)return;
      if(!result?.dataUrl)throw Error('当前镜头试渲失败。');
      screen.src=result.dataUrl;setPreview(true);status.textContent='试渲未写入工程';
    }catch(e){status.textContent=e.message;}
    finally{refreshing=false;camera.disabled=false;}
  }
  function label(title,node,parent=panel){
    const row=el('label','le-field');row.append(el('span','',title),node);
    node.setAttribute('aria-label',title);parent.append(row);return node;
  }
  function note(text,parent=panel){parent.append(el('p','',text));}
  function title(text){panel.append(el('h4','',text));}
  function num(title,value,min,max,step,fn,parent=panel){
    const input=el('input');
    Object.assign(input,{type:'number',value:fmt(value),min,max,step});
    input.onchange=()=>{
      const v=input.valueAsNumber;
      if(!Number.isFinite(v)||v<min||v>max||step===1&&!Number.isInteger(v)){
        status.textContent=title+'：请输入 '+min+'–'+max+(step===1?' 的整数':' 范围内的值');input.value=fmt(value);
        return;
      }
      fn(v);
    };
    return label(title,input,parent);
  }
  function color(o,key,name){
    const input=el('input');input.type='color';input.value=o[key];
    input.onchange=()=>change(()=>{o[key]=input.value;},false);label(name,input);
  }
  function toggle(o,key,name){
    const input=el('input');input.type='checkbox';input.checked=o[key];
    input.onchange=()=>change(()=>{o[key]=input.checked;});label(name,input);
  }
  function slider(o,key,spec){
    const [name,min,max,step]=spec;
    const row=el('div','le-slider'),range=el('input'),wrap=el('div');
    Object.assign(range,{type:'range',min,max,step,value:o[key]});
    const n=num(name,o[key],min,max,step,v=>change(()=>{o[key]=v;range.value=v;},false),wrap);
    range.setAttribute('aria-label',name+'滑块');range.oninput=()=>{n.value=range.value;};
    range.onchange=()=>change(()=>{o[key]=range.valueAsNumber;},false);
    row.append(el('span','',name),range,n);panel.append(row);
  }
  const sliders=(o,keys,specs=LAND_FIELDS)=>keys.forEach(k=>slider(o,k,specs[k]));
  function combo(title,values,selected,fn,parent=panel){
    const pick=el('select');
    for(const [id,name] of Object.entries(values))pick.add(new Option(name,id));
    pick.value=selected;pick.onchange=()=>fn(pick.value);return label(title,pick,parent);
  }
  function heights(t){
    const grid=t.heights,n=grid[0].length,m=grid.length;
    cell=[Math.min(cell[0],n-1),Math.min(cell[1],m-1)];
    for(const [id,name] of Object.entries({raise:'抬高',lower:'压低',smooth:'平滑',level:'定高',point:'选点'})){
      const b=make('brush-'+id,name,()=>{tool=id;setPreview(false);render(true);});
      b.classList.toggle('is-on',tool===id);tools.append(b);
    }
    if(tool!=='point')num('半径',radius,.75,16,.05,v=>{radius=v;map.update();},tools);
    if(tool==='raise'||tool==='lower'||tool==='point')num('力度',strength,.001,100,.05,v=>{strength=v;},tools);
    if(tool==='level')num('标高',level,-500,500,.01,v=>{level=v;},tools);
    title('控制点');
    const field=num('第 '+(cell[1]+1)+' 行 · 第 '+(cell[0]+1)+' 列',grid[cell[1]][cell[0]],-500,500,.01,
      v=>change(()=>{grid[cell[1]][cell[0]]=v;},false));
    field.dataset.elevation='y';
    const row=el('div','le-duo');panel.append(row);
    const resize=(w,h)=>change(()=>{t.heights=resizeHeights(grid,w,h);});
    num('列数',n,2,LAND_LIMITS.axis,1,v=>resize(v,m),row);num('行数',m,2,LAND_LIMITS.axis,1,v=>resize(n,v),row);
    note(tool==='point'?'点击高程点精确输入，或按住上下拖动。':'按住拖动绘制。半径按网格间距计算；力度单位为米。Shift 反转抬高与压低。');
    title('地形范围');
    slider(draft,'shape',SHAPE_FIELDS.terrain);sliders(t,['length','resolution']);
    title('山脊与侵蚀');
    sliders(t,['seed','relief','period','ridge','warp','persistence','octaves','stretch','bearing','erosion','talus']);
    note('水蚀按实际网格搬运泥沙，再整地、切路。休止角越小，陡坡越容易堆积碎石。');
  }
  function material(t){
    tools.append(el('span','','俯视图为坡度与高程示意，材质效果请试渲。'));
    title('岩土分层');
    color(draft,'color','基底');color(t,'rock','裸岩');sliders(t,['cliff','grain','strata','dip']);
    sliders(t,['microDetail','textureScale']);
    note('实拍肌理为土路、草地和碎岩增加凹凸与粗糙度变化。草地跟随弧叶草甸的实际落点。设为 0 保留原材质。');
    title('积雪');
    toggle(t,'snow','覆盖积雪');
    if(t.snow){color(t,'snowColor','雪色');sliders(t,['snowLine','snowFade','snowSlope','snowDrift']);}
    note('雪线是部件局部高度。坡度越大，岩壁越难积雪；低洼处积雪稍厚。背风积雪沿山脊走向分配，负值反向。');
  }
  function freshKey(list){
    let n=1;while(list.some(r=>r.id==='stroke-'+n))n++;
    return 'stroke-'+n;
  }
  function add(kind,copy=false){
    const list=getList(),t=draft.terrain;
    if(list.length>=LAND_LIMITS[tab]){status.textContent=types[tab]+'达到上限。';return;}
    change(()=>{
      let item;
      if(copy){
        item=structuredClone(list[index]);item.name=item.name.slice(0,36)+' 副本';
        if(tab==='paths')item.id=freshKey(list);
        if(tab==='layers')item.seed=item.seed%99999+1;
      }else if(tab==='pads'){
        item=normalizeLand({pads:[{width:fmt(Math.max(.02,draft.shape*.18)),length:fmt(t.length*.18)}]}).pads[0];
      }else if(tab==='paths'){
        const x=fmt(draft.shape*.18);
        item=normalizeLand({paths:[{id:freshKey(list),points:[[-x,0],[x,0]]}]}).paths[0];
      }else{
        const tree=isTree(kind);
        item=landCover({kind,size:tree?4:.32,count:tree?32:kind==='blade'||kind==='meadow'?2200:180,seed:list.length+1,
          ...(isBranchingTree(kind)&&{color:'#30402a',accent:'#839451',detail:3}),
          ...(kind==='meadow'&&{color:'#24471d',accent:'#91a65a',detail:3,size:.37,lean:.38})});
      }
      point=0;index=list.length;list.push(item);
    },true,false);
  }
  function listTools(list){
    const bar=el('div','le-actions');
    const p=list[index],name=types[tab];
    if(tab==='layers'){
      const choice=el('select');choice.setAttribute('aria-label','添加覆盖类型');
      for(const [id,n] of Object.entries(GROWTH))choice.add(new Option(n,id));
      bar.append(choice,make('add','新增'+name,()=>add(choice.value),Plus,'新增'));
    }else bar.append(make('add','新增'+name,()=>add(),Plus));
    if(p){
      bar.append(make('copy','复制'+name,()=>add('',true),Copy,''),
        make('remove','删除'+name,()=>change(()=>{
          list.splice(index,1);index=Math.max(0,index-1);point=0;
        },true,false),Trash2,''));
    }
    panel.append(bar);
    if(!p)return;
    const items=el('div','le-list');
    list.forEach((row,i)=>{
      const wrap=el('div',i===index?'selected':'');
      const n=make('row-'+i,row.name,()=>{index=i;point=0;setPreview(false);render(true);},null);
      const small=el('small','',tab==='layers'?short(row.count):tab==='paths'?row.points.length+' 点':row.level?fmt(row.height)+' m':'留空');
      const toggle=make('toggle-'+i,(row.enabled?'隐藏':'显示')+row.name,()=>change(()=>{row.enabled=!row.enabled;}),row.enabled?Eye:EyeOff,'');
      wrap.append(n,small,toggle);items.append(wrap);
    });
    panel.append(items);
    if(tab==='layers'){
      panel.append(el('output','le-forecast','计算中…'));
      const updated=list.map(growCover);
      const count=updated.filter((layer,i)=>layer!==list[i]).length;
      if(count){
        const grow=make('grow','条叶转弧叶草甸，乔木转 EZ-Tree 分枝。保留落点、精度和颜色，可撤销。',()=>change(()=>{
          // Read current slider values, not a stale copy from render().
          draft.terrain.layers=list.map(growCover);
        }),null,'本地形 · 转为自然树草（'+count+' 层）');
        grow.classList.add('le-growth');
        panel.append(grow);
      }
    }
    items.scrollTop=Math.max(0,(index-2)*30);
    const input=el('input');input.value=p.name;input.maxLength=40;input.type='text';
    input.onchange=()=>change(()=>{p.name=input.value.trim()||p.name;});label('名称',input);
  }
  function area(layer){
    const zones=layer.zones||[];
    point=Math.min(point,zones.length);
    const p=point?zones[point-1]:layer;
    const remaining=remainingShare(zones);
    const bar=el('div','le-actions le-zones');
    const choose=el('select');choose.setAttribute('aria-label','投放分区');
    choose.add(new Option('主区 · '+fmt(remaining+zones.reduce((n,z)=>n+(z.enabled?0:z.share),0))+'%','0'));
    for(const [i,z] of zones.entries())choose.add(new Option(z.name+(z.enabled?' · '+fmt(z.share)+'%':' · 已关'),String(i+1)));
    choose.value=String(point);choose.onchange=()=>{point=Number(choose.value);render(true);};
    const extra=make('add-zone','在同一投放上限内添加分区',()=>change(()=>{
      const zone=coverZone({x:p.x,z:p.z,angle:p.angle,oval:p.oval,
        width:fmt((p.width||draft.shape)*.4),length:fmt((p.length||draft.terrain.length)*.4),
        share:Math.min(15,remaining)},zones.length);
      layer.zones=[...zones,zone];point=layer.zones.length;
    }),Plus,'分区');
    extra.disabled=remaining<.1||zones.length>=LAND_LIMITS.zones;
    bar.append(choose,extra);
    if(point)bar.append(make('remove-zone','移除分区，额度退回主区',()=>change(()=>{
      zones.splice(point-1,1);if(!zones.length)delete layer.zones;point=0;
    }),Trash2,''));
    panel.append(bar);
    if(!zones.length)return p;
    if(point){
      const title=el('input');title.type='text';title.maxLength=40;title.value=p.name;
      title.onchange=()=>change(()=>{p.name=title.value.trim()||p.name;});label('分区名称',title);
      const row=el('div','le-duo');panel.append(row);
      const max=fmt(remaining+p.share);
      num('分区占比 / %',p.share,.1,max,.1,value=>change(()=>{p.share=value;}),row);
      num('分区倍率',p.scale,ZONE_FIELDS.scale[1],Math.min(3,120/layer.size),.01,value=>change(()=>{p.scale=value;},false),row);
      toggle(p,'enabled','使用分区');
    }
    tools.append(el('span','le-zone-report'));
    note('共享同一投放上限。占比按筛选前的候选数分配，关闭分区会把额度退回主区。');
    return p;
  }
  function region(layer){
    const specs=tab==='pads'?PAD_FIELDS:COVER_FIELDS;
    title('范围 / 局部 XZ');
    const p=tab==='layers'?area(layer):layer;
    for(const [a,b] of [['x','z'],['width','length']]){
      const row=el('div','le-duo');panel.append(row);
      for(const k of [a,b]){
        const [label,min,max,step]=specs[k];
        const n=num(label,p[k],min,max,step,v=>change(()=>{p[k]=v;},false),row);
        n.dataset.region=k;
      }
    }
    sliders(p,['angle','feather'],specs);toggle(p,'oval','椭圆形');
    if(tab==='pads'){
      title('整地');toggle(p,'level','平整高程');
      if(p.level)slider(p,'height',PAD_FIELDS.height);
      toggle(p,'clear','避让植被与岩石');
      note('整地在高程和山脊扰动之后计算，按列表从上到下覆盖。关闭平整可只留出空地。');
      return;
    }
    note('范围宽或深为 0 时，使用整块地形对应的尺寸。羽化在范围内侧生效。');
    title('覆盖与尺度');
    combo('生成类型',GROWTH,layer.kind,kind=>change(()=>{
      getList()[index]=changeCoverKind(layer,kind);
    }));
    color(layer,'color','暗色');color(layer,'accent','亮色');
    sliders(layer,['count','seed','size','variation','spread','detail','sink'],COVER_FIELDS);
    if(isTree(layer.kind)){
      color(layer,'barkColor','树皮');
      sliders(layer,['trunk','fullness','leafSize','crownBias','breakup'],COVER_FIELDS);
      if(isBranchingTree(layer.kind)){
        title('分枝生长');
        combo('叶片形态',LEAF_FORMS,layer.leafStyle,v=>change(()=>{layer.leafStyle=v;}));
        sliders(layer,Object.keys(GROWTH_FIELDS),GROWTH_FIELDS);
        note('张角控制主枝展开；向光生长让枝梢上扬。修改分枝不会重新散布树根。');
      }
    }
    note('精度 1–2 用于远景，3 用于中近景，4 用于特写。高精度尽量只覆盖镜头前方的小范围。');
    if(layer.kind==='reed'||layer.kind==='meadow')sliders(layer,['leafSize','fullness'],COVER_FIELDS);
    if(layer.kind==='bloom')sliders(layer,['leafSize'],COVER_FIELDS);
    if(layer.kind!=='crag')sliders(layer,['wind','windAngle'],COVER_FIELDS);
    sliders(layer,['lean'],COVER_FIELDS);
    title('分布限制');
    toggle(layer,'respect','遵守避让区');
    sliders(layer,['slope','minY','maxY','cluster','patch'],COVER_FIELDS);
    note('投放上限是筛选前的候选数。坡度、标高、聚簇、场地和路径可减少实际数量。');
  }
  function path(p){
    title('路径点 · '+p.id);
    const points=p.points;
    point=Math.min(point,points.length-1);
    const bar=el('div','le-actions');
    bar.append(make('prev','上一个点',()=>{point=(point+points.length-1)%points.length;render(true);},null,'上一个'),
      el('span','',(point+1)+' / '+points.length),
      make('next','下一个点',()=>{point=(point+1)%points.length;render(true);},null,'下一个'));
    const remove=make('remove-point','移除当前点',()=>change(()=>{points.splice(point,1);}),Trash2,'');remove.disabled=points.length<3;
    bar.append(remove);panel.append(bar);
    const row=el('div','le-duo');panel.append(row);
    for(const i of [0,1])num('XZ'[i],points[point][i],-1000,1000,.01,v=>change(()=>{points[point][i]=v;},false),row);
    note('拖动节点，点击空白处续画。按住 Shift 点击可插入至当前点后。在其他造型的「沿线阵列」中可贴坡铺排。');
    title('笔划');
    sliders(p,['width','feather','cut'],PATH_FIELDS);
    toggle(p,'paint','地表着色');
    if(p.paint)color(p,'color','路径颜色');
    toggle(p,'clear','避让植被与岩石');
    note('关闭着色、避让并将升降设为 0，可只作阵列引导。修改名称不会断开引用。');
  }
  function render(keep=false){
    const pos=keep?panel.scrollTop:0;
    for(const b of dlg.querySelectorAll('[data-tab]'))b.setAttribute('aria-selected',String(tab===b.dataset.tab));
    tools.replaceChildren();panel.replaceChildren();
    const t=draft.terrain;
    if(tab==='heights')heights(t);
    else if(tab==='material')material(t);
    else{
      const list=getList();
      index=Math.min(Math.max(0,index),Math.max(0,list.length-1));
      listTools(list);
      const item=list[index];
      const help=tab==='paths'?'移动节点 · 点击续画 · Shift 点击插入':
        tab==='layers'&&item?.zones?.length?'点击定位当前区 · 拖动中心':'点击定位 · 拖动中心 · 范围使用局部米制坐标';
      tools.append(el('span','',item?help:'添加'+types[tab]+'后，可直接在俯视图中编辑。'));
      if(item){if(tab==='paths')path(item);else region(item);}
      else note({pads:'平整局部高程或划出植被禁入区。',paths:'绘制可调宽度的小径、沟渠和阵列引导。',layers:'选择一种生长几何，指定分布范围与坡度。'}[tab]);
    }
    panel.scrollTop=pos;
    map.update(true);
  }

  function paint(event,at){
    const t=draft.terrain,item=getList()?.[index],grid=t.heights;
    const p=tab==='layers'&&point?item.zones[point-1]:item;
    const [x,z]=at;
    if(tab==='heights'){
      const i=(x/draft.shape+.5)*(grid[0].length-1),j=(z/t.length+.5)*(grid.length-1);
      if(!drag.last)cell=[Math.round(i),Math.round(j)];
      if(tool==='point'){
        const h=drag.before.draft.terrain.heights[cell[1]][cell[0]];
        grid[cell[1]][cell[0]]=Math.min(500,Math.max(-500,fmt(h+(drag.y-event.clientY)*strength*.08)));
      }else{
        const mode=event.shiftKey&&tool==='raise'?'lower':event.shiftKey&&tool==='lower'?'raise':tool;
        const d=drag.last?Math.hypot(i-drag.last[0],j-drag.last[1]):Infinity;
        const distance=Math.max(.27,radius*.3);
        if(d<distance)return;
        const times=Number.isFinite(d)?Math.max(1,Math.floor(d/distance)):1;
        for(let k=1;k<=times;k++){
          const f=k/times;
          const u=drag.last?drag.last[0]*(1-f)+i*f:i,v=drag.last?drag.last[1]*(1-f)+j*f:j;
          t.heights=stampHeight(t.heights,{x:u,z:v,radius,strength,level,tool:mode});
        }
      }
      drag.last=[i,j];
    }else if(tab==='paths'){
      if(!drag.last){
        const target=p.points.findIndex(pt=>map.dist(pt,at)<10);
        if(target!==-1){point=target;drag.last=at;map.update();return;}
        if(p.points.length>=64){status.textContent='每条路径最多 64 个点。';drag=null;return;}
        point=event.shiftKey?point+1:p.points.length;
        p.points.splice(point,0,at);
      }
      p.points[point]=at.map(fmt);drag.last=at;
    }else{
      p.x=fmt(x);p.z=fmt(z);drag.last=at;
      q('[data-region=x]').value=p.x;q('[data-region=z]').value=p.z;
    }
    map.update(tab!=='layers');
  }
  canvas.onpointerdown=e=>{
    if(e.button!==0||tab==='material'||refreshing||drag)return;
    const at=map.position(e);
    if(!at||tab!=='heights'&&!getList()?.[index])return;
    e.preventDefault();canvas.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,before:snapshot(),y:e.clientY};
    paint(e,at);
  };
  canvas.onpointermove=e=>{
    const at=map.position(e,!!drag);
    map.hover(at);
    if(drag&&drag.id===e.pointerId&&at)paint(e,at);
  };
  canvas.onpointerleave=()=>map.hover(null);
  canvas.onpointerup=canvas.onlostpointercapture=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const before=drag.before;drag=null;
    if(JSON.stringify(before.draft)!==JSON.stringify(draft)){
      push(before);changed();
    }else render(true);
  };
  dlg.onkeydown=e=>{
    if(e.key==='Escape'&&refreshing)e.preventDefault();
    if(!(e.ctrlKey||e.metaKey)||!['z','y'].includes(e.key.toLowerCase())||e.target.tagName==='INPUT')return;
    e.preventDefault();e.stopPropagation();
    if(e.shiftKey||e.key.toLowerCase()==='y')travel(redo,undo);else travel(undo,redo);
  };
  dlg.onclose=()=>{map.destroy();dlg.remove();};
  document.body.append(dlg);dlg.showModal();setPreview(false);changed(true,false);
}
