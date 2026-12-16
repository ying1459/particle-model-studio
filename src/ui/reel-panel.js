import { ArrowDownToLine, ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Clapperboard, SkipBack,
  Film, FolderOpen, Image, Network, ListPlus, Music2, Pause, Play, Plus, Redo2, Save, Trash2, Undo2, X } from 'lucide';
import { clipFromProject, clipProject, createReel, shareReel, readReel, reelPlan, reelFrame } from '../core/reel.js';
import { createReelRenderer, exportReel, renderReelProof, timecode } from './reel-render.js';
import { readReelFiles, reelBlob, saveDownload, scoreWave } from './reel-files.js';
import { button, icon } from './studio-controls.js';
import './reel-panel.css';

const make=(tag,cls,label)=>{
  const n=document.createElement(tag);n.className=cls||'';if(label!=null)n.textContent=label;return n;
};
const mb=n=>(n/1048576).toFixed(1)+' MiB';
const seconds=n=>String(+n.toFixed(2))+' s';
const pad=n=>String(n).padStart(2,'0');
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const even=v=>Math.max(64,Math.round(v/2)*2);
const basename=s=>s.replace(/\.(pms|pmsreel)$/i,'');
const displayName=name=>name.replace(/^\d{2,3}[_· -]+(?=.)/,'');

