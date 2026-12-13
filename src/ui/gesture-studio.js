import './gesture-studio.css';
import { WATER_CUES, waterSample } from '../core/water-gesture.js';
import {
  GESTURE_LOOKS, chooseLook, makeGestureScene, fitCues, inferOrbit, retimeGesture, rigRange,
  evaluatedGesture, plateToScreen, pinCue, createRecipe, applyRecipe, activeRepairs
} from '../core/gesture-authoring.js';
import { inspectPlate, analyzeGesture } from '../core/gesture-scanner.js';
import { reprojectGesture } from '../core/gesture-plane.js';
import { createGestureOverlay } from './gesture-overlay.js';

const el=(tag,cls='',label)=>{
  const element=document.createElement(tag);if(cls)element.className=cls;
  if(label!==undefined)element.textContent=label;return element;
};
function button(label,onClick,id='',className=''){
  const b=el('button',className,label);b.type='button';
  if(id)b.dataset.gs=id;
  b.addEventListener('click',onClick);return b;
}
function select(label,entries,value,onChange){
  const input=el('select');input.setAttribute('aria-label',label);
  for(const [v,name] of Object.entries(entries))input.add(new Option(name,v));
  input.value=value;input.addEventListener('change',()=>onChange(input.value));return input;
}
const row=(...children)=>{const r=el('div','gs-row');r.append(...children);return r;};
const note=text=>el('p','gs-hint',text);
const title=text=>el('h4','gs-caption',text);
const actionNames={follow:'跟随笔尖',sequence:'完整动作',palm:'掌心涟漪',tide:'流动海浪'};
const toolNames={tip:'点选笔尖',palm:'点选掌心',bounds:'框定画布',orbit:'框定绕圈',path:'手绘一笔',cover:'补上遮挡',reveal:'擦除遮挡',anchors:'选两个锚点'};
const hints={
  tip:'点击笔尖。← → 换帧，Shift + 方向键微调 1 像素。自动跟踪后只修附近的帧。',
  palm:'点掌心以控制涟漪中心。← → 换帧，Shift + 方向键微调 1 像素。',
  bounds:'在预览上拖出可画区域。水流和浪形会一起适配，边缘渐隐。',
  orbit:'在预览上拖出一个椭圆，作为完整动作的环流范围。',
  path:'拖出一笔，按长度铺满工作段。设入点 / 出点可局部重画；未设时替换整条轨迹。',
  cover:'在漏出水流的手部涂白。按 Esc 返回合成。',
  anchors:'按住画布的一个固定特征，拖到另一个固定特征处松手。避开手指和 HUD。',
  reveal:'在多遮住的地方涂黑，恢复水流。按 Esc 返回合成。'
};
const tabs={track:'定位',timing:'动作',look:'水光',deliver:'交付'};
const stamp=t=>Math.max(0,t).toFixed(2)+'s';

