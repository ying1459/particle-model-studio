import { canRespond, suggestContact } from '../core/surface-response.js';
import { frameContinuity } from '../core/frame-continuity.js';
import { createShotMonitor } from './shot-monitor.js';
import { createShotFlow } from './shot-flow.js';
import { MemoryStick,PencilRuler, FolderInput, Focus, Network, Expand, Camera, Orbit, Send, Film, Move3d, Rotate3d, Maximize2, Grid3x3, Scan, Box, Play, Pause, StepBack, StepForward, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide';
import { EMBEDDED_GLB_CHARS, MODEL_LIMIT, makeModelObject, blankModel, normalizeModelingRecipe, shutterSamples } from '../core/modeling-recipe.js';
import {prepareGround} from '../modeling/ground-images.js';
import { validateAutomationRequest } from '../core/studio-automation.js';
import { lightTableFromFile } from './light-study.js';
import { createDirectorPanel } from './shot-director-panel.js';
import { surveyFrame } from '../core/frame-survey.js';
import { surveyLand } from '../core/elevation.js';
import { objectLinks } from '../core/scene-links.js';
import { applyShotPlan, sceneSummary } from '../core/shot-director.js';
import { FORM_TYPES, FABRICS } from '../core/form-tools.js';
import { readKit } from '../core/assembly-kit.js';
import { readSvg } from '../core/vector-import.js';
import { openProfileEditor } from './profile-editor.js';
import { actorAt, shotAt, linkTracks } from '../core/scene-motion.js';
import { sampleShot } from '../core/shot-curves.js';
import { describeModelFile, loadActor, releaseActor } from '../modeling/glb-actor.js';
import { renderShotProof } from './shot-proof.js';
import { sceneTimeline } from '../core/studio-transport.js';
import { button, icon } from './studio-controls.js';
import { createDraftWorkspace } from './draft-workspace.js';
import { readPartsSource } from '../core/scene-parts.js';
import { worldElevation } from '../core/elevation.js';
import { faceTranslation, movePart } from '../core/placement.js';
import { worldLayers } from '../core/world-layers.js';
import { createModelInspector } from './modeling-inspector.js';
import { createTouchSession } from './model-touch-session.js';
import './modeling-workspace.css';
import './model-workbench.css';
import './surface-response.css';

import {modelSnapshot as clone} from '../core/motion-history.js';
import {normalizePoseKeys} from '../core/pose-keys.js';
const comparable=({assets,lightCache,view,orbit,seconds,selected,...recipe})=>JSON.stringify([recipe,lightCache?.signature]);
function download(url,name) {
  const link=document.createElement('a');link.href=url;link.download=name;link.click();
  if(url.startsWith('blob:'))setTimeout(()=>URL.revokeObjectURL(url),3000);
}

import { createPoseEditor } from './pose-edit.js';
import { viewCompass } from './view-compass.js';
import {previewPlan,previewCache,previewSize,changedFrames,previewMemory,previewHeadroom} from '../modeling/preview-cache.js';
import { previewBudget,previewLimit,transportSample,displayHeadroom,refinementGate } from '../core/preview-budget.js';
import { motionSettings } from '../core/motion-package.js';
import { createMotionScore } from './motion-score.js';

export function createModelingWorkspace(actions) {
  const root=document.createElement('section');
  root.id='modelingWorkspace';
  root.hidden=true;
  root.setAttribute('aria-label','参数化建模工作区');
  root.innerHTML=`<header class="mw-toolbar">
    <div class="mw-make"></div>
    <div class="mw-view"></div><div class="mw-tools"></div><span class="mw-info"></span>
    </header>
    <div class="mw-stage"><canvas tabindex="-1" aria-label="建模画面"></canvas>
      <div class="mw-empty-note" hidden>拖动旋转 · 滚轮缩放 · 按 B 绘制</div>
      <span class="mw-refinement" hidden></span>
      <div class="mw-load" role="status">正在准备三维场景…</div></div>
    <aside class="mw-inspector"></aside>
    <footer class="mw-timeline">
      <div class="mw-transport"></div>
      <output class="mw-clock"></output>
      <output class="mw-fps" hidden title="实际预览帧率 · 不改变输出帧率"></output>
      <div class="mw-scrub"><div class="mw-pose-marks" aria-hidden="true"></div>
        <input type="range" id="modelTimeline" aria-label="建模时间轴" min="1" step="1"></div>
      <label>帧<input type="number" id="modelFrame" aria-label="建模当前帧" min="1" step="1"></label>
      <output class="mw-total"></output>
    </footer>`;
  const $=selector=>root.querySelector(selector);
  const canvas=$('canvas'), stage=$('.mw-stage'), loading=$('.mw-load');
  const compass=viewCompass(stage,alignView);
  function alignView(axis,side){
    if(!viewport||busy||experience.isPresenting()||experience.recording())return;
    if(state.view!=='orbit')view('orbit');
    viewport.align(axis,side);state.orbit=viewport.pose();redraw();
    canvas.focus({preventScroll:true});
  }
  let state=blankModel('orbit'), active=false, viewport=null, loadingTask=null, dirty=true;
  const placement={side:'right',gap:.1};
  let mode='translate', wire=false, grid=true, solo=false, insert='box', pending=null, busy=false;
  let playbackPolicy='stage',previewSource='window',settle='auto',refinement=null;
  const refinementLabel=$('.mw-refinement');
  let playing=false,waitingForMotion=false,direction=1,origin=0,from=0,raf=0, dataReady=false, error='', frameMs=0, preview=null;
  let range=null;
  let job='', cancelled=false, lastTap=null, lastExport=null, review=null;
  const history=[],future=[];
  const library=new Map();
  let ticket='',progress=null,dragBase=null;
  const input=document.createElement('input');
  input.type='file';input.accept='.glb';input.hidden=true;input.id='modelGlbInput';root.append(input);
  const desktop=window.electronAPI;
  const supportsVideo=typeof desktop?.beginCompositeExport==='function';
  const blender=typeof desktop?.importBlendScene==='function';
  input.multiple=true;
  input.accept+=',.pmx,.vmd,.wav'+(blender?',.blend':',.png,.jpg,.jpeg,.bmp,.webp');
  const motionInput=document.createElement('input');
  motionInput.type='file';motionInput.hidden=true;motionInput.id='modelMotionInput';
  motionInput.accept='.pmx,.vmd,.wav,.png,.jpg,.jpeg,.bmp,.webp';motionInput.multiple=true;root.append(motionInput);
  const current=()=>state.objects.find(item=>item.id===state.selected);
  let timeGrid,gridDuration,gridFps,stageRect,scrubbing=false,scrubTimer,zooming=false,zoomTimer;
  const budget=previewBudget(), panelClock=displayHeadroom(), fpsLabel=$('.mw-fps');
  const timeline=()=>{
    if(!timeGrid||gridDuration!==state.duration||gridFps!==state.fps){
      gridDuration=state.duration;gridFps=state.fps;
      timeGrid=sceneTimeline(gridDuration,gridFps);
    }
    return timeGrid;
  };
  let timeOnly=false;
  const redraw=()=>{dirty=true;timeOnly=false;};
  const intake=accept=>{
    const el=document.createElement('input');
    el.type='file';el.hidden=true;el.accept=accept;root.append(el);
    el.onchange=async()=>{
      const file=el.files[0];el.value='';
      if(file)try{await importDesign(file);}catch(e){failure(e);}
    };
    return el;
  };
  const kitInput=intake('.pmskit'),svgInput=intake('.svg'),lightTable=intake('.json');
  lightTable.id='modelLightTable';
  lightTable.onchange=()=>{
    const file=lightTable.files[0];lightTable.value='';
    if(file)showStudy(file).catch(e=>report(e.message,null,true));
  };
  const lightSource=intake('.blend');
  lightSource.id='modelLightSource';
  let lightRequest=null,baking=false;
  lightSource.onchange=async()=>{
    const file=lightSource.files[0],pending=lightRequest;
    lightSource.value='';lightRequest=null;
    if(!file||!pending||busy||experience.recording())return;
    if(!confirm('用所选 .blend 的原灯光、材质和当前单机位计算两层光照。可能需要几分钟，期间可取消。原文件不会被改写。'))return;
    let result;
    const {lightCache,...modeling}=normalizeModelingRecipe(state);
    // The old field stays inside the renderer. Do not ship it to the worker.
    baking=true;
    try{
      await exclusive(async()=>{
        report('正在计算两层光照 · '+pending.samples+' 采样',0);
        loading.hidden=false;
        loading.textContent='Cycles 正在烘焙前景与后景…';
        result=await desktop.bakeBlendLight({path:desktop.getPathForFile(file),modeling,...pending});
        if(!result?.ok)throw Error(result?.error||'烘焙未完成。');
      });
    }finally{
      baking=false;loading.hidden=true;loading.textContent='正在准备三维场景…';
    }
    if(cancelled||result?.cancelled){report('已取消光照烘焙');return;}
    if(!result?.ok)return;
    view('shot');
    edit('应用原镜头光照',()=>{
      state.lightCache=result.cache;state.rayLight=1;
    },true);
    report('双层原光照已就绪 · 保存工程即可离线使用');
  };
  const experience=createTouchSession({root,stage,canvas,get:()=>state,getEngine:()=>viewport,
    view,report:(...a)=>report(...a),patch,redraw,pause,seek,active:()=>active});
  function viewHeight(o){
    const camera=shotAt(state,state.seconds);
    const d=Math.hypot(...o.position.map((v,i)=>v-camera.position[i]));
    return 2*d*Math.tan(camera.fov*Math.PI/360)/Math.max(...o.scale);
  }
  const motionSource=intake('.pms,.vmd,.pmx');
  motionSource.multiple=true;
  let pairPart=null;
  function pendingPair(){
    if(pairPart&&pairPart.target!==current())pairPart=null;
    return pairPart;
  }
  motionSource.id='modelPoseSource';
  motionSource.onchange=async()=>{
    const files=[...motionSource.files],file=files[0];motionSource.value='';
    if(!file||busy)return;
    const target=current(),asset=library.get(target?.asset);
    if(!target||!asset?.rig)return;
    const pending=pendingPair();
    let pmx=files.find(f=>/\.pmx$/i.test(f.name)),vmd=files.find(f=>/\.vmd$/i.test(f.name));
    if(files.length>1&&!(files.length===2&&pmx&&vmd))return report('选择一个 .pms 或一份源 PMX 与一份动作 VMD。',null,true);
    if(pmx||vmd){
      pmx??=pending?.pmx;vmd??=pending?.vmd;
      if(!pmx||!vmd){
        pairPart={target,pmx,vmd};
        inspector.render();
        report(pmx?'已选原骨架，请再选择一份 VMD 动作。':'已选 VMD，请再选择它配套的 PMX 骨架。');
        return;
      }
    }else if(!/\.pms$/i.test(file.name))return report('请选择 .pms 工程或 .pmx 和 .vmd。',null,true);
    if(target.take&&!confirm('替换这个角色借用的动作和对应调整？原模型与自带动作不变，替换可撤销。'))return;
    pause();end();poses.stop();lock(true);
    loading.hidden=false;loading.textContent='读取动作与源骨架…';
    let take,mapping;
    try{
      const {captureAction,captureVmd}=await import('../modeling/capture-motion.js');
      const show=f=>{loading.textContent='骨骼重映射 · '+Math.round(f*100)+'%';};
      if(pmx&&vmd)take=await captureVmd(pmx,vmd,show);
      else{
        const src=desktop?.motionSource?await desktop.motionSource(file):JSON.parse(await file.text());
        take=await captureAction(src,show);
      }
      mapping=asset.mapTake(take);
    }catch(e){failure(e);return;}
    finally{lock(false);loading.hidden=true;loading.textContent='正在准备三维场景…';}
    pairPart=null;
    edit('借用动作',()=>{
      target.take=take;
      if(target.poseKeys){
        target.poseKeys=target.poseKeys.filter(k=>k.clip!==-2);
        if(!target.poseKeys.length)delete target.poseKeys;
      }
      if(state.objects.length===1&&!state.curves&&(state.camera?.keys?.length??0)<=1){
        state.duration=take.frames/take.fps;
        state.fps=take.fps;
      }
      state.seconds=0;
    },true);
    report('已匹配 '+mapping.matched.length+' 个部位 · 空格播放，拖动改姿势');
  };
  const partsFile=intake('.pms');
  partsFile.id='modelPartsInput';
  partsFile.onchange=async()=>{
    const file=partsFile.files[0];partsFile.value='';
    if(file)await partsDialog(file);
  };
  const poses=createPoseEditor({
    stage,canvas,markers:$('.mw-pose-marks'),current,state:()=>state,engine:()=>viewport,
    // A replay texture has no live pose behind it. Never hit-test stale
    // handles while a cached frame or an unfinished solve is on screen.
    idle:()=>!busy&&(!playing||!waitingForMotion&&!preview?.cached&&!cacheEligible())&&
      !draft.active()&&!experience.isPresenting()&&!experience.recording(),
    modeChanged(){
      // Shot handles and the rolling indicator live in the DOM. Arming
      // them must not queue a second full landscape in front of playback.
      // A free camera may still need to hide/show its WebGL transform gizmo.
      if(state.view!=='shot'||preview?.cached||!dataReady||state.seconds!==preview?.time)redraw();
    },
    prepare(rolling=false){
      const prior=playing?direction:0;
      if(rolling&&prior){releasePin();return prior;}
      pause();clamp();releasePin();updateTime();
      return prior;
    },
    resume:direction=>transport({type:'play',direction}),
    show(change){
      if(change==='keys'&&inspector.tab()==='motion'){
        inspector.showTime(state.seconds);
        if(!playing)poses.refresh();
        return;
      }
      inspector.render();syncToolbar();
    },redraw,begin,end,report:(...args)=>report(...args)
  });
  const inspector=createModelInspector($('.mw-inspector'),{
    poses,pickTake:()=>{
      const pair=pendingPair();
      motionSource.accept=pair?.pmx?'.vmd':pair?.vmd?'.pmx':'.pms,.pmx,.vmd';
      motionSource.click();
    },
    pendingPair,cancelPair(){pairPart=null;inspector.render();report('已取消选择动作源。');},
    state:()=>state,current,busy:()=>busy,type:value=>value ? (insert=value) : insert, desktop:supportsVideo,
    begin,end,edit,redraw,select,focus,add,duplicate,remove,view,transport,clamp,
    setReviewRange,reviewRange:()=>range,scoreDuration:()=>score.stats()?.duration,
    placement,sketch,dropOnTerrain,measurePart:part=>viewport?.measureNew(part,state,library.get(part.asset)),pickParts:()=>partsFile.click(),exportParts:()=>partsDialog(),
    record:id=>{releasePin();experience.record(id);},present:showExhibit,blender,
    bake:typeof desktop?.bakeBlendLight==='function'?(target,samples)=>{
      lightRequest={target,samples};lightSource.click();
    }:null,
    viewHeight,
    pin:id=>{
      if(id){pause();view('shot');}
      viewport?.response.pin(id);
    },
    async landPreview(plan){
      const next=applyShotPlan(state,plan);
      await prepareGround(next);
      const ratio=next.width/next.height,width=Math.round(Math.min(1280,812*ratio));
      return exclusive(engine=>renderShotProof(engine,canvas,next,{width:Math.max(128,width),height:Math.max(128,Math.round(width/ratio))}));
    },
    continuity:()=>lastExport?.continuity,patch,createForm,pause,fullScene,compareLights,monitor:()=>monitor.open(),stats:()=>viewport?.stats(),
    landscape:id=>viewport?.landscape(id),pickLightTable:()=>lightTable.click(),
    settlePolicy(value){
      if(value){settle=value;redraw();}
      return settle;
    },
    playbackPolicy(value){
      if(value){playbackPolicy=value;budget.reset();redraw();inspector.render();}
      return playbackPolicy;
    },
    memoryPreference(value){
      if(value!==undefined){memoryMiB=value;cacheBadge();}
      return memoryMiB;
    },
    memoryStats:()=>cached?.stats(),
    previewSource(value){
      if(value&&value!==previewSource){
        pause();clearCache();previewSource=value;cacheBadge();inspector.render();redraw();
      }
      return previewSource;
    },
    dimensions:id=>viewport?.dimensions(id),worldBounds:id=>viewport?.worldBounds(id),
    report:(...args)=>report(...args),pickKit:()=>kitInput.click(),pickSvg:()=>svgInput.click(),
    exportVideo,exportPng,exportGlb,chooseMeshes:()=>partsDialog(null,true),openReel:actions.openReel,transfer,cancel,focusExport,returnToEditor,review:()=>review,
    pickAsset:()=>input.click(),pickMotion:()=>motionInput.click(),asset:id=>library.get(id),recordCamera,clearCamera,seek,checkShot,
    applyPlan,readScene,openDirector,compose:composeCamera,retime:retimeCamera
  });
  const {report}=inspector;
  const monitor=createShotMonitor({state:()=>state,inspect,patch,pause,report});
  const draft=createDraftWorkspace({root,canvas,stage,engine:()=>viewport,current,report,redraw,
    commit(part){
      const count=state.objects.filter(o=>o.type===part.type).length;
      const name=makeModelObject(part.type,part.id,part).name;
      part.name=name+(count?' '+(count+1):'');
      if(!patch({objects:[part],select:part.id},'绘制'+name))return false;
      inspector.resetSearch();inspector.switchTo('objects');return true;
    }
  });
  async function sketch(kind='box'){
    if(!active||busy||experience.recording())return;
    try{
      pause();end();releasePin();await ensure();
      if(!active||busy)return;
      fullScene();view('orbit');draw();draft.start(kind);
    }catch(e){failure(e);}
  }
  async function partsDialog(file,mesh=false){
    if(!active||busy||experience.recording())return;
    draft.close();pause();end();
    const base=state,revision=actions.getRevision();
    const guard=()=>{
      if(!active||busy||state!==base||actions.getRevision()!==revision)
        throw Error('当前工程已有变动，请重新选择。');
    };
    try{
      let source=state;
      if(file){
        if(file.size>384*1024*1024||!/.+\.pms$/i.test(file.name))throw Error('请选择 384 MiB 以内的独立建模工程。');
        source=readPartsSource(JSON.parse((await file.text()).replace(/^\uFEFF/,'')));
      }
      const {openPartsPicker}=await import('./scene-parts-picker.js');
      guard();
      openPartsPicker({source,base:file?base:null,avoid:file?[...library.keys()]:[],name:file?.name||'当前建模工程',
        mesh:mesh?async(ids,origin,particle)=>{
          guard();
          const result=particle?await transferSelection(ids,origin):await exportGlb(false,ids,origin);
          if(!result)throw Error(error||'未导出，请重试。');
          return !!result.ok;
        }:null,
        async accept({scene,report:info}){
          guard();lock(true);
          try{await prepareAssets(scene);}finally{lock(false);}
          guard();
          fullScene();edit('从工程取件',()=>{state=scene;});
          inspector.resetSearch();inspector.switchTo('objects');renderUi();draw();
          const ids=Object.values(info.ids);
          if(ids.length&&state.view==='orbit'){
            const pose=viewport.frameParts(ids);
            if(pose)state.orbit=pose;
          }
          report('已取入 '+info.objects+' 件 · '+info.layers.length+' 个环境层 · Ctrl+Z 撤销');
        }
      });
    }catch(e){report(e.message,null,true);}
  }
  async function newScene(){
    if(busy||experience.recording())return;
    if((actions.hasProject?.()||history.length||state.objects.length)&&
        !confirm('新建空白建模工程将关闭当前建模内容。未保存的修改会丢失，是否继续？'))return false;
    await setDocument(null);
    actions.onNew?.();
    if(!active)actions.activate();
    return true;
  }
  const director=createDirectorPanel({
    read:readScene,apply:applyPlan,inspect,seek,focus:()=>canvas.focus({preventScroll:true})
  });
  input.onchange=motionInput.onchange=async event=>{
    const picker=event.currentTarget;
    const files=[...picker.files];picker.value='';
    if(!files.length)return;
    try{
      if(files.some(f=>/\.(pmx|vmd|wav)$/i.test(f.name))||picker===motionInput)return await importMotion(files);
      if(files.length!==1)throw Error('请单独导入 GLB 或 Blender 场景。');
      const file=files[0];
      await (/\.blend$/i.test(file.name)?importBlend(file):importAsset(file));
    }catch(e){failure(e);}
  };
  async function importMotion(files){
    assertCurrent({});
    if(experience.recording())throw Error('请先结束录制。');
    const pmx=files.filter(f=>/\.pmx$/i.test(f.name));
    if(pmx.length>1||files.filter(f=>/\.wav$/i.test(f.name)).length>1||
       files.some(f=>!/\.(pmx|vmd|wav|png|webp|jpe?g|bmp)$/i.test(f.name)))
      throw Error('一个 PMX 角色可配多段 VMD 动作和一份 WAV。');
    const actors=state.objects.filter(o=>library.get(o.asset)?.mmd);
    const target=pmx.length?null:actors.find(o=>o===current())||(actors.length===1?actors[0]:null);
    if(!pmx.length&&!target)throw Error('请先选中 PMX 角色，也可以把 PMX、VMD 和 WAV 一起拖入。');
    if(pmx.length&&state.objects.length>=MODEL_LIMIT)throw Error('场景部件已满。');
    if(!active)actions.activate();
    const empty=!state.objects.length;
    const base=target&&library.get(target.asset);
    const id=target?.id||'actor-'+crypto.randomUUID();
    pause();end();lock(true);error='';
    loading.hidden=false;loading.textContent='正在读取骨架、贴图与动作…';
    let actor,committed=false;
    try{
      const {loadMotionActor}=await import('../modeling/mmd-actor.js');
      actor=await loadMotionActor(base?{name:base.name,dataUrl:base.dataUrl}:{},files);
      const {name,id:asset,dataUrl,mmd,clips}=actor;
      const clip=mmd.selected>=0?mmd.selected:target?.clip??0;
      const item=makeModelObject('asset',id,{name:name.replace(/\.pmx$/i,''),inPlace:false,...target,asset,clip});
      if(item.take&&mmd.selected>=0)item.take={...item.take,off:true};
      const objects=target?state.objects.map(o=>o===target?item:o):[...state.objects,item];
      const keep=(state.assets||[]).filter(a=>objects.some(o=>o.asset===a.id));
      const duration=clips[clip]?.duration;
      const camera=empty&&!state.camera?motionSettings(item.shape,duration):{};
      const match=target&&state.objects.length===1&&!base.clips.length&&duration&&!state.curves&&state.duration===12;
      const next=normalizeModelingRecipe({...state,...camera,...(match&&{duration:Math.min(120,duration)}),
        seconds:0,selected:id,objects,assets:[...keep,{name,id:asset,dataUrl}]});
      validateTargets(next,[actor]);
      if(!empty&&!target)placeNew(next.objects.at(-1),actor);
      loading.textContent='正在准备首帧姿态…';
      await actor.mmd.prime(item);
      library.set(asset,actor);
      lock(false);
      edit(target?'添加动作素材':'导入 PMX 角色',()=>{state=next;});
      committed=state===next;
      if(!committed)throw Error('当前工程不接受这个角色。');
      range=null;
      restoreView();
      inspector.switchTo('motion');renderUi();
      canvas.focus({preventScroll:true});
      const text=clips[clip];
      const info=[item.name,text?text.matched+' / '+text.animated+' 条动态骨骼 · '+text.expressions+' 个表情':'可继续拖入 VMD',
        mmd.missing?mmd.missing+' 张贴图未找到':null,mmd.cameras?'已跳过镜头 VMD':null,
        duration>120?'时间轴最长 120 秒':null].filter(Boolean).join(' · ');
      report(info);
    }finally{
      if(actor&&!committed){library.delete(actor.id);releaseActor(actor);}
      lock(false);loading.hidden=true;loading.textContent='正在准备三维场景…';
    }
  }
  async function importBlend(file){
    if(busy||experience.recording())throw Error('请先结束录制或输出。');
    const filePath=desktop?.getPathForFile?.(file);
    if(!blender||!filePath)throw Error('请在桌面版导入 .blend，并确保 Blender 已安装。');
    if(desktop.importRigFile){
      pause();lock(true);loading.hidden=false;loading.textContent='正在读取 Blender 骨架、蒙皮与可见部件…';
      let imported;
      try{imported=await desktop.importRigFile(file);}
      finally{lock(false);loading.hidden=true;loading.textContent='正在准备三维场景…';}
      if(imported?.rigged){
        const result=await importAsset(file,{descriptor:imported.descriptor});
        report('已读入 '+imported.info.rigs+' 套骨架 · '+imported.info.bones+' 骨骼。Blender 专用约束与驱动器保留在原文件。');
        return result;
      }
    }
    if(state.objects.length&&!confirm('导入 Blender 的静态场景、机位与灯光会替换当前建模内容，可撤销。继续？'))return false;
    end();pause();lock(true);
    loading.hidden=false;loading.textContent='正在读取 Blender 静态场景…';
    let result,next;
    try{
      result=await desktop.importBlendScene({path:filePath});
      if(!result?.ok)throw Error(result?.error||'读取 Blender 场景失败。');
      next=normalizeModelingRecipe(result.modeling);
      await prepareAssets(next);
    }finally{
      lock(false);loading.hidden=true;
      loading.textContent='正在准备三维场景…';
    }
    experience.clear();viewport?.response.reset();
    edit('导入 Blender 静态场景',()=>{state=next;});
    actions.onImported?.(file.name);
    mode='translate';wire=solo=false;review=null;
    inspector.resetSearch();restoreView();inspector.switchTo('objects');
    error='';renderUi();
    const notes=result.report?.warnings||[];
    report('已导入 '+next.objects.length+' 个部件 · '+(notes[0]||'静态快照，材质为实时近似'));
    return true;
  }
  function failure(e) {
    error=e?.message||String(e);
    report(error,null,true);
    if(!dataReady){loading.textContent=error;loading.hidden=false;}
  }
  async function ensure() {
    if (!viewport) {
      loadingTask ||= import('../modeling/viewport.js').then(({createModelViewport})=>{
        const engine=createModelViewport(canvas,{
          redraw,select,asset:id=>library.get(id),
          dragStart(){pause();begin('变换部件');dragBase=current()?clone(current()):null;},
          dragEnd(){end();dragBase=null;},
          pose:poses.hooks,direction:compass.update,
          orbit(pose){state.orbit=pose;},
          transform(id,patch) {
            const item=state.objects.find(o=>o.id===id);
            if(item){
              if(dragBase?.id===id) {
                if(dragBase.motion?.track)linkTracks({objects:[dragBase,...state.objects]});
                const pose=actorAt(dragBase,state.seconds,state.pace);
                const delta=patch.position.map((v,i)=>v-pose.position[i]);
                patch.position=dragBase.position.map((v,i)=>Math.max(-500,Math.min(500,v+delta[i])));
                patch.rotation[1]-=pose.yaw*180/Math.PI;
                patch.rotation[2]-=(pose.roll||0)*180/Math.PI;
                if(item.motion) item.motion.to=dragBase.motion.to.map((v,i)=>Math.max(-500,Math.min(500,v+delta[i])));
              }
              if(item.type==='water'){patch.rotation[0]=0;patch.rotation[2]=0;}
              Object.assign(item,patch);
              inspector.updateTransform(item);
            }
          }
        });
        viewport=engine;
        restoreView();
        return engine;
      }).catch(e=>{loadingTask=null;throw e;});
      await loadingTask;
    }
    return viewport;
  }

  function snapshot(label) {
    return {label,state:clone(state,true),revision:actions.getRevision()};
  }
  function begin(label) {
    if (busy || pending) return;
    pending=snapshot(label);
  }
  function end(poseItem) {
    if (!pending)return;
    const previous=pending;pending=null;
    // The pose editor writes a single, already bounded array. Validate
    // that array on release rather than re-reading the full terrain and
    // every transferred take on the animation clock. All other operations
    // retain whole-document validation.
    const pose=poseItem&&poseItem===current()&&poseItem.type==='asset'&&
      previous.state.objects.find(o=>o.id===poseItem.id);
    if(pose){
      const a=pose.poseKeys||[],b=poseItem.poseKeys||[];
      if(a===b||a.length===b.length&&a.every((k,i)=>{
        const s=b[i];
        return k===s||k.point===s.point&&k.clip===s.clip&&k.time===s.time&&k.fade===s.fade&&
          k.delta.every((v,j)=>v===s.delta[j]);
      }))return;
    }else if(previous.state.lightCache?.surface===state.lightCache?.surface&&
        previous.state.lightCache?.behind===state.lightCache?.behind&&comparable(previous.state)===comparable(state))return;
    try {
      if(pose)normalizePoseKeys(poseItem.poseKeys);
      else if(state.components||state.volumes||state.objects.some(o=>o.terrain||o.touch||o.sculpt||o.sim||o.repeat||o.along||o.buoy||o.scatter||o.surface||o.motion?.track||o.collider))
        normalizeModelingRecipe(state);
      validateTargets(state);
    }catch(e){
      state=previous.state;restoreView();renderUi();report(e.message,null,true);return;
    }
    if(pose)previous.poseOnly=true;
    cacheEdited(previous.state);
    history.push(previous);
    if(history.length>80)history.shift();
    future.length=0;
    pruneAssets();
    syncScore();
    actions.onEdit();
    redraw();
    syncToolbar();
  }
  function edit(label,fn,render=false) {
    if (busy) return;
    end();begin(label);
    fn();end();
    if (render)inspector.render();
    updateTime();
  }
  function undo(redo=false) {
    if (busy) return;
    if(poses.dragging()){viewport?.cancelGrab();return;}
    end();
    const source=redo?future:history,destination=redo?history:future;
    if (!source.length)return;
    pause();
    const next=source.pop();
    const inverse=snapshot(next.label);
    if(next.poseOnly)inverse.poseOnly=true;
    destination.push(inverse);
    const previous=state;
    state=next.state;
    if(next.poseOnly){
      // The user may have orbited or gone back to the film camera since
      // this stroke. Undo the stroke, not the inspection angle.
      state.view=previous.view;
      if(previous.orbit)state.orbit=structuredClone(previous.orbit);
      else delete state.orbit;
    }
    cacheEdited(previous);
    actions.onEdit(next.revision);
    restoreView(next.poseOnly);
    renderUi();
    report((redo?'已重做：':'已撤销：')+next.label);
  }
  function restoreView(keepLens=false) {
    linkTracks(state);
    if (!viewport)return;
    if(!keepLens)viewport.setOrbit(state.orbit || viewport.defaultOrbit(state));
    viewport.setMode(mode);
    viewport.setGrid(grid);
    viewport.setIsolation(solo);
    viewport.setWire(wire);
    redraw();
  }
  function pruneAssets() {
    // Edited recipes share immutable model and motion data. Keep at least one full undo
    // even across model-heavy templates, but don't retain 80 sets of meshes.
    const attached=new Set(),lights=new Set();
    let retained=0;
    const include=doc=>{
      let extra=0;
      for(const asset of doc.assets||[])if(!attached.has(asset.id))extra+=asset.dataUrl.length;
      const rays=doc.lightCache;
      if(rays&&!lights.has(rays.surface))extra+=rays.surface.length+rays.behind.length;
      if(retained+extra>2*EMBEDDED_GLB_CHARS)return false;
      if(rays)lights.add(rays.surface);
      for(const asset of doc.assets||[])attached.add(asset.id);
      retained+=extra;
      return true;
    };
    include(state);
    for(const stack of [future,history]) {
      for(let i=stack.length-1;i>=0;i--)if(!include(stack[i].state)) {
        stack.splice(0,i+1);
        break;
      }
    }
    for(const [id,record] of library)if(!attached.has(id)) {
      releaseActor(record);library.delete(id);
    }
  }
  function validateTargets(doc,added=[]){
    for(const o of doc.objects)if(o.type==='asset'&&o.touch?.enabled){
      const asset=added.find(item=>item.id===o.asset)||library.get(o.asset);
      if(asset?.deformed||asset?.clips?.[o.clip])
        throw Error('「'+o.name+'」正在变形。感应消散请使用静态 GLB，或先导出当前姿态。');
    }
  }
  async function prepareAssets(doc) {
    await prepareGround(doc);
    const staged=[];
    try {
      for(const data of doc.assets||[]) {
        if(library.get(data.id)?.dataUrl!==data.dataUrl)staged.push(await loadActor(data));
      }
      validateTargets(doc,staged);
    }catch(e){staged.forEach(releaseActor);throw e;}
    for(const actor of staged) {
      const old=library.get(actor.id);
      if(old)releaseActor(old);
      library.set(actor.id,actor);
    }
    const lead=doc.objects.find(o=>o.visible&&o.clip>=0&&library.get(o.asset)?.mmd);
    if(lead)await library.get(lead.asset).mmd.prime(lead);
  }
  async function setDocument(document) {
    draft.close();experience.clear();viewport?.response.reset();
    if (busy)throw Error('建模镜头正在输出。');
    const next=document ? normalizeModelingRecipe(document) : blankModel('orbit');
    pause();pending=null;
    viewport?.releaseStage();
    lock(true);
    try { await prepareAssets(next); }
    finally { lock(false); }
    pairPart=null;clearCache();monitor.reset();lastExport=null;
    state=next;range=null;
    inspector.resetSearch();
    poses.stop();
    history.length=future.length=0;
    pruneAssets();
    mode='translate';wire=false;grid=true;solo=false;review=null;
    insert='box';placement.side='right';placement.gap=.1;placement.manual=false;
    error='';
    restoreView();
    const activeAsset=library.get(current()?.asset);
    inspector.switchTo(activeAsset?.mmd||activeAsset?.rig?'motion':'objects');
    renderUi();report(state.objects.length?'选择部件，或直接在画面中点选。':'从绘制、添加或导入模型开始。');
  }
  function getDocument() {
    return { ...normalizeModelingRecipe(state),standalone:true,openOnLoad:true };
  }

  function readScene({survey,probe}={}) {
    const {assets=[],lightCache,...recipe}=normalizeModelingRecipe(state);
    const metadata=assets.map(item=>({id:item.id,name:item.name,clips:library.get(item.id)?.clips||[]}));
    return { active,busy,revision:actions.getRevision(),recipe,assets:metadata,
      ...(survey&&{survey:surveyLand(recipe,survey)}),
      ...(probe&&{probe:surveyFrame(recipe,probe)}),
      ...(lightCache&&{lightCache:viewport?.stats().lightCache}),
      ...(recipe.objects.some(o=>o.terrain)&&{lastRenderTerrain:viewport?.stats().terrain}),
      ...(recipe.daylight&&{lastRenderDaylight:viewport?.stats().skyField}),
      ...sceneSummary(recipe,[timeline().frameAt(state.seconds)]) };
  }
  function assertCurrent(params) {
    if (busy || pending || actions.blocked?.())throw Error('请先结束当前编辑或渲染。');
    if(params.revision!=null&&params.revision!==actions.getRevision())throw Error('镜头已经改变，请先重新读取场景。');
  }
  async function applyPlan(plan) {
    assertCurrent(plan);
    validateAutomationRequest('scene_apply',plan);
    const revision=actions.getRevision();
    const modelTools=plan.compose||plan.place||plan.dayFit?.subject?await import('../modeling/objects.js'):null;
    assertCurrent({revision});
    const next=applyShotPlan(state,plan,
      (o,s,unused,options)=>modelTools.measureSubject(o,s,library.get(o.asset),options),
      (o,s)=>modelTools.measurePart(o,s,library.get(o.asset)));
    for(const o of next.objects.filter(o=>o.type==='asset')) {
      const asset=library.get(o.asset);
      if(!asset || o.clip>=Math.max(1,asset.clips.length)) throw Error('未找到模型或动画片段：'+o.name);
    }
    validateTargets(next);
    const grid=sceneTimeline(next.duration,next.fps);
    if(plan.dryRun)return {dryRun:true,revision:actions.getRevision(),...sceneSummary(next,[1,Math.ceil(grid.frames/2),grid.frames])};
    if(!active)actions.activate();
    draft.close();pause();
    await Promise.all([ensure(),prepareGround(next)]);
    assertCurrent({revision});
    solo=false;review=null;
    edit('应用镜头配方',()=>{state=next;});
    restoreView();renderUi();draw();
    const info=readScene();
    report(info.warnings.join(' ')||'已应用镜头 · Ctrl+Z 撤销整次调整');
    return info;
  }
  async function importAsset(file,options={}) {
    assertCurrent(options);
    if(state.objects.length>=MODEL_LIMIT||(state.assets||[]).length>=16)throw Error('部件或模型数量达到上限。');
    if(!active)actions.activate();
    const id=options.id || 'mesh-'+crypto.randomUUID();
    if(state.objects.some(o=>o.id===id)) throw Error('部件 ID 已存在。');
    pause();lock(true);
    try {
      const descriptor=options.descriptor||(desktop?.importRigFile&&file.size>32*1024*1024?
        (await desktop.importRigFile(file)).descriptor:await describeModelFile(file));
      const item=makeModelObject('asset',id,{
        asset:descriptor.id,shape:options.height||1.75,position:options.position||[0,0,0],
        name:descriptor.name.replace(/\.(glb|blend)$/i,'')
      });
      let next=normalizeModelingRecipe({...state,selected:id,assets:[...(state.assets||[]),descriptor],objects:[...state.objects,item]});
      await prepareAssets(next);
      const rig=library.get(descriptor.id).rig;
      const stageActor=!!rig&&!state.objects.length&&!state.camera&&!options.position&&!options.id;
      if(stageActor)next=normalizeModelingRecipe({...next,...motionSettings(item.shape),seconds:0});
      if(!stageActor&&!options.id&&!options.position)placeNew(next.objects.at(-1),library.get(descriptor.id));
      lock(false);
      edit('导入 GLB',()=>{state=next;});
      inspector.switchTo('objects');
      if(stageActor||options.id || options.position) {view('shot');renderUi();}
      else revealNew(id);
      if(library.get(descriptor.id).rig)inspector.switchTo('motion');
      report('已载入 '+item.name+' · '+library.get(descriptor.id).clips.length+' 个动画片段');
      return {id,...readScene()};
    } finally {lock(false);}
  }
  const flowMap=createShotFlow({host:{stats:()=>viewport?.stats()},inspect,current:()=>state,select,panel:inspector.switchTo});
  async function openFlow(){
    if(busy||!active)return;
    try{await flowMap.open();}catch(e){failure(e);}
  }
  function openDirector() { if(!busy)director.open(); }
  async function inspect(params={}) {
    if (!active)throw Error('请先应用或打开建模镜头。');
    assertCurrent(params);
    const result=await exclusive(engine=>renderShotProof(engine,canvas,state,params));
    if(!result)throw Error(error||'渲染预览失败。');
    return result;
  }
  function effectContext() {
    assertCurrent({});
    pause();end();
    const {recipe,revision}=readScene();
    const object=recipe.objects.find(o=>o.id===recipe.selected);
    const grid=timeline();
    const assertSelection=()=>{
      if(!active||state.selected!==recipe.selected||actions.getRevision()!==revision)
        throw Error('目标镜头已改变，请重新打开效果库。');
    };
    const ratio=state.width/state.height,asset=library.get(object?.asset);
    const rigid=object?.visible&&canRespond(object)&&!(object.sculpt?.enabled&&object.sculpt.style==='sheet')&&
      !asset?.deformed&&!asset?.clips?.[object.clip];
    const initial=rigid&&!object.touch?.enabled?suggestContact(object,state.objects,viewport?.dimensions(object.id),viewHeight(object)):null;
    return {
      initial,
      probe:rigid?async (frame,x,y)=>{
        assertSelection();
        const hit=await exclusive(engine=>{
          engine.render(state,grid.timeAt(frame),960,Math.round(960/ratio),{output:true});
          return engine.proofHit(2*x-1,1-2*y);
        });
        if(hit?.id!==object.id)throw Error('请点击「'+object.name+'」未被遮挡的表面。');
        return {id:object.id,point:hit.point,seconds:1.65};
      }:null,
      target:{kind:'model',model:recipe,object},title:object?.name||'建模场景',
      frame:grid.frameAt(recipe.seconds),frames:grid.frames,fps:recipe.fps,
      async preview(diff,frame,trial) {
        assertSelection();
        const candidate=diff?.count?applyShotPlan(state,diff.plan):state;
        validateTargets(candidate);
        const width=Math.max(128,Math.round(Math.min(1280,790*ratio)));
        const value=await exclusive(engine=>renderShotProof(engine,canvas,candidate,{
          frames:[frame],trial,width,height:Math.max(128,Math.round(width/ratio))
        }));
        if(!value?.dataUrl)throw Error(error||'预览渲染失败。');
        return value.dataUrl;
      },
      apply(diff) {
        assertSelection();
        patch(diff.plan,'应用效果',{raise:true});
        if(diff.plan.objects?.length)inspector.switchTo('touch');
      }
    };
  }
  function compareLights(){return showStudy().catch(e=>report(e.message,null,true));}
  async function showStudy(file){
    assertCurrent({});
    pause();end();
    const token=actions.getRevision();
    const table=file?await lightTableFromFile(file):null;
    assertCurrent({revision:token});
    await director.compare(set=>patch({set},'应用布光方案',{raise:true}),table);
  }
  async function checkShot(subject) {
    if(busy)return;
    try{await director.contact(subject);}catch(e){failure(e);}
  }
  async function composeCamera(style,subject=state.selected) {
    try {
      const result=await applyPlan({compose:{subject,style},select:subject,frame:1});
      report('已按主体生成 '+result.recipe.camera.keys.length+' 个可编辑机位 · Ctrl+Z 可撤销');
      inspector.switchTo('shot');
    }catch(e){failure(e);}
  }
  async function retimeCamera(duration) {
    try {
      await applyPlan({set:{duration},retime:true});
      report('运动路线和机位已同步伸缩');
    }catch(e){failure(e);inspector.render();}
  }
  function recordCamera() {
    if(busy||!viewport)return;
    pause();
    const t=timeline().snap(state.seconds);
    const keys=(state.camera?.keys||[]).filter(k=>k.time>state.duration||!timeline().same(k.time,t));
    if(keys.length>=48)return report('最多 48 个镜头机位。',null,true);
    let {position,target,fov=42}=state.view==='shot'?shotAt(state,t):viewport.pose();
    const subject=state.objects.find(o=>o.id===state.camera?.follow);
    if (subject) {
      const a=actorAt(subject,t,state.pace),b=actorAt(subject,0,state.pace);
      const anchor=subject.buoy?.release==='ballistic'?viewport?.anchor(subject.id):null;
      const subtract=(v,i)=>v-(anchor||a.position)[i]+b.position[i];
      position=position.map(subtract);target=target.map(subtract);
    }
    if([...position,...target].some(n=>Math.abs(n)>500))return report('自由视图超出成片机位范围（±500 米），请靠近后记录。',null,true);
    const key={time:t,position,target,fov};
    const next=normalizeModelingRecipe({...state,camera:{...state.camera,keys:[...keys,key]}});
    edit('记录建模机位',()=>{state=next;},true);
    report('已记录 F'+timeline().frameAt(t)+' 机位 · 切至成片镜头查看');
  }
  function clearCamera() {
    edit('重置机位',()=>{delete state.camera;},true);
  }
  async function automationExport(params) {
    if(!active || !params.ticket) throw Error('请先调用 scene_apply。');
    assertCurrent(params);
    ticket=params.ticket;
    progress={completed:0,frames:params.kind==='glb'?1:timeline().frames};
    try {
      const result=params.kind==='glb'?await exportGlb(params.selectedOnly,params.objects,params.origin):await exportVideo();
      return result || {ok:false,cancelled,error};
    } finally { ticket='';progress=null; }
  }

  function dropOnTerrain(){
    const source=current(),original=state;
    if(!source||busy||!viewport||experience.recording())return;
    pause();end();draft.close();fullScene();
    const overlay=document.createElement('div');
    overlay.className='mw-terrain-placement';
    overlay.textContent='点击地形摆放「'+source.name+'」 · Esc 取消';
    stage.append(overlay);canvas.focus({preventScroll:true});
    canvas.classList.add('mw-pick-ground');
    const abort=new AbortController(),events={capture:true,signal:abort.signal};
    function stop(){
      abort.abort();overlay.remove();canvas.classList.remove('mw-pick-ground');
    }
    document.addEventListener('keydown',e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();stop();}
    },events);
    window.addEventListener('blur',stop,events);
    document.addEventListener('pointerdown',e=>{
      if(e.target!==canvas||e.button!==0||!active||state!==original||source!==current()||busy)return stop();
      e.preventDefault();e.stopImmediatePropagation();
      const box=canvas.getBoundingClientRect();
      const hit=viewport.landHit((e.clientX-box.left)*2/box.width-1,1-(e.clientY-box.top)*2/box.height);
      if(!hit){overlay.textContent='没有点中地表 · 重新点击或按 Esc';return;}
      stop();
      patch({place:[{id:source.id,reference:hit.id,side:'terrain',at:hit.at}]},'贴合地形');
    },events);
  }
  function placeNew(part,asset=null){
    if(part.type==='terrain'){
      // A terrain's origin is a datum, not the lowest noise sample.
      part.position[1]=worldLayers(state).level;
      const currentTile=current();
      if(currentTile?.terrain&&placement.side==='right'){
        part.position[0]=currentTile.position[0]+.5*(currentTile.shape*currentTile.scale[0]+part.shape)+placement.gap;
        part.position[2]=currentTile.position[2];
      }
      return;
    }
    if(!viewport||part.sim||part.surface||part.motion||part.along||part.buoy)return;
    const box=viewport.measureNew(part,state,asset);
    if(!box)return;
    const tile=current();
    if(tile?.terrain&&tile.visible&&!tile.motion&&!tile.rotation[0]&&!tile.rotation[2]&&
       (placement.side==='tile'||placement.side==='right'&&!placement.manual)){
      const [x,,z]=tile.position;
      const y=worldElevation(tile,x,z);
      movePart(part,[x-part.position[0],y-box.min[1],z-part.position[2]]);
      return;
    }
    const other=tile?.visible?viewport.worldBounds(state.selected):null;
    const shift=faceTranslation(box,other,placement.side==='tile'?'right':placement.side,placement.gap);
    if(!other||placement.side==='origin')shift[1]+=worldLayers(state).level;
    movePart(part,shift);
  }
  function revealNew(id){
    fullScene();view('orbit');inspector.resetSearch();renderUi();draw();
    if(!viewport)return;
    const pose=viewport.frameParts(state.objects.filter(o=>o.visible).map(o=>o.id));
    if(pose)state.orbit=pose;
    report('已加入场景 · F 定位，/ 独显，Shift+F 查看全部');
  }
  function fitAll(){
    if(busy||!viewport)return;
    draft.close();fullScene();view('orbit');draw();
    const ids=state.objects.filter(o=>o.visible).map(o=>o.id);
    state.orbit=viewport.frameParts(ids)||viewport.defaultOrbit(state);
    viewport.setOrbit(state.orbit);redraw();
    report('已定位全部可见部件 · 不改变成片镜头');
  }
  function select(id,retain=false) {
    if (busy||experience.recording()||experience.isPresenting()||!state.objects.some(o=>o.id===id))return;
    if(solo && state.selected!==id) { focus(id);return; }
    if(retain||['form','physics','touch'].includes(inspector.tab())){
      state.selected=id;inspector.render();syncToolbar();redraw();return;
    }
    if(lastTap?.id===id && performance.now()-lastTap.time<330) {
      lastTap=null;focus(id);return;
    }
    lastTap={id,time:performance.now()};
    state.selected=id;
    inspector.switchTo('objects');
    redraw();
  }
  function focus(id=state.selected,isolate=solo,body=false) {
    if(busy||!viewport||!id||poses.dragging())return;
    const restart=body&&playing?direction:0;
    draft.close();pause();state.selected=id;state.view='orbit';review=null;
    solo=!!isolate;viewport.setIsolation(solo);
    draw();
    const pose=viewport.focus(id,body);
    if (pose)state.orbit=pose;
    else report('该部件已隐藏，请先显示。');
    renderUi();
    if(restart)transport({type:'play',direction:restart});
    if (pose) report(body?'已对准角色 · 点击「成片镜头」返回原机位':
      solo?'单独查看 · 再点「独显」返回完整场景':'已定位 · / 独显，Shift+F 查看全部');
    canvas.focus({preventScroll:true});
  }
  function fullScene(){
    solo=false;review=null;viewport?.setIsolation(false);syncToolbar();redraw();
  }
  // Local editing shares the command validator, including budgets and reference
  // checks, without jumping to shot view or clipping a user's current orbit.
  function patch(plan,label,{focus:locate=false,raise=false,replaceParams=false}={}){
    try {
      if(busy)throw Error('正在输出，请稍后操作。');
      pause();end();
      validateAutomationRequest('scene_apply',plan);
      const base=replaceParams?clone(state):state;
      if(replaceParams)for(const row of plan.objects)base.objects.find(o=>o.id===row.id).params=[];
      const measure=(o,s)=>viewport.measureNew(o,s,library.get(o.asset));
      const next=applyShotPlan(base,plan,measure,measure);
      validateTargets(next);
      next.view=state.view;
      if(state.orbit)next.orbit=structuredClone(state.orbit);
      edit(label,()=>{state=next;});
      renderUi();report(label+' · Ctrl+Z 撤销');
      const sizing=plan.objects?.some(o=>o.id===state.selected&&['repeat','along','scatter','params','profile','rail','rake','courses'].some(key=>Object.hasOwn(o,key)));
      if((locate||sizing&&solo&&state.view==='orbit')&&current()?.visible)focus();
      return true;
    }catch(e){
      if(raise)throw e;
      report(e.message,null,true);inspector.render();return false;
    }
  }
  function createForm(type,options={}){
    if(busy)return;
    pause();
    const id='part-'+crypto.randomUUID();
    const position=type==='cloth'?[0,2.5,0]:type==='water'?[0,.18,0]:type==='cushion'?[0,1.7,0]:[0,0,0];
    const o=makeModelObject(type,id,{position,...options});
    const original=state;
    function accept(object){
      if(original!==state)throw Error('工程已变化，请重新选择。');
      const simulation=!!(object.sim||object.surface);
      if(!simulation)placeNew(object);
      if(!patch({objects:[object],select:id},'创建'+object.name,{raise:true}))return false;
      if(simulation){
        fullScene();seek(1);
        if(state.view==='orbit'&&viewport){draw();state.orbit=viewport.focus(id)||state.orbit;}
        inspector.switchTo('physics');
      }else{revealNew(id);inspector.switchTo('form');}
      return true;
    }
    if(FORM_TYPES.includes(type))openProfileEditor(o,accept);
    else try{accept(o);}catch(e){failure(e);}
  }
  async function importDesign(file) {
    if(file.size>262144)throw Error('组件或 SVG 请限制在 256 KiB。');
    const scene=state,contents=await file.text();
    if(busy||state!==scene)throw Error('工程已变化，请重新导入。');
    if(/\.svg$/i.test(file.name)){
      createForm('extrude',{name:file.name.slice(0,-4),profile:readSvg(contents)});return true;
    }
    if(!/\.pmskit$/i.test(file.name))throw Error('请导入 .svg 或 .pmskit 文件。');
    const components=readKit(contents,makeModelObject);
    for(const def of components)if(state.components?.some(c=>c.id===def.id))
      throw Error('已有同 ID 组件：'+def.id+'。请直接插入，或通过编辑定义更新。');
    patch({components},'已导入 '+components.length+' 组组件',{raise:true});
    inspector.switchTo('form');inspector.revealLibrary();
    report('已存入工程组件库，点「插入」放入场景。');return true;
  }
  function add(type='box') {
    if(type==='assembly'){
      inspector.switchTo('form');inspector.revealLibrary();
      report('先收为组件或导入组件包，再点插入。');return;
    }
    if(FABRICS.includes(type)||type==='water')return createForm(type);
    if(type==='asset')return input.click();
    if (busy || state.objects.length>=MODEL_LIMIT)return report('最多可编辑 '+MODEL_LIMIT+' 个部件。');
    pause();
    const id='part-'+crypto.randomUUID();
    const count=state.objects.filter(o=>o.type===type).length;
    const object=makeModelObject(type,id);
    if (count)object.name+=' '+(count+1);
    try{placeNew(object);}catch(e){report(e.message,null,true);return;}
    const plan={objects:[object],select:id};
    // The studio floor would cut through half the first elevation surface,
    // and the standard product camera would be inside a 24 m plot. Change
    // only the untouched empty workspace, never an authored stage or shot.
    if(type==='terrain'&&!state.objects.length&&!state.preset){
      const defaults=blankModel();
      if(state.world?.surface==='floor'&&state.world.level===defaults.world.level)plan.world={surface:'none'};
      if(!state.camera&&['travel','cameraHeight','distance','aimHeight','fov'].every(k=>state[k]===defaults[k]))
        plan.compose={subject:id,style:'frame',angle:26,tilt:31,fill:.91};
    }
    if(!patch(plan,'添加'+object.name))return;
    revealNew(id);
    inspector.switchTo(FORM_TYPES.includes(type)||type==='terrain'?'form':'objects');
  }
  function duplicate() {
    const original=current();
    if (busy || !original) return;
    if (state.objects.length>=MODEL_LIMIT)return report('已达到部件上限。');
    const copy=clone(original);
    copy.id='part-'+crypto.randomUUID();
    try{
      const bounds=viewport?.worldBounds(original.id);
      if(bounds){
        const shift=faceTranslation(bounds,bounds,placement.side==='tile'?'right':placement.side,placement.gap);
        if(placement.side==='origin')shift[1]+=worldLayers(state).level;
        movePart(copy,shift);
        if(copy.along?.align==='span')copy.along.level+=shift[1];
      }
    }catch(e){report(e.message,null,true);return;}
    copy.name=(copy.name.slice(0,34)+' 副本');
    // Validate the duplicate against geometry, simulation and contact budgets
    // before recording a revision, including when the source was an array.
    try{
      const next=normalizeModelingRecipe({...state,objects:[...state.objects,copy],selected:copy.id});
      validateTargets(next);edit('复制部件',()=>{state=next;},true);
      if(state.view==='orbit')revealNew(copy.id);
    }catch(e){report(e.message,null,true);}
  }
  function remove() {
    const index=state.objects.indexOf(current());
    if (busy || index<0)return;
    const blockers=objectLinks(state,state.selected).usedBy.filter(l=>l.source!=='camera');
    if(blockers.length){
      const {source,from,relation}=blockers[0];
      const page={ground:'造型',along:'造型',track:'运动',gobo:'环境',buoy:'物理',handle:'物理'}[relation];
      const name=(source==='light'?state.fixtures:state.objects).find(o=>o.id===from)?.name||from;
      return report('请先在「'+page+'」解除“'+name+'”'+(blockers.length>1?'等 '+blockers.length+' 项':'')+'的引用。展开「被引用」查看。',null,true);
    }
    edit('删除部件',()=>{
      state.objects.splice(index,1);
      if (state.camera?.follow===state.selected) state.camera.follow='';
      if(state.assets)state.assets=state.assets.filter(a=>state.objects.some(o=>o.asset===a.id));
      state.selected=state.objects[Math.min(index,state.objects.length-1)]?.id||'';
    },true);
    report('已删除 · Ctrl+Z 可撤销');
  }
  function releasePin(){
    if(!viewport?.response.pinning())return;
    viewport.response.pin();inspector.render();
  }
  function showExhibit(){releasePin();experience.present();}
  function view(value) {
    if(busy)return;
    draft.close();
    if(viewport&&value==='orbit'&&state.view==='shot'&&!state.orbit&&state.camera?.keys?.length){
      // Navigation is still disabled on the shot camera. Its change
      // event deliberately ignores programmatic restores, so retain the
      // actual working lens before the first pose-history snapshot.
      viewport.setOrbit(viewport.defaultOrbit(state));
      state.orbit=viewport.pose();
    }
    state.view=value;
    if(value==='orbit')releasePin();
    if(value==='orbit'&&review) {
      solo=review.solo;wire=review.wire;
      viewport?.setIsolation(solo);viewport?.setWire(wire);
      review=null;inspector.switchTo('objects');
    }
    if(value==='shot'){solo=false;viewport?.setIsolation(false);}
    if(value==='orbit')pause();
    syncToolbar();redraw();
    canvas.focus({preventScroll:true});
  }
  function transform(value) {
    if(busy)return;
    mode=value;
    if(poses.enabled())poses.stop();
    if(state.view!=='orbit'&&current()?.visible)focus();
    view('orbit');viewport?.setMode(value);
    inspector.switchTo('objects');
    syncToolbar();
  }
  const drawButton=button('model-draft','工作面绘制 · B',()=>draft.active()?draft.close():sketch(),PencilRuler,'绘制');
  drawButton.setAttribute('aria-pressed','false');
  $('.mw-make').append(drawButton,button('model-parts','从建模工程取件，不替换当前场景',()=>partsFile.click(),FolderInput,'取件'));
  const views=[
    ['shot','成片镜头',Camera],['orbit','自由视图',Orbit]
  ].map(([id,title,shape])=>{
    const el=button('model-'+id,title,()=>view(id),shape,title);
    $('.mw-view').append(el);
    return {id,el};
  });
  const tools=[
    ['translate','移动 · G',Move3d],['rotate','旋转 · R',Rotate3d],['scale','缩放 · S',Maximize2]
  ].map(([id,title,shape])=>{
    const el=button('model-'+id,title,()=>transform(id),shape);
    $('.mw-tools').append(el);
    return {id,el};
  });
  const wireBtn=button('model-wire','线框检查',()=>{
    view('orbit');wire=!wire;viewport?.setWire(wire);syncToolbar();
  },Box,'线框');
  const gridBtn=button('model-grid','辅助网格',()=>{
    view('orbit');grid=!grid;viewport?.setGrid(grid);syncToolbar();
  },Grid3x3);
  const soloBtn=button('model-solo','单独查看选中部件 · /',()=>{
    if(!solo)focus(state.selected,true);
    else {solo=false;viewport?.setIsolation(false);syncToolbar();report('已显示全部可见部件');}
  },Scan,'独显');
  $('.mw-tools').append(soloBtn,wireBtn,gridBtn,button('model-frame-all','定位所有部件 · Shift+F',fitAll,Focus));
  const bridge=button('copy-as-particles','复制选中部件到粒子场景，保留可编辑建模工程',transfer,Send,'复制为粒子');
  const planBtn=button('shot-plan','用 JSON 镜头配方进行批量编辑',openDirector,Film,'配方');
  const proofBtn=button('shot-proof','实际渲染六帧检查',()=>checkShot(),null,'六帧检查');
  const presentBtn=button('model-present','沉浸预览 · I（Esc 返回）',showExhibit,Expand,'沉浸');
  const nodes=button('shot-flow','镜头节点 · 查看部件与渲染关系',openFlow,Network,'节点');
  $('.mw-toolbar').append(planBtn,nodes,proofBtn,bridge,presentBtn);
  canvas.addEventListener('pointerdown',()=>canvas.focus({preventScroll:true}));
  function syncToolbar() {
    poses.refresh();cacheBadge();
    compass.show(state.view==='orbit'&&!experience.isPresenting()&&!draft.active());
    $('.mw-empty-note').hidden=!!state.objects.length||state.view!=='orbit'||!!experience.isPresenting();
    for(const {id,el} of views)el.setAttribute('aria-pressed',String(id===state.view));
    for(const {id,el} of tools)el.setAttribute('aria-pressed',String(id===mode&&state.view==='orbit'));
    wireBtn.setAttribute('aria-pressed',String(wire&&state.view==='orbit'));
    gridBtn.setAttribute('aria-pressed',String(grid&&state.view==='orbit'));
    soloBtn.setAttribute('aria-pressed',String(solo&&state.view==='orbit'));
    soloBtn.disabled=bridge.disabled=!current()?.visible;
    bridge.title=current()?.visible ? '复制「'+current().name+'」到粒子场景，保留建模工程' : '请先选择可见部件';
    $('.mw-info').title=$('.mw-info').textContent=state.view==='shot'?state.width+' × '+state.height+'　'+state.fps+' fps':'中键旋转 · Shift+中键平移 · 滚轮定点缩放 · F 定位';
  }
  function renderUi(){
    syncScore();syncToolbar();updateTime();inspector.render();redraw();
  }
  function clamp(){state.seconds=timeline().snap(state.seconds);}
  const clock=$('.mw-clock'), scrub=$('#modelTimeline'), entry=$('#modelFrame');
  const jump=(type,amount)=>()=>transport({type,amount});
  const play=button('model-play','播放 / 暂停 · 空格',jump('toggle'),Play);
  const score=createMotionScore(report);
  let track=null,statusAt=0;
  const sound=button('model-score','切换配乐 · 影响预览和 MP4 输出',()=>{
    edit('切换配乐',()=>{if(state.muteScore)delete state.muteScore;else state.muteScore=true;});
    if(inspector.tab()==='export')inspector.render();
    if(playing)score.play(state.seconds,direction>0);
  },Volume2);
  sound.hidden=true;
  function syncScore(){
    const item=state.objects.find(o=>o.visible&&library.get(o.asset)?.mmd?.score);
    const source=library.get(item?.asset)?.mmd?.score||null;
    const changed=track!==source;
    track=source;
    sound.hidden=!source;
    const muted=!!state.muteScore;
    if(source&&sound.getAttribute('aria-pressed')!==String(!muted)){
      sound.replaceChildren(icon(muted?VolumeX:Volume2));
      sound.setAttribute('aria-pressed',String(!muted));
    }
    score.attach(source,muted);
    if(changed&&playing)score.play(state.seconds,direction>0);
  }
  $('.mw-transport').append(
    button('model-first','首帧 · Home',jump('start'),SkipBack),
    button('model-prev','上一帧 · ←',jump('step',-1),StepBack),play,
    button('model-next','下一帧 · →',jump('step',1),StepForward),
    button('model-last','末帧 · End',jump('end'),SkipForward),sound
  );
  let cached=null,startFromCache=false,rangeBeforeCache;
  const cacheBtn=button('model-cache','内存试播 · [ 和 ] 限定范围',()=>cacheAction(),MemoryStick,'内存试播');
  const cacheText=document.createElement('span');
  cacheBtn.replaceChildren(icon(MemoryStick),cacheText);
  cacheBtn.classList.add('mw-cache-button');
  $('.mw-timeline').append(cacheBtn);
  cacheText.textContent='内存试播';
  let memoryMiB=0,checkingMemory=false;
  function cacheBadge(){
    const left=cached?.remaining(),info=cached?.stats();
    const text=!cached?(previewSource==='output'?'成片试播':'内存试播'):left?'补算 '+left+' 帧':'释放 '+previewSize(info.working);
    cacheBtn.hidden=!state.objects.length||experience.isPresenting();
    cacheBtn.classList.toggle('mw-ready',!!cached&&!left);
    cacheBtn.classList.toggle('mw-stale',!!cached&&!!left);
    cacheText.textContent=text;
    cacheBtn.setAttribute('aria-label',text);
    const plan=cached?.plan;
    cacheBtn.title=plan?(plan.output?'成片采样 ':'完整预览 ')+plan.width+' × '+plan.height+' · 第 '+plan.first+' – '+plan.last+
      ' 帧 · 内存 '+previewSize(info.working)+' / '+previewSize(plan.budget)+' · '+(left?'只重算受影响的帧':'点击释放，工程不变'):
      (previewSource==='output'?'按成片尺寸与采样':'按完整预览质量')+' · 仅内存（'+(memoryMiB?memoryMiB+' MiB':'自动分配')+'），不写磁盘。可用 [ 和 ] 限定区间。';
  }
  function clearCache(){
    const old=cached;cached=null;
    if(old){viewport?.pixels.dispose();old.dispose();}
    if(rangeBeforeCache!==undefined){
      range=rangeBeforeCache;rangeBeforeCache=undefined;
      if(!busy)updateTime();
    }
    cacheBadge();
  }
  function cacheEdited(prev){
    if(!cached)return;
    const affected=changedFrames(prev,state,cached.plan);
    if(!affected)return clearCache();
    cached.invalidate(affected);
    cacheBadge();
  }
  function cacheEligible(){
    return cached?.complete()&&state.view==='shot'&&!poses.follow()&&!pending&&!experience.isPresenting()&&
      !experience.recording()&&!viewport?.response.pinning();
  }
  function primeCurrent(){
    if(!cacheEligible())return;
    const frame=timeline().frameAt(state.seconds);
    return cached.prime(frame<cached.plan.first||frame>cached.plan.last?cached.plan.first:frame,direction);
  }
  async function cacheAction(){
    if(checkingMemory||busy||!viewport||!state.objects.length||experience.isPresenting()||experience.recording())return;
    if(cached?.complete()){
      pause();clearCache();redraw();inspector.render();report('已释放试播内存，工程不变。');return;
    }
    if(state.objects.some(o=>o.visible&&o.touch?.enabled&&o.touch.source!=='recording')){
      report('有实时感应的镜头需要即时渲染，请关闭感应再缓存。');return;
    }
    pause();end();releasePin();
    if(state.view!=='shot')view('shot');
    const output=previewSource==='output';
    const size=output?{width:state.width,height:state.height}:viewportSize(true);
    if(!size)return;
    const grid=timeline();
    if(cached&&(cached.plan.width!==size.width||cached.plan.height!==size.height))clearCache();
    const doc=state,revision=actions.getRevision();
    let memory;
    try{checkingMemory=true;memory=await previewMemory(memoryMiB);}
    finally{checkingMemory=false;}
    if(doc!==state||actions.getRevision()!==revision||busy||!active)return;
    const memoryLimit=memory.budget;
    let plan=cached?.plan||previewPlan(grid,range,size,memoryLimit);
    if(!cached&&memoryLimit<plan.reserve+plan.bytes*2){
      report('可用内存不足，已保留原画质。请释放内存或调整「输出 → 试播内存」。',null,true);return;
    }
    // An explicit preview never writes a file or replaces the shot. Start
    // it in place; use the existing status/cancel row, not an OS dialog
    // every time an estimated uncompressed sequence exceeds the budget.
    if(!cached&&!range&&plan.total>plan.budget-plan.reserve){
      const first=Math.max(1,Math.min(grid.frames-1,grid.frameAt(state.seconds)));
      plan=previewPlan(grid,{first,last:grid.frames},size,memoryLimit);
    }
    plan.output=output;
    const {width,height,frames}=plan;
    const partial=!!cached;
    let session=cached;
    const escape=e=>{if(e.key==='Escape'){e.stopImmediatePropagation();cancelled=true;}};
    window.addEventListener('keydown',escape,true);
    report('试播从第 '+plan.first+' 帧开始 · '+previewSize(plan.budget)+' · Esc 取消',0);
    try{
      const ok=await perFrame(async engine=>{
        if(cancelled)throw Error('已取消');
        if(!partial){
          await awaitFramePhysics(grid.timeAt(plan.first),output);
          // A cold physics solve may take seconds and release large worker
          // buffers. Account for that change before allocating any frames.
          if(memory.measured){
            const latest=await previewMemory(memoryMiB);
            if(latest.measured){
              plan=previewPlan(grid,plan,size,latest.budget);
              plan.output=output;
              memory=latest;
            }
          }
          if(cancelled)return false;
          plan.margin=memory.reserve;
          session=cached=previewCache(plan,e=>{
            if(cached===session){clearCache();redraw();report(e.message,null,true);}
          });
        }
        await engine.pixels.ready();
        const work=session.remaining(),start=performance.now();
        const submit=time=>{
          const rendered=engine.render(state,time,width,height,output?{output:true}:
            {level:0,ambient:time,playing:true,continuous:false});
          engine.pixels.enqueue();
          return rendered;
        };
        let ahead=null;
        await session.build(async(frame,out,ready)=>{
          if(cancelled||cached!==session)throw Error('已取消');
          const time=grid.timeAt(frame);
          if(!ahead)await awaitFramePhysics(time,output);
          const value=ahead||submit(time);
          ahead=null;
          if(!output&&!partial&&plan.compressed&&frame<plan.last){
            const next=grid.timeAt(frame+1);
            if(!missingPhysics(next,true)){
              await engine.pixels.ready();
              if(cancelled)throw Error('已取消');
              ahead=submit(next);
            }
          }
          await engine.pixels.capture(out);
          const n=ready+1-(frames-work);
          if(n===1||n%3===0||n===work){
            // The target for a long take is the earlier of the two: all
            // requested frames or the memory actually filled, not the
            // entire movie when only a small section fits.
            const info=session.stats();
            const fill=partial?0:info.resident/Math.max(1,plan.budget-plan.reserve);
            const progress=Math.min(1,Math.max(n/work,fill));
            const eta=n<5||n===work?'':' · 预计还需 '+Math.ceil((performance.now()-start)*(1-progress)/progress/1000)+' 秒';
            report((partial?'补算 ':output?'成片采样 ':'无损试播 ')+n+' 帧 · '+previewSize(info.working)+' / '+previewSize(plan.budget)+eta,progress);
          }
          if(cancelled)throw Error('已取消');
          return value;
        },memory.measured?async()=>previewHeadroom(plan,await previewMemory(memoryMiB)):null);
        if(plan.first!==(range?.first||1)||plan.last!==(range?.last||grid.frames)){
          if(rangeBeforeCache===undefined)rangeBeforeCache=range;
          const {first,last}=plan;
          range={first,last,fps:grid.fps,frames:grid.frames,start:grid.timeAt(first),duration:(last-first+1)/grid.fps};
        }
        const here=grid.frameAt(state.seconds);
        const first=here<plan.first||here>plan.last?plan.first:here;
        const frame=await session.warm(first,direction);
        if(frame&&session===cached)engine.pixels.show(frame,width,height);
        return true;
      });
      if(!ok||cancelled||session!==cached){
        if(cached===session&&!(partial&&cancelled))clearCache();
        if(cancelled)report(partial?'已取消补算，已备好的帧仍保留。':'已取消试播，已释放临时帧。');
        return;
      }
      if(session===cached){
        inspector.render();
        report('第 '+plan.first+'–'+plan.last+' 帧 · '+(plan.frames/grid.fps).toFixed(2)+' 秒 · '+
          (plan.limited?'仅缩短试播，画质和输出不变':'空格试播 · 不写帧文件'));
      }
    }finally{
      viewport?.pixels.releaseCapture();
      window.removeEventListener('keydown',escape,true);
      cacheBadge();canvas.focus({preventScroll:true});
    }
  }
  window.addEventListener('pagehide',clearCache);
  function setReviewRange(which){
    if(busy||experience.recording())return;
    pause();clearCache();
    const grid=timeline(),here=grid.frameAt(state.seconds);
    let first=range?.first||1,last=range?.last||grid.frames;
    if(which==='first'){first=here;if(last<=first)last=grid.frames;}
    if(which==='last'){last=here;if(first>=last)first=1;}
    range=which&&last>first&&(first>1||last<grid.frames)?
      {first,last,fps:grid.fps,frames:grid.frames,start:grid.timeAt(first),duration:(last-first+1)/grid.fps}:null;
    updateTime();
    inspector.render();
    report(range?'循环预览第 '+first+' – '+last+' 帧 · 不裁剪导出':'已恢复整段预览');
    canvas.focus({preventScroll:true});
  }
  function updateTime() {
    if(!playing)poses.refresh();
    const grid=timeline(),frame=grid.frameAt(state.seconds);
    if(range&&(range.fps!==grid.fps||range.frames!==grid.frames))range=null;
    if(!playing){
      scrub.classList.toggle('mw-loop',!!range);
      if(range){
        scrub.style.setProperty('--a',(range.first-1)*100/(grid.frames-1)+'%');
        scrub.style.setProperty('--b',(range.last-1)*100/(grid.frames-1)+'%');
      }
      scrub.title=range?'预览区间 '+range.first+' – '+range.last+' 帧 · 按 \\ 取消':'按 [ 和 ] 设置循环起止，按 \\ 恢复全段';
    }
    if(!playing||Number(scrub.value)!==frame)inspector.showTime(state.seconds);
    clock.textContent=state.seconds.toFixed(2)+' s';
    if (Number(scrub.max)!==grid.frames) {
      scrub.max=entry.max=grid.frames;
      $('.mw-total').textContent='/ '+grid.frames;
    }
    if (!playing||Number(scrub.value)!==frame){
      if(Number(scrub.value)!==frame)scrub.value=frame;
      const percent=(frame-1)/Math.max(1,grid.frames-1)*100;
      scrub.style.setProperty('--p',percent+'%');
      if(document.activeElement!==entry&&entry.valueAsNumber!==frame)entry.value=frame;
    }
    if(!playing)fpsLabel.hidden=true;
    if(play.dataset.playing!==String(playing)){
      play.dataset.playing=String(playing);
      play.replaceChildren(icon(playing?Pause:Play));
      play.setAttribute('aria-pressed',String(playing));
    }
  }
  function pause() {
    if(playing){
      clamp();
      if(range)state.seconds=Math.max(range.start,Math.min(timeline().timeAt(range.last),state.seconds));
      redraw();
    }
    waitingForMotion=startFromCache=false;
    score.stop();playing=false;
    updateTime();
  }
  function seek(frame) {
    if(busy)return;
    waitingForMotion=startFromCache=false;
    score.stop();playing=false;state.seconds=timeline().timeAt(frame);updateTime();
    if(!scrubbing)primeCurrent();
    timeOnly=!dirty||timeOnly;dirty=true;
  }
  function endScrub(){if(scrubbing){scrubbing=false;clearTimeout(scrubTimer);redraw();}}
  scrub.addEventListener('input',()=>{
    scrubbing=true;
    clearTimeout(scrubTimer);scrubTimer=setTimeout(endScrub,160);
    seek(scrub.valueAsNumber);
  });
  for(const type of ['change','pointerup','pointercancel'])scrub.addEventListener(type,endScrub);
  canvas.addEventListener('wheel',()=>{
    if(state.view!=='orbit'||busy)return;
    zooming=true;
    clearTimeout(zoomTimer);
    zoomTimer=setTimeout(()=>{zooming=false;redraw();},150);
  },{passive:true});
  entry.addEventListener('change',()=>{seek(entry.valueAsNumber);entry.value=timeline().frameAt(state.seconds);});
  function transport(command) {
    if(busy||poses.dragging())return;
    const grid=timeline();
    if(command.type!=='pause')releasePin();
    if (command.type==='step')return seek(grid.frameAt(state.seconds)+command.amount);
    if (command.type==='start')return seek(1);
    if (command.type==='end')return seek(grid.frames);
    if (command.type==='pause'||(command.type==='toggle'&&playing))return pause();
    direction=command.direction||1;
    if(range&&(state.seconds<range.start||state.seconds>=range.start+range.duration))
      state.seconds=direction<0?grid.timeAt(range.last):range.start;
    waitingForMotion=false;
    panelClock.reset();
    primeCurrent();startFromCache=!!cacheEligible();playing=true;
    from=state.seconds;
    origin=performance.now();
    if(!startFromCache)score.play(from,direction>0);
    updateTime();
    // The first frame is already on screen after opening a shot. A new
    // timeline sample, seek, changed projection or invalidation still draws.
    if(playbackPolicy==='stage'&&state.view==='shot'&&!startFromCache&&!preview?.cached&&
        !preview?.live&&preview?.time===from&&dataReady&&!dirty){
      clearRefinement();
    }else redraw();
  }
  const gate=refinementGate(()=>canvas.getContext('webgl2'));
  function clearRefinement(){
    gate.cancel();
    refinement=null;if(!refinementLabel.hidden)refinementLabel.hidden=true;
  }
  function canRefine(){
    return settle!=='off'&&!playing&&!scrubbing&&!zooming&&!viewport?.interacting()&&!busy&&!pending&&!experience.isPresenting()&&!experience.recording()&&
      state.view==='shot'&&state.quality==='cinema'&&state.pipeline==='physical'&&
      (state.daylight||state.pupilMM>0)&&!state.wash&&!state.lightCache&&
      !state.objects.some(o=>o.touch?.enabled);
  }
  function refine(now){
    const next=refinement;
    if(!next||now<next.at||document.querySelector('dialog[open]'))return;
    if(!canRefine()||state!==next.document||state.seconds!==next.time){clearRefinement();return;}
    if(!gate.ready())return;
    const {width,height}=preview;
    preview=viewport.render(state,state.seconds,width,height,{refine:next,ambient:next.time});
    next.index++;
    if(next.index>=next.count)clearRefinement();
    else{
      gate.mark();
      refinementLabel.textContent='暂停精修  '+next.index+' / '+next.count;
      refinementLabel.hidden=false;
    }
  }
  let layoutWidth,layoutHeight;
  function viewportSize(full=false){
    const area=stageRect??=stage.getBoundingClientRect();
    if (!area.width||!area.height)return;
    const aspect=state.view==='shot'?state.width/state.height:area.width/area.height;
    const w=Math.min(area.width,area.height*aspect), h=w/aspect;
    // CSS serializes fractional layout pixels at a lower precision than
    // DOMRect. Compare numbers, not serialized strings, on HiDPI panels.
    if(layoutWidth!==w){layoutWidth=w;canvas.style.width=w+'px';}
    if(layoutHeight!==h){layoutHeight=h;canvas.style.height=h+'px';}
    const activeMotion=!experience.isPresenting()&&!experience.recording()&&
      (playing||scrubbing||zooming||!!viewport?.interacting()||!!pending);
    const heavy=viewport?.heavy()||state.volumes?.length>4;
    const level=full?0:budget.choose(state,playbackPolicy,activeMotion,heavy);
    const cap=Math.min(viewport?.displayLimit||Infinity,previewLimit(level));
    const ratio=Math.min(window.devicePixelRatio||1,cap/Math.max(w,h));
    return {width:Math.max(2,Math.round(w*ratio)),height:Math.max(2,Math.round(h*ratio)),level,activeMotion};
  }
  let firstResolveMs=0;
  async function prepareView(){
    if(!active||busy||document.hidden||!state.daylight||state.pipeline!=='physical'||!state.objects.length)return;
    const size=viewportSize();
    if(!size)return;
    lock(true);dataReady=false;preview=null;dirty=true;firstResolveMs=0;
    const label=document.createElement('strong'),detail=document.createElement('span');
    const track=document.createElement('progress');
    track.setAttribute('aria-label','准备建模画面');
    const tiles=state.objects.filter(o=>o.visible&&o.terrain);
    const layers=tiles.reduce((a,o)=>a+o.terrain.layers.filter(l=>l.enabled).length,0);
    label.textContent='准备场景几何';
    detail.textContent=state.objects.filter(o=>o.visible).length+' 个部件'+(tiles.length?'  ·  '+tiles.length+' 块地形  ·  '+layers+' 层覆盖':'');
    loading.replaceChildren(label,track,detail);
    loading.classList.add('mw-preparing');loading.hidden=false;
    // Yield after mounting so even a large synchronous mesh build has a
    // visible status. Hidden/background windows must not depend on RAF.
    const paint=()=>new Promise(resolve=>setTimeout(resolve,28));
    try{
      const engine=await ensure();
      await paint();
      await engine.prepareSun(state,size.width,size.height,(n,total)=>{
        label.textContent='准备材质和日光';
        detail.textContent='着色程序就绪  '+n+' / '+total;
        track.max=total;track.value=n;
      });
      label.textContent='计算天光与反弹';
      track.removeAttribute('value');
      detail.textContent=state.skySamples+' 个天光方向  ·  '+state.skySpan+' 米覆盖范围';
      await paint();
      if(state.view==='shot'&&playbackPolicy==='stage'&&active){
        // The CPU submitting frame zero doesn't mean the GPU has finished
        // the new light field. Keep the existing load state until this
        // single picture is ready. Never request a future timeline sample.
        draw(false,true);
        if(preview&&engine.heavy()){
          label.textContent='完成首帧';
          detail.textContent=preview.width+' × '+preview.height+' · 处理场景光照';
          const resolve=refinementGate(()=>canvas.getContext('webgl2'));
          const began=performance.now();
          try{
            resolve.mark();
            while(!resolve.ready()&&active&&performance.now()-began<4000)
              await new Promise(done=>setTimeout(done,8));
          }finally{
            resolve.cancel();firstResolveMs=performance.now()-began;
          }
        }
      }
    }finally{
      lock(false);loading.classList.remove('mw-preparing');
      loading.textContent='正在准备三维场景…';loading.hidden=true;
    }
    if(preview){dataReady=true;startRefinement(true);}
    else draw();
  }
  function startRefinement(opening=false){
    if(!canRefine())return;
    const count=settle==='full'?state.filmSamples:Math.min(8,state.filmSamples);
    refinement={document:state,time:state.seconds,index:0,count,at:performance.now()+(cached?.complete()?1400:opening&&viewport?.heavy()?0:360)};
  }
  function draw(continuous=false,opening=false) {
    if (!active || !viewport || (busy&&!opening))return;
    clearRefinement();
    const index=timeline().frameAt(state.seconds);
    const replay=cacheEligible()&&index>=cached.plan.first&&index<=cached.plan.last&&
      (playing||scrubbing||cached.plan.output&&!poses.enabled());
    const size=viewportSize(replay);
    if(!size)return;
    if(cached&&!cached.plan.output&&!size.level&&!experience.isPresenting()&&state.view==='shot'&&
       (cached.plan.width!==size.width||cached.plan.height!==size.height))clearCache();
    const start=performance.now();
    const hit=replay&&cached?.read(index,direction);
    if(replay&&!hit&&cached?.plan.output){
      // On an uncached seek, never flash a one-sample preview in place
      // of the film frame. Keep the prior image until the worker is ready.
      dirty=true;
      return;
    }
    if(hit){
      viewport.pixels.show(hit.view,cached.plan.width,cached.plan.height);
      preview={...hit.preview,cached:true,source:cached.plan.output?'output':'window'};
    }else preview=viewport.render(state,state.seconds,size.width,size.height,{ambient:experience.ambient(),level:size.level,continuous,playing,
      stage:playbackPolicy==='stage'&&!experience.isPresenting()&&!experience.recording()&&!scrubbing&&!zooming});
    frameMs=performance.now()-start;
    if(size.activeMotion){
      budget.record(performance.now(),size.level,playing?preview.time:undefined);
      if(playing||poses.dragging()){
        const {fps,p95}=budget.stats();
        const label=(preview.cached?(preview.source==='output'?'成片 ':'内存 '):preview.live?'降档 ':preview.stage?'实时 ':preview.stageReason?'逐帧 ':'')+(fps||'…')+' fps';
        const title=preview.width+' × '+preview.height+' · '+(preview.cached?'无损内存回放':
          preview.live?'操作中降低预览负载，导出不受影响':preview.stage?'全景实时 · 原分辨率，角色逐帧计算，环境分区更新':preview.stageReason?'完整窗口逐帧重算 · '+preview.stageReason:'完整窗口预览')+
          (p95?' · 最近一秒，95% 的画面提交间隔不超过 '+p95+' ms':'');
        if(fpsLabel.title!==title)fpsLabel.title=title;
        if(fpsLabel.textContent!==label)fpsLabel.textContent=label;
        if(fpsLabel.hidden)fpsLabel.hidden=false;
      }
    }
    if(!playing){
      const pending=missingPhysics(state.seconds);
      fpsLabel.hidden=!pending&&!poses.dragging();
      if(pending){
        fpsLabel.textContent=pending.error?'物理未就绪':'衣物计算中';
        fpsLabel.title=pending.error||'当前是临时骨骼姿势。完整播放会等待衣物与发梢计算，不会跳过物理。';
      }
    }
    dataReady=!opening;dirty=timeOnly=false;
    if(!opening&&!loading.hidden)loading.hidden=true;
    draft.refresh();
    // One sensor sample per RAF after settling. Each edit, playback,
    // resize or export invalidates the entire sequence, never the project.
    if(!opening&&!hit)startRefinement();
    if(inspector.tab()==='physics')inspector.updatePhysics();
    if(inspector.tab()==='form')inspector.refreshLand();
    if(inspector.tab()==='light')inspector.refreshDay();
  }
  function missingPhysics(seconds,strict=false,rolling=false){
    if(!strict&&(playbackPolicy!=='full'&&playbackPolicy!=='stage'||cacheEligible()))return;
    const pace=state.curves?.pace?sampleShot(state,seconds).model.pace:state.pace;
    let first;
    for(const o of state.objects){
      if(!o.visible||!o.asset||o.secondary===false)continue;
      const mmd=library.get(o.asset)?.mmd;
      if(!mmd)continue;
      const pending=mmd.waiting(o,seconds,pace,o.stride>0&&o.motion?actorAt(o,seconds,pace):null,rolling);
      if(pending?.error)return pending;
      first??=pending;
    }
    return first;
  }
  function tick(now) {
    if (!active)return;
    raf=requestAnimationFrame(tick);
    if (!viewport || busy || document.hidden)return;
    if(now>=statusAt&&inspector.tab()==='motion'){inspector.motionProgress();statusAt=now+260;}
    const continuous=(playing&&!dirty||timeOnly)&&!pending&&!experience.recording();
    if (playing){
      const direct=!waitingForMotion&&!cacheEligible()&&playbackPolicy==='stage'&&state.fps>=30;
      if(startFromCache){startFromCache=false;origin=now;score.play(from,direction>0);}
      const start=range?.start||0,length=range?.duration||state.duration;
      const time=waitingForMotion?from:start+((from-start+direction*Math.max(0,now-origin)*.001)%length+length)%length;
      // Integrate from the wall clock instead of adding frame deltas.
      // A display refresh and a file frame need not occur at the same time.
      const t=direct?transportSample(time,state.seconds,state.fps,direction,timeline().lastTime,panelClock.tick(now,state.fps)):
        waitingForMotion?from:cacheEligible()||playbackPolicy==='full'||playbackPolicy==='stage'||state.fps<16?
        Math.min(timeline().lastTime,Math.floor(time*state.fps)/state.fps):time;
      // Seeking ahead of a cold bake must not silently turn cloth off
      // for part of a take. Hold the sound and the playhead together.
      const wait=missingPhysics(t,false,direct&&direction>0&&!state.curves?.pace);
      if(wait){
        if(wait.error){pause();report('角色物理未就绪：'+wait.error,null,true);return;}
        if(!waitingForMotion){waitingForMotion=true;from=t;score.stop();}
        const value='物理 '+Math.floor(100*wait.baked/wait.frames)+'%';
        if(fpsLabel.textContent!==value)fpsLabel.textContent=value;
        fpsLabel.title='正在准备此帧的衣物与发梢，音画将一起继续';fpsLabel.hidden=false;
        return;
      }
      if(waitingForMotion){
        origin=now;waitingForMotion=false;score.play(from,direction>0);dirty=true;
      }
      const drift=score.tick(now,time,direction)||0;
      // A short rehearsal repeatedly seeks its soundtrack. Do not build
      // each decoder start-up pause into the duration of the next loop.
      if(!range||range.duration>6||!cacheEligible())origin+=drift;
      if (state.seconds!==t) {state.seconds=t;updateTime();dirty=true;}
    }
    try{
      if(experience.beforeDraw(now)||dirty||viewport.response.animating()||viewport.motionReady()){
        if(playing&&poses.recording())poses.advance();
        draw(continuous);experience.afterDraw(now);
      }else if(refinement)refine(now);
    }catch(e){clearRefinement();experience.clear();viewport.response.reset();score.stop();dirty=playing=false;failure(e);}
  }
  function visibility(){
    if(!document.hidden)return;
    if(poses.dragging())viewport?.cancelGrab();
    if(playing)pause();
  }
  document.addEventListener('visibilitychange',visibility);
  const resize=new ResizeObserver(()=>{stageRect=null;redraw();});
  resize.observe(stage);
  function lock(value){
    if(value)clearRefinement();
    busy=value;
    $('.mw-toolbar').inert=$('.mw-timeline').inert=stage.inert=value;
    inspector.lock(value);
    root.classList.toggle('mw-busy',value);
    viewport?.setLocked(value);
  }
  // Preparing a 2-second loop need not wait for the entire 80-second
  // simulation. Await every requested time, including shutter subframes
  // on both sides of a clip wrap, before submitting that exact image.
  async function awaitFramePhysics(time,output){
    if(!state.objects.some(o=>o.visible&&o.asset&&o.secondary!==false&&library.get(o.asset)?.mmd))return;
    const samples=output&&state.quality==='cinema'?shutterSamples(sampleShot(state,time).model,time):[{time}];
    let statusAt=0;
    for(const sample of samples){
      for(;;){
        if(cancelled)throw Error('已取消');
        const wait=missingPhysics(sample.time,true);
        if(!wait)break;
        if(wait.error)throw Error('角色物理未就绪：'+wait.error);
        if(performance.now()>=statusAt){
          report('等待此帧的衣物与发梢 · 已计算 '+Math.floor(wait.baked/wait.frames*100)+'%',0);
          statusAt=performance.now()+200;
        }
        await new Promise(r=>setTimeout(r,25));
      }
    }
  }
  const perFrame=task=>exclusive(task,true);
  async function exclusive(task,streaming=false) {
    if (busy)return;
    pause();end();
    const previousTime=state.seconds;
    lock(true);
    error='';cancelled=false;
    try {
      const engine=await ensure();
      engine.setLocked(true);
      if(!streaming){
        const pending=state.objects.filter(o=>o.visible&&o.asset).map(o=>library.get(o.asset)?.mmd?.prepare(o)).filter(Boolean);
        if(pending.length){
          report('正在核对角色物理缓存…');
          await Promise.all(pending);
        }
      }
      return await task(engine);
    } catch(e) {
      if (cancelled)report('已取消渲染');
      else failure(e);
    } finally {
      state.seconds=previousTime;
      lock(false);updateTime();redraw();
    }
  }
  const frame=(engine,time)=>engine.render(state,time,state.width,state.height,{output:true});
  function returnToEditor() {
    if (busy) return;
    view('orbit');
    inspector.switchTo('objects');
    report(solo?'单独查看 · / 返回完整场景':'自由视图 · F 定位部件');
  }
  function focusExport() {
    if(busy)return;
    if (state.view==='orbit')review={wire,solo};
    pause();view('shot');inspector.switchTo('export');
    report('输出源：建模镜头 · 不影响三维场景与实景合成');
  }
  function exportPng() {
    focusExport();
    return perFrame(async engine=>{
      await awaitFramePhysics(state.seconds,true);
      frame(engine,state.seconds);
      const dataUrl=canvas.toDataURL('image/png');
      if(desktop?.saveCompositePng) {
        const result=await desktop.saveCompositePng({source:'modeling',dataUrl});
        report(result.cancelled?'已取消保存':'已保存：'+result.path);
      }else{download(dataUrl,'建模镜头.png');report('已导出当前帧');}
    });
  }
  let cancelling;
  async function cancel() {
    cancelled=true;
    if(baking){await desktop.cancelBlendLight();return;}
    const id=job;job='';
    if(id)await (cancelling=desktop.cancelCompositeExport({id}).catch(()=>{}));
  }
  function exportVideo() {
    if (!supportsVideo)return;
    if (!ticket)focusExport();
    return perFrame(async engine=>{
      const {width,height,fps}=state,{frames}=timeline();
      report('准备输出位置…',0);
      try {
        const soundtrack=await score.exportAudio();
        const result=await desktop.beginCompositeExport({source:'modeling',width,height,fps,frames,raw:true,format:'mp4',hardware:state.hardware,videoDetail:state.videoDetail,ticket,soundtrack});
        if(result.cancelled){report('已取消渲染');return;}
        job=result.id;
        const start=performance.now();
        let drawing=0,writing=0,checking=0;
        const check=frameContinuity(width,height,fps);
        // At most one frame is in flight while the GPU renders the next.
        // A handled promise also covers cancellation during an outstanding write.
        let pendingWrite=null;
        const flush=async()=>{
          if(!pendingWrite)return;
          const started=performance.now();
          const failure=await pendingWrite;
          writing+=performance.now()-started;
          pendingWrite=null;
          if(failure)throw failure;
        };
        for(let i=0;i<frames;i++){
          if(cancelled)throw Error('已取消');
          state.seconds=i/fps;
          await awaitFramePhysics(state.seconds,true);
          const dt=performance.now();
          frame(engine,state.seconds);
          const raw=engine.read(width,height);
          drawing+=performance.now()-dt;
          const inspectStart=performance.now();
          check.push(raw);checking+=performance.now()-inspectStart;
          await flush();
          if(cancelled)throw Error('已取消');
          const sendAt=performance.now();
          pendingWrite=desktop.writeCompositeFrame({id:job,index:i,raw}).then(()=>null,e=>e);
          writing+=performance.now()-sendAt;
          if(i%3===0||i===frames-1) {
            updateTime();
            progress={completed:i+1,frames,encoder:result.encoder};
            report('渲染 '+(i+1)+' / '+frames+' 帧 · '+((performance.now()-start)/1000).toFixed(1)+' s',(i+1)/frames);
          }
        }
        await flush();
        if(cancelled)throw Error('已取消');
        report('完成编码…',1);
        const done=await desktop.finishCompositeExport({id:job});
        job='';
        lastExport={width,height,frames,drawing:Math.round(drawing),writing:Math.round(writing),
          checking:Math.round(checking),continuity:check.summary(),videoDetail:state.videoDetail,
          samples:state.quality==='cinema'?frames*state.filmSamples:frames,encoder:result.encoder||'libx264',total:Math.round(performance.now()-start)};
        if(!ticket&&inspector.tab()==='export')inspector.render();
        report((ticket?'已完成渲染':'已保存')+' · '+(lastExport.total/1000).toFixed(1)+' s · '+lastExport.encoder+(ticket?'':' · '+done.path));
        return {ok:true,timing:lastExport};
      } finally {
        if (cancelling) { await cancelling; cancelling=null; }
        if(job) {
          const id=job;job='';
          await desktop.cancelCompositeExport({id}).catch(()=>{});
        }
      }
    });
  }
  function exportGlb(selected,ids,origin) {
    return exclusive(async engine=>{
      const began=performance.now();
      const {name,bytes,count,reuse,selection}=await engine.glb(state,selected?state.selected:ids,origin);
      const size=(bytes.byteLength/1048576).toFixed(1)+' MiB';
      const sizeNote=count+' 件 · '+size+' · 合并 '+(reuse.shared+(reuse.sharedImages||0))+' 路重复数据';
      if(desktop?.saveModelGlb) {
        if(bytes.byteLength>128*1048576)throw Error('整合后 GLB 仍有 '+size+'，超过 128 MiB。请点「选择多件」分批导出。');
        const result=await desktop.saveModelGlb({name,bytes:new Uint8Array(bytes),ticket});
        report(result.cancelled?'已取消保存':ticket?'已生成 '+sizeNote:'已保存 '+sizeNote+' · '+result.path);
        return {ok:!result.cancelled,cancelled:!!result.cancelled,
          timing:{total:Math.round(performance.now()-began),bytes:bytes.byteLength,...selection,...reuse}};
      } else {
        download(URL.createObjectURL(new Blob([bytes],{type:'model/gltf-binary'})),name+'.glb');
        report('已导出 '+sizeNote);
        return {ok:true};
      }
    });
  }
  async function transfer() {
    if(!current()?.visible||busy)return;
    return transferSelection(state.selected);
  }
  async function transferSelection(ids,origin){
    let ok=false;
    await exclusive(async engine=>{
      report('正在生成粒子采样网格…');
      const {bytes,name}=await engine.glb(state,ids,origin);
      ok=await actions.transfer(new File([bytes],name+'.glb',{type:'model/gltf-binary'}));
      report(ok?'已传到粒子场景':'已取消转换');
    });
    if(ok)actions.showScene();
    return error?null:{ok};
  }
  function shortcut(event) {
    if (busy || event.altKey || event.isComposing)return;
    const key=event.key.toLowerCase();
    if((event.ctrlKey||event.metaKey)&&key==='f'){event.preventDefault();inspector.findPart();return;}
    if((event.ctrlKey||event.metaKey)&&key==='d'){event.preventDefault();duplicate();return;}
    if(event.ctrlKey||event.metaKey)return;
    if(key==='escape'&&poses.enabled()){
      if(!viewport?.cancelGrab()){poses.stop();inspector.render();syncToolbar();}
    }else if(key==='escape'&&viewport?.response.pinning()){
      releasePin();report('已恢复鼠标悬停');
    }else if(key==='['||key===']'||key==='\\'){
      if(!event.repeat)setReviewRange(key==='['?'first':key===']'?'last':null);
    }else if(key==='i'&&!event.repeat)showExhibit();
    else if(key==='f'||event.code==='NumpadDecimal')event.shiftKey?fitAll():focus();
    else if(['Numpad1','Numpad3','Numpad7'].includes(event.code))alignView({Numpad1:2,Numpad3:0,Numpad7:1}[event.code],1);
    else if(key==='b'&&!event.repeat)drawButton.click();
    else if(key==='/')soloBtn.click();
    else if(key==='g'||key==='w')transform('translate');
    else if(key==='r'||key==='e')transform('rotate');
    else if(key==='s')transform('scale');
    else if(key==='delete'&&event.target===canvas)remove();
    else if(key==='escape'&&state.view==='orbit')view('shot');
    else return;
    event.preventDefault();
  }

  return {
    root,canvas,newScene,transport,shortcut,focusExport,exportVideo,exportPng,exportGlb,supportsVideo,
    readScene,applyPlan,inspect,importAsset,importMotion,importDesign,importBlend,present:showExhibit,pickAsset:()=>input.click(),automationExport,openDirector,
    focusAnimation(){
      if(!active||busy)return false;
      const animated=o=>o.visible&&(library.get(o.asset)?.mmd||library.get(o.asset)?.rig);
      const actor=state.objects.find(o=>o===current()&&animated(o))||state.objects.find(animated);
      if(!actor)return false;
      if(actor!==current())select(actor.id);
      inspector.switchTo('motion');
      canvas.focus({preventScroll:true});
      return true;
    },
    async inspectPlanFile(file){
      // Shot plans are objects. Light brackets are arrays and only open a
      // non-destructive comparison, never a replacement scene.
      if((await file.slice(0,4096).text()).trimStart().startsWith('[')){
        await showStudy(file);return {ok:true,mode:'light-study'};
      }
      openDirector();return {ok:await director.importRecipe(file),mode:'shot-plan'};
    },
    progress:id=>ticket===id?progress:null,
    cancelJob:async id=>{if(id===ticket)await cancel();},
    commands:()=>[
      {id:'draft',group:'建模',label:'在工作面上绘制',alias:'draw extrude sweep z Sketch',run:()=>sketch()},
      {id:'take-parts',group:'建模',label:'从工程取件',alias:'merge append import PMS',run:()=>partsFile.click()},
      {id:'save-parts',group:'建模',label:'导出选件为独立工程',run:()=>partsDialog()},
      {id:'fit-all',group:'建模',label:'定位所有部件',run:fitAll},
      {id:'model-land',group:'建模',label:'添加地形与覆盖层',alias:'terrain ground landscape snow',run:()=>add('terrain')},
      {id:'model-form',group:'建模',label:'绘制轮廓、阵列与组件',alias:'svg sweep lathe extrude',run:()=>inspector.switchTo('form')},
      {id:'model-dynamics',group:'建模',label:'布料、弹性体与水面物理',alias:'xpbd nedo',run:()=>inspector.switchTo('physics')},
      {id:'model-svg',group:'建模',label:'导入 SVG 轮廓',run:()=>svgInput.click()},
      {id:'model-find-part',group:'建模',label:'搜索部件',alias:'search filter',run:inspector.findPart},
      {id:'model-kit',group:'建模',label:'导入组件包',run:()=>kitInput.click()},
      {id:'scene-auto',group:'建模',label:'按选中部件自动取景',enabled:()=>!!current()?.visible&&!busy,run:()=>composeCamera('frame')},
      {id:'scene-light-table',group:'建模 / 环境',label:'同帧试光 · 导入与对比',alias:'批量试光 试光表 布光 looks lighting bracket',run:compareLights},
      {id:'scene-nodes',group:'建模',label:'镜头节点 · 参数关系图',run:openFlow},
      {id:'scene-plan',group:'建模',label:'编辑镜头配方 JSON',run:openDirector},
      {id:'model-cache',group:'建模 / 运动',label:'内存试播 · 成片预览',alias:'preview bake 缓存 补算',run:cacheAction},
      {id:'scene-proof',group:'建模',label:'六帧检查',run:()=>checkShot()},
      {id:'scene-import',group:'建模',label:blender?'导入 GLB、PMX 或 Blender 场景和角色':'导入 GLB 或 PMX',run:()=>input.click()},
      {id:'scene-import-motion',group:'建模 / 运动',label:'导入角色动作 · PMX / VMD / WAV',alias:'MMD 跳舞 骨骼 动画',run:()=>motionInput.click()},
      {id:'model-shot',group:'建模',label:'成片镜头',run:()=>view('shot')},
      {id:'model-orbit',group:'建模',label:'自由视图',run:returnToEditor},
      {id:'model-particles',group:'建模',label:'复制为粒子',enabled:()=>!!current()?.visible&&!busy,run:transfer},
      {id:'model-glb',group:'建模',label:'导出 GLB 模型',run:focusExport},
      {id:'model-glb-group',group:'建模',label:'选择多件 · 导出 GLB 或复制为粒子',enabled:()=>!busy&&state.objects.some(o=>o.visible),run:()=>partsDialog(null,true)},
      ...state.objects.map(o=>({id:'model-object-'+o.id,label:o.name,group:'建模 / 部件',run:()=>select(o.id)})),
      ...inspector.commands()
    ],
    active:()=>active, busy:()=>busy||experience.recording(), getDocument,setDocument,prepareView,effectContext,
    async activate() {
      active=true;stageRect=null;root.hidden=false;
      renderUi();
      if(!dataReady)report(state.objects.length?'在画面中点选部件，双击定位。':'新场景 · B 绘制，也可从其他工程取件。');
      cancelAnimationFrame(raf);
      raf=requestAnimationFrame(tick);
      try {await ensure();draw();} catch(e){failure(e);}
    },
    deactivate() {
      if(!active)return;
      draft.close();experience.clear();viewport?.response.reset();pause();end();active=false;root.hidden=true;
      cancelAnimationFrame(raf);
    },
    canUndo:()=>!busy&&history.length>0,canRedo:()=>!busy&&future.length>0,
    undo:()=>undo(false),redo:()=>undo(true),
    getStats:()=>({active,range,playbackPolicy,settle,firstResolveMs,waitingForMotion,frameCache:cached?.stats(),score:score.stats(),performance:budget.stats(),recording:experience.recording(),presenting:experience.isPresenting(),lastExport,ready:dataReady,busy,playing,direction,frameMs,preview,error,...viewport?.stats()}),
    dispose(){clearRefinement();clearCache();window.removeEventListener('pagehide',clearCache);score.release();document.removeEventListener('visibilitychange',visibility);clearTimeout(zoomTimer);clearTimeout(scrubTimer);draft.dispose();experience.dispose();active=false;resize.disconnect();cancelAnimationFrame(raf);viewport?.dispose();director.dispose();flowMap.dispose();monitor.dispose();library.forEach(releaseActor);library.clear();root.remove();}
  };
}
