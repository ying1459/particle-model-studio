import { POSE_LIMIT,POSE_POINTS,poseStroke,poseClip,keysHere,poseOffsets,writePoseKey } from '../core/pose-keys.js';
import { button } from './studio-controls.js';
import {poseRuns} from '../core/motion-history.js';
import { Hand, ChevronLeft, ChevronRight, RotateCcw } from 'lucide';

export function createPoseEditor({stage,canvas,markers,current,state,idle,engine,show,redraw,modeChanged=redraw,prepare,resume,begin,end,report}){
  const cursor=document.createElement('span');
  cursor.className='mw-grip';cursor.hidden=true;
  stage.append(cursor);
  let selected='',session=null,fade=.4,signature='',follow=false;
  function stop(){
    engine()?.clearGrab();selected='';session=null;follow=false;
    cursor.hidden=true;canvas.classList.remove('mw-grabbing');
    modeChanged();
  }
  function active(id){
    return !!selected&&selected===id&&current()?.visible&&idle();
  }
  function start(id,rolling=false){
    if(selected===id){stop();show();return;}
    follow=rolling;
    const playback=prepare(rolling);
    selected=id;show();modeChanged();
    if(playback&&!rolling)resume(playback);
    report(rolling?(playback?'正在播放 · 直接拖手脚，松手继续播。':'按空格播放，直接拖手脚修改动作。'):
      '拖手脚即可调整。播放时按住定格，松手继续播放。');
    canvas.focus({preventScroll:true});
  }
  function refresh(){
    if(selected&&selected!==current()?.id)stop();
    const scene=state(),item=current();
    const marks=Array.from(new Set((item?.poseKeys||[]).filter(k=>k.clip===poseClip(item)&&k.time<scene.duration).map(k=>k.time)));
    const key=scene.duration+':'+scene.fps+':'+marks.join(',');
    if(signature===key)return;
    signature=key;markers.replaceChildren();
    const width=100/Math.max(.001,scene.duration-1/scene.fps);
    const batch=document.createDocumentFragment();
    for(const {start,end} of poseRuns(marks,scene.fps)){
      const m=document.createElement('i');
      m.style.left=(start*width)+'%';
      if(end>start){
        m.className='mw-pose-run';m.style.width='calc('+((end-start)*width)+'% + 6px)';
      }
      batch.append(m);
    }
    markers.append(batch);
  }
  function sample(){
    if(!session?.stroke)return true;
    const {stroke,item,offset}=session;
    if(!stroke.sample(state().seconds,offset))return false;
    if(stroke.count)item.poseKeys=stroke.keys;
    return true;
  }
  function position(x,y){
    const rect=stage.getBoundingClientRect();
    cursor.style.translate=(x-rect.left)+'px '+(y-rect.top)+'px';
  }
  const hooks={
    active,rolling:()=>follow,
    hover(point,e,dragging){
      // A mouse packet between two frames must not force the compositor
      // to present the previous camera again just to move a label.
      if(dragging&&session?.cursor&&point){
        session.cursor.x=e.clientX;session.cursor.y=e.clientY;session.cursor.moved=true;
        return;
      }
      if(cursor.hidden===!!point)cursor.hidden=!point;
      canvas.classList.toggle('mw-grabbing',!!dragging);
      if(!point)return;
      if(dragging&&session?.stroke)session.cursor={x:e.clientX,y:e.clientY,moved:false};
      const caption=POSE_POINTS[point]+(session?.stroke?' · 录入中':'');
      if(cursor.textContent!==caption)cursor.textContent=caption;
      // Move the overlay independently. Replacing the label and changing
      // layout on every packet stalls high-rate mice and tablet input.
      position(e.clientX,e.clientY);
    },
    begin(point){
      if(!active(current()?.id))return false;
      const o=current(),s=state();
      if((o.poseKeys?.length||0)>=POSE_LIMIT&&!keysHere(o,s.seconds,s.fps).some(k=>k.point===point)){
        report('此角色已达调整点上限。');return false;
      }
      const playback=prepare(follow);
      const keys=o.poseKeys;
      const prev=keysHere(o,s.seconds,s.fps).find(k=>k.point===point);
      session={point,item:o,playback,original:keys,time:s.seconds,fade:prev?.fade??fade,
        base:poseOffsets(keys,poseClip(o),s.seconds)?.[point]||[0,0,0],prev};
      if(follow&&playback)session.stroke=poseStroke(keys,{
        point,clip:poseClip(o),fade,fps:s.fps,direction:playback,start:s.seconds
      });
      begin((session.stroke?'跟播记录':'调整')+POSE_POINTS[point]);return true;
    },
    move(delta){
      if(!session)return;
      if(session.stroke){
        // During transport a project tick already drains the latest input.
        // Don't start a second full solve for the SAME frame on fast mice
        // or 120/144 Hz panels. Pointer-up still drains the final sample.
        session.offset=delta;
        if(state().fps<30)redraw();
        return;
      }
      const {point,time,fade,item,original,base,prev}=session;
      const value=delta.map((v,i)=>Math.max(-2,Math.min(2,base[i]+v)));
      if(value.some(v=>!Number.isFinite(v)))return;
      item.poseKeys=writePoseKey(prev?original.filter(k=>k!==prev):original,
        {point,time,clip:poseClip(item),delta:value,fade});
      redraw();
    },
    end(cancel){
      if(!session)return;
      if(!cancel)sample();
      const {item,point,original,playback,stroke}=session;session=null;
      const changed=item.poseKeys!==original;
      if(cancel){
        if(original)item.poseKeys=original;else delete item.poseKeys;
      }
      end(item);show('keys');redraw();
      if(item!==current())return;
      if(stroke){
        if(cancel)report('已取消本次跟播记录');
        else if(stroke.reason==='limit')report('调整点已满，已保留录到的部分 · Ctrl+Z 撤销');
        else if(changed)report(POSE_POINTS[point]+' · 已记录 '+stroke.count+' 帧'+(stroke.reason==='loop'?'，到循环边界停止':'')+' · Ctrl+Z 撤销');
        return;
      }
      if(!cancel&&playback&&active(item.id))resume(playback);
      if(changed)report(cancel?'已取消本次拖动':POSE_POINTS[point]+'已记录 · '+(playback?'已续播，':'空格预览，')+'Ctrl+Z 撤销');
    }
  };
  return {active,start,stop,refresh,hooks,dragging:()=>!!session,enabled:()=>!!selected,selected:id=>selected===id,
    follow(value){
      if(value!=null&&!session&&follow!==value){follow=value;modeChanged();}
      return follow;
    },
    recording:()=>!!session?.stroke,
    advance(){
      const point=session?.cursor;
      if(point?.moved){position(point.x,point.y);point.moved=false;}
      if(!sample())engine()?.commitGrab();
    },
    fade:value=>{if(value!=null)fade=value;return fade;}};
}