export function createGestureStudio(host){
  const {root,stage,commit,pause,dirty,seek,inspector}=host;
  const $=s=>root.querySelector(s);
  const tools=$('.lc-preview-tools'),transport=$('.lc-timeline');
  let tab='track',method='hand',activeId='',cue=4,retime='elastic',loop=false,analysis=null,noticeTimer=0;
  let hasPlayer=false;
  window.electronAPI?.compositeBundleFeatures?.().then(features=>{
    hasPlayer=!!features.player;host.includePlayer=hasPlayer;
  }).catch(()=>{});
  const range=()=>rigRange(host.state.duration,host.state.fps,host.state.workRange);
  const water=()=>host.state.graph.nodes.find(n=>n.type==='waterbrush'&&n.id===host.selected);
  const box=el('div','gs-toast');box.hidden=true;box.setAttribute('role','status');stage.append(box);
  function notice(text,error=false){
    clearTimeout(noticeTimer);
    box.textContent=text;box.classList.toggle('is-error',error);box.hidden=false;
    noticeTimer=setTimeout(()=>box.hidden=true,error?6400:3600);
  }
  const guard=fn=>async(...args)=>{if(host.busy)return;try{await fn(...args)}catch(e){notice(e.message,true)}};
  const read=()=>({node:water(),state:host.state,busy:host.busy,range:range()});
  const overlay=createGestureOverlay({stage,read,commit,notice,pause,dirty});
  const quick=button('手势合成',()=>{const node=host.state.graph.nodes.find(n=>n.type==='waterbrush');
    if(node&&host.selected!==node.id){host.select(node.id);host.enlarge(true);}else openWizard();},'new','gs-quick');
  $('.lc-toolbar [data-action="plate"]').after(quick);

  const check=select('合成检查方式',{'':'正常预览',split:'原片对比',mask:'遮挡检查',white:'白底检查',black:'黑底检查',alpha:'Alpha 检查'},'',v=>{
    if(v&&$('.lc-preview-mode').value!=='output')$('.lc-preview-mode').value='output';
    overlay.setScope(v);updateState();
    if(v==='split')notice('左边是原片，右边是合成。拖动画面分隔线。');
    else if(v)notice('仅用于检查，导出不会带上辅助背景。');
  });
  check.className='gs-proof';check.hidden=true;
  tools.querySelector('.lc-preview-mode').after(check);
  function resetProof(){check.value='';overlay.setScope('');}
  $('.lc-preview-mode').addEventListener('change',resetProof);
  const band=el('div','gs-band');band.hidden=true;
  const workText=el('output','gs-range');
  function boundary(which){
    if(host.busy)return;
    const s=host.state,r=range(),f=Math.round(s.time*s.fps);pause();
    host.changeSettings(()=>{
      if(which===0)s.workRange=[s.time,(f>r.last?Math.round(s.duration*s.fps)-1:r.last)/s.fps];
      else s.workRange=[(f<r.first?0:r.first)/s.fps,s.time];
    });
  }
  const inPoint=button('设入点',()=>boundary(0),'in'),outPoint=button('设出点',()=>boundary(1),'out');
  inPoint.title='把当前帧设为开始 · I';outPoint.title='把当前帧设为结束 · O';
  const loopButton=button('循环工作段',()=>{loop=!loop;pause();if(loop)seek(range().first);updateTime()},'loop');
  band.append(el('span','gs-band-label','工作段'),inPoint,outPoint,workText,
    button('跳至入点',()=>seek(range().first),'go-in'),button('跳至出点',()=>seek(range().last),'go-out'),loopButton,
    button('重置全片',()=>host.changeSettings(()=>{delete host.state.workRange;loop=false}),'reset-range'));
  $('.lc-status').before(band);
  const ruler=el('div','gs-ruler'),scrub=$('.lc-time');
  scrub.before(ruler);ruler.append(scrub);
  const line=el('div','gs-span');ruler.append(line);
  const pins=el('div','gs-pins');ruler.append(pins);
  const busy=el('div','gs-progress');busy.hidden=true;
  const busyMsg=el('div'),progress=el('progress');
  const stop=button('取消分析',()=>analysis?.abort(),'abort');busy.append(busyMsg,progress,stop);stage.append(busy);

  function updatePins(){
    pins.replaceChildren();
    const {node,state}=read();
    if(!node)return;
    const p=node.params,g=p.gesture;
    const list=p.mode==='sequence'?[...new Set([0,1,2,4,6,10,12,14,18,...g.pins||[]])].map(i=>[g.cues[i],WATER_CUES[i][0],g.pins?.includes(i)]):[];
    const extra=[...(g.tipKeys||[]),...(g.palmKeys||[])].map(q=>[q[0],'手动标记']);
    const edits=[...new Set(g.patches?.map(q=>q.time))].map(t=>[t,'遮挡修补']);
    for(const [t,label,locked] of [...list,...extra.slice(0,120),...edits.slice(0,120)]){
      const time=t-p.offset;
      if(time<0||time>=state.duration)continue;
      const mark=button('',()=>seek(Math.round(time*state.fps)),'jump');
      mark.style.left=100*time/state.duration+'%';mark.title=label+' · '+stamp(time);mark.setAttribute('aria-label',mark.title);
      mark.className='gs-pin'+(label==='手动标记'?' is-key':label==='遮挡修补'?' is-repair':locked?' is-locked':'');pins.append(mark);
    }
  }
  function updateTime(){
    if(!water())return;
    const {state,node,range:r}=read(),frames=Math.round(state.duration*state.fps);
    workText.textContent=stamp(r.start)+' – '+stamp(r.end)+'  ·  '+r.frames+' 帧';
    line.style.left=100*r.first/frames+'%';line.style.width=100*r.frames/frames+'%';
    line.hidden=!state.workRange;
    loopButton.setAttribute('aria-pressed',String(loop));
    const t=state.time+node.params.offset;
    inspector.querySelectorAll('.gs-cue').forEach(chip=>{
      const j=+chip.dataset.cue;
      chip.classList.toggle('is-here',t>=node.params.gesture.cues[j]&&t<(node.params.gesture.cues[j+1]??Infinity));
    });
    const current=inspector.querySelector('.gs-now');
    if(current)current.textContent='当前 '+stamp(state.time)+' · 第 '+(1+Math.round(state.time*state.fps))+' 帧';
    overlay.paint();
  }
  function updateState(){
    for(const b of inspector.querySelectorAll('[data-tool]'))b.setAttribute('aria-pressed',String(overlay.tool===b.dataset.tool));
    const b=inspector.querySelector('[data-gs="show"]');
    if(b)b.setAttribute('aria-pressed',String(overlay.show));
    const hint=inspector.querySelector('.gs-tip-hint');
    if(hint)hint.textContent=hints[overlay.tool]||'选择工具后直接点画面。换帧补点，软件会自动插值。';
    overlay.update();
  }
  function editTool(name){
    if(host.busy)return;
    const next=overlay.tool===name?'':name;
    pause();resetProof();
    if(next) $('.lc-preview-mode').value='output';
    if(next==='cover'||next==='reveal'){check.value='mask';overlay.setScope('mask');}
    overlay.setTool(next);
    updateState();dirty();
  }
  function switchTab(v){
    if(host.busy)return;
    tab=v;overlay.setTool('');overlay.setShow(false);
    if(v==='deliver')resetProof();
    host.redraw();inspector.parentElement.scrollTop=0;
  }

  const dialog=el('dialog','gs-setup');
  dialog.innerHTML='<form method="dialog"><button class="gs-close" title="关闭" value="cancel" aria-label="取消新建">×</button></form>'+
    '<div class="gs-eyebrow">实景合成　/　手势笔刷</div><h2>从底片开始</h2>'+
    '<p>拖入底片或选择文件，自动连接水流与输出。新工程只保存合成，不附带三维场景。</p>'+
    '<div class="gs-pick"></div><div class="gs-modes"></div><div class="gs-replace"></div>'+
    '<div class="gs-start"></div>';
  root.append(dialog);
  let draft=null,ticket=0;
  const choose=el('input');choose.type='file';choose.accept='.mp4,.mov,.m4v,.webm,.png,.jpg,.jpeg,.webp';choose.hidden=true;dialog.append(choose);
  const pick=dialog.querySelector('.gs-pick'),assetLabel=el('strong'),summary=el('small');
  pick.append(assetLabel,summary,button('选择实景文件',()=>choose.click(),'choose'));
  const choices=dialog.querySelector('.gs-modes');
  const modes=[
    ['follow','跟随笔尖','识别手部、跟一个标记，或画一条轨迹'],
    ['sequence','完整动作','试点、绕圈、描浪、收放和空镜，可改时间'],
    ['palm','掌心涟漪','以掌心为中心，推开与收束'],
    ['tide','流动海浪','在框定区域内持续流动，适合空镜']
  ];
  let mode='follow';
  function chooseMode(id){
    mode=id;
    choices.querySelectorAll('button').forEach(q=>q.setAttribute('aria-pressed',String(id===q.dataset.mode)));
  }
  for(const [id,label,text] of modes){
    const option=button('',()=>chooseMode(id));option.dataset.mode=id;
    option.append(el('strong','',label),el('small','',text));choices.append(option);
  }
  const replace=dialog.querySelector('.gs-replace');
  const inherit=el('input');inherit.type='checkbox';inherit.dataset.gs='inherit';
  const reuse=el('label','gs-ripple gs-reuse');
  reuse.append(inherit,'沿用本工程的水光与动作节奏，不带入旧轨迹和遮罩');
  replace.before(reuse);
  let previousLook=null;
  const ok=button('创建合成',guard(()=>{
    if(!draft)return;
    const doc=makeGestureScene(draft.asset,draft.info,{mode,recipe:inherit.checked?previousLook:null});
    if(draft.info.audio===false)doc.keepAudio=false;
    dialog.close();host.openNew(doc);
    notice(mode==='follow'?'底片已就绪。跟踪一只手、选一个标记，或在画面上手绘。':'已建立水流合成。在定位面板调整画布和轨迹。');
  }),'create','gs-primary');
  dialog.querySelector('.gs-start').append(button('取消',()=>dialog.close()),ok);
  async function prepare(file,current){
    const seq=++ticket;draft=null;ok.disabled=true;
    if(!file&&!current){assetLabel.textContent='拖入一条实景底片';summary.textContent='MP4 · MOV · WebM · 图像';return;}
    assetLabel.textContent=file?.name||current.name;
    summary.textContent='读取素材信息…';
    try{
      const asset=current||await host.descriptor(file);
      if(!/^(mp4|m4v|mov|webm|png|jpg|jpeg|webp)$/i.test(asset.extension))throw Error('请选择本地视频或图片。');
      const info=await inspectPlate(asset,file);
      if(seq!==ticket)return;
      const s=makeGestureScene(asset,info,{mode});
      summary.textContent=s.width+' × '+s.height+'  ·  '+Number(s.fps.toFixed(3))+' fps'+(info.estimated?'（预估）':'')+'  ·  '+s.duration.toFixed(2)+' 秒'+(info.duration>120?'  ·  仅取前 120 秒':'');
      draft={asset,info};ok.disabled=false;
    }catch(e){if(seq===ticket)summary.textContent=e.message}
  }
  choose.addEventListener('change',()=>{const f=choose.files[0];choose.value='';if(f)void prepare(f)});
  function dropPlate(event){
    if(!dialog.open||!event.dataTransfer?.types.includes('Files'))return;
    event.preventDefault();event.stopPropagation();
    if(event.type==='drop'){
      pick.classList.remove('is-over');
      const files=event.dataTransfer.files;
      if(files.length===1)void prepare(files[0]);
      else {summary.textContent='每次只拖入一条底片。';ok.disabled=true;draft=null;ticket++;}
    }else if(event.type==='dragleave')pick.classList.remove('is-over');
    else {event.dataTransfer.dropEffect='copy';pick.classList.add('is-over');}
  }
  const dragEvents=['dragenter','dragover','dragleave','drop'];
  for(const name of dragEvents)window.addEventListener(name,dropPlate,true);
  dialog.addEventListener('close',()=>{draft=previousLook=null;ticket++;pick.classList.remove('is-over')});
  function openWizard(){
    if(host.busy)return;
    pause();chooseMode('follow');
    const s=host.state,plate=s.graph.nodes.find(n=>n.id==='plate'),asset=s.assets.find(a=>a.id===plate?.params.asset);
    previousLook=water()?createRecipe(water().params):null;
    inherit.checked=false;reuse.hidden=!previousLook;
    replace.textContent=s.assets.length||s.graph.nodes.some(n=>n.type==='waterbrush')?'创建后将替换当前合成图。请先保存需要保留的修改；原文件不会自动覆盖。':'';
    ok.textContent=replace.textContent?'替换并创建':'创建合成';
    dialog.showModal();void prepare(null,asset);
  }
  async function run(label,action){
    if(host.busy||analysis)return;
    analysis=new AbortController();
    busyMsg.textContent=label;progress.removeAttribute('value');
    const onProgress=(n,total,pass)=>{progress.max=total;progress.value=n;busyMsg.textContent=(pass||label)+'　'+n+' / '+total};
    try{
      const pending=host.withPlate((data)=>action({...data,onProgress,signal:analysis.signal}));
      busy.hidden=false;stop.disabled=false;
      return await pending;
    }finally{
      busy.hidden=true;analysis=null;
    }
  }
  async function scan(kind){
    const {node,state,range:r}=read(),p=node.params,g=p.gesture;
    const marker=kind==='marker',board=kind==='board';
    const segment={...r};
    let point;
    if(board){
      if(!g.anchors){if(overlay.tool!=='anchors')editTool('anchors');notice(hints.anchors);return;}
      const [t,x,y,u,v]=g.anchors;
      point=[[x,y],[u,v]];
      segment.first=Math.round((t-p.offset)*state.fps);
      if(segment.first<r.first||segment.first>r.last)throw Error('请在工作段内重新选两个锚点。');
      segment.start=segment.first/state.fps;
      segment.frames=r.last-segment.first+1;
      if(g.plane.length>1&&!confirm('这会替换整条画布跟踪，保留实拍中已记录的手部位置，可撤销。是否继续？'))return;
    }else if(marker){
      const keys=g.tipKeys?.filter(k=>k[0]-p.offset>=r.start-.49/state.fps&&k[0]-p.offset<=r.end+.49/state.fps);
      const first=keys?.[0];
      if(!first){if(overlay.tool!=='tip')editTool('tip');notice('先在工作段内点一下标记中心，再点「跟踪标记」。');return;}
      point=plateToScreen(first.slice(1),waterSample(g,'plane',first[0]));
      segment.first=Math.round((first[0]-p.offset)*state.fps);segment.start=segment.first/state.fps;
      segment.frames=r.last-segment.first+1;
    }
    if(segment.frames<4)throw Error('跟踪至少需要 4 帧，请延长工作段。');
    const merge=!!state.workRange&&!g.practice;
    if(!board&&!g.practice&&(!g.tipManual||g.tipKeys?.length>1)&&!window.confirm('重新跟踪将替换'+(merge?'所选时间段内的':'全部')+'笔尖轨迹'+(marker?'':'和手部采样')+'，可撤销。是否继续？'))return;
    overlay.setTool('');resetProof();
    const result=await run(board?'跟踪画布':marker?'跟踪标记':'本机识别手部',async({asset,media,plate,signal,onProgress})=>{
      if(plate.params.offset||plate.params.speed!==1||plate.params.loop!=='hold')throw Error('跟踪需使用原速、零偏移且非循环的底片。');
      return analyzeGesture({asset,video:media?.video,gesture:g,range:segment,mode:kind,point,width:state.width,height:state.height,
        fit:plate.params.fit,fps:state.fps,offset:p.offset,merge,onProgress,signal});
    });
    if(!result||node!==water())return;
    if(board){
      commit({gesture:result.gesture});overlay.setShow(true);updateState();seek(segment.first);
      notice('画布跟踪完成 · '+result.detected+' / '+result.total+' 次采样，区间外保持首尾姿态。');return;
    }
    const scanSummary=result.method+' · '+result.detected+' / '+result.total+' 次采样'+(result.gaps.length?' · 待补 '+result.gaps.length+' 段':' · 无长缺口');
    const params={gesture:result.gesture};
    if(p.mode==='sequence'){
      try{params.gesture.orbit=inferOrbit(result.gesture);}catch{/* Keep the artist's bounds if the motion is not a loop. */}
    }
    commit(params);
    overlay.setShow(true);updateState();
    seek(Math.max(segment.first,Math.round(result.gesture.tipStart/result.gesture.fps*state.fps-p.offset*state.fps)));
    notice(scanSummary);
  }
  function toolButton(id){
    const b=button(toolNames[id],()=>editTool(id),id);
    b.dataset.tool=id;return b;
  }
  function repairControls(n){
    const p=n.params,g=p.gesture,options=overlay.repair;
    const group=el('details','gs-fold gs-patch');
    group.open=['cover','reveal'].includes(overlay.tool);
    group.append(el('summary','','修补遮挡'+(g.patches?.length?' · '+g.patches.length+' 笔':'')));
    const radius=el('input');radius.type='range';radius.min=2;radius.max=110;radius.value=options.radius;
    const size=el('output','',options.radius+' px');
    radius.setAttribute('aria-label','修补半径');
    radius.addEventListener('input',()=>{options.radius=+radius.value;size.textContent=radius.value+' px';overlay.paint()});
    const width=el('label','gs-field has-range');width.append('笔刷半径',radius,size);
    const interval=select('修补范围',{0:'仅当前帧',1:'前后 1 帧',2:'前后 2 帧',4:'前后 4 帧',8:'前后 8 帧'},options.frames,
      v=>{options.frames=Math.min(+v,Math.floor(2*host.state.fps))});
    const follow=el('input');follow.type='checkbox';follow.checked=options.follow;
    follow.addEventListener('change',()=>options.follow=follow.checked);
    const label=el('label','gs-ripple');label.append(follow,'跟随掌心');
    const remove=button('清除本帧修补',guard(()=>{
      const t=host.state.time+p.offset;
      const active=new Set(activeRepairs(g,t));
      if(!active.size)throw Error('本帧没有修补笔触。');
      commit({gesture:{...g,patches:g.patches.filter(s=>!active.has(s))}});
    }),'remove-repair');
    group.append(row(toolButton('cover'),toolButton('reveal')),width,row(interval,label),
      note('白色挡住水流，黑色恢复水流。先选范围再画，Esc 查看合成。撤销可逐笔回退。'));
    if(g.patches?.length)group.append(row(button('下一修补',()=>{
      const times=g.patches.map(s=>s.time).sort((a,b)=>a-b);
      const next=times.find(t=>t>host.state.time+p.offset+.49/host.state.fps)??times[0];
      seek(Math.round((next-p.offset)*host.state.fps));
    },'next-repair'),remove));
    group.addEventListener('toggle',()=>{
      if(group.isConnected&&!group.open&&['cover','reveal'].includes(overlay.tool))editTool(overlay.tool);
    });
    return group;
  }
  function tracking(n,container){
    const p=n.params,g=p.gesture;
    const detect=select('识别方式',{'hand':'自动 · 关节或亮底轮廓',joints:'仅手部关节',right:'亮底手套 · 从右边入画',left:'亮底手套 · 从左边入画'},method,v=>method=v);
    detect.className='gs-method';
    container.append(title('获取轨迹'),detect,row(button('识别手部',guard(()=>scan(method)),'hand','gs-primary'),button('跟踪标记',guard(()=>scan('marker')),'marker')));
    container.append(note('手部识别读取工作段的食指和掌心。跟踪光标或贴纸时，先点选首帧的标记中心。'));
    const current=evaluatedGesture(g);
    const samples=g.tipManual?(g.tipKeys?.length||0):g.tip.length;
    const info=el('div','gs-track-summary',g.practice?'使用示范动作，识别手部后替换':'笔尖 '+samples+' 点　·　手部 '+((g.hands?.length||0)+(g.outlines?.length||0))+' 帧');
    if(current.gaps?.length){
      let gapIndex=-1;
      const gap=button('查缺口 '+current.gaps.length,()=>{
        gapIndex=(gapIndex+1)%current.gaps.length;
        const pair=current.gaps[gapIndex];seek(Math.round(((pair[0]+pair[1])/2-p.offset)*host.state.fps));
        if(overlay.tool!=='tip')editTool('tip');
        notice('缺口 '+stamp(pair[0]-p.offset)+' 至 '+stamp(pair[1]-p.offset)+'，请点选正确位置。');
      },'gap');
      info.append(gap);
    }
    const show=button('显示轨迹',()=>{overlay.setShow(!overlay.show);updateState()},'show');
    container.append(info,title('画面编辑'),row(toolButton('tip'),toolButton('palm'),toolButton('path')),row(toolButton('bounds'),toolButton('orbit'),show),
      el('p','gs-hint gs-tip-hint'));
    const keys=[...(g.tipKeys||[]).map(k=>({t:k[0],part:'tip'})),...(g.palmKeys||[]).map(k=>({t:k[0],part:'palm'}))].sort((a,b)=>a.t-b.t);
    if(keys.length&&(!g.tipManual||!g.palmManual)){
      const radius=el('label','gs-field');
      const range=select('手动补点影响时长',{'.12':'前后 0.12 秒','.25':'前后 0.25 秒','.42':'前后 0.42 秒',1:'前后 1 秒',2:'前后 2 秒'},
        String(g.correctionSpan||.42).replace(/^0\./,'.'),v=>commit({gesture:{...g,correctionSpan:+v}}));
      radius.append('自动轨迹补点',range);container.append(radius);
    }
    if(keys.length)container.append(row(
      button('上一标记',()=>{const t=host.state.time+p.offset;const a=keys.findLast(k=>k.t<t-.01)||keys.at(-1);seek(Math.round((a.t-p.offset)*host.state.fps))},'prev-key'),
      button('下一标记',()=>{const t=host.state.time+p.offset;const a=keys.find(k=>k.t>t+.01)||keys[0];seek(Math.round((a.t-p.offset)*host.state.fps))},'next-key'),
      button('删除当前',guard(()=>{
        const source=water().params.gesture,t=host.state.time+p.offset;
        const current=keys.filter(k=>Math.abs(k.t-t)<=.49/host.state.fps);
        const part=(current.length===1?current[0].part:overlay.tool==='palm'?'palm':'tip')+'Keys';
        const keep=(source[part]||[]).filter(k=>Math.abs(k[0]-t)>.49/host.state.fps);
        if(keep.length===(source[part]?.length||0))throw Error('当前帧没有这类手动标记。');
        commit({gesture:{...source,[part]:keep}});
      }),'remove-key')
    ));
    const board=el('details','gs-fold gs-patch');
    board.open=overlay.tool==='anchors';
    board.append(el('summary','','移动镜头 · 画布跟踪'+(g.plane.length>1?' · '+g.plane.length+' 帧':'')),
      note('在起始帧从画布一个固定细节拖到另一个，再跟踪到出点。支持小幅平移、旋转与缩放。'),
      row(toolButton('anchors'),button('跟踪画布',guard(()=>scan('board')),'board')));
    if(g.anchors||g.plane.length>1){
      const actions=[];
      if(g.anchors)actions.push(button('返回锚点帧',()=>seek(Math.round((g.anchors[0]-p.offset)*host.state.fps)),'anchor-frame'));
      actions.push(button('重置为固定镜头',guard(()=>{
        if(g.plane.length>1&&!confirm('清除当前画布跟踪？保留实拍中的笔尖与手部位置，可撤销。'))return;
        commit({gesture:reprojectGesture({...g,anchors:undefined},[[1,0,0,0]])});
      }),'reset-board'));
      board.append(row(...actions));
    }
    container.append(board);
    const clip=host.state.graph.edges.find(e=>e.to===n.id&&e.port==='mask');
    const source=host.state.graph.nodes.find(a=>a.id===clip?.from);
    container.append(title('手部遮挡'),note(source?'当前：'+source.name+'。显式遮罩优先于自动估计。':g.outlines?.length?'当前使用亮底轮廓估计，边缘不准时请取空镜或导入遮罩。':g.hands?.length?'已记录关节，可用“遮挡检查”查看估算结果。':'固定机位可停在无人帧取空镜；也可导入黑白遮罩视频。'));
    const change=async clean=>{
      if(clip&&!confirm('替换当前遮挡连接？原节点会保留，可撤销。'))return;
      if(clean){
        const result=await run('提取空镜',async({canvas})=>{
          const sample=el('canvas');sample.width=80;sample.height=48;
          const ctx=sample.getContext('2d');ctx.drawImage(canvas,0,0,80,48);
          const {median}=chooseLook(ctx.getImageData(18,9,44,30).data);
          return {method:median>=150?'glove':'difference',
            asset:{name:'空镜 · '+stamp(host.state.time),id:crypto.randomUUID(),extension:'png',dataUrl:canvas.toDataURL('image/png')}};
        });
        if(result)host.mask(n,result.asset,true,result.method);
      }else host.pickMask(n);
    };
    container.append(row(button('取当前空镜',guard(()=>change(true)),'clean'),button('导入遮罩',guard(()=>change(false)),'mask')));
    if(source?.type==='cleanplate'){
      for(const k of ['method','threshold','softness','expand'])container.append(host.field(source,k));
    }
    container.append(repairControls(n));
    if(!clip)container.append(host.field(n,'autoHand'));
    else if(source?.type!=='cleanplate')container.append(host.field(n,'channel'));
    if(clip)container.append(button('断开遮挡连接',guard(()=>host.mask(n,null,false)),'unmask'));
    const data=el('details','gs-fold');data.append(el('summary','','高级 · 轨迹文件'));host.importer(n,data);container.append(data);
  }
  function timing(n,container){
    const p=n.params,g=p.gesture,seq=p.mode==='sequence';
    container.append(title('时间映射'),host.field(n,'offset'));
    if(!seq){
      container.append(note(p.mode==='follow'?'跟随模式按实拍时间出笔，轨迹结束后按留痕时长消散。切到「完整动作」可编排试点、展掌和海浪。':'偏移用来调整水流相位。切到「完整动作」可单独调整每个动作的发生时间。'));
      return;
    }
    const tags=el('div','gs-cue-list');
    const current=el('span','gs-now');
    const rule=select('动作时间调整方式',{elastic:'弹性对齐 · 自动分配间隔',single:'只移动这一项',ripple:'同时移动后续动作'},retime,v=>retime=v);
    const change=guard((i,time)=>{
      if(!Number.isFinite(time)||time<0||time>host.state.duration+.0005)throw Error('动作时间超出片长。');
      const next=retime==='elastic'?pinCue(g,i,time+p.offset):retimeGesture(g,i,time+p.offset,{ripple:retime==='ripple',fps:host.state.fps});
      if(retime==='ripple' && next.cues.at(-1)-p.offset>host.state.duration+.05)throw Error('移动后尾帧超出片长，请先延长时间或取消联动。');
      cue=i;commit({gesture:next});notice('已将「'+WATER_CUES[i][0]+'」放在 '+stamp(time)+'。');
    });
    for(let i=0;i<g.cues.length;i++){
      const t=g.cues[i]-p.offset;
      const chip=button(WATER_CUES[i][0],()=>{cue=i;seek(Math.round(t*host.state.fps));tags.querySelectorAll('button').forEach(e=>e.classList.remove('is-selected'));chip.classList.add('is-selected')},'cue','gs-cue');
      chip.dataset.cue=i;chip.classList.toggle('is-selected',i===cue);
      chip.classList.toggle('is-locked',!!g.pins?.includes(i));
      const value=el('input');value.type='number';value.step='any';value.min=0;value.value=Number(t.toFixed(4));
      value.setAttribute('aria-label',WATER_CUES[i][0]+' 时间（秒）');
      value.addEventListener('change',async()=>{await change(i,value.valueAsNumber);value.value=Number(t.toFixed(4))});
      const pinned=g.pins?.includes(i);
      const mark=button(pinned?'解锁':'定帧',()=>pinned?commit({gesture:{...g,pins:g.pins.filter(k=>k!==i)}}):change(i,host.state.time),'cue-mark');
      mark.title=pinned?'解锁「'+WATER_CUES[i][0]+'」':'把「'+WATER_CUES[i][0]+'」设到当前帧';
      mark.setAttribute('aria-label',mark.title);mark.dataset.index=i;
      tags.append(chip,value,mark);
    }
    container.append(row(button('动作铺满工作段',guard(()=>{
      const r=range();
      const cues=fitCues(r.start+p.offset,r.end+p.offset+1/host.state.fps,g.cues);
      commit({gesture:{...g,cues,pins:[]}});
    }),'retime'),button('用轨迹拟合绕圈',guard(()=>commit({gesture:{...g,orbit:inferOrbit(g)}})),'fit-orbit')));
    container.append(note('点击动作名跳转。停到实拍动作那一帧，点该行「定帧」。弹性对齐只重排未锁定项，底片和声音不变。'),rule,current,tags);
    if(g.pins?.length)container.append(button('解除全部锁定',()=>commit({gesture:{...g,pins:[]}}),'unlock'));
  }
  function appearance(n,container){
    const grid=el('div','gs-looks');
    for(const [key,look] of Object.entries(GESTURE_LOOKS)){
      const b=button(look.label,()=>{commit(look.params);notice('已应用「'+look.label+'」，轨迹、遮挡和时间不变。')},'look-'+key);
      b.style.setProperty('--deep',look.params.deep);b.style.setProperty('--crest',look.params.crest);
      grid.append(b);
    }
    const auto=button('从画布采光',guard(async()=>{
      const match=await run('分析底片明度',async({canvas})=>{
        const s=document.createElement('canvas');s.width=256;s.height=144;
        const ctx=s.getContext('2d');ctx.drawImage(canvas,0,0,256,144);
        const g=n.params.gesture,[x,y,r,b]=g.bounds;
        const m=waterSample(g,'plane',host.state.time+n.params.offset);
        const corners=[[x,y],[r,y],[x,b],[r,b]].map(v=>plateToScreen(v,m));
        const lo=i=>Math.max(0,Math.floor(Math.min(...corners.map(p=>p[i]))/5));
        const hi=i=>Math.min(i?144:256,Math.ceil(Math.max(...corners.map(p=>p[i]))/5));
        if(hi(0)<=lo(0)||hi(1)<=lo(1))throw Error('画布区域在画面外。');
        return chooseLook(ctx.getImageData(lo(0),lo(1),hi(0)-lo(0),hi(1)-lo(1)).data);
      });
      if(match){const look=GESTURE_LOOKS[match.key];commit(look.params);notice('区域亮度 '+match.median+' / 255，已选「'+look.label+'」。');}
    }),'adapt','gs-primary');
    container.append(title('布光预设'),grid,auto,note('采样当前帧原片的画布区域，按亮度选预设。使用上方原片对比或白底检查观察边缘。'));
    const groups=[
      ['主笔与水色',['opacity','trail','width','deep','crest']],
      ['空间与反光',['depth','front','wrap','caustics','bloom','glint']],
      ['水流与浪花',['curl','mist','ripple','swell','speed','seed']],
      ['手套特写 · 完整动作',['detail','defocus']]
    ];
    const file=el('input');file.type='file';file.accept='.json';file.hidden=true;
    const rhythm=el('input');rhythm.type='checkbox';
    const include=el('label','gs-ripple');include.append(rhythm,'同时导入动作节奏（保留起止时间）');
    file.addEventListener('change',guard(async()=>{
      const f=file.files[0];file.value='';if(!f)return;
      if(f.size>32768)throw Error('请选择小于 32 KB 的水光配方，而不是完整轨迹。');
      const params=applyRecipe(n.params,await f.text(),{timing:rhythm.checked});
      if(water()!==n||host.busy)return;
      commit(params);notice(rhythm.checked?'已应用水光与节奏。':'已应用水光，动作时间不变。');
    }));
    const save=button('导出配方',guard(()=>{
      const a=el('a');a.download='手势水光配方.json';
      a.href=URL.createObjectURL(new Blob([JSON.stringify(createRecipe(n.params),null,2)],{type:'application/json'}));
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
    }),'export-look');
    container.append(row(save,button('导入配方',()=>file.click(),'import-look')),file,include);
    if(n.params.mode==='sequence')container.append(host.field(n,'reticle'));
    for(const [name,keys] of groups){
      if(n.params.mode!=='sequence'&&keys.includes('defocus'))continue;
      container.append(title(name));
      for(const key of keys){
        if(!['sequence','tide'].includes(n.params.mode)&&['swell','speed'].includes(key))continue;
        if(!['sequence','palm'].includes(n.params.mode)&&key==='ripple')continue;
        if(!['sequence','follow'].includes(n.params.mode)&&key==='trail')continue;
        container.append(host.field(n,key));
      }
    }
  }
  function deliver(n,container){
    const s=host.state;
    const count=Math.max(1,Math.round(s.duration*s.fps));
    container.append(title('输出前检查'),note(s.width+' × '+s.height+'　'+Number(s.fps.toFixed(3))+' fps　'+count+' 帧'));
    const g=evaluatedGesture(n.params.gesture);
    const warn=text=>container.append(el('p','gs-hint gs-alert',text));
    if(g.gaps?.length)warn('有 '+g.gaps.length+' 段识别缺口，建议先到「定位」页检查。');
    if(n.params.mode==='follow'&&g.tipManual&&!g.tipKeys?.length)warn('未记录笔迹，跟随模式此时只有原片。');
    if(g.practice&&['follow','sequence'].includes(n.params.mode))warn('仍在使用示范笔迹，请核对指尖位置。');
    if(n.bypass||!n.params.opacity)warn('水流节点已旁路或强度为零，当前不会渲染粒子。');
    container.append(row(button('看原片对比',()=>{check.value='split';check.dispatchEvent(new Event('change'))},'compare'),
      button('查透明边缘',()=>{check.value='white';check.dispatchEvent(new Event('change'))},'edge-check')));
    container.append(title('工作段试片'),note('只导出工作段的最终合成，保留工程完整时长。试片默认静音。'));
    const part=button('输出工作段 MP4',guard(()=>host.segment()),'segment','gs-primary');
    part.disabled=!host.desktop;
    container.append(part,title('整片交接包 · '+count+' 帧'),note('ZIP 含整片 MP4、内嵌素材的可调工程、水光配方、说明和校验值。'));
    const format=$('.lc-video-format'),plate=s.graph.nodes.find(n=>n.id==='plate');
    const asset=s.assets.find(a=>a.id===plate?.params.asset);
    if(['mov','mp4','m4v','webm'].includes(asset?.extension)){
      const sound=el('input');sound.type='checkbox';sound.dataset.gs='keep-audio';sound.checked=format.value==='mp4-audio';
      sound.addEventListener('change',()=>{format.value=sound.checked?'mp4-audio':'mp4';format.dispatchEvent(new Event('change'))});
      const row=el('label','gs-ripple');row.append(sound,'整片保留底片原声（如有）');container.append(row);
    }
    const alpha=el('input');alpha.type='checkbox';alpha.dataset.gs='include-alpha';alpha.checked=host.includeAlpha;
    alpha.addEventListener('change',()=>host.includeAlpha=alpha.checked);
    const label=el('label','gs-ripple');label.append(alpha,'包含透明层 MOV（ProRes 4444）');
    const pack=button('打包交接 ZIP',guard(()=>host.package()),'package','gs-primary');
    pack.disabled=!host.desktop;
    container.append(label);
    if(hasPlayer){
      const app=el('input');app.type='checkbox';app.checked=host.includePlayer;
      app.addEventListener('change',()=>host.includePlayer=app.checked);
      const portable=el('label','gs-ripple');portable.append(app,'附带当前 Windows 便携版');container.append(portable);
    }
    container.append(pack,note('交接包只带成片所用的节点和素材，不裁工作段，不含辅助画面。透明层文件较大。'));
    if(!host.desktop)container.append(note('试片与交接包需要桌面版。'));
  }
  function render(n){
    const isWater=n?.type==='waterbrush',changed=activeId!==n?.id;
    if(changed){
      activeId=n?.id||'';overlay.reset();check.value='';
      tab=isWater&&n.params.mode==='sequence'?'look':'track';
    }
    root.classList.toggle('lc-gesture',isWater);
    root.classList.toggle('lc-deliver',isWater&&tab==='deliver');
    quick.textContent=isWater?'新建手势合成':'手势合成';
    band.hidden=check.hidden=!isWater;
    transport.classList.toggle('with-gesture',isWater);
    line.hidden=true;updatePins();
    if(!isWater)return false;
    const panel=el('div','gs-panel');
    const h=el('header','gs-panel-head');
    const bar=el('nav','gs-tabs');
    bar.setAttribute('aria-label','手势合成步骤');
    for(const [code,name] of Object.entries(tabs)){
      const b=button(name,()=>switchTab(code),'tab-'+code);b.setAttribute('aria-pressed',String(tab===code));bar.append(b);
    }
    const head=el('div','gs-heading');
    head.append(el('strong','',n.name),select('动作模式',actionNames,n.params.mode,mode=>commit({mode})));
    h.append(head,bar);panel.append(h);
    inspector.append(panel);
    if(n.params.mode==='sequence'&&tab!=='timing'&&tab!=='deliver')host.cues(n,panel);
    ({track:tracking,timing,look:appearance,deliver})[tab](n,panel);
    if(tab==='look'||tab==='track'){
      const more=el('details','gs-fold');more.append(el('summary','','节点操作'));host.nodeActions(n,more);panel.append(more);
    }
    updateState();updateTime();return true;
  }
  const keydown=e=>{
    if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.target.closest('dialog,[role="menu"]')||!host.active||host.busy||!water()||dialog.open||e.target.closest('input:not(.lc-time),textarea,select,[contenteditable="true"]')||e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.code==='KeyI'||e.code==='KeyO'){e.preventDefault();e.stopPropagation();boundary(e.code==='KeyI'?0:1);}
    if(overlay.tool&&e.code.startsWith('Arrow')){
      const dx=Number(e.code==='ArrowRight')-Number(e.code==='ArrowLeft');
      const dy=Number(e.code==='ArrowDown')-Number(e.code==='ArrowUp');
      e.preventDefault();e.stopPropagation();
      if(e.shiftKey)overlay.nudge(dx,dy);
      else if(dx)seek(Math.round(host.state.time*host.state.fps)+dx);
    }
    if(e.code==='Escape'&&(overlay.tool||overlay.scope||overlay.show)){
      overlay.reset();check.value='';dirty();updateState();
    }
  };
  window.addEventListener('keydown',keydown,true);
  $('.lc-video-format').addEventListener('change',e=>{
    const sound=$('[data-gs=keep-audio]');
    if(sound)sound.checked=e.target.value==='mp4-audio';
  });
  for(const selector of ['.lc-resolution','.lc-fps','.lc-duration']){
    $(selector).addEventListener('change',()=>queueMicrotask(()=>{if(water()&&!host.busy)host.redraw()}));
  }
  return {
    range,render,updateTime,notice,openWizard,
    proof:()=>water()?overlay.proof():null,
    target:fallback=>water()?overlay.target(fallback):fallback,
    focusExport(){if(water())switchTab('deliver')},
    newDoc(){loop=false;activeId='';tab='track';overlay.reset();check.value='';box.hidden=true;},
    loop(){return !!water()&&loop},
    onPause(){analysis?.abort();if(dialog.open)dialog.close()},
    dispose(){analysis?.abort();clearTimeout(noticeTimer);window.removeEventListener('keydown',keydown,true);for(const name of dragEvents)window.removeEventListener(name,dropPlate,true);overlay.dispose();}
  };
}