export function createReelPanel(host){
  const root=make('dialog','reel-panel');
  root.setAttribute('aria-label','组片工作台');
  root.innerHTML=`
  <header><strong>组片</strong><span class="rp-name"></span><div class="rp-history"></div><div class="rp-tools"></div></header>
  <main>
    <aside class="rp-clips"><div><strong>镜头列表</strong><small></small></div>
      <div class="rp-add"></div><div class="rp-list"></div><div class="rp-list-tools"></div></aside>
    <section class="rp-monitor">
      <div class="rp-monitor-bar"><span></span><small></small></div>
      <div class="rp-stage"><canvas></canvas>
        <section class="rp-empty"><strong>把镜头排成一部片</strong>
          <p>拖入多份建模 .pms，按文件名排序。也可同时选择配乐和时间表，或打开已保存的 .pmsreel。</p><div></div></section>
        <span class="rp-loading" hidden>载入镜头…</span>
      </div>
      <div class="rp-controls"><span class="rp-clock"></span><nav></nav><label>全片帧 <input type="number" min="1" step="1" aria-label="全片帧号"></label><small></small></div>
    </section>
    <aside class="rp-right">
      <section class="rp-cut">
        <div><strong>当前镜头</strong><small></small></div>
        <label>名称<input type="text" maxlength="66" aria-label="镜头名称"></label>
        <div class="rp-trim"><label>入点 · 帧<input type="number" min="1" step="1" aria-label="镜头入点"></label>
         <label>出点 · 帧<input type="number" min="1" step="1" aria-label="镜头出点"></label></div>
        <div class="rp-mark"></div>
        <div class="rp-edit"></div>
      </section>
      <section class="rp-settings"><div><strong>全片设置</strong><small></small></div>
        <div class="rp-size"><label>输出画幅<select aria-label="组片画幅"></select></label><label>帧率<input aria-label="组片帧率" type="number" min="1" max="60" step="1"></label></div>
        <div class="rp-fade"><label>淡入 · 帧<input type="number" min="0" step="1" aria-label="片头淡入帧数"></label>
         <label>淡出 · 帧<input type="number" min="0" step="1" aria-label="片尾淡出帧数"></label></div>
        <label class="rp-gpu"><input type="checkbox" checked>优先硬件编码</label>
      </section>
      <section class="rp-music"><div><strong>配乐</strong><small></small></div><div class="rp-track"></div><p></p></section>
      <p class="rp-space"></p>
    </aside>
  </main>
  <section class="rp-bottom">
    <div class="rp-ticks"></div><div class="rp-rail"><div class="rp-strips"></div><div class="rp-audio"><canvas></canvas><span></span></div><b></b></div>
    <input type="range" min="0" step="1" aria-label="组片时间轴">
  </section>
  <footer><output role="status"></output><progress max="1" hidden></progress></footer>
  <input class="rp-file" type="file" accept=".pms,.pmsreel,.json,.wav,.m4a,.mp3" multiple hidden>
  <input class="rp-sound" type="file" accept=".wav,.m4a,.mp3" hidden>
  <input class="rp-replace" type="file" accept=".pms" hidden>`;
  document.body.append(root);
  const $=s=>root.querySelector(s),all=s=>[...root.querySelectorAll(s)];
  const out=$('footer output'),video=$('.rp-stage canvas'),list=$('.rp-list'),rail=$('.rp-rail'),strip=$('.rp-strips'),
    scrub=$('.rp-bottom input'),frame=$('.rp-controls input'),[from,to]=all('.rp-trim input'),[fadeIn,fadeOut]=all('.rp-fade input'),
    title=$('.rp-cut input'),resolution=$('.rp-size select'),fps=$('.rp-size input'),progress=$('progress'),loading=$('.rp-loading');
  let reel=createReel(),plan=null,at=0,selected=-1,fileTitle='未命名组片',saved=reel;
  let renderer,queue,pending=false,playing=false,start=0,raf=0,operation=null,disposed=false;
  const thumbs=new WeakMap(),past=[],future=[];
  const score=new Audio();score.preload='metadata';score.muted=true;
  let waveformKey='',audioRef=null,dragIndex=-1;
  const active=()=>reel.clips[selected];
  const currentShot=()=>plan?.cuts[selected];
  const msg=(s,bad=false)=>{out.textContent=s;out.title=s;out.classList.toggle('rp-error',bad);};
  const fail=e=>{
    const detail=String(e.message||e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
    msg(detail,true);
  };
  function run(fn){return (...args)=>{try{Promise.resolve(fn(...args)).catch(fail);}catch(e){fail(e);}};}
  const action=(id,label,fn,shape,text='')=>button('reel-'+id,label,run(fn),shape,text);
  const add=(sel,...buttons)=>$(sel).append(...buttons);
  const desktop=!!window.electronAPI?.beginCompositeExport;
  const pick=()=>$('.rp-file').click();
  const edit=action('edit','送入建模工作区，按副本编辑',async()=>{
    pause();
    if(!active()||operation)return;
    const done=await host.edit(clipProject(active()),active().name);
    if(done)root.close();
  },null,'编辑副本');
  const back=action('undo','撤销组片编辑 · Ctrl+Z',()=>undo(false),Undo2);
  const again=action('redo','重做组片编辑 · Ctrl+Y',()=>undo(true),Redo2);
  const play=action('play','播放或暂停组片 · 空格',togglePlay,Play);
  const extra=action('current','将当前建模镜头的快照加到片尾',()=>include(false),ListPlus,'加入当前');
  const update=action('update','用当前建模内容替换所选镜头',()=>include(true),null,'用当前更新');
  const save=action('save','保存为可继续编辑的独立组片',saveReel,Save,'保存组片');
  const exportBtn=action('export',desktop?'输出全片 MP4，含所选配乐':'视频输出需要桌面版',renderMovie,Film,desktop?'导出成片':'桌面版导出');
  const proof=action('proof','将每镜的代表帧导出为一张分镜图',saveProof,Image,'分镜图');
  const atlas=action('atlas','批量导出每镜节点与代表帧，离线打开',saveAtlas,Network,'节点册');
  const cancel=action('cancel','停止当前任务',()=>{operation?.abort();msg('正在取消…');},X,'取消');
  cancel.hidden=true;
  const previous=action('up','向前移动选中镜头',()=>move(selected,selected-1),ArrowUp);
  const next=action('down','向后移动选中镜头',()=>move(selected,selected+1),ArrowDown);
  const remove=action('remove','从组片移除所选镜头，保留原文件',removeClip,Trash2,'移除');
  const replace=action('replace','用其他 .pms 文件替换所选镜头',()=>$('.rp-replace').click(),null,'替换文件');
  const audioPick=action('score','导入 WAV、M4A 或 MP3',()=>$('.rp-sound').click(),Music2,'添加配乐');
  const mute=action('mute','试听或静音（不影响成片）',()=>{
    score.muted=!score.muted;refreshAudio();
    if(!score.muted&&playing)syncAudio();
  },null,'试听');
  const delMusic=action('remove-audio','移除配乐',()=>change({...reel,audio:null},at),X);
  $('header strong').prepend(icon(Clapperboard,19));
  add('.rp-history',back,again);
  add('.rp-tools',action('load','添加建模工程或打开组片',pick,FolderOpen,'导入'),proof,atlas,save,exportBtn,
    action('close','收起组片，保留本次编排',()=>{if(!operation)root.close();},X));
  add('.rp-add',action('add','添加镜头文件',pick,Plus,'添加镜头'),extra);
  add('.rp-list-tools',previous,next,replace,remove);
  $('.rp-empty').prepend(icon(Clapperboard,42));
  add('.rp-empty div',action('start','选择建模镜头文件或组片',pick,FolderOpen,'选择工程'));
  add('.rp-controls nav',action('first','从头播放',()=>{seek(0);togglePlay();},SkipBack),action('prev','上一帧',()=>seek(at-1),ChevronLeft),play,action('next','下一帧',()=>seek(at+1),ChevronRight));
  add('.rp-mark',action('in','将当前源帧设为入点',()=>trim(reelFrame(plan,at).frame,active().to),null,'设为入点'),
    action('out','将当前源帧设为出点',()=>trim(active().from,reelFrame(plan,at).frame),null,'设为出点'),
    action('reset','恢复该镜头完整范围',()=>trim(1,currentShot().sourceFrames),null,'全段'));
  add('.rp-edit',edit,update,action('extract','导出完整可编辑的单镜头 .pms',()=>{
    saveDownload(active().name+'.pms',new Blob([JSON.stringify(clipProject(active()))],{type:'application/octet-stream'}));
  },ArrowDownToLine));
  $('.rp-cut>div:first-child').insertBefore(action('poster','把当前帧设为该镜头的代表帧',()=>{
    const p=reelFrame(plan,at),clips=reel.clips.slice();
    clips[selected]={...active(),model:{...active().model,seconds:p.seconds}};
    change({...reel,clips});
    msg('代表帧已设为 F'+p.frame+' · 分镜图和节点册都将使用这一帧。');
  },null,'设为代表帧'),$('.rp-cut small'));
  add('.rp-track',audioPick,mute,delMusic);
  add('footer',cancel,action('new','另建一份空组片',()=>{
    if(reel.clips.length&&!confirm('清空当前编排并新建组片？未保存的组片改动会丢失，原镜头文件不受影响。'))return;
    install(createReel(),'',true);
  },null,'新建组片'));

  function selectedFields(){
    const cut=currentShot();
    title.value=cut?.name||'';from.value=cut?.from||'';to.value=cut?.to||'';
    from.max=to.max=cut?.sourceFrames||1;
    $('.rp-cut small').textContent=cut?seconds(cut.length/plan.fps)+' · '+cut.sourceFps+' fps':'';
    for(const part of all('.rp-cut button,.rp-cut input'))part.disabled=!cut;
    previous.disabled=selected<=0;next.disabled=selected<0||selected===reel.clips.length-1;
    remove.disabled=replace.disabled=!cut;
    extra.disabled=!host.currentAvailable();update.disabled=!cut||!host.currentAvailable();
    extra.title=extra.disabled?'请先进入建模工作区':'将当前建模镜头的快照加到片尾';
    update.title=update.disabled?'在建模中修改镜头，再返回这里更新':'用当前建模内容替换所选镜头';
    for(const [i,b] of [...list.children].entries())b.setAttribute('aria-pressed',String(i===selected));
    for(const [i,b] of [...strip.children].entries())b.classList.toggle('is-current',i===selected);
    list.children[selected]?.scrollIntoView({block:'nearest'});
  }
  function refreshPosition(){
    const info=plan?reelFrame(plan,at):null;
    if(selected!==(info?.clip??-1)){selected=info?.clip??-1;selectedFields();}
    scrub.value=at;
    if(document.activeElement!==frame)frame.value=info?at+1:'';
    $('.rp-clock').textContent=timecode(at,reel.fps);
    $('.rp-monitor-bar span').textContent=info?pad(selected+1)+'　'+displayName(active().name):'成片监看';
    $('.rp-monitor-bar small').textContent=info?'源 F'+info.frame+' / '+currentShot().sourceFrames:'';
    const pos=100*at/Math.max(1,(plan?.frames||1)-1);
    rail.style.setProperty('--playhead',pos+'%');
    scrub.style.setProperty('--percent',pos+'%');
  }
  function refreshAudio(){
    const audio=reel.audio,has=!!audio;
    const duration=plan?.duration;
    const known=audioRef===audio&&has&&Number.isFinite(score.duration)&&score.duration>0;
    if(audioRef!==audio){
      audioRef=audio;waveformKey='';score.pause();
      if(has)score.src=audio.dataUrl;
      else {score.removeAttribute('src');score.load();}
      $('.rp-audio canvas').width=1;
    }
    audioPick.lastChild.textContent=has?'换配乐':'添加配乐';
    mute.hidden=delMusic.hidden=!has;
    mute.textContent=score.muted?'试听':'静音';mute.setAttribute('aria-pressed',String(!score.muted));
    const track=$('.rp-audio');
    track.classList.toggle('has-sound',has);
    $('.rp-audio span').textContent=has?audio.name:'无配乐';
    $('.rp-music small').textContent=known?seconds(score.duration):'';
    let note='支持 WAV、MP3、M4A。按全片时长截取或补静音。';
    if(has){
      note=audio.name;
      if(score.error)note+=' · 试听解码失败，请检查音频';
      else if(known&&duration&&Math.abs(score.duration-duration)>1/reel.fps)
        note+=' · '+(score.duration>duration?'截去片尾 ':'补静音 ')+seconds(Math.abs(score.duration-duration));
      else if(known)note+=' · 时长匹配';
    }
    $('.rp-music p').textContent=note;
    if(known&&duration&&score.duration<=600&&waveformKey!==String(duration)){
      const key=waveformKey=String(duration);
      scoreWave(audio.dataUrl,$('.rp-audio canvas'),score.duration/duration,
        ()=>audioRef===audio&&key===waveformKey).catch(()=>{});
    }
  }
  score.onloadedmetadata=score.onerror=refreshAudio;
  function syncAudio(){
    if(!reel.audio||!Number.isFinite(score.duration)||at/plan.fps>=score.duration)return;
    score.currentTime=at/plan.fps;score.play().catch(()=>{if(playing)msg('配乐试听未启动，请重新点播放。',true);});
  }
  function renderUi(){
    const has=!!plan;
    root.classList.toggle('rp-has',has);
    $('.rp-name').textContent=fileTitle+(reel===saved?'':' *');
    notifyState();
    $('.rp-name').title=$('.rp-name').textContent;
    $('.rp-clips small').textContent=has?reel.clips.length+' 镜 · '+seconds(plan.duration):'0 镜';
    $('.rp-settings small').textContent=has?plan.frames+' 帧':'';
    $('.rp-controls small').textContent=has?'/ '+plan.frames:'/ 0';
    frame.max=plan?.frames||1;scrub.max=Math.max(0,(plan?.frames||1)-1);
    play.disabled=scrub.disabled=frame.disabled=proof.disabled=atlas.disabled=save.disabled=!has;
    for(const b of all('.rp-controls button,.rp-settings input,.rp-settings select,.rp-track button'))b.disabled=!has;
    exportBtn.disabled=!has||!desktop;
    back.disabled=!past.length;again.disabled=!future.length;
    list.replaceChildren();strip.replaceChildren();$('.rp-ticks').replaceChildren();
    const metrics=reel.storage;
    $('.rp-space').textContent=metrics?.saved?'共享素材 · 已省 '+mb(metrics.saved):'组片内嵌镜头和配乐，源文件保持不变。';
    resolution.replaceChildren();
    if(has){
      const source=active()||reel.clips[0],m=source.model;
      const sizes=new Set([Math.max(reel.width,reel.height),Math.max(m.width,m.height),1920,1280,960]);
      for(const edge of [...sizes].sort((a,b)=>b-a)){
        const scale=edge/Math.max(reel.width,reel.height),w=even(scale*reel.width),h=even(scale*reel.height);
        if(w*h<=3840*2160)resolution.add(new Option(w+' × '+h,w+'x'+h));
      }
      resolution.value=reel.width+'x'+reel.height;
      for(const cut of plan.cuts){
        const idx=cut.index,c=reel.clips[idx],b=make('button','rp-clip');
        b.type='button';b.draggable=true;b.dataset.index=idx;b.title=cut.name+' · 拖动可调整顺序';
        const img=make('img');img.alt='';img.draggable=false;
        const cached=thumbs.get(c);if(cached)img.src=cached;
        const info=make('span');info.append(make('strong','',displayName(cut.name)),make('small','',timecode(cut.start,plan.fps)+' · '+seconds(cut.length/plan.fps)));
        b.append(make('i','',pad(idx+1)),img,info);
        b.onclick=()=>seek(cut.poster);
        b.ondragstart=e=>{dragIndex=idx;e.dataTransfer.setData('text/plain',String(idx));e.dataTransfer.effectAllowed='move';};
        b.ondragend=()=>{dragIndex=-1;};
        b.ondragover=e=>{if(dragIndex<0)return;e.preventDefault();e.stopPropagation();b.classList.add('rp-hover');};
        b.ondragleave=()=>b.classList.remove('rp-hover');
        b.ondrop=e=>{if(dragIndex<0)return;e.preventDefault();e.stopPropagation();b.classList.remove('rp-hover');move(dragIndex,idx);dragIndex=-1;};
        list.append(b);
        const segment=make('button','rp-segment',pad(idx+1)+'　'+displayName(cut.name));
        segment.title=cut.name+' · '+timecode(cut.start,plan.fps);
        segment.style.flexGrow=cut.length;
        segment.onclick=e=>{
          if(e.detail===0)return seek(cut.poster);
          const r=segment.getBoundingClientRect();
          seek(Math.min(cut.end-1,cut.start+Math.floor((e.clientX-r.left)*cut.length/r.width)));
        };
        strip.append(segment);
      }
      for(let i=0;i<=5;i++)$('.rp-ticks').append(make('span','',timecode(Math.round((plan.frames-1)*i/5),plan.fps)));
    }
    fps.value=reel.fps;fadeIn.value=reel.fadeIn;fadeOut.value=reel.fadeOut;
    selected=plan?reelFrame(plan,at).clip:-1;
    selectedFields();refreshPosition();refreshAudio();schedule();
  }

  function schedule(){
    if(!root.open||!plan||disposed)return;
    pending=true;
    if(!queue&&!operation)queue=pump().finally(()=>{queue=null;if(pending&&!operation&&root.open&&plan)schedule();});
  }
  function setThumb(clip,pic){
    const url=pic.toDataURL('image/jpeg',.82);thumbs.set(clip,url);
    const i=reel.clips.indexOf(clip),image=list.children[i]?.querySelector('img');
    if(image)image.src=url;
  }
  async function pump(){
    while(root.open&&plan&&!operation){
      const state=reel,p=plan;
      try{
        if(pending){
          pending=false;
          const index=at;
          if(!playing)loading.hidden=false;
          await renderer.draw(state,p,index,{target:video,max:playing?864:1330});
          loading.hidden=true;
        }else{
          if(playing)break;
          const idx=state.clips.findIndex(c=>!thumbs.has(c));
          if(idx<0)break;
          const pic=make('canvas');
          await renderer.draw(state,p,p.cuts[idx].poster,{target:pic,max:304});
          setThumb(state.clips[idx],pic);
        }
      }catch(e){
        pending=false;loading.hidden=true;pause();fail(e);break;
      }
      await new Promise(done=>setTimeout(done,0));
    }
  }
  function seek(index){
    if(!plan||operation)return;
    pause();at=clamp(Math.round(index)||0,0,plan.frames-1);refreshPosition();schedule();
  }
  function pause(){
    cancelAnimationFrame(raf);score.pause();playing=false;
    play.replaceChildren(icon(Play));play.setAttribute('aria-pressed','false');
  }
  function tick(now){
    if(!playing||!plan)return;
    const elapsed=now-start,index=Math.max(0,Math.floor(elapsed*plan.fps/1000));
    if(index>=plan.frames){seek(plan.frames-1);return;}
    if(index!==at){at=index;refreshPosition();schedule();}
    raf=requestAnimationFrame(tick);
  }
  function togglePlay(){
    if(playing){pause();schedule();return;}
    if(!plan||operation)return;
    if(at===plan.frames-1)seek(0);
    playing=true;start=performance.now()-1000*at/plan.fps;
    play.replaceChildren(icon(Pause));play.setAttribute('aria-pressed','true');
    syncAudio();raf=requestAnimationFrame(tick);
  }

  function notifyState(){
    const dirty=!!plan&&saved!==reel;
    host.onStatus?.({dirty,busy:!!operation});
  }
  function snapshot(){return {reel,at};}
  function restore(entry){
    reel=entry.reel;plan=reel.clips.length?reelPlan(reel):null;at=entry.at;
    renderUi();
  }
  function undo(redo){
    if(operation)return;
    const src=redo?future:past,dst=redo?past:future;
    if(!src.length)return;
    pause();dst.push(snapshot());restore(src.pop());msg(redo?'已重做组片编辑':'已撤销组片编辑');
  }
  function change(nextReel,index=at,share=false){
    pause();
    const state=share?shareReel(nextReel):nextReel;
    const p=state.clips.length?reelPlan(state):null;
    const target=typeof index==='function'?index(p):index;
    past.push(snapshot());if(past.length>16)past.shift();future.length=0;
    reel=state;plan=p;at=p?clamp(target,0,p.frames-1):0;
    renderUi();msg('已更新组片 · Ctrl+Z 撤销，原工程保持不变');
  }
  function install(value,name,clean){
    const state=shareReel(value),nextPlan=state.clips.length?reelPlan(state):null;
    pause();past.length=future.length=0;
    reel=state;plan=nextPlan;at=plan?.cuts[0].poster||0;fileTitle=basename(name||'未命名组片');
    saved=clean?state:null;renderUi();
    msg(plan?'点击镜头查看代表帧，拖动列表排序，空格预览。':'请选择建模镜头，或把文件直接拖到组片窗口。');
  }
  function move(i,j){
    if(!plan||i===j||i<0||j<0||i>=reel.clips.length||j>=reel.clips.length||operation)return;
    const clips=reel.clips.slice();
    clips.splice(j,0,...clips.splice(i,1));
    change({...reel,clips},p=>p.cuts[j].poster);
  }
  function removeClip(){
    if(selected<0)return;
    const index=selected,clips=reel.clips.filter((_,i)=>i!==index);
    change(clips.length?{...reel,clips}:createReel(),p=>p?.cuts[Math.min(index,clips.length-1)]?.poster||0,true);
  }
  function replaceClip(value){
    if(!active())return;
    const old=active(),index=selected;
    if(!confirm('用「'+value.name+'」替换组片中的「'+old.name+'」？可撤销，原工程不变。'))return;
    const cut={...value,from:Math.min(old.from,value.to),to:old.to===currentShot().sourceFrames?value.to:Math.min(old.to,value.to)};
    const clips=reel.clips.slice();clips[index]=cut;
    change({...reel,clips},p=>p.cuts[index].poster,true);
  }
  function include(overwrite){
    if(!host.currentAvailable())throw Error('请先打开建模工程。');
    const add=host.current();
    const clip=clipFromProject(add.document,add.name);
    if(overwrite)return replaceClip(clip);
    if(!plan)return change(createReel([clip]),p=>p.cuts[0].poster,true);
    change({...reel,clips:[...reel.clips,clip]},p=>p.cuts.at(-1).poster,true);
  }
  function trim(first,last){
    if(!active())return;
    const clip=active(),index=selected;
    const clips=reel.clips.slice();clips[index]={...clip,from:first,to:last};
    const local=reelFrame(plan,at).frame;
    change({...reel,clips},p=>{
      const c=p.cuts[index];
      return clamp(c.start+Math.round((local-first)*p.fps/c.sourceFps),c.start,c.end-1);
    });
  }
  const checkEdit=fn=>()=>{try{fn();}catch(e){renderUi();fail(e);}};
  from.onchange=to.onchange=checkEdit(()=>trim(from.valueAsNumber,to.valueAsNumber));
  title.onchange=checkEdit(()=>{
    const name=title.value.replace(/[\\/<>:"|?*\u0000-\u001f]/g,'_').trim();
    if(!name)throw Error('镜头名称不能为空。');
    const clips=reel.clips.slice();
    clips[selected]={...active(),name};
    change({...reel,clips});
  });
  fps.onchange=checkEdit(()=>{
    const rate=fps.valueAsNumber,scale=rate/reel.fps;
    change({...reel,fps:rate,fadeIn:Math.round(reel.fadeIn*scale),fadeOut:Math.round(reel.fadeOut*scale)},Math.round(at*scale));
  });
  resolution.onchange=checkEdit(()=>{
    const [width,height]=resolution.value.split('x').map(Number);
    change({...reel,width,height});
  });
  fadeIn.onchange=fadeOut.onchange=checkEdit(()=>change({...reel,fadeIn:fadeIn.valueAsNumber,fadeOut:fadeOut.valueAsNumber}));
  scrub.oninput=()=>seek(scrub.valueAsNumber);
  frame.onchange=()=>{seek(frame.valueAsNumber-1);frame.value=at+1;};
  $('.rp-audio').onclick=e=>{
    const rect=rail.getBoundingClientRect();
    if(plan)seek((e.clientX-rect.left)/rect.width*(plan.frames-1));
  };
  async function task(label,fn,canCancel=false){
    if(operation)return;
    pause();
    const controller=operation=new AbortController();
    notifyState();
    pending=false;
    for(const el of all('header,main,.rp-bottom,[data-studio-action=reel-new]'))el.inert=true;
    cancel.hidden=!canCancel;progress.hidden=!canCancel;progress.value=0;
    msg(label);
    try{
      await queue;
      await fn(controller.signal);
    }catch(error){
      if(controller.signal.aborted)msg('已取消 · 未写入未完成的成片');
      else fail(error);
    }finally{
      for(const el of all('header,main,.rp-bottom,[data-studio-action=reel-new]'))el.inert=false;
      cancel.hidden=progress.hidden=true;operation=null;notifyState();
      refreshPosition();schedule();
    }
  }
  async function load(files,replaceOne=false){
    if(!files.length||operation)return;
    await task('正在核对镜头…',async()=>{
      const input=await readReelFiles(files,msg);
      if(replaceOne){
        if(!input.value||input.replace||input.value.clips.length!==1)throw Error('请选择单个 .pms 镜头。');
        replaceClip(input.value.clips[0]);return;
      }
      if(input.audio){
        if(!plan)throw Error('请先加入镜头。');
        change({...reel,audio:input.audio});return;
      }
      if(input.replace){
        if(plan&&saved!==reel&&!confirm('新组片会替换未保存的编排，是否继续？')){msg('已保留原组片。');return;}
        install(input.value,input.name,!!input.name);return;
      }
      const index=reel.clips.length;
      const state=plan?{...reel,clips:[...reel.clips,...input.value.clips],audio:input.value.audio||reel.audio}:input.value;
      change(state,p=>p.cuts[index].poster,true);
    });
  }
  for(const input of all('input[type=file]')){
    input.onchange=()=>{const files=[...input.files];input.value='';load(files,input.classList.contains('rp-replace'));};
  }
  function saveReel(){
    if(!plan||operation)return;
    return task('正在合并重复素材…',async()=>{
      const blob=reelBlob(reel);
      const filename=fileTitle+'.pmsreel';
      if(window.electronAPI?.saveReel){
        const result=await window.electronAPI.saveReel({name:filename,bytes:new Uint8Array(await blob.arrayBuffer())});
        if(result.cancelled){msg('已取消保存。');return;}
        fileTitle=basename(result.name);
      }else saveDownload(filename,blob);
      saved=reel;$('.rp-name').textContent=fileTitle;
      msg((window.electronAPI?.saveReel?'已保存组片':'已生成组片下载')+' · '+mb(blob.size)+' · 模型与配乐均内嵌');
    });
  }
  function saveProof(){
    if(!plan)return;
    return task('正在渲染分镜图…',async signal=>{
      const url=await renderReelProof(renderer,reel,{signal,onShot:(cut,img)=>{
        progress.value=(cut.index+1)/plan.cuts.length;
        msg('分镜检查 · '+cut.name);
        if(!thumbs.has(reel.clips[cut.index]))setThumb(reel.clips[cut.index],img);
      }});
      signal.throwIfAborted();
      saveDownload(fileTitle+'·分镜.png',url);msg('已生成 '+plan.cuts.length+' 镜分镜图。');
    },true);
  }
  function saveAtlas(){
    if(!plan)return;
    return task('正在生成离线节点册…',async signal=>{
      const {renderNodeAtlas}=await import('./reel-atlas.js');
      const data=await renderNodeAtlas(renderer,reel,{signal,onShot:cut=>{
        progress.value=(cut.index+1)/plan.cuts.length;
        msg('导出节点册 · '+cut.name);
      }});
      saveDownload(fileTitle+'·节点册.html',new Blob([data],{type:'text/html;charset=utf-8'}));
      msg('已生成 '+plan.cuts.length+' 镜节点册 · 离线查看和下载，不含源工程与音频。');
    },true);
  }
  function renderMovie(){
    if(!plan)return;
    return task('请选择新的 MP4 文件名…',async signal=>{
      const result=await exportReel(renderer,reel,{signal,monitor:video,hardware:$('.rp-gpu input').checked,
        onProgress({index,frames,encoder,clip,elapsed}){
          const eta=index>9?' · 约余 '+Math.ceil(elapsed*(frames-index-1)/(index+1))+' 秒':'';
          msg('渲染 '+plan.cuts[clip].name+' · '+(index+1)+' / '+frames+' 帧 · '+encoder+eta);
          progress.value=(index+1)/frames;
          const pos=at;at=index;refreshPosition();at=pos;
        }
      });
      if(result.cancelled)msg('已取消导出。');
      else msg('已输出 '+result.frames+' 帧 · '+(reel.audio?'含配乐':'无音轨')+' · '+result.path);
    },true);
  }
  root.ondragover=e=>{e.preventDefault();};
  root.ondrop=e=>{e.preventDefault();if(e.dataTransfer.files.length)load([...e.dataTransfer.files]);};
  root.onkeydown=e=>{
    e.stopPropagation();
    const key=e.key.toLowerCase();
    if((e.ctrlKey||e.metaKey)&&key==='s'){
      e.preventDefault();
      if(!operation){e.target.blur();saveReel();}
      return;
    }
    if(operation||e.target.matches('input,select,textarea'))return;
    if(e.ctrlKey||e.metaKey){
      if(key==='z'||key==='y'){e.preventDefault();undo(key==='y'||e.shiftKey);}
    }else if(key===' '){e.preventDefault();togglePlay();}
    else if(key==='arrowleft'||key==='arrowright'){e.preventDefault();seek(at+(key==='arrowleft'?-1:1)*(e.shiftKey?10:1));}
    else if(key==='home'||key==='end'){e.preventDefault();if(plan)seek(key==='home'?0:plan.frames-1);}
  };
  root.oncancel=e=>{if(operation)e.preventDefault();};
  root.onclose=()=>{
    pause();pending=false;disposed=true;
    const old=renderer;renderer=null;
    if(queue)queue.finally(()=>old?.dispose());else old?.dispose();
    host.onClose?.();
  };
  return {
    get dirty(){return !!plan&&saved!==reel;},
    get busy(){return !!operation;},
    async open(input){
      if(root.open)return;
      if(input?.document&&plan&&saved!==reel&&!confirm('要切换组片吗？当前编排有未保存的修改。'))return;
      disposed=false;renderer=createReelRenderer();root.showModal();
      if(input?.document){
        try{install(readReel(input.document),input.name,true);}catch(e){renderUi();fail(e);}
      }else if(Array.isArray(input)&&input.length){
        renderUi();await load(input);
      }else{
        renderUi();
        msg(plan?'编排已保留 · 空格预览，方向键逐帧。':'请选择工程。拖入 .pms 镜头、配乐，或单独打开 .pmsreel。');
        if(!plan&&host.currentAvailable())try{
          const item=host.current();
          install(createReel([clipFromProject(item.document,item.name)]),basename(item.name)+' · 组片',true);
        }catch(e){fail(e);}
      }
    }
  };
}
