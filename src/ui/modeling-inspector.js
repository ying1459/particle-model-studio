import {previewMemory,previewSize} from '../modeling/preview-cache.js';
import {motionStorage} from '../modeling/motion-vault.js';
import {roleLabel,inPlaceOf} from '../core/rig-motion.js';
import { posePanel } from './pose-edit.js';
import { createCurvePanel } from './shot-curve-panel.js';
import { createPartOutliner } from './part-outliner.js';
import { Box, Cylinder, Pentagon, Spline, FolderInput, PackageOpen, Copy, Trash2, Scan, Plus, Send, Download, RotateCcw, X } from 'lucide';
import { AIR_FIELDS } from '../core/surface-response.js';
import { DAY_FIELDS,SENSOR_FIELDS,LENS_FIELDS, STUDIO_PIPELINES } from '../core/scene-look.js';
import { createSurfacePanel } from './surface-panel.js';
import { createForgePanel } from './forge-panel.js';
import { FORM_TYPES, FABRICS, STATIC_TYPES } from '../core/form-tools.js';
import { actorAt } from '../core/scene-motion.js';
import { createRouteMap } from './route-map.js';
import { sceneTimeline } from '../core/studio-transport.js';
import { COMPOSITIONS } from '../core/shot-composition.js';
import { unpackMode, canExtractOne } from '../modeling/unpack.js';
import { editLand, landInfo } from './land-editor.js';
import { editPlacement } from './part-placement.js';
import { PLACEMENT } from '../core/placement.js';
import { WORLD_COLORS, WORLD_SURFACES, WORLD_FIELDS, WORLD_TOGGLES, SKY_TYPES, worldLayers, editWorld } from '../core/world-layers.js';
import { SKIES, AIM_FIELD, relight, MODEL_FINISHES, STAGE_FIELDS, STAGE_LOOKS, ENV_FIELDS, SHOT_FIELDS, SHAPE_FIELDS, MODEL_TYPES, MODEL_SIZES, MODEL_LIMIT } from '../core/modeling-recipe.js';
import { button } from './studio-controls.js';

function line(tag, name, value) {
  const el=document.createElement(tag);
  el.className=name;
  if (value!=null) el.textContent=value;
  return el;
}
function num(min,max,step,value,title) {
  const input=document.createElement('input');
  Object.assign(input, {type:'number',min,max,step,value,title});
  input.setAttribute('aria-label',title);
  return input;
}