export function posePanel(body,host,asset,o){
  const editor=host.poses,s=host.state(),enabled=editor.selected(o.id);
  let source=null,keys=[],count=0;
  const available=asset.rig.partNames.map(k=>POSE_POINTS[k]).join('、');
  const panel=document.createElement('section');panel.className='mw-pose-panel';
  const buttonRow=document.createElement('div');buttonRow.className='mw-pose-bar';
  const toggle=button('model-pose','在画面里直接拖动四肢 · '+available,()=>editor.start(o.id),Hand,enabled?'完成调整':'拖动改姿势');
  toggle.disabled=!o.visible;toggle.setAttribute('aria-pressed',String(enabled));
  const options=document.createElement('select');
  options.setAttribute('aria-label','影响前后时长');options.title='每次拖动影响前后多长时间，超出范围自动回到原动作';
  for(const [value,label] of [[.16,'前后 0.16 秒'],[.4,'前后 0.4 秒'],[1,'前后 1 秒'],[2,'前后 2 秒']]){
    options.add(new Option(label,value,false,editor.fade()===value));
  }
  options.onchange=()=>editor.fade(+options.value);
  const frame=button('model-pose-body','在自由视图对准全身，保留场景和成片机位',()=>host.focus(o.id,false,true),null,'看全身');
  frame.disabled=!o.visible;
  buttonRow.append(toggle,frame,options);panel.append(buttonRow);body.append(panel);
  const help=document.createElement('p');help.className='mw-hint';
  // Rolling edits are available directly from Motion, even during a
  // take. Do not pause, move the camera or restart the audio to arm them.
  const live=document.createElement('label');live.className='mw-stroke';
  const check=document.createElement('input');
  check.type='checkbox';check.checked=enabled&&editor.follow();check.disabled=!o.visible;
  const hint=()=>{help.textContent=check.checked?
    '播放时拖手脚，松手继续播。Esc 取消，Ctrl+Z 撤销整段。':
    enabled?'拖手脚改姿势，Shift 拖远近。播放中按住定格，松手记下并续播。':
    '勾选后可在播放中直接拖手脚，保留原动作。';};
  check.onchange=()=>{
    if(!enabled&&check.checked){editor.start(o.id,true);return;}
    check.checked=editor.follow(check.checked);hint();
  };
  live.append(check,'边播边改');panel.append(live);hint();
  panel.append(help);
  let refresh;
  {
    const row=document.createElement('div');row.className='mw-pose-keys';
    const jump=step=>{
      const t=s.seconds,dir=step>0?keys:keys.slice().reverse();
      const next=dir.find(k=>step*(k.time-t)>.5/s.fps&&k.time<s.duration)||dir.find(k=>k.time<s.duration);
      if(next)host.seek(Math.round(next.time*s.fps)+1);
    };
    const reset=button('model-pose-reset','清除本帧所有姿势调整，不改原动作',()=>{
      const remove=new Set(keysHere(o,s.seconds,s.fps));if(!remove.size)return;
      host.edit('恢复本帧原动作',()=>{
        o.poseKeys=o.poseKeys.filter(k=>!remove.has(k));
        if(!o.poseKeys.length)delete o.poseKeys;
      },true);
    },RotateCcw,'清除此帧');
    const label=document.createElement('span');
    row.append(button('model-pose-prev','上一个姿势',()=>jump(-1),ChevronLeft),label,
      button('model-pose-next','下一个姿势',()=>jump(1),ChevronRight),reset);
    refresh=()=>{
      // A stroke publishes a new immutable list every sample. Keep the
      // row live, but count unique times only when the stroke is released.
      if(!editor.recording()&&source!==o.poseKeys){
        source=o.poseKeys;
        const clip=poseClip(o);
        keys=(source||[]).filter(k=>k.clip===clip);count=0;
        for(let i=0;i<keys.length;i++)if(!i||keys[i].time!==keys[i-1].time)count++;
        if(!keys.length)row.remove();
        else if(!row.isConnected)help.after(row);
      }
      if(!keys.length)return;
      const list=keysHere(o,s.seconds,s.fps);
      if(reset.disabled===!!list.length)reset.disabled=!list.length;
      const next=list.length?list.map(k=>POSE_POINTS[k.point]).join(' · '):count+' 个姿势';
      if(label.textContent!==next){label.textContent=next;label.title=next;}
    };
    refresh();
  }
  if(asset.rig.limbs.some(l=>l.leg)){
    const row=document.createElement('div');row.className='mw-pose-flags';
    function flag(key,label,tip){
      const field=document.createElement('label');field.title=tip;
      const input=document.createElement('input');input.type='checkbox';input.checked=o[key]!==false;
      input.onchange=()=>host.edit(label,()=>{if(input.checked)delete o[key];else o[key]=false;},true);
      field.append(input,label);row.append(field);
    }
    flag('grounding','脚底贴地','以鞋底和实际地形为准，不改变原始骨长');
    if(asset.mmd&&asset.contacts)flag('contacts','减少穿插','动态表面与身体的额外接触修正');
    if(asset.binding&&o.take&&!o.take.off)flag('contacts','减少拉扯','对随借入动作过度拉伸的接缝做局部修正，保留原权重');
    panel.append(row);
  }
  return refresh;
}
