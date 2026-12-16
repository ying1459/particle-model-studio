import { editLand, landInfo } from './land-editor.js';
import { guideSamples } from '../core/scene-motion.js';
import { coverFeedback,bindGroundScatter } from '../core/elevation.js';
import { GROWTH } from '../core/landform.js';
import { Eye, EyeOff, Mountain } from 'lucide';
import { editGraphic } from './graphic-editor.js';
import { button } from './studio-controls.js';
import { MODEL_TYPES, SHAPE_FIELDS, makeModelObject } from '../core/modeling-recipe.js';
import { MATERIAL_FIELDS, PATTERNS, supportsSurface } from '../core/scene-look.js';
import { COURSE_FIELDS,courseStart,courseLayout } from '../core/cladding.js';
import { regionData,ANCHORS,SCATTER_FIELDS, STATIC_TYPES, FORM_TYPES, FABRICS, SIM_FIELDS, SURFACE_FIELDS, clothRows, copiesOf } from '../core/form-tools.js';
import { kitText } from '../core/assembly-kit.js';
import { openProfileEditor, saveData } from './profile-editor.js';
import { editDefinition, collectParts } from './assembly-editor.js';
import './forge.css';

const fmt=n=>Number(n.toFixed(4));

export function createForgePanel({host,body,heading,hint,line,selectRow,switchTo,report}){
  const actions=(...items)=>{
    const row=line('div','mw-object-actions forge-actions');
    for(const [name,text,run,title=text] of items)row.append(button('forge-'+name,title,run,null,text));
    body.append(row);return row;
  };
  function numeric(label,value,onChange,min=-500,max=500,step=.01,compact=false){
    const input=document.createElement('input');
    Object.assign(input,{type:'number',min,max,step,value:fmt(value)});
    input.setAttribute('aria-label',label);input.title=label;
    input.onchange=()=>{
      const n=input.valueAsNumber;
      if(!Number.isFinite(n)||n<min||n>max||step===1&&!Number.isInteger(n)){
        input.value=fmt(value);report(label+'：请输入 '+min+'～'+max+' 范围内的值。',null,true);return;
      }
      if(onChange(n)===false)input.value=fmt(value);
    };
    if(compact)return input;
    const row=line('label','forge-field',label);
    const range=document.createElement('input');
    Object.assign(range,{type:'range',min,max,step,value});
    range.setAttribute('aria-label',label+'滑块');
    range.oninput=()=>{input.value=range.value;};
    range.onchange=()=>{if(onChange(range.valueAsNumber)===false){range.value=value;input.value=fmt(value);}};
    row.append(range,input);body.append(row);
    return input;
  }
  function param(spec,value,change){return numeric(spec[0],value,change,...spec.slice(1,4));}
  function vec(label,v,change,limit=500){
    const row=line('div','mw-vector');row.append(line('span','',label));
    v.forEach((n,i)=>{
      const cell=line('label','','XYZ'[i]);
      cell.append(numeric(label+'XYZ'[i],n,x=>change(v.map((p,k)=>i===k?x:p)),-limit,limit,.01,true));
      row.append(cell);
    });
    body.append(row);
  }
  const patch=(o,values,label='调整造型')=>host.patch({objects:[{id:o.id,...values}]},label);
  const choice=(label,entries,key,set)=>selectRow(label,Object.entries(entries),key,set);
  const toggle=(label,value,set)=>selectRow(label,[['yes','开启'],['no','关闭']],value?'yes':'no',v=>set(v==='yes'));
  function selected(){
    const s=host.state();
    if(s.objects.length)selectRow('当前部件',s.objects.map(o=>[o.id,o.name+' · '+MODEL_TYPES[o.type]]),s.selected,id=>host.select(id,true));
    return host.current();
  }
  function open(o,rail=false){
    host.pause();
    const scene=host.state();
    openProfileEditor(o,next=>{
      if(scene!==host.state())throw Error('工程有更新，请重新打开编辑器。');
      return host.patch({objects:[next]},'编辑'+(rail?'路径':'轮廓'),{raise:true});
    },{rail});
  }
  function repeats(o){
    const count=copiesOf(o),list=o.repeat||[];
    heading('阵列',count+' 份');
    function set(index,change){
      const next=structuredClone(list);
      if(change)next[index]={...next[index],...change};else next.splice(index,1);
      return patch(o,{repeat:next},'修改阵列');
    }
    list.forEach((r,i)=>{
      const h=line('div','forge-minihead','第 '+(i+1)+' 组 · '+(r.angle?'旋转':'平移'));
      h.append(button('forge-remove-array-'+i,'移除此阵列',()=>set(i,null),null,'移除'));body.append(h);
      numeric('重复数 '+(i+1),r.count,n=>set(i,{count:n,...(Math.abs(Math.abs(r.angle*r.count)-360)<.001&&{angle:Math.sign(r.angle)*360/n})}),1,Math.max(1,Math.floor(512*r.count/count)),1);
      vec('单步位移',r.step,step=>set(i,{step}));
      numeric('步进角 °',r.angle,angle=>set(i,{angle}),-360,360,.1);
      if(r.angle!==0){
        choice('旋转轴',{x:'X',y:'Y',z:'Z'},r.axis,axis=>set(i,{axis}));
        vec('轴心',r.pivot,pivot=>set(i,{pivot}));
      }
      choice('间隔单位',{assembly:'米 · 不跟随缩放',local:'局部 · 跟随缩放'},r.space||'local',space=>set(i,{space}));
    });
    function spacing(){
      const size=host.dimensions(o.id)||[1,1,1];
      const axis=list.length?2:0;
      return Math.min(500,Math.ceil(Math.max(.05,size[axis])*125)/100);
    }
    if(list.length<2)actions(['linear','＋ 直线',()=>set(list.length,{count:3,step:list.length?[0,0,spacing()]:[spacing(),0,0],space:'assembly'})],
      ['polar','＋ 环形',()=>set(list.length,{count:6,angle:60,axis:'y',pivot:[spacing(),0,0],space:'assembly'})]);
  }
  function assembly(o) {
    const defs=host.state().components||[];
    const def=defs.find(d=>d.id===o?.source);
    if(def){
      heading(def.name,def.parts.length+' 件');
      for(const c of def.controls){
        const step=c.targets.some(t=>t.round)?1:Math.max(.0001,Number(((c.max-c.min)/500).toPrecision(2)));
        const value=o.params.find(p=>p.key===c.key)?.value??c.value;
        numeric(c.label,value,n=>patch(o,{params:[{key:c.key,value:n}]},'调整组件 · '+c.label),c.min,c.max,step);
      }
      actions(['definition','编辑定义',()=>editDefinition(host,def)],['reset-params','默认参数',()=>patch(o,{params:[]})],
        ['save-kit','导出单件',()=>saveData(kitText([def]),def.id+'.pmskit')]);
      hint('编辑定义会同步所有实例。这里的参数、颜色和变换只改当前实例。');
    }
    if(o&&(o.type==='assembly'||STATIC_TYPES.includes(o.type)))repeats(o);
    heading('工程组件库',defs.length+' 组');
    if(defs.length){
      const lineEl=line('div','mw-add'),select=document.createElement('select');
      select.setAttribute('aria-label','选择组件');
      for(const entry of defs)select.add(new Option(entry.name,entry.id));
      select.value=def?.id||defs[0].id;
      function insert(){
        const choice=defs.find(d=>d.id===select.value);
        host.createForm('assembly',{name:choice.name,source:choice.id});
      }
      lineEl.append(select,button('forge-place','插入新实例',insert,null,'插入'));
      body.append(lineEl);
    }
    actions(['collect','收为组件',()=>collectParts(host)],['import-kit','导入包',host.pickKit],
      ...(defs.length?[['export-kit','导出库',()=>saveData(kitText(defs),'components.pmskit')]]:[]));
    if(!defs.length)hint('选取多个造型组成零件，保存成 .pmskit。换项目后可直接拖入，并调整参数。');
  }
  function cladding(o){
    const c=o.courses;
    const set=values=>patch(o,{courses:values},'调整实体铺砌');
    toggle('实体铺砌',!!c,on=>set(on?courseStart(regionData(o)):{enabled:false}));
    if(!c)return;
    const plan=courseLayout(o,regionData(o));
    heading('铺砌 · 正面 +Z',plan.cells.length.toLocaleString('zh-CN')+' 块');
    hint('按缩放前的局部尺寸铺设，镂空处自动裁切。厚度控制背板，凸起控制表层。');
    for(const [key,label] of [['jointColor','底板与灰缝'],['accent','砌块次色']]){
      const row=line('label','mw-name',label),chip=document.createElement('input');
      chip.type='color';chip.setAttribute('aria-label',label);chip.value=c[key];
      chip.onchange=()=>set({[key]:chip.value});row.append(chip);body.append(row);
    }
    choice('排布方式',{running:'平行错缝',radial:'放射拱券'},c.bond,bond=>set({bond}));
    for(const [k,spec] of Object.entries(COURSE_FIELDS)){
      if(c.bond!=='radial'&&k.startsWith('center'))continue;
      param(spec,c[k],value=>set({[k]:value}));
    }
  }
  function pattern(o){
    if(!supportsSurface(o))return;
    const p=o.pbr;
    const change=values=>patch(o,{pbr:values},'调整材质');
    heading('表面细节');
    if(o.type==='box'||o.type==='extrude')actions(['graphic',o.graphic?'编辑贴花':'文字 / 彩色 SVG',()=>editGraphic(host,o)],
      ...(o.graphic?[['clear-print','移除贴花',()=>patch(o,{graphic:{enabled:false}},'移除贴花')]]:[]));
    choice('纹理',{none:'使用部件表面',...PATTERNS},p?.pattern||'none',id=>change(id==='none'?{enabled:false}:{pattern:id}));
    if(!p)return;
    const label=line('label','mw-name','辅色'),accent=document.createElement('input');
    accent.type='color';accent.setAttribute('aria-label','材质辅色');accent.value=p.accent;
    accent.onchange=()=>change({accent:accent.value});label.append(accent);body.append(label);
    if(['timber','stripe','ashlar','shingle','limestone','slate','heartwood'].includes(p.pattern))choice('纹理方向',{x:'横向',y:'纵向'},p.axis,axis=>change({axis}));
    const keys=['roughness','metalness','wet','relief','wear','variation'];
    if(p.pattern==='bark'){
      choice('树干轴',{x:'X',y:'Y',z:'Z'},p.axis,axis=>change({axis}));
      keys.unshift('divisions','size');
    }else if(['segments','rubber'].includes(p.pattern))keys.unshift('divisions');
    else if(['limestone','slate','heartwood'].includes(p.pattern))keys.unshift('size');
    else if(p.pattern!=='solid')keys.unshift('size','seam');
    for(const k of keys)param(MATERIAL_FIELDS[k],p[k],v=>change({[k]:v}));
    if(p.wet)hint('水平湿面反射使用共享镜面。尺寸按米，不随物体缩放而拉伸。');
  }
  function distribution(o){
    if(!STATIC_TYPES.includes(o.type)&&o.type!=='assembly')return;
    const guides=host.state().objects.filter(p=>p!==o&&p.type==='sweep'&&!p.motion&&!p.along&&!p.repeat&&!p.buoy&&!p.scatter);
    const tiles=host.state().objects.filter(p=>p.type==='terrain'&&!p.motion&&!p.rotation[0]&&!p.rotation[2]);
    const strokes=tiles.flatMap(p=>p.terrain.paths.map(path=>[p.id+':'+path.id,p.name+' / '+path.name]));
    const along=props=>patch(o,{along:props},'沿线阵列');
    if(!o.motion&&!o.scatter&&(guides.length||strokes.length)){
      heading('沿线阵列');
      const selected=o.along?.path?o.along.track+':'+o.along.path:o.along?.track||'';
      selectRow('引导路径',[['','未绑定'],...guides.map(g=>[g.id,g.name]),...strokes],selected,key=>{
        const [track,path='']=key.split(':');
        if(path&&!o.along?.path)return patch(o,{position:[0,0,0],along:{track,path,offset:0}},'按地表路径定位');
        if(!track&&o.along?.path){
          const tile=tiles.find(p=>p.id===o.along.track);
          const first=guideSamples(tile,o.along)[0].position;
          return patch(o,{position:o.position.map((v,i)=>v+first[i]),along:{track:''}},'解除路径，保留首件落点');
        }
        return along({track,path,offset:0});
      });
      if(o.along){
        const a=o.along;
        if(a.path)numeric('路径侧移 / 米',a.offset,offset=>along({offset}),-500,500,.01);
        numeric('沿线数量',a.count,count=>along({count}),1,256,1);
        numeric('起点比例',a.start,start=>along({start}),0,1,.01);
        numeric('终点比例',a.end,end=>along({end}),0,1,.01);
        choice('朝向',{none:'保持',yaw:'随水平转向',tangent:'跟随切线',span:'连接固定标高'},a.align,align=>along(align==='span'?{align,spin:0,size:0}:{align}));
        if(a.align==='span'){
          numeric('支撑标高',a.level,level=>along({level}),-500,500,.01);
          hint('沿高度自动拉伸。标高在下方做立柱，在上方做吊杆。「位置 Y」调整路径端的接缝。');
        }else{
          numeric('随机朝向 / °',a.spin||0,spin=>along({spin}),0,180,.5);
          numeric('尺寸浮动',a.size||0,size=>along({size}),0,.8,.01);
          if(a.spin||a.size)numeric('阵列种子',a.seed,seed=>along({seed}),1,99999,1);
          hint(a.path?'沿地面布置。侧移沿路径的法线，位置为额外世界偏移。':'源路径可以隐藏。「位置」是相对路径的世界坐标偏移。');
        }
        colors(a,along);
        return;
      }
    }
    heading('散布',o.scatter?'按种子复现':'');
    const data=o.scatter,change=values=>patch(o,{scatter:values},'调整散布');
    toggle('多实例',!!data,v=>{
      if(!v&&data?.tile){
        const {position}=bindGroundScatter(o,tiles,'');
        return patch(o,{position,scatter:{enabled:false}},'解除贴地散布');
      }
      return change(v?{count:o.type==='grove'?4:6}:{enabled:false});
    });
    if(!data)return;
    if(tiles.length&&!o.motion&&!o.buoy){
      selectRow('贴地散布',[['','自由空间'],...tiles.map(t=>[t.id,t.name])],data.tile||'',tile=>patch(o,bindGroundScatter(o,tiles,tile),tile?'散布范围贴合地形':'转为自由空间'));
      if(data.tile)hint('XZ 为世界中心，Y 为离地高度。散布范围需落在地形内。');
    }
    vec('半径 XYZ',data.spread,spread=>change({spread}),200);
    for(const [k,spec] of Object.entries(SCATTER_FIELDS))param(spec,data[k],v=>change({[k]:v}));
    colors(data,change);
  }
  function colors(data,change){
    const row=line('div','forge-tints');
    for(const [index,c] of data.tints.entries()){
      const input=document.createElement('input');
      input.type='color';input.setAttribute('aria-label','散布色 '+(index+1));input.value=c;
      input.onchange=()=>change({tints:data.tints.map((t,i)=>i===index?input.value:t)});
      row.append(input);
    }
    if(data.tints.length<16)row.append(button('forge-add-color','叠加散布色',()=>change({tints:[...data.tints,'#ffffff']}),null,'＋ 配色'));
    if(data.tints.length)row.append(button('forge-drop-color','移除最后一色',()=>change({tints:data.tints.slice(0,-1)}),null,'－'));
    body.append(row);hint('每份独立变换，使用共用网格。散布色与表面相乘，白色底材最接近色板。');
  }
  function lighting(s){
    const fixtures=s.fixtures||[];
    heading('局部灯光',fixtures.length+' / 8');
    const kinds={panel:'面光源',point:'点光源',spot:'投影灯'};
    actions(...Object.keys(kinds).map(kind=>['add-'+kind,'＋ '+kinds[kind],()=>{
      const id='light-'+crypto.randomUUID().slice(0,7);
      expanded.add(id);
      if(!host.patch({fixtures:[{id,kind,name:kinds[kind]+' '+(fixtures.length+1)}]},'新增局部灯'))expanded.delete(id);
      else body.querySelector('[data-lamp="'+id+'"]')?.scrollIntoView({block:'nearest'});
    }]));
    for(const lamp of fixtures){
      const details=document.createElement('details');details.className='forge-fixture';
      const summary=line('summary','',lamp.name+(lamp.visible?'':' · 已关'));details.append(summary);
      const change=props=>host.patch({fixtures:[{id:lamp.id,...props}]},'调整局部灯');
      const original=body.children.length;
      const top=line('label','mw-name'),name=document.createElement('input'),color=document.createElement('input');
      name.type='text';name.value=lamp.name;name.maxLength=40;name.setAttribute('aria-label','灯名');
      color.type='color';color.value=lamp.color;color.setAttribute('aria-label','光色');
      name.onchange=()=>change({name:name.value||lamp.name});color.onchange=()=>change({color:color.value});
      top.append(name);if(!lamp.kelvin)top.append(color);
      body.append(top);
      choice('光色来源',{color:'自定颜色',temperature:'开尔文色温'},lamp.kelvin?'temperature':'color',id=>change({kelvin:id==='temperature'?4500:0}));
      if(lamp.kelvin)numeric('灯具色温 / K',lamp.kelvin,kelvin=>change({kelvin}),1500,12000,1);
      vec('位置',lamp.position,position=>change({position}));
      numeric('亮度',lamp.power,power=>change({power}),0,50000,.05);
      if(lamp.kind!=='point')vec('照向',lamp.target,target=>change({target}));
      if(lamp.kind==='spot'){
        selectRow('投影图案',[['','无'],...s.objects.filter(o=>o.graphic).map(o=>[o.id,o.name])],lamp.gobo||'',gobo=>change({gobo}));
        numeric('半锥角 °',lamp.angle,angle=>change({angle}),2,84,.5);
        numeric('柔边',lamp.penumbra,penumbra=>change({penumbra}),0,1,.01);
        hint('在立方体或拉伸件的「造型」中编辑贴花。可隐藏贴花源，保留投射。');
      }
      if(lamp.kind==='panel'){
        numeric('宽度 / 米',lamp.width,width=>change({width}),.02,100,.02);
        numeric('高度 / 米',lamp.height,height=>change({height}),.02,100,.02);
      }else numeric('衰减距离',lamp.range,range=>change({range}),.05,200,.05);
      actions(['toggle-'+lamp.id,lamp.visible?'关闭':'启用',()=>change({visible:!lamp.visible})],
        ['delete-'+lamp.id,'删除',()=>host.patch({removeFixtures:[lamp.id]},'删除局部灯')]);
      while(body.children.length>original)details.append(body.children[original]);
      details.dataset.lamp=lamp.id;
      details.open=expanded.has(lamp.id);
      details.ontoggle=()=>{if(details.isConnected){if(details.open)expanded.add(lamp.id);else expanded.delete(lamp.id);}};
      body.append(details);
    }
    if(fixtures.length)hint('面光源与点光源用来补光。主光和聚光投影灯负责阴影。');
  }
  const expanded=new Set();
  // The form is mounted before the new meshes have been rendered. Refresh
  // only these readouts when the terrain replaces its metric array, without
  // recreating inputs, scrolling the list, or deriving a second scatter.
  let lastLayers=null;
  function refreshLand(){
    const o=host.current();
    if(!o?.terrain)return;
    const latest=host.landscape(o.id);
    if(!latest||lastLayers===latest.layers)return;
    const list=body.querySelector('.mw-land-layers');
    if(!list)return;
    const layers=o.terrain.layers;
    const enabled=layers.filter(l=>l.enabled);
    if(enabled.length!==latest.layers.length||enabled.some((l,i)=>
        latest.layers[i].attempts!==l.count||latest.layers[i].name!==l.name))return;
    lastLayers=latest.layers;
    body.querySelector('.mw-land-count').textContent=layers.length+' 层 · 已生成 '+latest.placed.toLocaleString('zh-CN')+' 件';
    let active=0;
    for(const [index,layer] of layers.entries()){
      if(!layer.enabled)continue;
      const metric=latest.layers[active++],row=list.children[index];
      row.classList.toggle('le-empty',!metric.placed);
      row.title=metric.rejected?coverFeedback(metric):'';
      row.querySelector('small').textContent=metric.placed?metric.placed.toLocaleString('zh-CN'):'0 件 · 检查';
    }
  }
  function form(){
    lastLayers=null;
    heading('从轮廓建模');
    actions(['extrude','拉伸',()=>host.createForm('extrude')],['revolve','旋转',()=>host.createForm('revolve')],
      ['sweep','扫掠',()=>host.createForm('sweep')],['svg','导入 SVG',host.pickSvg]);
    const o=selected();
    if(o?.terrain){
      const t=o.terrain;
      const intro=line('div','mw-terrain');
      intro.append(line('small','',landInfo(o)),button('forge-edit-terrain','打开地形编辑器',()=>editLand(host,o),Mountain,'编辑高程与分区'));
      body.append(intro);
      actions(['land-soil','岩土与雪',()=>editLand(host,o,'material')],['land-pads','整地',()=>editLand(host,o,'pads')],
        ['land-paths','路径',()=>editLand(host,o,'paths')],['land-cover','覆盖',()=>editLand(host,o,'layers')]);
      heading('覆盖层',t.layers.length+' 层').querySelector('span').className='mw-land-count';
      if(t.layers.length){
        const list=line('div','mw-land-layers');
        for(const [index,layer] of t.layers.entries()){
          const row=line('div','');
          const toggle=()=>{
            const layers=t.layers.map((p,i)=>i===index?{...p,enabled:!p.enabled}:p);
            patch(o,{terrain:{layers}},'切换覆盖层');
          };
          row.append(button('land-layer-'+index,'编辑 '+layer.name,()=>editLand(host,o,'layers',index),null,layer.name),
            line('small','',layer.enabled?GROWTH[layer.kind]:'已隐藏'),button('land-layer-show-'+index,'显示或隐藏 '+layer.name,toggle,layer.enabled?Eye:EyeOff));
          list.append(row);
        }
        body.append(list);refreshLand();
      }else hint('点「覆盖」后选择几何类型，直接在地形上圈定范围。');
      hint('路径能引导任意造型与自制组件。选中其他部件，在「沿线阵列」里选择此地形的路径，或用「贴地散布」。');
      return;
    }
    actions(['terrain','添加地形',()=>host.add('terrain'),'从高程点创建地形']);
    if(o&&FORM_TYPES.includes(o.type)){
      actions(['profile','绘制截面',()=>open(o)],...(o.type==='sweep'?[['rail','空间路径',()=>open(o,true)]]:[]));
      param(SHAPE_FIELDS[o.type],o.shape,shape=>patch(o,{shape}));
      if(o.type==='extrude'){
        numeric('倒角 / 米',o.bevel,bevel=>patch(o,{bevel}),0,.5,.001);
        numeric('纵倾 ΔZ / Y',o.rake??0,rake=>patch(o,{rake}),-8,8,.001);
      }
      if(o.type==='sweep'){
        choice('截面朝向',{transport:'最小扭转',level:'保持水平'},o.frame,frame=>patch(o,{frame}));
        toggle('平滑路径',o.smooth,smooth=>patch(o,{smooth}));
        numeric('总扭转 °',o.twist,twist=>patch(o,{twist}),-1440,1440,.5);
        numeric('末端倍率',o.endScale,endScale=>patch(o,{endScale}),.01,10,.01);
      }
      numeric('曲线分段',o.detail,detail=>patch(o,{detail}),2,48,1);
    }else if(!o)hint('点击拉伸后可直接落点。也可以放入带孔的纯路径 SVG。');
    else if(STATIC_TYPES.includes(o.type))param(SHAPE_FIELDS[o.type],o.shape,shape=>patch(o,{shape}));
    else if(o.type!=='assembly')hint('从拉伸、旋转或扫掠开始新造型；基础几何体也可直接阵列。');
    if(o&&STATIC_TYPES.includes(o.type)&&o.type!=='sweep'){
      choice('轴心',{native:'原始',base:'底部中心',center:'几何中心'},o.anchor||'native',anchor=>patch(o,{anchor},'修改轴心'));
    }
    if(o?.type==='extrude')cladding(o);
    assembly(o);
    if(o){distribution(o);pattern(o);}
  }

  function water(o){
    const s=o.surface,change=props=>patch(o,{surface:props},'水面参数');
    param(SHAPE_FIELDS.water,o.shape,shape=>patch(o,{shape}));
    for(const [k,spec] of Object.entries(SURFACE_FIELDS))param(spec,s[k],n=>change({[k]:n}));
    heading('入水事件',s.impulses.length+' 次');
    actions(['impact','当前帧激起波纹',()=>change({impulses:[...s.impulses,{time:host.state().seconds,x:0,z:0,strength:1}]})]);
    for(const [index,event] of s.impulses.entries()){
      const row=line('div','forge-impact');body.append(row);
      for(const [k,label,min,max] of [['time','秒',0,120],['x','X',-o.shape/2,o.shape/2],['z','Z',-s.length/2,s.length/2],['strength','强度',0,3]]){
        const cell=line('label','',label);
        cell.append(numeric(label+(index+1),event[k],v=>{
          const list=structuredClone(s.impulses);list[index][k]=v;return change({impulses:list});
        },min,max,.01,true));row.append(cell);
      }
      row.append(button('forge-no-impulse-'+index,'移除入水事件',()=>change({impulses:s.impulses.filter((_,i)=>index!==i)}),null,'×'));
    }
    hint('事件位置以水面中心为原点，单位米。开启碰撞的部件穿过水面也会激起水花，无需手动打点。');
  }
  function sim(o){
    const s=o.sim,cloth=o.type==='cloth';
    const change=values=>patch(o,{sim:values},'改变物理条件');
    heading(cloth?'布料求解':'体积约束',cloth?(s.resolution+1)*(clothRows(o)+1)+' 点':'642 点');
    if(cloth){
      choice('解算器',{xpbd:'XPBD · 约束',nedo:'NeDO 辅助 + XPBD'},s.solver,solver=>{
        const config={solver};
        if(solver==='nedo'){
          let n=s.resolution;
          while((n+1)*(clothRows({...o,sim:{...s,resolution:n}})+1)>324)n--;
          config.resolution=n;
        }
        change(config);
      });
      if(s.solver==='nedo')hint('使用内置权重迭代修正，随后投影碰撞约束。上限 324 点，外观细分不占模拟点。');
      choice('固定点',ANCHORS,s.pin,pin=>change({pin,...(pin==='custom'&&{pins:[[0,0],[1,0]]})}));
      if(s.pin==='custom'){
        const map=line('div','forge-pin-map');body.append(map);
        map.style.gridTemplateColumns='repeat(9,1fr)';
        for(let j=0;j<7;j++)for(let i=0;i<9;i++){
          const u=i/8,v=j/6;
          const has=p=>Math.round(p[0]*8)===i&&Math.round(p[1]*6)===j;
          const marked=s.pins.some(has),cell=document.createElement('button');
          cell.type='button';cell.title='固定点 '+(i+1)+' × '+(j+1);cell.setAttribute('aria-label',cell.title);
          cell.setAttribute('aria-pressed',String(marked));
          cell.onclick=()=>{const pins=marked?s.pins.filter(p=>!has(p)):[...s.pins,[u,v]];change(pins.length?{pins}:{pin:'free'});};
          map.append(cell);
        }
        hint('点击点阵固定或释放布面，左上为起点。固定点跟随部件运动。');
      }
      const targets=host.state().objects.filter(g=>!g.sim&&!g.surface&&!g.buoy&&!g.repeat&&!g.along&&!g.scatter);
      if(targets.length){
        const handles=s.handles||[];
        heading('独立牵引',handles.length+' / 12');
        const set=(index,values)=>change({handles:values?handles.map((h,k)=>index===k?{...h,...values}:h):handles.filter((_,k)=>k!==index)});
        for(const [i,h] of handles.entries()){
          const items=targets.map(o=>[o.id,o.name]);
          selectRow('牵引 '+(i+1),items,h.target,target=>set(i,{target}));
          const row=line('div','forge-impact');
          for(const [k,text,max] of [['u','横向',1],['v','纵向',1],['radius','半径',.5]]){
            const label=line('label','',text);
            label.append(numeric('牵引 '+(i+1)+text,h[k],v=>set(i,{[k]:v}),0,max,.01,true));
            row.append(label);
          }
          row.append(button('forge-remove-grip-'+i,'删除牵引',()=>set(i),null,'×'));body.append(row);
        }
        if(handles.length<12)actions(['add-grip','＋ 绑定牵引点',()=>{
          const next=targets.find(t=>!handles.some(h=>h.target===t.id))||targets[0];
          change({handles:[...handles,{target:next.id,u:handles.length%2,v:0,radius:.05}]});
        }]);
        hint('横纵范围 0–1，左上为原点。被选区域跟随目标从首帧起的相对运动。');
      }
    }
    param(SHAPE_FIELDS[o.type],o.shape,shape=>patch(o,{shape}));
    for(const k of cloth?['height','resolution','subdivision','pleat']:['pressure'])param(SIM_FIELDS[k],s[k],v=>change({[k]:v}));
    vec('风 XYZ',s.wind,wind=>change({wind}),30);
    for(const k of ['gust','gravity','stiffness','bend','damping','friction','floor','thickness','iterations'])param(SIM_FIELDS[k],s[k],v=>change({[k]:v}));
    if(cloth){
      toggle('点自碰撞',s.self,self=>change({self}));
      toggle('拉伸撕裂',!!s.tear,enabled=>change({tear:enabled?1.5:0}));
      if(s.tear){
        numeric('撕裂倍率',s.tear,tear=>change({tear}),1.02,3,.01);
        hint('按边长比断开受力边和关联面。为保留裂口，撕裂时不做外观细分。');
      }
    }
  }
  function physics(){
    heading('添加模拟','固定 60 Hz');
    actions(['cloth','＋ 布面',()=>host.createForm('cloth')],['cushion','＋ 弹性体',()=>host.createForm('cushion')],['water','＋ 水面',()=>host.createForm('water')]);
    const o=selected();
    if(o){
      const readout=line('output','forge-readout');body.append(readout);
      if(o.type==='water')water(o);
      else if(FABRICS.includes(o.type))sim(o);
      else if(STATIC_TYPES.includes(o.type)&&!o.repeat&&!o.scatter&&!o.along){
        heading('接触代理');
        choice('碰撞外形',{off:'关闭',sphere:'球形',box:'定向盒'},o.collider||'off',collider=>patch(o,{collider,...(o.buoy?.release&&collider!=='sphere'&&{buoy:{release:'follow'}})},'改变碰撞体'));
        hint('代理按造型包围尺寸计算，可沿运动路线推动布面、弹性体和水面。建议选择球或盒形单件。');
      } else if(o.type!=='assembly'&&!o.scatter)hint('为独立几何体开启碰撞，或添加布面、弹性体和水面。');
      const liquids=host.state().objects.filter(o=>o.type==='water');
      if(liquids.length&&(STATIC_TYPES.includes(o.type)||o.type==='assembly')){
        const change=cfg=>patch(o,{buoy:cfg},'调整漂浮');
        heading('随水面漂浮');
        selectRow('绑定水面',[['','不绑定'],...liquids.map(w=>[w.id,w.name])],o.buoy?.water||'',water=>change({water}));
        if(o.buoy){
          if(o.type==='sphere'&&o.collider==='sphere')choice('入水方式',{follow:'随波起伏',ballistic:'脱离轨道 · 自由落水'},o.buoy.release||'follow',release=>
            patch(o,{buoy:{release},...(release==='ballistic'&&{anchor:'center'})},'入水方式'));
          numeric('吃水比',o.buoy.draft,draft=>change({draft}),0,1,.01);
          if(o.buoy.release==='ballistic'){
            hint('球心沿设定路线到终点后，按真实重力落下。入水后按排水比例和阻力减速，可不设路线直接释放。');
          }else{
          numeric('起伏',o.buoy.rock,rock=>change({rock}),0,3,.01);
          numeric('漂移 / 米',o.buoy.drift,drift=>change({drift}),0,2,.01);
          hint('自动贴合波面。若已有运动，从路线终点开始漂浮。');
          }
        }
      }
    }
    actions(['restart','从头播放',()=>{host.fullScene();host.transport({type:'start'});host.transport({type:'play',direction:1});}],
      ['motion','编辑运动',()=>switchTo('motion')]);
    hint('参数变化后自动重算。拖动时间轴或倒放可复查；GLB 只保留当前帧。');
    update();
  }
  function update(){
    const el=body.querySelector('.forge-readout');if(!el)return;
    const state=host.stats()?.dynamics,o=host.current();
    const b=state?.bodies.find(i=>i.id===o?.id),w=state?.water.find(i=>i.id===o?.id);
    el.textContent=b?(b.pinned+' 固定 · '+b.contacts+' 接触 · '+(b.accepted!=null?'神经步 '+b.accepted+'/'+b.predictions:b.volumeRatio?'体积 '+(b.volumeRatio*100).toFixed(1)+'%':b.cuts+' 断边')):
      w?(w.impacts+' 次入水 · 峰值 '+(w.peak*100).toFixed(1)+' cm'):'';
    el.hidden=!el.textContent;
  }
  return {form,physics,open,update,lighting,refreshLand};
}
