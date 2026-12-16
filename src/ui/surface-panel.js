import { Aperture, Radio, Play, Maximize, Trash2, Plus } from 'lucide';
import { DAY_FIELDS } from '../core/scene-look.js';
import { button } from './studio-controls.js';
import {cacheLabels,cacheStatus} from '../core/light-cache.js';
import {
  AIR_FIELDS, TOUCH_FIELDS, TOUCH_MOTIONS, SCULPT_FIELDS, SCULPT_STYLES, VOLUME_FIELDS, VOLUME_LIMIT,
  canRespond, suggestContact, fitCloudBank
} from '../core/surface-response.js';

export function createSurfacePanel({body,host,heading,hint,field,selectRow,vector,line,switchTo}){
  const open=new Set();
  let selectedVolume='',priorSaturation=1,samples=128;
  function fold(id,label,fn){
    const details=line('details','mw-fold');
    details.open=open.has(id);
    const summary=line('summary','',label);
    details.append(summary);
    const at=body.children.length;
    fn();
    while(body.children.length>at)details.append(body.children[at]);
    details.ontoggle=()=>{if(details.isConnected){if(details.open)open.add(id);else open.delete(id);}};
    body.append(details);
    return details;
  }
  function row(...items){
    const bar=line('div','mw-object-actions mw-local-actions');
    for(const item of items)bar.append(item);
    body.append(bar);return bar;
  }
  function swatches(values,colors,update){
    const list=line('div','mw-swatch-row');
    for(const [key,label] of Object.entries(colors)){
      const el=line('label','',label);
      const input=document.createElement('input');
      input.type='color';input.value=values[key];input.setAttribute('aria-label',label);
      input.onchange=()=>update({[key]:input.value},label);
      el.prepend(input);list.append(el);
    }
    body.append(list);
  }
  // Geometry and sampling sliders commit on release, not once per mousemove.
  function commitField(values,key,spec,update,title=spec[0],rangeMax=null){
    const [,min,max,step]=spec;
    const row=line('div','mw-value-row');
    const label=line('label','',title),range=document.createElement('input'),number=document.createElement('input');
    Object.assign(range,{type:'range',min,max:rangeMax||max,step,id:'model-surface-'+key,value:values[key]});
    Object.assign(number,{type:'number',min,max,step,value:values[key]});
    number.setAttribute('aria-label',title+'数值');
    label.htmlFor=range.id;label.title=title;
    range.oninput=()=>{number.value=range.value;};
    range.onchange=()=>update({[key]:Number(range.value)},title);
    number.onchange=()=>{
      const v=number.valueAsNumber;
      if(!Number.isFinite(v)||v<min||v>max||step===1&&!Number.isInteger(v)){number.value=values[key];return;}
      update({[key]:v},title);
    };
    row.append(label,range,number);body.append(row);
  }
  function modifier(o){
    if(o?.type!=='asset')return;
    const sculpt=o.sculpt;
    const patch=(opt,name)=>host.patch({objects:[{id:o.id,sculpt:opt}]},name||'修改网格');
    heading('网格修改器',o.name);
    selectRow('处理方式',[['off','按原文件'],...Object.entries(SCULPT_STYLES)],sculpt?.enabled?sculpt.style:'off',style=>
      patch(style==='off'?{enabled:false}:{style,enabled:true},'修改网格表面'));
    if(!sculpt?.enabled){hint('静态网格可按折角拆分法线，或按几何比例分色。不会改写素材。');return;}
    const style=sculpt.style;
    if(style!=='sheet'){
      for(const k of ['angle','weight'])commitField(sculpt,k,SCULPT_FIELDS[k],patch);
    }
    if(style==='source')return;
    swatches(sculpt,style==='sheet'?{body:'雾色'}:style==='crystal'?{body:'基色',trim:'反射色'}:
      style==='solid'?{body:'基色',edgeTint:'磨边'}:{body:'主体',trim:'细件',cap:'顶面',edgeTint:'磨边',...(style==='structure'&&{window:'透光'})},patch);
    const entries=style==='sheet'?['grain','inlay','edge']:['roughness','metalness','size','grain','edge',...(['crystal','structure'].includes(style)?['inlay']:[])];
    const labels=style==='sheet'?{grain:'飘动幅度',inlay:'发光增益',edge:'雾片浓度'}:
      style==='crystal'?{edge:'掠射高光',inlay:'透射',size:'微纹尺度'}:{};
    for(const key of entries)commitField(sculpt,key,SCULPT_FIELDS[key],patch,labels[key],key==='size'?Math.max(8,sculpt.size):null);
    if(style==='sheet')hint('使用网格自带的 UV 和内嵌贴图亮度。仅适合有纹理的透明切片。');
    else if(style==='structure')hint('基准长度相对分件尺寸，区分顶面、细件和主体。修改后松手重算。');
  }
  function lighting(scene){
    const o=host.current();
    const possible=host.bake&&o?.type==='asset'&&/^mesh-\d+$/.test(o.id)&&o.sculpt?.style!=='sheet';
    if(!possible&&!scene.lightCache)return;
    const status=cacheStatus(scene);
    const ready=scene.view==='shot'?cacheLabels[status]:'自由视图 · 使用实时光照';
    fold('sourceLight',scene.lightCache?ready:'原镜头光照 · Cycles',()=>{
      if(scene.lightCache){
        const cache=scene.lightCache;
        const source=scene.objects.find(a=>a.id===cache.target);
        hint((source?.name||'原部件已移除')+' · '+cache.width+' × '+cache.height+' · '+cache.samples+' 采样');
        field(AIR_FIELDS.rayLight,'rayLight',scene);
        hint('固定机位使用两层烘焙光照。移动机位、改灯或更换部件会切回实时光照。调粒子和黑白显示不受影响。');
        row(button('discard-light','移除工程内的两层光照数据，可撤销',()=>{
          host.edit('移除原镜头光照',()=>{delete scene.lightCache;},true);
        },Trash2,'移除缓存'));
      }
      if(possible){
        selectRow('光照采样',[[16,'16 · 测试'],[128,'128 · 预览'],[384,'384 · 精细']],samples,v=>{samples=Number(v);});
        const bake=button('bake-light','选择导入本场景时使用的原 .blend 文件',
          ()=>host.bake(o.id,samples),Aperture,scene.lightCache?'重新烘焙':'选择 .blend 烘焙');
        bake.disabled=!o.visible||scene.pipeline!=='physical'||scene.camera?.keys.length!==1||!!scene.camera?.follow;
        row(bake);
        hint(bake.disabled?'选择可见的导入实体、光影增强和一个固定镜头。':'以当前部件为消散主体。选择同一份原文件，按当前机位采集前景和遮挡后方的光照。');
      }
    });
  }
  function print(scene,compact=false){
    const enabled=scene.pipeline==='physical'&&scene.wash>0;
    const mode=!enabled?'off':scene.washBlack?'night':'day';
    selectRow('全景笔墨',[['off','原光影'],['night','玄底白墨'],['day','素纸浓墨']],mode,v=>{
      const set=v==='off'?{wash:0}:{pipeline:'physical',wash:enabled?scene.wash:1,washBlack:v==='night'?1:0};
      host.patch({set},'切换全景笔墨');
    });
    if(!enabled)return;
    const add=k=>field(AIR_FIELDS[k],k,scene);
    fold('inkPrint','墨色、晕染与留白',()=>{
      for(const k of ['wash','washKey','washEdge','washSpace','washBleed','washPaper'])add(k);
      if(scene.washBlack){add('washRelief');add('washShade');}
      hint(scene.washBlack?'白墨受光决定亮面朝向；明暗塑形拉开受光面和投影。切回「原光影」可比较。':'保留原光影与材质，切回「原光影」即可比较。');
    });
    fold('inkCloud','体积云海与风',()=>{
      const focus=host.current();
      if(focus?.visible)row(button('ink-fit-cloud','按所选部件的实际底边和尺寸定位一次，不改动部件与机位',()=>{
        const box=host.worldBounds(focus.id);
        if(!box)return host.report('部件未就绪，请稍后再试。');
        const set=fitCloudBank(box);
        if(!scene.washClouds){
          set.washClouds=.78;
          if(!scene.washDrift)set.washDrift=.54;
        }
        host.patch({set},'云绕所选部件');
      },null,'云绕所选部件'));
      add('washClouds');
      const reach=Math.max(1,Math.round(scene.washSpan*150)/100);
      for(const key of ['washHeight','washSpan'])field(AIR_FIELDS[key],key,scene,reach);
      add('washSilk');add('washWind');add('washDrift');
      hint('云底用世界高度。浓度为 0 时关闭云海；流速同时影响烟水和倒影。播放或按 I 沉浸查看。');
    });
    if(!compact)fold('inkDepth','远岫与烟水',()=>{
      for(const k of ['washHills','washAzimuth','washRise','washVeil','washWater','washPlane'])add(k);
      hint('远岫设为 0 时只画场景原有的山。倒影跟随水面，实景距离为 0 时按相机目标分层。');
    });
  }
  function touch(){
    const o=host.current();
    const objects=host.state().objects;
    heading('局部粒子感应',o?.touch?.enabled?'已开启':'按部件');
    if(!o){
      hint('先在「部件」中添加造型，或导入网格。');
      row(button('touch-parts','选择部件',()=>switchTo('objects'),Plus,'部件'));
      return;
    }
    selectRow('作用对象',objects.map(a=>[a.id,a.name+(a.touch?.enabled?' · 已开':'')]),o.id,id=>host.select(id,true));
    const asset=host.asset(o.asset);
    if(!canRespond(o)||o.sculpt?.enabled&&o.sculpt?.style==='sheet'||asset?.clips?.[o.clip]||asset?.deformed){
      hint('请选择刚性造型。蒙皮、形态动画与仿真表面请先导出当前姿态，再导入静态 GLB。');
      if(!o.touch?.enabled)return;
    }
    const change=(data,label)=>host.patch({objects:[{id:o.id,touch:data}]},label||'调整局部感应');
    const opt=o.touch,enabled=!!opt?.enabled;
    const toggle=button('touch-enable',enabled?'关闭局部粒子感应':'开启局部粒子感应',()=>{
      if(enabled)return change({enabled:false},'关闭局部感应');
      const value=opt?{enabled:true}:suggestContact(o,objects,host.dimensions(o.id),host.viewHeight(o));
      if(change(value,'开启局部感应'))host.view('shot');
    },Aperture,enabled?'关闭感应':'开启感应');
    toggle.setAttribute('aria-pressed',String(enabled));
    const full=button('touch-full','沉浸预览 · I',host.present,Maximize,'沉浸预览');
    row(toggle,full);
    lighting(host.state());
    if(!o.visible)hint('这个部件已隐藏。请先回到部件列表，打开它的可见性。');
    if(!enabled){
      hint('鼠标移到模型表面，局部碎成粒子，移开后回到原位。不用点击，也不必把模型整体转成粒子。');
      return;
    }
    const pinned=host.stats()?.touch?.pin===o.id;
    const pin=button('touch-pin','在实体上点击以固定触点，Esc 返回悬停',()=>{
      host.pin(pinned?'':o.id);switchTo('touch');
    },null,pinned?'退出定点':'定点调参');
    pin.disabled=!o.visible;
    pin.setAttribute('aria-pressed',String(pinned));
    const scene=host.state();
    const printed=scene.pipeline==='physical'&&scene.wash>0;
    const mono=scene.saturation===0;
    const ink=button('touch-mono','切换整幅镜头的饱和度，不改动粒子的原始颜色',()=>{
      if(!mono)priorSaturation=host.state().saturation;
      host.patch({set:{saturation:mono?priorSaturation:0}},mono?'还原镜头饱和度':'全景黑白');
    },null,mono?'恢复彩色':'全景黑白');
    ink.disabled=scene.pipeline!=='physical'||printed&&scene.wash===1;
    if(ink.disabled)ink.title=printed?'切回「原光影」后可调节全景饱和度':'在环境中切换到光影增强，可对整幅镜头去色';
    ink.setAttribute('aria-pressed',String(mono));
    if(printed&&scene.wash===1){
      const compare=button('touch-original','暂时切回原光影，可通过全景笔墨重新开启',
        ()=>host.patch({set:{wash:0}},'查看原光影'),null,'看原光影');
      row(pin,compare);
    }else row(pin,ink);
    if(pinned)hint('点一下实体固定触点；再点可换位置。现在可以移到右侧调参数，Esc 退出。定点不会录入成片。');
    selectRow('粒子运动',Object.entries(TOUCH_MOTIONS),opt.motion,motion=>change(
      {motion,...(motion==='dust'&&opt.ink===0&&{ink:1})},'切换粒子运动'));
    print(scene,true);
    const dust=opt.motion==='dust';
    if(dust)hint('悬停不动也会持续剥离。移开后，表面按复原时间合拢，空中的'+(printed?'墨点':'粒子')+'继续飘到寿命结束。');
    else hint(printed?'选「风蚀」让触点的碎片沉积为墨点。':opt.motion==='silk'?'指向实体，移开复原。半径只管消散范围，飞散距离控制光丝能飘多远。':'指向画面中的实体，移开复原。半径以部件自身的米为单位。');
    const basic=['depth','erosion','attack','release'];
    const labels=dust?{attack:'剥离响应 / 秒',release:'表面复原 / 秒',twist:'初始旋卷',flow:'气流速度',damping:'惯性阻尼比'}:{};
    const live=k=>field(labels[k]?[labels[k],...TOUCH_FIELDS[k].slice(1)]:TOUCH_FIELDS[k],k,opt);
    commitField(opt,'radius',TOUCH_FIELDS.radius,change,undefined,Math.max(2,Math.min(80,opt.radius*3)));
    basic.forEach(live);
    if(!dust||!printed||scene.wash<1)swatches(opt,{fire:'主流',echo:'支流'},change);
    for(const k of ['scatter','twist'])live(k);
    if(!dust||!printed||scene.wash<1)live('glow');
    if(dust){
      live('bearing');live('flow');live('lifetime');
      field([printed?'散墨浓度':'墨影浓度',...TOUCH_FIELDS.ink.slice(1)],'ink',opt);
      fold('dust','碎片、涡流与留形',()=>{
        for(const k of ['framing','shards','cohesion','eddy','breadth','tear','unfold','inheritance','imprint','strata'])live(k);
        hint('0° 向右，90° 向上。画内回风会让画面边缘的墨点向内卷；轮廓留形控制剥离时还认得出多少原形。');
      });
    }else if(opt.motion==='silk'){
      live('bearing');live('ink');
      fold('direction','分流、起伏与留形',()=>{
        for(const k of ['balance','eddy','breadth','tear','unfold','imprint'])live(k);
        hint('流向 0° 时沿水平方向。偏向为负时主流向左，为正时向右。留形让少量微粒记住原来的轮廓。');
      });
    }
    fold('motion',dust?'颗粒、惯性与回弹':'光丝、颗粒与流动',()=>{
      if(!dust){live('threads');live('flow');}
      for(const k of ['size','softness','lift','noise','inertia','damping'])live(k);
      commitField(opt,'count',TOUCH_FIELDS.count,change);
      commitField(opt,'seed',TOUCH_FIELDS.seed,change);
      const stats=host.stats()?.touch?.targets.find(x=>x.id===o.id);
      if(stats)hint(stats.faces.toLocaleString()+' 个三角面 · '+Math.round(stats.area*100)/100+' m²');
    });
    heading('录制触点',opt.track?.length?opt.track.length+' 个采样':'未录制');
    const record=button('touch-record','从首帧录制接触轨迹',()=>host.record(o.id),Radio,opt.track?.length?'重新录制':'录制触点');
    record.disabled=!o.visible;
    if(opt.track?.length){
      const play=button('touch-review','从开头回放轨迹',()=>{host.view('shot');host.seek(1);host.transport({type:'play'});},Play,'回放');
      const clear=button('touch-clear','清除感应轨迹',()=>change({track:[]},'清除感应轨迹'),Trash2);
      row(record,play,clear);
    }else row(record);
    hint('实时悬停不会改写工程。录制后轨迹跟随部件保存，可逐帧查看、撤销和渲染成片。');
  }
  function air(scene){
    lighting(scene);
    print(scene);
    const day=!!scene.daylight&&scene.pipeline==='physical';
    if(!day&&!scene.environment)field(AIR_FIELDS.sunTilt,'sunTilt',scene);
    if(scene.pipeline!=='physical')return;
    for(const key of ['agx','bounceLight','bounceReach'])field(AIR_FIELDS[key],key,scene);
    fold('land-light',day?'移动云影':'大场景投影与云影',()=>{
      for(const k of [...(day?[]:['shadowSpan','shadowLead']),'cloudShade','shadeSize','shadeBias','shadeShift'])field(AIR_FIELDS[k],k,scene);
      hint(day?'云影在空间中移动，同时遮挡地表与雾中的阳光。速度跟随云层漂移。':'投影宽度为 0 时自动对焦；指定宽度后可平移覆盖区。云影只影响主光，速度跟随云层漂移。');
    });
    fold('air',day?'空气透视与散射':'高度雾与天幕',()=>{
      if(day)for(const k of ['airLight','airForward'])field(DAY_FIELDS[k],k,scene);
      for(const [key,spec] of Object.entries(AIR_FIELDS)){
        if(!/^(air|sky|night|moon)/.test(key))continue;
        if((day||scene.environment)&&!key.startsWith('air'))continue;
        field(spec,key,scene);
      }
      hint(day?'高度雾与局部雾体一起计算。近处留清以镜头为起点；空气底色跟随环境图层。':'天幕渐变为 0 时沿用纯色背景。亮度和反弹半径仅影响光影增强管线。');
    });
    const volumes=scene.volumes||[];
    heading('局部体积雾',volumes.length+' / '+VOLUME_LIMIT);
    const add=button('add-mist','新建三维雾体',()=>{
      const ids=new Set(volumes.map(v=>v.id));let n=1;
      while(ids.has('volume-'+n))n++;
      selectedVolume='volume-'+n;
      const anchor=host.current()?.position||[0,0,0];
      host.patch({volumes:[{id:selectedVolume,name:'雾体 '+n,position:[anchor[0],Math.min(500,anchor[1]+1),anchor[2]]}]},'添加体积雾');
    },Plus,'添加雾体');
    add.disabled=volumes.length>=VOLUME_LIMIT;
    if(!volumes.length){row(add);return;}
    const v=volumes.find(a=>a.id===selectedVolume)||volumes[0];
    const update=(delta,label)=>host.patch({volumes:[{id:v.id,...delta}]},label||'修改雾体');
    selectRow('雾体',volumes.map(a=>[a.id,a.name+(a.enabled?'':' · 已关')]),v.id,id=>{selectedVolume=id;switchTo('light');body.querySelector('[data-studio-action=add-mist]')?.scrollIntoView({block:'center'});});
    row(add,button('toggle-mist','切换雾体',()=>update({enabled:!v.enabled}),null,v.enabled?'隐藏':'显示'),
      button('remove-mist','移除雾体',()=>host.patch({removeVolumes:[v.id]},'移除雾体'),Trash2));
    vector('雾心','position',-500,500,.05,v);
    vector('范围','extent',.005,500,.005,v);
    vector('转角','rotation',-3600,3600,.5,v);
    swatches(v,{color:'雾色'},update);
    for(const key of ['density','cover','scatter'])field(VOLUME_FIELDS[key],key,v);
    fold('airFlow','翻卷与散射',()=>{
      for(const key of ['billow','turbulence','wisps','speed','phase','seed'])commitField(v,key,VOLUME_FIELDS[key],update);
    });
    hint('范围为局部三轴的完整尺寸。光照读取主光和最亮聚光灯的实际阴影。');
  }
  return {fold,touch,modifier,air,film(scene){
    fold('film','镜头移轴与滚转',()=>{
      for(const k of ['filmShiftX','filmShiftY','filmRoll'])field(AIR_FIELDS[k],k,scene);
    });
  }};
}