export function createModelInspector(aside,host) {
  const tabs={ objects:'部件', form:'造型',physics:'物理',touch:'感应',motion:'运动', light:'环境', shot:'镜头', export:'输出' };
  const nav=line('nav','mw-inspector-nav');
  nav.setAttribute('aria-label','建模面板');
  const body=line('div','mw-fields');
  const delivery=line('section','mw-progress');
  const progress=document.createElement('progress');
  const status=line('output','mw-status');
  status.setAttribute('role','status');
  const cancel=button('cancel-model','取消渲染',()=>host.cancel(),X,'取消');
  progress.hidden=cancel.hidden=true;
  delivery.append(status,progress,cancel);
  aside.append(nav,body,delivery);
  let route=null;
  let active='objects',composeStyle='push',stretch=false;
  const controls=new Map();
  for (const [id,label] of Object.entries(tabs)){
    const item=button('model-tab-'+id,label,()=>id==='export' ? host.focusExport() : switchTo(id),null,label);
    item.dataset.modelTab=id;
    nav.append(item);
  }

  function switchTo(id) {
    if (host.busy())return;
    active=id;
    render(true);
  }
  function heading(text, hint) {
    const container=line('div','mw-heading');
    container.append(line('strong','',text));
    if(hint)container.append(line('span','',hint));
    body.append(container);
    return container;
  }
  const hint=text=>body.append(line('p','mw-hint',text));

  const envelopes=createCurvePanel({host,body,line,num,render});
  const outliner=createPartOutliner({host,body,line,switchTo});
  const forge=createForgePanel({body,host,heading,hint,line,selectRow,switchTo,report});
  const surface=createSurfacePanel({body,host,heading,hint,field,selectRow,vector,line,switchTo});
  function field(spec,key,object,span=null) {
    const [title,min,max,step]=spec;
    const row=line('div','mw-value-row');
    const caption=line('label','',title);
    const number=num(min,max,step,object[key],title+'数值');
    const range=document.createElement('input');
    Object.assign(range,{type:'range',min,max,step,value:object[key],id:'model-'+key});
    // For metre-scale controls the legal scene range is much wider than
    // the useful drag range. Typed numbers still have the full limits.
    function zoom(v){
      if(!span)return;
      range.min=Math.max(min,Number((v-span).toFixed(3)));
      range.max=Math.min(max,Number((v+span).toFixed(3)));
      range.value=v;
    }
    zoom(object[key]);
    caption.htmlFor=range.id;
    caption.title=title;
    controls.set(key,{number,range});
    const heavy=host.state().pipeline==='physical'&&host.state().daylight&&
      ['skySpan','farSpan','skySamples','skyRadiance','sunTemperature','cloudMass','cloudDetail','cloudDepth','cloudBase','turbidity','bounceOcclusion','bounceLength'].includes(key);
    if(heavy)range.addEventListener('change',()=>host.edit(title,()=>{object[key]=Number(range.value)}));
    range.addEventListener('input',()=>{
      if(heavy){number.value=range.value;return;}
      host.begin(title);
      number.value=range.value;
      object[key]=Number(range.value);
      if(key==='bend')route?.redraw();
      host.redraw();
    });
    for(const event of ['change','blur']) range.addEventListener(event,()=>host.end());
    number.addEventListener('change',()=>{
      if(number.value===''||!Number.isFinite(number.valueAsNumber)){number.value=object[key];return;}
      if(span)zoom(Math.max(min,Math.min(max,number.valueAsNumber)));
      range.value=number.value;
      number.value=range.value;
      host.edit(title,()=>{object[key]=Number(number.value)});
      if(key==='bend')route?.redraw();
    });
    row.append(caption,range,number);
    body.append(row);
  }
  function fields(specs) {for(const [key,spec] of Object.entries(specs))field(spec,key,host.state());}
  function vector(title,key,min,max,step,o) {
    const row=line('div','mw-vector');
    row.append(line('span','',title));
    const numbers=[];
    for(let i=0;i<3;i++){
      const name='XYZ'[i];
      const cell=line('label','',name);
      const input=num(min,max,step,Number(o[key][i].toFixed(3)),title+name);
      input.dataset.axis=key+'-'+i;
      input.addEventListener('change',()=>{
        if(input.value===''){input.value=o[key][i];return;}
        const value=Math.min(max,Math.max(min,Number(input.value)));
        host.edit(title+name,()=>{o[key][i]=value});
        input.value=value;
        route?.redraw();
      });
      cell.append(input);row.append(cell);
      numbers.push(input);
    }
    controls.set(key,numbers);
    body.append(row);
  }
  function updatePath(o){
    if(!o.motion)return;
    for(const key of ['position','to']){
      const data=key==='position'?o.position:o.motion.to;
      controls.get(key)?.forEach((input,i)=>{input.value=Number(data[i].toFixed(3));});
    }
    const bend=controls.get('bend');
    if(bend) bend.range.value=bend.number.value=o.motion.bend;
  }
  function updateTransform(o) {
    if(route){updatePath(o);route.redraw();}
    for (const key of ['position','rotation','scale']) {
      controls.get(key)?.forEach((input,i)=>{input.value=Number(o[key][i].toFixed(3));});
    }
  }
  function objects() {
    const s=host.state();
    heading('场景部件',s.objects.length+' / '+MODEL_LIMIT);
    const add=line('div','mw-add');
    const kind=document.createElement('select');
    kind.id='modelObjectType';
    kind.setAttribute('aria-label','添加部件类型');
    const categories=[
      ['基础几何',['box','sphere','cylinder','cone','torus']],
      ['参数造型',['extrude','revolve','sweep','assembly']],
      ['地形与植被',['terrain','grove']],
      ['模拟表面',['cloth','cushion','water']],
      ['外部模型',['asset']],
      ['示例部件',['vase','walker','house','pine','lamp','bicycle','pier','sailboat','skiff']]
    ];
    for(const [group,ids] of categories){
      const opt=document.createElement('optgroup');opt.label=group;
      for(const id of ids)opt.append(new Option(MODEL_TYPES[id],id));
      kind.append(opt);
    }
    kind.value=host.type();
    kind.onchange=()=>host.type(kind.value);
    const create=button('model-add','添加部件',()=>host.add(kind.value),Plus,'添加');
    create.disabled=s.objects.length>=MODEL_LIMIT;
    add.append(kind,create,button('model-import',host.blender?'导入 GLB、PMX 角色或 .blend 静态场景':'导入 GLB 或 PMX 角色',host.pickAsset,null,'导入模型'));body.append(add);
    if(s.objects.length){
      const place=line('div','mw-placement');
      const select=document.createElement('select');
      select.setAttribute('aria-label','新部件位置');select.title='普通添加和模型导入的摆放方式';
      for(const [side,label] of Object.entries(PLACEMENT))select.add(new Option(label,side));
      const tile=host.current();
      const land=tile?.terrain&&tile.visible&&!tile.motion&&!tile.rotation[0]&&!tile.rotation[2];
      if(land)select.add(new Option('地形中心','tile'),0);
      select.value=land&&host.placement.side==='right'&&!host.placement.manual?'tile':
        !land&&host.placement.side==='tile'?'right':host.placement.side;
      const gap=num(-100,100,.05,host.placement.gap,'摆放间距');
      gap.onchange=()=>{gap.value=host.placement.gap=Math.min(100,Math.max(-100,Number(gap.value)||0));};
      const showGap=()=>{gap.disabled=['origin','center','tile'].includes(select.value);};
      select.onchange=()=>{
        host.placement.side=select.value;host.placement.manual=true;showGap();
      };
      showGap();
      place.append(line('span','','新增时'),select,line('span','','间距 m'),gap);
      body.append(place);
    }
    outliner.render(s);
    const current=host.current();
    if (!current) {
      heading('直接绘制','工作面 · 米');
      const start=line('div','mw-draft-types');
      for(const [kind,label,shape] of [['box','长方体',Box],['cylinder','圆柱',Cylinder],['extrude','轮廓拉伸',Pentagon],['sweep','路径扫掠',Spline]]){
        start.append(button('start-'+kind,'绘制'+label,()=>host.sketch(kind),shape,label));
      }
      body.append(start);
      hint('在视图中拖出尺寸或点出路径。绘制后仍可编辑轮廓、阵列和材质。');
      heading('从已有内容开始');
      const quick=line('div','mw-button-stack');
      quick.append(button('model-take','从建模工程取件',host.pickParts,FolderInput,'从工程取件'),
        button('model-load-svg','导入 SVG',host.pickSvg,null,'导入 SVG 轮廓'),
        button('model-load-kit','复用组件包',host.pickKit,PackageOpen,'导入组件包'),
        button('model-draw','打开截面编辑器',()=>host.createForm('extrude'),null,'打开轮廓编辑器'));
      body.append(quick);
      return;
    }
    const o=current;
    const character=o.asset&&host.asset(o.asset)?.mmd;
    const head=heading(character?'PMX 角色':MODEL_TYPES[o.type]);
    head.append(
      button('model-focus','定位部件 · F',()=>host.focus(o.id),Scan),
      button('model-duplicate','复制 · Ctrl+D',host.duplicate,Copy),
      button('model-delete','删除选中 · Delete',host.remove,Trash2));
    const caption=line('div','mw-name');
    const name=document.createElement('input');
    Object.assign(name,{type:'text',value:o.name,maxLength:40});
    name.setAttribute('aria-label','部件名称');
    name.addEventListener('change',()=>host.edit('修改名称',()=>{o.name=name.value.trim()||o.name},true));
    const color=document.createElement('input');
    Object.assign(color,{type:'color',value:o.color});
    color.setAttribute('aria-label','部件颜色');
    if(o.terrain)color.onchange=()=>host.patch({objects:[{id:o.id,color:color.value}]},'修改地形基色');
    else{
      color.addEventListener('input',()=>{host.begin('部件颜色');o.color=color.value;host.redraw();});
      color.addEventListener('change',()=>{host.end();render();});
    }
    caption.append(name,color);
    body.append(caption);
    const split=unpackMode(o);
    if(split){
      const bar=line('div','mw-unpack');
      const unpack=copy=>{
        if(split==='drawing'&&!confirm('将结构重新生成为可编辑的基础几何与阵列。零件的微小高差、色差及截面会有近似，可撤销。继续？'))return;
        const count=s.objects.length;
        if(!host.patch({unpack:{id:o.id,...(copy!=null&&{copy})}},copy?'从阵列提取一件':'拆成独立部件'))return;
        outliner.reset();switchTo('objects');
        report('已拆为 '+(host.state().objects.length-count+1)+' 个可编辑部件 · Ctrl+Z 撤销');
      };
      if(canExtractOne(o)){
        const count=o.repeat[0].count;
        const index=num(1,count,1,Math.ceil(count/2),'要提取的序号');
        bar.append(line('span','','第'),index,line('span','','/ '+count+' 件'),
          button('model-extract-one','把指定的一件独立出来，保留两边的阵列',()=>unpack(index.valueAsNumber),null,'提取单件'));
      }
      const label=split==='component'?'拆开这个实例':split==='array'?'拆开阵列':'拆成可编辑部件';
      const all=button('model-unpack',label+' · 不影响同源组件',()=>unpack(),null,label);
      if(canExtractOne(o)&&o.repeat[0].count>MODEL_LIMIT-s.objects.length+1){
        all.disabled=true;all.title='整组超过部件上限，请提取单件';
      }
      bar.append(all);body.append(bar);
    }
    if (o.type==='asset') color.hidden=true;
    else if(o.type==='terrain'){
      const tile=line('div','mw-terrain');
      tile.append(line('small','',landInfo(o)),button('model-terrain','编辑地形 · 高程、整地、路径与覆盖',()=>editLand(host,o),null,'编辑地形'));
      body.append(tile);
    }
    else if(o.type==='water')hint('在「物理」中调整水面反射、波纹和入水事件。');
    else selectRow('表面',Object.entries(MODEL_FINISHES),o.finish||'native',value=>{
      host.edit('表面材质',()=>{delete o.pbr;if(value==='native')delete o.finish;else o.finish=value;},true);
    });
    if(o.pbr)hint('「造型」中启用了材质细节。重新选取表面将重置纹理。');
    if(o.type!=='terrain'&&(o.type!=='walker'||!o.motion))field(SHAPE_FIELDS[o.type],'shape',o);
    const more=line('div','mw-object-actions forge-actions');
    if(STATIC_TYPES.includes(o.type)||o.type==='assembly'){
      const label=FORM_TYPES.includes(o.type)?'绘制 / 阵列':o.type==='assembly'?'组件参数':'阵列 / 组件';
      more.append(button('model-more-form',label,()=>switchTo('form'),null,label));
    }
    if(STATIC_TYPES.includes(o.type)||FABRICS.includes(o.type)||o.type==='water'){
      const label=STATIC_TYPES.includes(o.type)?'设置碰撞':'调整物理';
      more.append(button('model-more-physics',label,()=>switchTo('physics'),null,label));
    }
    if(o.type==='terrain')more.append(button('land-settings','查看覆盖层和地形参数',()=>switchTo('form'),null,'覆盖层'));
    if(character)more.append(button('model-open-motion','管理 VMD 动作与音乐',()=>switchTo('motion'),null,'角色动作'));
    else if(o.type==='asset')more.append(button('mesh-finish','修改静态网格法线与材质',()=>switchTo('form'),null,'网格与材质'));
    if(!['cloth','cushion','walker','water','grove','terrain'].includes(o.type))more.append(
      button('mesh-touch','局部粒子感应',()=>switchTo('touch'),null,o.touch?.enabled?'感应 · 已开':'感应消散'));
    if(o.visible&&!o.sim&&!o.surface&&!o.buoy)more.append(button('model-place','按实际尺寸缩放、贴地或与另一部件对齐',()=>{
      try{editPlacement(host);}catch(e){report(e.message,null,true);}
    },null,'尺寸与对齐'));
    if(more.children.length)body.append(more);
    if(o.visible&&!o.sim&&!o.surface&&!o.buoy&&!o.terrain&&!o.scatter&&!o.along&&!o.motion?.track&&s.objects.some(p=>p.visible&&p.terrain)){
      const row=line('div','mw-object-actions');
      row.append(button('model-drop-land','在三维画面点选地表，将部件底部放到落点',host.dropOnTerrain,Scan,'点选贴地'));body.append(row);
    }
    if(o.type==='walker'){
      const costume=line('div','mw-object-actions');
      costume.append(button('model-costume','切换行人造型',()=>host.edit('行人造型',()=>{
        o.variant=o.variant?0:1;
      },true),null,o.variant?'短发外套':'夹克'),
      button('model-bag','背包开关',()=>host.edit('背包',()=>{o.bag=!o.bag;},true),null,o.bag?'隐藏随身包':'显示随身包'));
      body.append(costume);
    }
    vector('位置','position',-500,500,.1,o);
    vector('旋转','rotation',-3600,3600,1,o);
    vector('缩放','scale',.03,100,.05,o);
    const actions=line('div','mw-object-actions');
    actions.append(button('reset-transform','重置旋转与缩放',()=>host.edit('重置旋转与缩放',()=>{
      o.rotation=[0,0,0];o.scale=[1,1,1];
    },true),RotateCcw,'旋转与缩放'));
    const send=button('model-transfer','将当前姿态转为粒子',()=>host.transfer(),Send,'转为粒子');
    send.disabled=!o.visible;
    actions.append(send);body.append(actions);
    const parts=line('div','mw-object-actions');
    parts.append(button('model-take','从建模工程取件',host.pickParts,FolderInput,'从工程取件'),
      button('model-parts-save','导出选件为新的可编辑工程',host.exportParts,PackageOpen,'导出选件'));
    body.append(parts);
    hint('F 定位选中 · Shift+F 查看全部 · / 独显。位置以米计，旋转以度计。');
  }
  function selectRow(label,values,value,change) {
    const row=line('label','mw-select',label),select=document.createElement('select');
    select.setAttribute('aria-label',label);
    for (const [v,name] of values)select.add(new Option(name,String(v)));
    select.value=String(value);
    select.onchange=()=>change(select.value);
    row.append(select);body.append(row);
    return select;
  }
  function timingRow(object,keys) {
    const row=line('div','mw-timing');
    for(const [key,text] of keys) {
      const label=line('label','',text);
      const input=num(0,120,.01,object[key],text);
      input.onchange=()=>{
        const next=input.valueAsNumber;
        if(next<0||!Number.isFinite(next)||next>120||
           (key==='end'?next<=object.start:next>=object.end)) {
          input.value=object[key];
          report('开始时间要小于结束时间。',null,true);
          return;
        }
        host.edit(text,()=>{object[key]=next;},true);
      };
      label.append(input);row.append(label);
    }
    body.append(row);
  }
  let refreshMotion=null,refreshPose=null;
  function characterPanel(o,asset){
    const m=asset.mmd,clip=o.take&&!o.take.off?
      {duration:o.take.frames/o.take.fps,matched:0,animated:0,expressions:0,missing:[],mapped:true}:asset.clips[o.clip];
    const head=heading('角色动画',m.bones+' 骨骼  ·  '+m.ik+' IK');
    head.title=m.vertices.toLocaleString()+' 顶点 · '+m.triangles.toLocaleString()+' 可见三角面 · '+m.batches+' 个材质批次';
    const row=line('div','mw-object-actions');
    row.append(button('model-add-motion','添加 VMD 动作或 WAV 配乐',host.pickMotion,null,'添加动作 / 配乐'));
    if(clip){
      const fit=button('model-match-motion','按当前动作与速率设置工程时长，最长 120 秒',()=>{
        const s=host.state();
        if(!(o.rate*s.pace>0))return report('请先调高动作速率。');
        host.transport({type:'pause'});
        host.edit('对齐动作时长',()=>{
          s.duration=Math.min(120,Math.max(.25,clip.duration/(o.rate*s.pace)));
          host.clamp();
        },true);
      },null,'动作时长');
      row.append(fit);
    }
    body.append(row);
    if(!clip)hint(asset.clips.length?'选择片段后按空格播放。':'拖入 VMD 动作，可同时带入一份 WAV。');
    if(m.filteredMaterials)hint('此工程隐藏了原模型的 '+m.filteredMaterials+' 组可见材质。完整绑定测试请重新导入原 PMX。');
    if(m.missing)hint('缺少 '+m.missing+' 张贴图。可点「添加动作 / 配乐」补选模型贴图。');
    if(m.textureStats&&m.textures){
      const {dimensions,resident,limits}=m.textureStats;
      const sizes=dimensions.map(([x,y])=>x+' × '+y);
      const details=document.createElement('details'),summary=document.createElement('summary');
      details.className='mw-mapping';
      const largest=dimensions.reduce((a,b)=>Math.max(...a)>=Math.max(...b)?a:b);
      summary.textContent=m.textures+' 张贴图 · 最大 '+largest.join(' × ');
      details.append(summary,line('p','mw-hint','当前显卡单边上限 '+limits.side+' 像素。含多级贴图约占 '+Math.ceil(resident/1048576)+' MiB。'));
      for(const size of new Set(sizes)){
        const row=line('div','mw-map-pair');
        row.append(line('span','',size),line('span','',sizes.filter(s=>s===size).length+' 张'));details.append(row);
      }
      body.append(details);
    }
    if(m.qdef)head.title+=' · '+m.qdef.toLocaleString()+' 个 QDEF 顶点';
    if(clip){
      const text=line('p','mw-hint',clip.duration.toFixed(2)+' 秒  ·  '+(clip.mapped?'借用动作':'动态骨骼 '+clip.matched+' / '+clip.animated+'  ·  表情 '+clip.expressions));
      if(clip.missing.length)text.title='无同名骨骼：'+clip.missing.join('、');
      if(clip.remapped?.length||clip.inactive?.length){
        const fallback=line('p','mw-hint',[
          clip.remapped?.length?'另有 '+clip.remapped.length+' 条映射到现有骨骼':'',
          clip.inactive?.length?clip.inactive.length+' 条无位移或旋转':''
        ].filter(Boolean).join(' · '));
        fallback.title=[...(clip.remapped||[]).map(x=>x.from+' → '+x.to),...(clip.inactive||[]).map(x=>x+'（空动作）')].join('、');
        body.append(fallback);
      }
      body.append(text);
      if(m.bodies&&m.constraints){
        const label=line('label','mw-hardware');
        const check=document.createElement('input');
        check.type='checkbox';check.checked=o.secondary!==false;
        check.setAttribute('aria-label','衣物与发梢物理');
        check.onchange=()=>host.edit('角色物理',()=>{if(check.checked)delete o.secondary;else o.secondary=false;},true);
        label.append(check,'衣物与发梢物理');
        const info=line('span','mw-dynamics');
        label.append(info);body.append(label);
        const storage=document.createElement('details');
        storage.className='mw-mapping';
        const title=line('summary','','本机物理缓存');
        const local=line('label','mw-hardware');
        const reuse=document.createElement('input');
        reuse.type='checkbox';reuse.disabled=true;
        local.append(reuse,'在本机保留计算结果，方便下次打开');
        const remove=button('clear-motion-storage','清理所有本机角色的次级运动缓存',async()=>{
          if(!confirm('清除本机所有角色的物理缓存？不会删除模型、动作或工程，已打开的角色仍可播放。'))return;
          await storageInfo({clear:true});
        },null,'清除物理缓存');
        let phase,request=0;
        async function storageInfo(change){
          const n=++request;
          const state=await motionStorage(change);
          if(request!==n)return;
          title.textContent=state.unavailable?'物理仅在内存中计算':'本机物理缓存 · '+(state.bytes/1048576).toFixed(1)+' / '+state.limit/1048576+' MiB';
          reuse.disabled=!!state.unavailable;reuse.checked=state.enabled;
          remove.disabled=!state.bytes;
        }
        reuse.onchange=()=>storageInfo({enabled:reuse.checked});
        storage.ontoggle=()=>{if(storage.open)storageInfo();};
        storage.append(title,local,line('p','mw-hint','只保存骨骼变换，不含画面、音频和模型。关闭后不再读写已有结果。'),remove);
        body.append(storage);
        refreshMotion=()=>{
          const status=m.status(o);
          if((status?.status||'off')!==phase){
            phase=status?.status||'off';storageInfo();
          }
          const value=!status?'关':status.status==='ready'?status.rate+' Hz · 已就绪':status.status==='baking'?
            '缓存 '+Math.floor(100*status.baked/status.frames)+'%':status.status==='static'?'无链条':
              status.status==='fallback'?'仅骨骼':'准备中';
          if(info.textContent!==value)info.textContent=value;
          info.title=status?.error||(status?'物理姿势 '+status.rate+' Hz · 动态骨骼 '+status.channels+' 根 · 内存 '+previewSize(status.bytes):'固定步长计算，拖动时间轴时直接读取姿势');
        };
        refreshMotion();
      }
    }
    if(m.score){
      const name=line('p','mw-hint mw-track','配乐  ·  '+m.score.name);
      name.title='从第 1 帧同步播放，反向预览自动静音';
      const scoreRow=line('div','mw-score-row');
      const fitAudio=button('model-match-score','按已加载的场景配乐时长设置时间轴，不修改原动作',()=>{
        const len=host.scoreDuration();
        if(!(len>0&&Number.isFinite(len)))return report('请等待配乐读入。');
        host.transport({type:'pause'});
        host.edit('对齐配乐时长',()=>{
          host.state().duration=Math.min(120,Math.max(.25,len));
          host.clamp();
        },true);
      },null,'配乐时长');
      scoreRow.append(name,fitAudio);body.append(scoreRow);
    }
  }
  function motion() {
    const s=host.state(),o=host.current();
    if(!o){hint('请先在「部件」里添加或选择一个部件。');return;}
    heading('部件运动');
    selectRow('对象',s.objects.map(n=>[n.id,n.name]),o.id,id=>{
      s.selected=id;render(true);host.redraw();
    });
    if(o.type==='asset'){
      const asset=host.asset(o.asset);
      if(asset?.rig)refreshPose=posePanel(body,host,asset,o);
      if(asset?.rigInfo){
        const d=asset.rigInfo;
        const label=line('p','mw-hint',d.joints+' 个关节 · '+d.skinned+' 个蒙皮网格 · 每顶点最多 '+d.influences.max+' 个权重');
        label.title=d.skins+' 套蒙皮 · '+d.shapes+' 个形变目标 · '+d.images+' 张贴图。'+
          (d.influences.extended?d.influences.extended+' 个顶点保留超过四个权重。':'');
        body.append(label);
      }
      if(asset?.rig&&asset.rig.limbs.length===4){
        const options=line('div','mw-button-stack');
        const pending=host.pendingPair();
        const pick=button('model-retarget','只借用动作，保留当前角色、材质和骨长',host.pickTake,FolderInput,
          pending?(pending.vmd?'选择配套的 PMX 骨架':'选择 VMD 动作'):o.take?'更换动作来源':'借用动作 · 骨骼重映射');
        options.append(pick);
        if(pending)options.append(button('model-clear-source','取消选择',host.cancelPair,null,'取消'));
        body.append(options);
        if(pending)hint('已选：'+(pending.vmd||pending.pmx).name);
        else if(!o.take)hint('选择 .pms 借用选中角色的动作，或先选 VMD，再选原角色的 PMX。');
        if(o.take){
          const mapping=asset.mapTake(o.take);
          const details=document.createElement('details');
          details.className='mw-mapping';
          const summary=document.createElement('summary');
          summary.textContent='匹配 '+mapping.matched.length+' 个部位'+(mapping.unmatched.length?' · '+mapping.unmatched.length+' 个未对应':'')+' · 查看对应表';
          details.append(summary);
          if(mapping.unmatched.length)details.append(line('p','mw-warning','未对应：'+mapping.unmatched.map(roleLabel).join('、')));
          if(mapping.guessed.length)details.append(line('p','mw-hint','根据骨长和层级推断：'+mapping.guessed.map(roleLabel).join('、')+'。请核对左右侧。'));
          if(mapping.holds||mapping.palms)details.append(line('p','mw-hint','已校准 '+mapping.palms+' 只手掌 · '+mapping.holds+' 段驻足'));
          details.append(line('p','mw-hint','身体部位　来源 → 当前角色'));
          for(const m of mapping.matched){
            const row=line('div','mw-map-pair');
            row.append(line('span','',roleLabel(m.role)),line('span','',(m.from?m.from+' → ':'')+m.to));details.append(row);
          }
          body.append(details);
        }
      }
      if(asset?.mmd)characterPanel(o,asset);
      if(asset?.clips.length||o.take) {
        selectRow('动作片段',[...(o.take?[[-2,'借用 · '+o.take.name]]:[]),[-1,'绑定姿态'],...asset.clips.map(c=>[c.index,c.name])],
          o.take&&!o.take.off?-2:o.clip,
          v=>host.edit('动作片段',()=>{
            if(o.take){if(Number(v)===-2)delete o.take.off;else o.take.off=true;}
            if(Number(v)!==-2)o.clip=Number(v);
          },true));
        field(['动作速率',0,4,.01],'rate',o);
        field(['每循环米数',0,8,.01],'stride',o);
        body.append(button('model-inplace','原地动作',()=>host.edit('原地动作',()=>{const part=o.take&&!o.take.off?o.take:o;part.inPlace=!inPlaceOf(o);},true),null,
          inPlaceOf(o)?'消除动画自身平移 · 开':'消除动画自身平移 · 关'));
        hint('每循环米数为 0 时按时间播放；大于 0 时按路线行程驱动动作。');
      }else if(!asset?.mmd&&!asset?.rig)hint('静态网格，不含自带动画。可给它设置空间移动和转动。');
    }
    const range=host.reviewRange();
    heading('循环预览',range?range.first+' – '+range.last+' 帧':'整段');
    const loop=line('div','mw-object-actions');
    loop.append(button('model-loop-in','当前帧设为循环起点 · [',()=>host.setReviewRange('first'),null,'[ 起点'),
      button('model-loop-out','当前帧设为循环终点 · ]',()=>host.setReviewRange('last'),null,'终点 ]'),
      button('model-loop-clear','取消区间，恢复整段播放 · \\',()=>host.setReviewRange(null),null,'全段'));
    loop.lastChild.disabled=!range;
    body.append(loop);
    if(o.type==='walker'){
      field(['双步距离',.56,1.36,.01],'stride',o);
      if(!o.motion)field(SHAPE_FIELDS.walker,'shape',o);
      hint('内置行人按前进距离换步。创建路线后，速度由路程和时长决定。');
    }
    if(o.type==='water'||o.type==='cushion'||o.sim?.pin==='free'){
      hint(o.type==='cloth'?'自由落下时没有挂点。先在「物理」中设置固定点，再让它跟随运动。':'由物理求解驱动，请在「物理」中调整。');return;
    }
    if(o.along||o.scatter?.tile||s.objects.some(item=>item.motion?.track===o.id||item.along?.track===o.id||item.scatter?.tile===o.id)){
      hint('当前路径正在驱动其他部件。在「造型」中更改空间路径会同时改变运动。');return;
    }
    const guides=s.objects.filter(item=>item!==o&&item.type==='sweep'&&!item.motion&&!item.repeat&&!item.scatter&&!item.along&&!item.buoy);
    if(guides.length){
      heading('复用空间路径');
      selectRow('沿路径', [['','不绑定'],...guides.map(p=>[p.id,p.name])],o.motion?.track||'',id=>{
        const position=actorAt(o,0,s.pace).position;
        host.patch({objects:[{id:o.id,position:id?[0,0,0]:position,motion:id?
          {track:id,end:s.duration,start:0,to:[0,0,0],bend:0}:{enabled:false}}]},'切换空间路径');
      });
    }
    const section=heading('运动路线');
    section.append(button('model-route','设置起止点和路线',()=>host.edit(o.motion?'清除运动路线':'创建运动路线',()=>{
      if(o.motion)delete o.motion;
      else {
        const to=o.position.slice();to[0]+=Math.min(6,s.duration);
        o.motion={start:0,end:s.duration,to,bend:0,spin:0,face:true,ease:'linear'};
      }
    },true),null,o.motion?'取消路线':'添加路线'));
    if(o.motion) {
      const m=o.motion;
      if(m.track){
        vector('偏移','position',-500,500,.1,o);
        hint('采用扫掠中心线。位置是相对路径的世界偏移，隐藏路径仍可运动。');
      }else{
        route=createRouteMap(o,host,()=>updatePath(o));
        body.append(route.map);
        hint('拖动起点、终点或中间方块。按住 Shift 以 0.1 米对齐。');
        vector('起点','position',-500,500,.1,o);
        vector('终点','to',-500,500,.1,m);
      }
      timingRow(m,[['start','开始 / 秒'],['end','结束 / 秒']]);
      if(!m.track)field(['弯曲 / 米',-100,100,.05],'bend',m);
      field(['自转 / 度',-3600,3600,1],'spin',m);
      selectRow('缓动',[['linear','匀速'],['smooth','渐入渐出'],['gravity','随坡度加速']],m.ease,v=>host.edit('路线缓动',()=>{m.ease=v;}));
      if(o.type==='sphere')selectRow('随路程滚动',[['false','关闭'],['true','启用 · 居中轴心']],!!m.roll,v=>{
        host.patch({objects:[{id:o.id,...(v==='true'&&{anchor:'center'}),motion:{roll:v==='true'}}]},'设置滚动');
      });
      selectRow('朝向',[['true','沿路线'],['false','保持不变']],m.face,v=>host.edit('路线朝向',()=>{m.face=v==='true';}));
    }
    const row=line('div','mw-button-stack');
    row.append(button('model-motion-proof','六帧检查选中部件',()=>host.checkShot(o.id),null,'单件动作检查 · 6 帧'),
      button('model-motion-play','按成片镜头播放',()=>{host.view('shot');host.transport({type:'start'});host.transport({type:'play',direction:1});},null,'从头预览'));
    body.append(row);
  }
  let dayMeter;
  function refreshDay(){
    if(!dayMeter?.isConnected)return;
    const s=host.state();
    const field=host.stats()?.skyField;
    if(field?.active&&field.resolution){
      const spacing=s.skySpan*6/field.resolution[0];
      dayMeter.textContent=field.directions+' 向 · '+(spacing>=1?spacing.toFixed(2)+' m':(spacing*100).toFixed(1)+' cm')+' / 格';
      dayMeter.title='静态天光网格 · '+field.builds+' 次更新 · '+field.updates+' 次日照更新 · '+field.rainMaps+' 次地表采样';
    }else dayMeter.textContent='待渲染';
  }
  function dayControls(s,sky){
    const meter=heading('太阳与天光');
    dayMeter=line('span','mw-day-meter','待渲染');meter.append(dayMeter);refreshDay();
    field(['方位角 / °',...STAGE_FIELDS.lightAngle.slice(1)],'lightAngle',s);
    field(['仰角 / °',...AIR_FIELDS.sunTilt.slice(1)],'sunTilt',s);
    field(['直射强度',...STAGE_FIELDS.lightPower.slice(1)],'lightPower',s);
    field(['天光强度',...STAGE_FIELDS.fillPower.slice(1)],'fillPower',s);
    field(DAY_FIELDS.sunTemperature,'sunTemperature',s);
    field(LENS_FIELDS.softness,'softness',s);
    field(ENV_FIELDS.exposure,'exposure',s);
    const row=line('div','mw-object-actions forge-actions');
    const part=host.current();
    const fit=(subject)=>host.patch({dayFit:subject?{subject}:{}},'按'+(subject?'所选部件':'成片镜头')+'适配日光范围');
    const frame=button('model-fit-day-shot','按成片镜头的目标距离与画幅计算',()=>fit(),Scan,'按镜头适配');
    const one=button('model-fit-day-part',part?.visible?'适配「'+part.name+'」的包围盒':'请先选择一个可见部件',()=>fit(part?.id),Box,'按部件适配');
    one.disabled=!part?.visible;
    row.append(frame,one);body.append(row);
    surface.fold('sky-bounds','日光范围与精度',()=>{
      // Use a detached read value until the user edits a coordinate.
      if(s.probe)vector('中心','probe',-500,500,.1,s);
      else body.append(button('model-day-origin','从世界原点自定义天光中心',()=>host.edit('自定义天光中心',()=>{
        s.probe=[0,0,0];
      },true),null,'自定义中心 · 当前为世界原点'));
      for(const k of ['skySpan','farSpan','skySamples'])field(DAY_FIELDS[k],k,s);
      for(const k of ['shadowSpan','shadowLead'])field(AIR_FIELDS[k],k,s);
      hint('范围以米计。天光中心固定在场景中；主投影跟随镜头。缩小范围可保留细部阴影。采样数和范围松开后重算。');
    });
    if(sky||s.volumes?.length)surface.fold('sky-shadows','云雾投影',()=>{
      if(sky)field(DAY_FIELDS.cloudCast,'cloudCast',s);
      if(s.volumes?.length)field(DAY_FIELDS.mistCast,'mistCast',s);
      hint('按太阳方向穿过实际云层和局部雾体计算遮光。受远影范围限制。与手动云影叠加时，注意保留亮部。');
    });
    surface.fold('surface-climate','接地与风化',()=>{
      for(const k of ['groundDamp','dampRise','rainWear','lichen'])field(DAY_FIELDS[k],k,s);
      hint('按实际地形、地台或水位估算返潮。檐下、迎雨面和接地处的痕迹不同。只作用于天光范围内的静态原生表面。');
    });
    surface.fold('sky-transfer','遮蔽、反弹与透光',()=>{
      for(const k of ['skyVisibility','skyBend','bouncedSun'])field(DAY_FIELDS[k],k,s);
      selectRow('反弹光采样',[[1,'混合 · 植被与快速预览用光网'],[2,'光网 · 全场插值'],[0,'逐点 · 优先细节']],s.bounceCache,
        value=>host.edit('反弹光采样',()=>{s.bounceCache=Number(value);})).id='model-bounceCache';
      for(const k of ['bounceOcclusion','bounceLength','leafLight'])field(DAY_FIELDS[k],k,s);
      if(sky)field(LENS_FIELDS.reflectionGain,'reflectionGain',s);
      hint('反弹光遮挡用静态天光重建的表面拦截穿墙漏光。窄缝不清晰时缩小天光范围。移动物体只投实时主阴影。');
    });
  }
  function environment() {
    const s=host.state();
    heading('成像');
    const day=s.pipeline==='physical'&&!!s.daylight;
    selectRow('渲染方式',Object.entries(STUDIO_PIPELINES),s.pipeline,id=>host.edit('成像管线',()=>{
      s.pipeline=id;
      if(id==='classic')s.daylight=0;
    },true));
    selectRow('光照方式',[['stage','三点布光'],['sun','平行日光'],['daylight','日光传输 · 光影增强']],day?'daylight':s.environment?'sun':'stage',mode=>host.edit('切换光照方式',()=>{
      if(mode==='daylight'){s.pipeline='physical';s.daylight=1;return;}
      if(!s.world)editWorld(s);
      s.environment=mode==='sun';s.daylight=0;
    },true));
    const guide=line('div','mw-object-actions forge-actions');
    guide.append(button('model-light-study','对比光向或试调单项',host.compareLights,null,'同帧试光'),
      button('model-light-table','从 JSON 文件直接试光，点击选用',host.pickLightTable,null,'导入试光表'));body.append(guide);
    const world=worldLayers(s);
    function update(label,values){
      host.edit(label,()=>editWorld(s,values),true);
    }
    const adapter=new Proxy({...world},{set(obj,key,value){
      obj[key]=value;
      if(!s.world)editWorld(s);
      s.world[key]=value;return true;
    }});
    const dimension=k=>field(WORLD_FIELDS[k],k,adapter);
    const tint=(key,text= WORLD_COLORS[key])=>{
      const row=line('label','mw-name mw-layer-color',text);
      const color=document.createElement('input');
      Object.assign(color,{type:'color',value:key==='backdrop'?s[key]:world[key]});
      color.setAttribute('aria-label',text);
      color.oninput=()=>{host.begin(text);if(key==='backdrop')s[key]=color.value;else adapter[key]=color.value;host.redraw();};
      color.onchange=()=>host.end();row.append(color);body.append(row);
    };
    const sky=['atmosphere','weather'].includes(world.sky);
    if(day)dayControls(s,sky);
    heading('环境图层','不含部件');
    selectRow('天空',Object.entries(SKY_TYPES),world.sky,sky=>update('更换天空',{sky}));
    selectRow('地表',Object.entries(WORLD_SURFACES),world.surface,surface=>update('更换地表',{surface}));
    const layers=line('div','mw-object-actions mw-layers');
    for(const [key,name] of Object.entries(WORLD_TOGGLES)){
      if(key==='foliage'&&s.pipeline==='physical')continue;
      const item=button('world-'+key,'开关'+name,()=>update('切换'+name,{[key]:!world[key]}),null,name);
      item.setAttribute('aria-pressed',String(world[key]));layers.append(item);
    }
    body.append(layers);
    if(world.sky==='solid'||world.surface==='floor')tint('backdrop',world.sky==='solid'?'背景与地台颜色':'地台颜色');
    if(['gradient','weather'].includes(world.sky)||day&&sky){tint('zenith');tint('horizonColor');}
    if(day&&world.sky!=='solid'&&world.surface!=='floor')tint('backdrop','空气底色');
    if(world.sky==='weather'||day&&sky){tint('cloudTint');if(!day)tint('sunTint');}
    if(world.surface!=='none')dimension('level');
    if(world.surface==='water'){
      tint('waterTint','水面着色');field(ENV_FIELDS.waves,'waves',s);
      dimension('waterBody');dimension('waterMirror');
    }
    if(day&&sky)surface.fold('solar-sky','天空散射与体积云',()=>{
      for(const k of ['turbidity','skyRadiance','cloudBase','cloudDepth','cloudMass','cloudDetail'])field(DAY_FIELDS[k],k,s);
      dimension('solarRadius');dimension('cloudScale');dimension('cloudLight');
    });
    else if(sky){dimension('solarRadius');dimension('cloudScale');dimension('cloudLight');}
    else if(day)hint('需要可见天空和天空反射时，将天空改为「'+SKY_TYPES.weather+'」。');
    if(world.ridges||world.skyline)dimension('heading');
    if(world.ridges){
      tint('ridgeTint');field(ENV_FIELDS.mountains,'mountains',s);dimension('ridgeDistance');dimension('valleyOffset');
    }
    if(world.skyline){
      tint('cityTint');dimension('cityDistance');dimension('cityHeight');
      field(['窗口灯光',...ENV_FIELDS.lights.slice(1)],'lights',s);
    }
    if(world.foliage&&s.pipeline!=='physical')field(ENV_FIELDS.branch,'branch',s);
    for(const [k,show] of [['clouds',sky],['glow',sky],['haze',world.ridges||world.skyline],
      ['wind',sky||world.ridges||world.surface==='water'||world.foliage||s.objects.some(o=>o.terrain?.layers.length)],['seed',sky||world.ridges||world.skyline]]){
      if(show)field(ENV_FIELDS[k],k,s);
    }
    if(!day)heading(s.environment?'平行日光':'三点布光');
    if(s.environment||sky||world.ridges||world.skyline||world.surface==='water'){
      if(!day&&(world.sky!=='weather'||world.ridges||world.skyline||world.surface==='water'))selectRow('大气色调',Object.entries(SKIES),s.atmosphere,id=>host.edit('更改大气色调',()=>{s.atmosphere=id;},true));
      if(!day&&(s.environment||sky)){field(ENV_FIELDS.sunX,'sunX',s);field(ENV_FIELDS.sunY,'sunY',s);}
    }
    if(!day&&s.environment){
      field(STAGE_FIELDS.lightPower,'lightPower',s);field(STAGE_FIELDS.fillPower,'fillPower',s);
    }else if(!day){
      const lights=line('div','mw-object-actions');
      for(const [id,{label}] of Object.entries(STAGE_LOOKS)) {
        lights.append(button('stage-'+id,label+'布光',()=>host.edit(label+'布光',()=>{
          const keep=s.backdrop;relight(s,id);s.backdrop=keep;
        },true),null,label));
      }
      body.append(lights);
      fields(STAGE_FIELDS);
    }
    if(!day)field(ENV_FIELDS.exposure,'exposure',s);
    if(s.pipeline==='physical'){
      heading('镜头与光影');
      const finish=()=>{
        for(const [k,spec] of Object.entries(LENS_FIELDS)){
          if(Object.hasOwn(DAY_FIELDS,k)||Object.hasOwn(SENSOR_FIELDS,k)||day&&['softness','reflectionGain','shafts'].includes(k))continue;
          if(s.environment||k!=='shafts')field(spec,k,s);
        }
      };
      if(day)surface.fold('day-film','接触阴影、景深与调色',finish);
      else finish();
      if(s.environment&&!day){
        if(s.probe)vector('探针','probe',-500,500,.1,s);
        body.append(button('model-light-probe','实景反射采样点',()=>host.edit('反射采样',()=>{
          if(s.probe)delete s.probe;else s.probe=[0,1.72,0];
        },true),null,s.probe?'重设反射点':'自定义反射点'));
      }
    }
    surface.air(s);
    forge.lighting(s);
  }
  function shot() {
    heading('成片镜头','运动与构图');
    body.append(button('model-monitor','成片校样 · 参考图对照与画面定位',host.monitor,Scan,'成片校样 · 对照与定位'));
    surface.film(host.state());
    const s=host.state(),cam=s.camera||{keys:[],follow:'',ease:'smooth'};
    const subjects=s.objects.filter(o=>o.visible);
    if(subjects.length) {
      const current=subjects.find(o=>o.id===s.selected)||subjects[0];
      selectRow('主体',subjects.map(o=>[o.id,o.name]),current.id,id=>{
        s.selected=id; render();host.redraw();
      });
      const auto=line('div','mw-add'),style=document.createElement('select');
      style.setAttribute('aria-label','自动运镜方式');
      for(const [key,label] of Object.entries(COMPOSITIONS))style.add(new Option(label,key));
      style.value=composeStyle;style.onchange=()=>{composeStyle=style.value;};
      auto.append(style,button('model-compose','测量主体并生成机位，替换当前镜头轨道',()=>host.compose(style.value,current.id),Scan,'自动取景'));
      body.append(auto);
      if(cam.keys.length)hint('自动取景会重建机位，可用 Ctrl+Z 撤销。');
    }
    if(!cam.keys.length){fields(SHOT_FIELDS);if(s.aimHeight!==undefined)field(AIM_FIELD,'aimHeight',s,5);}
    else { field(SHOT_FIELDS.pace,'pace',s);hint('已由机位关键帧接管构图。清空机位可回到横移控制。'); }
    selectRow('跟随位移',[['','固定机位'],...s.objects.map(o=>[o.id,o.name])],cam.follow,id=>{
      host.edit('跟随位移',()=>{s.camera={...cam,follow:id};},true);
    });
    const keys=heading('机位关键帧',cam.keys.length+' / 48');
    const reset=button('model-clear-camera','清空机位及跟随设置',host.clearCamera,null,'重置');
    reset.disabled=!s.camera;keys.append(reset);
    if(cam.keys.length){
      const row=line('div','mw-key-list');
      const timeline=sceneTimeline(s.duration,s.fps);
      for(const key of cam.keys){
        const frame=timeline.frameAt(key.time);
        const label=key.time>s.duration?'超出时长':'F'+frame;
        const jump=button('model-jump','机位 '+key.time.toFixed(2)+' 秒 · '+label,()=>{host.view('shot');host.seek(frame);},null,label);
        jump.disabled=key.time>s.duration;
        row.append(jump,
          button('model-remove-key','删除 '+key.time.toFixed(2)+' 秒机位',()=>host.edit('删除机位',()=>{
            cam.keys=cam.keys.filter(k=>k!==key);
          },true),X));
      }
      body.append(row);
      selectRow('运镜',[['smooth','逐段缓动'],['linear','匀速'],['spline','连续运镜']],cam.ease,v=>host.edit('运镜缓动',()=>{cam.ease=v;}));
    }
    const controls=line('div','mw-object-actions');
    controls.append(button('model-free','进入自由视图',()=>host.view('orbit'),null,'自由取景'),
      button('model-key','记录自由视图到当前帧',host.recordCamera,null,'记录机位'));
    body.append(controls);
    hint('在自由视图调整角度，逐帧记录不同机位。跟随位移会把选中对象的位移叠加到镜头。');
    const row=line('div','mw-object-actions');
    row.append(button('show-shot','查看成片镜头',()=>host.view('shot'),null,'查看镜头'),
      button('model-preview','从头播放',()=>{host.view('shot');host.transport({type:'start'});host.transport({type:'play',direction:1});},null,'从头播放'));
    body.append(row);
    envelopes.build(s);
    heading('时间设置');timeSettings();
  }
  const hasTrack=s=>s.camera?.keys?.length||s.curves||s.objects.some(o=>o.motion||o.touch?.track?.length);
  function timeSettings() {
    const s=host.state();
    const timing=line('div','mw-timing');
    for (const [key,text,min,max,step] of [['duration','时长 / 秒',.25,120,.25],['fps','帧率',1,60,1]]) {
      const item=line('label','',text);
      // Frame-derived times often repeat in decimal. The input is a
      // millisecond readout, not a request to round the project timebase.
      const display=key==='duration'?Number(s.duration.toFixed(3)):s[key];
      const input=num(min,max,display%step ? .001 : step,display,text);
      if(key==='duration')input.title=sceneTimeline(s.duration,s.fps).frames+' 帧 · 秒数显示到毫秒，不改变原时长';
      input.id='model-'+key;
      input.onchange=()=>{
        if(!input.value||input.valueAsNumber===display){input.value=display;return;}
        const value=Math.min(max,Math.max(min,input.valueAsNumber));
        if(key==='duration'&&stretch&&hasTrack(s))return host.retime(value);
        host.edit(text,()=>{
          s[key]=key==='fps'?Math.round(value):value;
          host.clamp();
        },true);
      };
      item.append(input);timing.append(item);
    }
    body.append(timing);
    if(hasTrack(s)){
      const toggle=line('label','mw-hardware');
      const box=document.createElement('input');
      Object.assign(box,{type:'checkbox',checked:stretch});
      box.onchange=()=>{stretch=box.checked;};
      toggle.append(box,'改时长时同步伸缩路线和机位');
      body.append(toggle);
    }
  }
  function output() {
    const s=host.state();
    const header=heading('成片 · 建模镜头');
    header.append(button('return-model','回到自由视图',host.returnToEditor,null,'返回自由视图'));
    const review=host.review();
    if (review?.solo||review?.wire) {
      const info=[review.solo?'独显':'',review.wire?'线框':''].filter(Boolean).join('、');
      body.append(line('p','mw-warning','已暂时退出'+info+'。成片使用完整镜头；单件网格请选下方「选中部件」。'));
    }
    const label=line('label','mw-select','画幅');
    const size=document.createElement('select');size.id='model-size';
    for(const [w,h] of MODEL_SIZES)size.add(new Option(w+' × '+h+'　'+(w===h*2?'2:1':w===h?'1:1':w>h?'16:9':'9:16'),w+'x'+h));
    if(!MODEL_SIZES.some(([w,h])=>s.width===w&&s.height===h))size.add(new Option(s.width+' × '+s.height+'　自定义',s.width+'x'+s.height));
    size.value=s.width+'x'+s.height;
    size.onchange=()=>host.edit('画幅',()=>{[s.width,s.height]=size.value.split('x').map(Number)},true);
    label.append(size);body.append(label);
    const dims=line('div','mw-free-size');
    const w=num(128,3840,2,s.width,'画幅宽度'),h=num(128,2160,2,s.height,'画幅高度');
    const applySize=()=>{
      if(!host.patch({set:{width:w.valueAsNumber,height:h.valueAsNumber}},'自定义画幅')){w.value=s.width;h.value=s.height;}
    };
    for(const f of [w,h])f.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();applySize();}};
    dims.append(line('span','','自定义'),w,line('span','','×'),h,button('model-apply-size','以偶数像素设置宽高',applySize,null,'应用'));
    body.append(dims);
    timeSettings();
    const quality=line('label','mw-select','质量');
    const select=document.createElement('select');select.id='model-quality';
    select.add(new Option('标准 · 2× MSAA','standard'));select.add(new Option('精细 · 4× MSAA','fine'));
    select.add(new Option('电影 · 时空采样与快门','cinema'));
    select.value=s.quality;
    select.onchange=()=>host.edit('输出质量',()=>{s.quality=select.value;},true);
    quality.append(select);body.append(quality);
    selectRow('播放预览',[['stage','全景实时 · 原分辨率'],['full','完整 · 每帧重算'],['auto','自动 · 慢时降低预览质量'],['fast','流畅 · 简化预览']],host.playbackPolicy(),host.playbackPolicy);
    selectRow('内存试播',[['window','无损 · 完整窗口预览'],['output','无损 · 按成片尺寸和采样']],host.previewSource(),host.previewSource);
    const ram=line('div','mw-ram-row'),ramInfo=line('p','mw-hint mw-ram-info');
    const amount=num(1,'',1,host.memoryPreference()||'','试播内存（MiB）');
    amount.id='model-memory-mib';amount.placeholder='自动';
    const ramLabel=line('label','','试播内存');ramLabel.htmlFor=amount.id;
    let request=0;
    async function refreshMemory(){
      const token=++request,want=host.memoryPreference();
      const info=await previewMemory(want);
      if(token!==request)return;
      const active=host.memoryStats();
      const mode=want?'手动预算 ':'自动预算 ';
      const limited=want*1048576>info.maximum;
      const estimate=(limited?'预留系统余量后可用 ':mode)+previewSize(info.budget);
      const ready=active&&active.ready===active.frames;
      const summary=active?(ready?'已备好 '+active.frames+' 帧':'待补算 '+(active.frames-active.ready)+' 帧')+
        ' · 占用 '+previewSize(active.working)+' / '+previewSize(active.budget):'';
      ramInfo.textContent=active?summary+(active.budget!==info.budget?'\n下次试播 · '+estimate:''):
        (info.measured?'系统可用 ':'系统估计可用 ')+previewSize(info.available)+' · '+estimate;
      ramInfo.title='留空使用自动预算。准备试播时重新检查内存，预算不足仅缩短试播时长。';
    }
    function setMemory(){
      const value=amount.value===''?0:amount.valueAsNumber;
      if(amount.validity.badInput||!Number.isSafeInteger(value)||value<0){
        amount.value=host.memoryPreference()||'';report('请输入正整数 MiB，留空为自动。',null,true);return;
      }
      amount.value=value||'';host.memoryPreference(value);refreshMemory();
    }
    amount.onchange=setMemory;
    amount.onkeydown=e=>{if(e.key==='Enter')amount.blur();};
    const auto=button('model-memory-auto','按当前可用内存留出系统余量',()=>{amount.value='';setMemory();},null,'自动');
    ram.append(ramLabel,amount,line('span','','MiB'),auto);
    body.append(ram,ramInfo);refreshMemory();
    hint((host.previewSource()==='output'?'与导出使用相同的逐帧计算，耗时较长。':'完整窗口预览不等于成片多采样。')+
      (host.playbackPolicy()==='stage'?'固定机位大场景：角色逐帧计算，环境光影分区更新。暂停与导出完整重算，无需试播。':
        host.playbackPolicy()==='full'?'播放和拖动不自动降档。':'当前操作中可能简化预览，停下恢复。')+'内存预算只影响试播时长，不降低清晰度，不写帧文件。');
    if(s.quality==='cinema'){
      field(SENSOR_FIELDS.filmSamples,'filmSamples',s);
      field(SENSOR_FIELDS.shutterAngle,'shutterAngle',s);
      field(SENSOR_FIELDS.sensorAA,'sensorAA',s);
      hint('细枝、瓦缝或远景闪动时，提高采样数和亚像素抗闪。采样成本随数量增加。');
      if(s.pipeline==='physical'){
        if((s.daylight||s.pupilMM>0)&&!s.wash&&!s.lightCache&&!s.objects.some(o=>o.touch?.enabled)){
          selectRow('暂停精修',[['auto','自动 · 至多 8 次'],['full','按成片采样数'],['off','关闭']],host.settlePolicy(),host.settlePolicy);
          hint('停在成片镜头时逐次细化焦外和暗部。暂停精修冻结快门；看运动模糊请用「成片校样」。');
        }
        field(SENSOR_FIELDS.pupilMM,'pupilMM',s);
        field(LENS_FIELDS.focusDistance,'focusDistance',s,Math.max(2,s.focusDistance*.85));
        hint('入瞳大于 0 时输出按镜头光线计算景深，替代屏幕模糊。静帧可设快门角 0°，移动镜头可从 180° 开始。');
      }else hint('光影增强还可设置物理入瞳与对焦距离。');
    }
    if (host.desktop) {
      const label=line('label','mw-hardware');
      const hardware=document.createElement('input');
      hardware.type='checkbox';hardware.checked=s.hardware;
      hardware.onchange=()=>host.edit('编码器',()=>{s.hardware=hardware.checked});
      label.append(hardware,'优先 NVIDIA 硬件编码，未通过检测时用 CPU');
      body.append(label);
      const compact=line('label','mw-hardware');
      const detail=document.createElement('input');
      detail.type='checkbox';detail.checked=s.videoDetail;
      detail.onchange=()=>host.edit('视频压缩',()=>{s.videoDetail=detail.checked;});
      compact.append(detail,'MP4 减少压缩 · 固定量化，文件更大');body.append(compact);
    }
    hint(Math.max(1,Math.round(s.fps*s.duration))+' 帧 · 从第一帧导出。自由视图、线框和辅助网格不会进入成片。');
    const delivery=line('div','mw-button-stack');
    const audible=!s.muteScore&&s.objects.find(o=>o.visible&&host.asset(o.asset)?.mmd?.score);
    const video=button('model-video','导出完整建模镜头',host.exportVideo,Download,host.desktop?
      (audible?'导出 MP4 · 含配乐':'导出 MP4 · 无音频'):'视频导出需桌面版');
    if(audible)video.title='配乐：'+host.asset(audible.asset).mmd.score.name;
    video.disabled=!host.desktop;
    delivery.append(button('model-monitor','成片校样 · 参考图对照与画面定位',host.monitor,Scan,'成片校样 · 对照与定位'),video,button('model-png','导出当前帧',host.exportPng,Download,'当前帧 PNG'));
    body.append(delivery);
    const audit=host.continuity?.();
    if(audit){
      const jump=frame=>{host.view('shot');host.seek(frame);};
      heading('上次输出 · 逐帧检查',audit.frames+' 帧');
      const hold=audit.longestHold;
      const marks=[
        [audit.firstBlack,'近黑'],[audit.firstWhite,'近白'],[audit.flashFrame,'明暗反转'],
        [hold?.seconds>.19?hold.start:0,'近静止'],[audit.residual.frame,'变化峰值']
      ];
      const list=line('div','mw-key-list');
      const count=sceneTimeline(s.duration,s.fps).frames;
      for(const [frame,text] of marks)if(frame&&frame<=count)list.append(button('monitor-jump','跳至'+text+' F'+frame,()=>jump(frame),null,text+' F'+frame));
      if(list.children.length)body.append(list);
      hint('编码前每帧抽查 '+audit.patches+' 处：近黑 '+audit.nearBlack+' 帧，近白 '+audit.nearWhite+' 帧，明暗反转 '+audit.brightnessReversals+' 次。变化峰值用于复查，移动、遮挡和剪切都可能引起变化。');
    }
    if(host.openReel){
      const reel=line('div','mw-button-stack');
      reel.append(button('model-reel','编排镜头、添加配乐并渲染全片',host.openReel,Plus,'组片 · 多镜头与配乐'));
      body.append(reel);
    }
    const count=s.objects.filter(o=>o.visible).length;
    heading('模型 · 静态 GLB',count+' / '+s.objects.length+' 件可见');
    const mesh=line('div','mw-button-stack');
    const single=button('model-glb','导出选中 GLB',()=>host.exportGlb(true),null,host.current()?.visible ? '选中部件 · '+host.current().name : '没有可导出的选中部件');
    const all=button('model-all','导出可见部件 GLB',()=>host.exportGlb(false),null,'全部可见部件 · '+count+' 件');
    single.disabled=!host.current()?.visible;all.disabled=!s.objects.some(o=>o.visible);
    const subset=button('model-group','保留相对位置，导出指定部件或复制为粒子',host.chooseMeshes,null,'选择多件 · GLB 或粒子…');
    subset.disabled=all.disabled;
    mesh.append(single,subset,all);
    body.append(mesh);
    hint('GLB 保存当前帧几何、颜色和可烘焙的表面贴图。水面为静态网格，不含实时折射、灯光和动作。Ctrl+S 保存可编辑的 .pms。');
  }
  function render(reset=false) {
    const hold=host.stats()?.touch?.pin;
    if(hold&&(active!=='touch'||host.state().view!=='shot'||hold!==host.current()?.id||!host.current()?.touch?.enabled||!host.current()?.visible))host.pin();
    const scroll=body.scrollTop;
    const old=body.querySelector('.mw-list')?.scrollTop||0;
    for(const tab of nav.children)tab.setAttribute('aria-pressed',String(tab.dataset.modelTab===active));
    if(active!=='motion'&&host.poses?.enabled())host.poses.stop();
    route=null;refreshMotion=refreshPose=null;envelopes.reset();
    controls.clear();
    body.replaceChildren();
    ({objects,form:()=>{surface.modifier(host.current());forge.form();},physics:forge.physics,touch:surface.touch,motion,light:environment,shot,export:output})[active]();
    body.scrollTop=reset?0:scroll;
    const list=body.querySelector('.mw-list');
    if(list) {
      list.scrollTop=old;
      const current=list.querySelector('.selected:not([hidden])');
      if (current) {
        const y=current.getBoundingClientRect().top-list.getBoundingClientRect().top;
        if(y<0)list.scrollTop+=y;
        if(y+current.offsetHeight>list.clientHeight)list.scrollTop+=y+current.offsetHeight-list.clientHeight;
      }
    }
  }
  function report(text,value,fail=false) {
    status.textContent=text;
    status.title=text;
    status.classList.toggle('error',fail);
    progress.hidden=cancel.hidden=value==null;
    if(value!=null)progress.value=value;
  }
  function commands() {
    const items=[{id:'model-touch',label:'感应 · 局部粒子消散',alias:'hover 互动 时空 交互 散开 感应粒子',group:'建模',run:()=>switchTo('touch')},
      {id:'model-mist',label:'局部体积雾与光照',alias:'云 雾 烟雾 光照 volume',group:'建模',run:()=>{switchTo('light');body.querySelector('[data-studio-action=add-mist]')?.scrollIntoView({block:'center'});}},
      {id:'model-motion',label:'部件运动路线',alias:'route animation walk',group:'建模',run:()=>switchTo('motion')}];
    const scene=host.state(),layers=worldLayers(scene);
    const sky=['atmosphere','weather'].includes(layers.sky);
    const solar=!!scene.daylight&&scene.pipeline==='physical';
    items.push({id:'model-monitor',label:'成片校样 · 对照与定位',alias:'参考图 对比 画面 测量 校样 split compare',group:'建模 / 镜头',run:host.monitor});
    items.push({id:'model-daylight',label:solar?'日光传输 · 检查范围':'启用日光传输',alias:'日光 色温 反弹 天光 daylight GI',group:'建模 / 环境',run(){
      if(!solar)host.patch({set:{daylight:1,pipeline:'physical'}},'日光传输');
      switchTo('light');
    }});
    const enabled={sunX:!solar&&(sky||scene.environment),sunY:!solar&&(sky||scene.environment),clouds:sky,haze:layers.ridges||layers.skyline,
      mountains:layers.ridges,wind:sky||layers.ridges||layers.surface==='water'||layers.foliage||scene.objects.some(o=>o.terrain?.layers.length),waves:layers.surface==='water',
      lights:layers.skyline,branch:layers.foliage&&scene.pipeline!=='physical',seed:sky||layers.ridges||layers.skyline,glow:sky,exposure:true};
    const light={...Object.fromEntries(Object.entries(ENV_FIELDS).filter(([id])=>enabled[id])),
      ...(solar?{lightAngle:STAGE_FIELDS.lightAngle,sunTilt:AIR_FIELDS.sunTilt,lightPower:STAGE_FIELDS.lightPower,fillPower:STAGE_FIELDS.fillPower,
        ...Object.fromEntries(Object.entries(DAY_FIELDS).filter(([k])=>k!=='daylight'&&(k!=='mistCast'||scene.volumes?.length)&&(sky||!['turbidity','skyRadiance','cloudBase','cloudDepth','cloudMass','cloudDetail','cloudCast'].includes(k))))}:
        scene.environment?{lightPower:STAGE_FIELDS.lightPower,fillPower:STAGE_FIELDS.fillPower}:STAGE_FIELDS)};
    for(const [group,fields] of [['light',light],['shot',SHOT_FIELDS]]) {
      for(const [key,[label]] of Object.entries(fields)) {
        if(group==='shot'&&host.state().camera?.keys.length&&key!=='pace')continue;
        items.push({id:'model-'+key,group:'建模 / '+tabs[group],label,alias:key,run(){
          switchTo(group);
          const control=body.querySelector('#model-'+key);
          for(let fold=control?.closest('details');fold;fold=fold.parentElement?.closest('details'))fold.open=true;
          control?.focus();
          control?.scrollIntoView({block:'nearest'});
        }});
      }
    }
    return items;
  }
  return { refreshDay,refreshLand:forge.refreshLand,findPart:outliner.search,resetSearch:outliner.reset,switchTo,render,updateTransform,report,commands,tab:()=>active,updatePhysics:forge.update,
    motionProgress:()=>refreshMotion?.(),revealLibrary:()=>{body.scrollTop=body.scrollHeight;},showTime:time=>{refreshPose?.();route?.clock(time);envelopes.clock(time);},lock(value) { nav.inert = body.inert = value; } };
}
