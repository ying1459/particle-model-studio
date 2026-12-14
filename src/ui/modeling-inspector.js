import { createCurvePanel } from './shot-curve-panel.js';
import { createPartOutliner } from './part-outliner.js';
import { Copy, Trash2, Scan, Plus, Send, Download, RotateCcw, X } from 'lucide';
import { LENS_FIELDS, STUDIO_PIPELINES } from '../core/scene-look.js';
import { createSurfacePanel } from './surface-panel.js';
import { createForgePanel } from './forge-panel.js';
import { FORM_TYPES, FABRICS, STATIC_TYPES } from '../core/form-tools.js';
import { actorAt } from '../core/scene-motion.js';
import { createRouteMap } from './route-map.js';
import { sceneTimeline } from '../core/studio-transport.js';
import { COMPOSITIONS } from '../core/shot-composition.js';
import { SKIES, HORIZONS, relight, MODEL_FINISHES, STAGE_FIELDS, STAGE_LOOKS, ENV_FIELDS, SHOT_FIELDS, SHAPE_FIELDS, MODEL_TYPES, MODEL_SIZES, MODEL_LIMIT } from '../core/modeling-recipe.js';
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
    range.addEventListener('input',()=>{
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
    Object.entries(MODEL_TYPES).forEach(([v,k])=>kind.add(new Option(k,v)));
    kind.value=host.type();
    kind.onchange=()=>host.type(kind.value);
    const create=button('model-add','添加部件',()=>host.add(kind.value),Plus,'添加');
    create.disabled=s.objects.length>=MODEL_LIMIT;
    add.append(kind,create,button('model-import',host.blender?'导入 GLB 或 .blend 静态场景':'导入独立 GLB 与内置动画',host.pickAsset,null,host.blender?'导入模型':'导入 GLB'));body.append(add);
    outliner.render(s);
    const current=host.current();
    if (!current) {
      heading('从空白开始');
      const quick=line('div','mw-button-stack');
      quick.append(button('model-draw','绘制自己的轮廓',()=>host.createForm('extrude'),null,'绘制轮廓 → 拉伸'),
        button('model-load-svg','导入 SVG',host.pickSvg,null,'导入 SVG'),
        button('model-load-kit','复用组件包',host.pickKit,null,'复用组件包'));
      body.append(quick);
      hint('「造型」可创建截面、扫掠和阵列。「物理」可添加布面、弹性体与水面。');
      return;
    }
    const o=current;
    const head=heading(MODEL_TYPES[o.type]);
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
    color.addEventListener('input',()=>{host.begin('部件颜色');o.color=color.value;host.redraw();});
    color.addEventListener('change',()=>{host.end();render();});
    caption.append(name,color);
    body.append(caption);
    if (o.type==='asset') color.hidden=true;
    else if(o.type==='water')hint('在「物理」中调整水面反射、波纹和入水事件。');
    else selectRow('表面',Object.entries(MODEL_FINISHES),o.finish||'native',value=>{
      host.edit('表面材质',()=>{delete o.pbr;if(value==='native')delete o.finish;else o.finish=value;},true);
    });
    if(o.pbr)hint('「造型」中启用了材质细节。重新选取表面将重置纹理。');
    if(o.type!=='walker'||!o.motion)field(SHAPE_FIELDS[o.type],'shape',o);
    const more=line('div','mw-object-actions forge-actions');
    if(STATIC_TYPES.includes(o.type)||o.type==='assembly'){
      const label=FORM_TYPES.includes(o.type)?'绘制 / 阵列':o.type==='assembly'?'组件参数':'阵列 / 组件';
      more.append(button('model-more-form',label,()=>switchTo('form'),null,label));
    }
    if(STATIC_TYPES.includes(o.type)||FABRICS.includes(o.type)||o.type==='water'){
      const label=STATIC_TYPES.includes(o.type)?'设置碰撞':'调整物理';
      more.append(button('model-more-physics',label,()=>switchTo('physics'),null,label));
    }
    if(o.type==='asset')more.append(button('mesh-finish','修改静态网格法线与材质',()=>switchTo('form'),null,'网格与材质'));
    if(!['cloth','cushion','walker','water','grove'].includes(o.type))more.append(
      button('mesh-touch','局部粒子感应',()=>switchTo('touch'),null,o.touch?.enabled?'感应 · 已开':'感应消散'));
    if(more.children.length)body.append(more);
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
    hint('位置以米计，旋转以度计。双击部件进入自由视图，可拖动三轴手柄。');
  }
  function selectRow(label,values,value,change) {
    const row=line('label','mw-select',label),select=document.createElement('select');
    select.setAttribute('aria-label',label);
    for (const [v,name] of values)select.add(new Option(name,String(v)));
    select.value=String(value);
    select.onchange=()=>change(select.value);
    row.append(select);body.append(row);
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
  function motion() {
    const s=host.state(),o=host.current();
    if(!o){hint('请先在「部件」里添加或选择一个部件。');return;}
    heading('部件运动');
    selectRow('对象',s.objects.map(n=>[n.id,n.name]),o.id,id=>{
      s.selected=id;render(true);host.redraw();
    });
    if(o.type==='asset'){
      const asset=host.asset(o.asset);
      if(asset?.clips.length) {
        selectRow('动作片段',[[-1,'绑定姿态'],...asset.clips.map(c=>[c.index,c.name])],o.clip,
          v=>host.edit('动作片段',()=>{o.clip=Number(v);},true));
        field(['动作速率',0,4,.01],'rate',o);
        field(['每循环米数',0,8,.01],'stride',o);
        body.append(button('model-inplace','原地动作',()=>host.edit('原地动作',()=>{o.inPlace=!o.inPlace;},true),null,
          o.inPlace?'消除动画自身平移 · 开':'消除动画自身平移 · 关'));
        hint('每循环米数为 0 时按时间播放；大于 0 时按路线行程驱动动作。');
      }else hint('静态网格，不含自带动画。可给它设置空间移动和转动。');
    }
    if(o.type==='walker'){
      field(['双步距离',.56,1.36,.01],'stride',o);
      if(!o.motion)field(SHAPE_FIELDS.walker,'shape',o);
      hint('内置行人按前进距离换步。创建路线后，速度由路程和时长决定。');
    }
    if(o.type==='water'||o.type==='cushion'||o.sim?.pin==='free'){
      hint(o.type==='cloth'?'自由落下时没有挂点。先在「物理」中设置固定点，再让它跟随运动。':'由物理求解驱动，请在「物理」中调整。');return;
    }
    if(o.along||s.objects.some(item=>item.motion?.track===o.id||item.along?.track===o.id)){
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
  function environment() {
    const s=host.state();
    heading('成像');
    selectRow('渲染方式',Object.entries(STUDIO_PIPELINES),s.pipeline,id=>host.edit('成像管线',()=>{s.pipeline=id;},true));
    const guide=line('div','mw-object-actions forge-actions');
    guide.append(button('model-light-study','同一帧对比布光',host.compareLights,null,'同帧试光 · 点击选用'));body.append(guide);
    const header=heading(s.environment?'山水与光照':'棚拍与布光');
    const toggle=button('model-environment','切换场景环境',()=>host.edit('切换环境',()=>{s.environment=!s.environment},true),null,
      s.environment?'切换棚拍':'启用湖岸');
    header.append(toggle);
    if (s.environment) {
      const choices=line('div','mw-object-actions');
      for(const [id,label] of Object.entries(SKIES)){
        const item=button('look-'+id,'改为'+label+'，保留布景、机位和路线',()=>host.edit('天色 · '+label,()=>{
          relight(s,id);
        },true),null,label);
        item.setAttribute('aria-pressed',String(s.atmosphere===id));
        choices.append(item);
      }
      body.append(choices);
      selectRow('远景',Object.entries(HORIZONS),s.horizon||'lake',id=>host.edit('切换远景',()=>{s.horizon=id;},true));
      if(s.horizon==='lake'||!s.horizon)fields(ENV_FIELDS);
      else {
        for(const k of ['sunX','sunY','clouds','wind','glow','exposure','seed',...(s.horizon==='sea'?['waves']:[])])field(ENV_FIELDS[k],k,s);
        field(STAGE_FIELDS.lightPower,'lightPower',s);field(STAGE_FIELDS.fillPower,'fillPower',s);
      }
      hint('地貌种子改变山体与灯光分布。水面实时反射可见部件。近景垂叶只出现在成片镜头。');
    } else {
      const presets=line('div','mw-object-actions');
      for(const [id,{label}] of Object.entries(STAGE_LOOKS)) {
        presets.append(button('stage-'+id,label+'布光',()=>host.edit(label+'布光',()=>{
          relight(s,id);
        },true),null,label));
      }
      body.append(presets);
      const bg=line('label','mw-name','背景与地台');
      const color=document.createElement('input');
      Object.assign(color,{type:'color',value:s.backdrop});
      color.setAttribute('aria-label','棚拍背景色');
      color.addEventListener('input',()=>{host.begin('棚拍背景色');s.backdrop=color.value;host.redraw();});
      color.addEventListener('change',()=>host.end());
      bg.append(color);body.append(bg);
      selectRow('地台',[['on','显示'],['off','隐藏']],s.floor===false?'off':'on',v=>host.edit('地台',()=>{s.floor=v==='on';}));
      fields(STAGE_FIELDS);
      field(ENV_FIELDS.exposure,'exposure',s);
      hint('三点布光与反射环境用于成片。独显、单件检查使用固定中性光，方便对比材质。');
    }
    if(s.pipeline==='physical'){
      heading('镜头与光影');
      for(const [k,spec] of Object.entries(LENS_FIELDS))if(s.environment||k!=='shafts')field(spec,k,s);
      if(s.environment){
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
    if(!cam.keys.length)fields(SHOT_FIELDS);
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
      const input=num(min,max,step,s[key],text);
      input.id='model-'+key;
      input.onchange=()=>{
        const value=Math.min(max,Math.max(min,input.valueAsNumber||s[key]));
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
    size.value=s.width+'x'+s.height;
    size.onchange=()=>host.edit('画幅',()=>{[s.width,s.height]=size.value.split('x').map(Number)},true);
    label.append(size);body.append(label);
    timeSettings();
    const quality=line('label','mw-select','质量');
    const select=document.createElement('select');select.id='model-quality';
    select.add(new Option('标准 · 2× MSAA','standard'));select.add(new Option('精细 · 4× MSAA','fine'));
    select.add(new Option('电影 · 每帧 4 次时空采样','cinema'));
    select.value=s.quality;
    select.onchange=()=>host.edit('输出质量',()=>{s.quality=select.value});
    quality.append(select);body.append(quality);
    if (host.desktop) {
      const label=line('label','mw-hardware');
      const hardware=document.createElement('input');
      hardware.type='checkbox';hardware.checked=s.hardware;
      hardware.onchange=()=>host.edit('编码器',()=>{s.hardware=hardware.checked});
      label.append(hardware,'优先 NVIDIA 硬件编码，未通过检测时用 CPU');
      body.append(label);
    }
    hint(Math.max(1,Math.round(s.fps*s.duration))+' 帧 · 从第一帧导出。自由视图、线框和辅助网格不会进入成片。');
    const delivery=line('div','mw-button-stack');
    const video=button('model-video','导出完整建模镜头',host.exportVideo,Download,host.desktop?'导出 MP4 · 无音频':'视频导出需桌面版');
    video.disabled=!host.desktop;
    delivery.append(video,button('model-png','导出当前帧',host.exportPng,Download,'当前帧 PNG'));
    body.append(delivery);
    const count=s.objects.filter(o=>o.visible).length;
    heading('模型 · 静态 GLB',count+' / '+s.objects.length+' 件可见');
    const mesh=line('div','mw-button-stack');
    const single=button('model-glb','导出选中 GLB',()=>host.exportGlb(true),null,host.current()?.visible ? '选中部件 · '+host.current().name : '没有可导出的选中部件');
    const all=button('model-all','导出可见部件 GLB',()=>host.exportGlb(false),null,'全部可见部件 · '+count+' 件');
    single.disabled=!host.current()?.visible;all.disabled=!s.objects.some(o=>o.visible);
    mesh.append(single,all);
    body.append(mesh);
    hint('GLB 保存当前帧几何、颜色和可烘焙的表面贴图。水面为静态网格，不含实时折射、灯光和动作。Ctrl+S 保存可编辑的 .pms。');
  }
  function render(reset=false) {
    const hold=host.stats()?.touch?.pin;
    if(hold&&(active!=='touch'||host.state().view!=='shot'||hold!==host.current()?.id||!host.current()?.touch?.enabled||!host.current()?.visible))host.pin();
    const scroll=body.scrollTop;
    const old=body.querySelector('.mw-list')?.scrollTop||0;
    for(const tab of nav.children)tab.setAttribute('aria-pressed',String(tab.dataset.modelTab===active));
    route=null;envelopes.reset();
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
    const light=host.state().environment?ENV_FIELDS:{...STAGE_FIELDS,exposure:ENV_FIELDS.exposure};
    for(const [group,fields] of [['light',light],['shot',SHOT_FIELDS]]) {
      for(const [key,[label]] of Object.entries(fields)) {
        if(group==='shot'&&host.state().camera?.keys.length&&key!=='pace')continue;
        items.push({id:'model-'+key,group:'建模 / '+tabs[group],label,alias:key,run(){
          switchTo(group);
          const control=body.querySelector('#model-'+key);
          control?.focus();
          control?.scrollIntoView({block:'nearest'});
        }});
      }
    }
    return items;
  }
  return { findPart:outliner.search,resetSearch:outliner.reset,switchTo,render,updateTransform,report,commands,tab:()=>active,updatePhysics:forge.update,
    revealLibrary:()=>{body.scrollTop=body.scrollHeight;},showTime:time=>{route?.clock(time);envelopes.clock(time);},lock(value) { nav.inert = body.inert = value; } };
}
