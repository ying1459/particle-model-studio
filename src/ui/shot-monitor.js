import { Camera,ImagePlus,Focus,Copy,X,Trash2,Scan,Grid3x3 } from 'lucide';
import { frameProbe,measurableTile } from '../core/frame-survey.js';
import { sceneTimeline } from '../core/studio-transport.js';
import { button } from './studio-controls.js';
import './shot-monitor.css';

const label=n=>String(Math.round(n*1000)/1000);
const percent=n=>(n*100).toFixed(1)+'%';

// Small read-only meter in display space. Measuring each frame separately
// means the wipe and overlay opacity never alter the readings.
function displayMeter(image,aspect,fit){
  const width=Math.ceil(336*Math.min(1,aspect)),height=Math.ceil(width/aspect);
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const w=image.naturalWidth,h=image.naturalHeight;
  if(!w||!h||!ctx)return null;
  const scale=(fit==='contain'?Math.min:Math.max)(width/w,height/h);
  ctx.drawImage(image,(width-scale*w)/2,(height-scale*h)/2,w*scale,h*scale);
  const pixels=ctx.getImageData(0,0,width,height).data;
  return uv=>{
    const x=uv?uv[0]*width:0,y=uv?uv[1]*height:0;
    const radius=uv?Math.max(2,Math.min(width,height)*.024):Math.max(width,height);
    let sum=0,count=0;
    for(let j=Math.max(0,Math.floor(y-radius));j<Math.min(height,y+radius);j++){
      for(let i=Math.max(0,Math.floor(x-radius));i<Math.min(width,x+radius);i++){
        const k=4*(i+j*width);
        if(pixels[k+3]<128)continue;
        sum+=.2126*pixels[k]+.7152*pixels[k+1]+.0722*pixels[k+2];count++;
      }
    }
    return count?percent(sum/(255*count)):'—';
  };
}

// The comparison is deliberately outside the WebGL canvas. A reference or
// pinned frame belongs to this editor session, never the .pms or a render.
export function createShotMonitor({state,inspect,patch,pause,report}){
  const dialog=document.createElement('dialog');
  dialog.className='shot-monitor';dialog.setAttribute('aria-label','成片校样');
  dialog.innerHTML=`<header>
    <h2>成片校样</h2><span class="sm-meta"></span>
    <input hidden type="file" accept="image/png,image/jpeg,image/webp">
    <div class="sm-actions"></div>
  </header>
  <section class="sm-screen"><div class="sm-window" hidden>
    <img class="sm-render" draggable="false" alt="当前成片">
    <img class="sm-ref" draggable="false" alt="临时参考" hidden>
    <span class="sm-a" hidden></span><span class="sm-b" hidden>本次渲染</span>
    <div class="sm-line" hidden><span>‹ ›</span></div>
    <div class="sm-grid" hidden></div>
    <i class="sm-marker" hidden></i>
  </div><output class="sm-notice"></output></section>
  <div class="sm-tools"><label>对照<select aria-label="对照方式"><option value="wipe">左右划分</option><option value="mix">叠印</option><option value="off">仅成片</option></select></label>
    <select aria-label="参考图适配"><option value="cover">填充画幅</option><option value="contain">完整显示</option></select>
    <input type="range" aria-label="参考比例" min="0" max="100" value="50" step=".1">
    <output class="sm-percent">50%</output><span class="sm-tone"></span></div>
  <footer><label>定位<select aria-label="测量目标"></select></label>
    <label hidden class="sm-plane">米<input type="number" min="-3000" max="3000" step=".01" value="0" aria-label="测量平面位置"></label>
    <output class="sm-value"></output><div class="sm-controls"></div>
  </footer>`;
  document.body.append(dialog);
  const get=q=>dialog.querySelector(q);
  const screen=get('.sm-screen'),box=get('.sm-window'),render=get('.sm-render'),ref=get('.sm-ref');
  const mode=get('[aria-label="对照方式"]'),fit=get('[aria-label="参考图适配"]'),file=get('[type=file]');
  const slider=get('[type=range]'),divider=get('.sm-line'),marker=get('.sm-marker');
  const target=get('[aria-label="测量目标"]'),level=get('.sm-plane input');
  const result=get('.sm-value'),message=get('.sm-notice'),a=get('.sm-a'),b=get('.sm-b');
  let currentMeter,referenceMeter;
  const control=(id,title,fn,shape,text)=>button('monitor-'+id,title,fn,shape,text);
  let local=null,photo=null,measure=null,uv=null,match=null,project=null,epoch=0,revision=0,zoom=false;
  const openFile=control('open','添加临时对照 · PNG / JPG / WebP',()=>file.click(),ImagePlus,'参考图');
  const pin=control('pin','记住本次渲染，改动后重新打开校样对照',()=>{
    if(!photo)return;
    bind({src:photo.dataUrl,name:'已锁定 · F'+photo.frames[0]});
  },Camera,'记住本帧');
  const clear=control('clear','释放对照图',()=>bind(null),Trash2);
  const magnify=control('scale','切换原始像素与适合窗口',()=>{zoom=!zoom;resize();},Scan,'1:1');
  const guides=control('guides','三分构图线',()=>{
    const grid=get('.sm-grid');grid.hidden=!grid.hidden;
    guides.setAttribute('aria-pressed',String(!grid.hidden));
  },Grid3x3);
  get('.sm-actions').append(openFile,pin,clear,guides,magnify,control('exit','关闭校样',()=>dialog.close(),X));
  const copy=control('copy','复制世界坐标',async()=>{
    if(!match?.point)return;
    try{await navigator.clipboard.writeText(JSON.stringify(match.point));result.textContent='已复制 XYZ · '+match.point.map(label).join(' / ');}
    catch{result.textContent=JSON.stringify(match.point);}
  },Copy,'复制 XYZ');
  const focus=control('focus','使用测量点的光轴深度对焦',()=>{
    if(!match?.point||state()!==project||focus.disabled)return;
    const v=match.focusDistance;
    dialog.close();
    patch({set:{focusDistance:v}},'按画面测量对焦');
  },Focus,'在此对焦');
  get('.sm-controls').append(copy,focus);

  function bind(next){
    revision++;
    if(local?.url)URL.revokeObjectURL(local.url);
    local=next;referenceMeter=null;
    if(local){
      ref.src=local.src;a.textContent=local.caption||local.name;a.title=local.name;
      if(mode.value==='off')mode.value='wipe';
    }else ref.removeAttribute('src');
    display();
  }
  function meter(){
    if(!photo)return;
    const tone=photo.bounds[0].tone;
    const sampled=currentMeter&&uv;
    const comparison=local&&referenceMeter&&mode.value!=='off';
    const source=comparison?'对照 '+referenceMeter(uv)+'  /  ':'';
    get('.sm-tone').textContent=(sampled?'局部亮度  ·  ':'画面亮度  ·  ')+source+'本帧 '+
      (sampled?currentMeter(uv):percent(tone.mean))+(comparison||sampled?'':'  /  近黑 '+percent(tone.black)+'  /  近白 '+percent(tone.white));
  }
  function updateMeter(){
    if(!photo)return;
    if(local&&ref.complete)referenceMeter=displayMeter(ref,photo.width/photo.height,fit.value);
    if(render.complete&&!currentMeter)currentMeter=displayMeter(render,photo.width/photo.height,'cover');
    meter();
  }
  render.onload=ref.onload=updateMeter;
  function display(){
    const show=!!local&&mode.value!=='off',wipe=show&&mode.value==='wipe';
    const ratio=slider.valueAsNumber;
    clear.disabled=mode.disabled=!local;
    pin.disabled=magnify.disabled=!photo;
    slider.disabled=fit.disabled=!show;
    ref.hidden=!show;divider.hidden=!wipe;
    ref.style.objectFit=fit.value;
    ref.style.clipPath=wipe?'inset(0 '+(100-ratio)+'% 0 0)':'';
    ref.style.opacity=wipe?1:ratio*.01;
    slider.title=wipe?'分隔线位置':'参考不透明度';
    divider.style.left=ratio+'%';
    a.hidden=!show||(wipe&&ratio<14);b.hidden=!wipe||ratio>86;
    get('.sm-percent').textContent=show?label(ratio)+'%':'—';
    meter();
  }
  mode.onchange=slider.oninput=display;
  fit.onchange=()=>{display();updateMeter();};
  function resize(){
    if(!photo||!dialog.open)return;
    const factor=zoom?1:Math.min(screen.clientWidth/photo.width,screen.clientHeight/photo.height);
    box.style.width=photo.width*factor+'px';box.style.height=photo.height*factor+'px';
    magnify.setAttribute('aria-pressed',String(zoom));
    if(zoom){
      screen.scrollLeft=Math.max(0,((uv?.[0]??.5)*photo.width-screen.clientWidth*.5));
      screen.scrollTop=Math.max(0,((uv?.[1]??.5)*photo.height-screen.clientHeight*.5));
    }
  }
  const obs=new ResizeObserver(resize);
  obs.observe(screen);
  file.onchange=async()=>{
    const input=file.files?.[0];file.value='';if(!input)return;
    const request=++revision;
    let url;
    try{
      if(!['image/png','image/jpeg','image/webp'].includes(input.type)||input.size>24*1048576)
        throw Error('请选择 24 MiB 以内的 PNG、JPG 或 WebP。');
      url=URL.createObjectURL(input);
      const image=new Image();image.src=url;
      await image.decode();
      if(request!==revision||!dialog.open)return;
      if(image.naturalWidth*image.naturalHeight>40000000)throw Error('对照图请缩至 4000 万像素以内。');
      bind({name:input.name,caption:'参考图  ·  '+image.naturalWidth+' × '+image.naturalHeight,url,src:url});url=null;
    }catch(e){if(request===revision)result.textContent=e.message;}
    finally{if(url)URL.revokeObjectURL(url);}
  };
  divider.onpointerdown=e=>{e.stopPropagation();e.preventDefault();divider.setPointerCapture(e.pointerId);};
  divider.onpointermove=e=>{
    if(!divider.hasPointerCapture(e.pointerId))return;
    const r=box.getBoundingClientRect();slider.value=100*(e.clientX-r.left)/r.width;display();
  };
  function read(){
    marker.hidden=!uv;match=null;meter();
    copy.disabled=focus.disabled=true;
    if(!measure)return;
    if(!uv){
      result.textContent='点画面测坐标 · 仅读取指定平面或地形，忽略前景物件';
      return;
    }
    marker.style.left=percent(uv[0]);marker.style.top=percent(uv[1]);
    match=measure.sample(uv);
    const location='UV '+uv.map(label).join(' / ');
    if(match.miss){result.textContent=location+' · 未相交';return;}
    const showTile=match.id?' · '+match.id:'';
    result.textContent='XYZ '+match.point.map(label).join(' / ')+' m  ·  焦平面 '+label(match.focusDistance)+' m'+showTile;
    result.title=location+(match.grid?' · 高程列/行 (0 起) '+match.grid.map(label).join(' / ')+' · 坡度 '+label(match.slope)+'°':'');
    copy.disabled=false;
    const reason=project.pipeline!=='physical'?'需要光影增强':project.curves?.focusDistance?'已设对焦曲线，请编辑曲线':
      match.focusDistance<.05||match.focusDistance>1200?'超出焦距范围':'';
    focus.disabled=!!reason;focus.title=reason||'使用测量点的光轴深度对焦';
  }
  function calibrate(){
    const key=target.value,axis=key.startsWith('plane:')?key.slice(6):null;
    get('.sm-plane').hidden=!axis;
    measure=null;
    try{
      const params=axis?{axis,level:level.valueAsNumber}:key==='ground'?{}:{id:key.slice(5)};
      measure=frameProbe(project,{...params,frame:photo.frames[0]});
      read();
    }catch(e){read();result.textContent=e.message;}
  }
  target.onchange=level.onchange=calibrate;
  box.onpointerdown=e=>{
    if(e.button!==0||!measure||divider.contains(e.target))return;
    const r=box.getBoundingClientRect();
    const norm=f=>Math.min(1,Math.max(0,f));
    uv=[norm((e.clientX-r.left)/r.width),norm((e.clientY-r.top)/r.height)];read();
  };
  box.ondblclick=()=>{uv=null;read();};
  function cleanup(){
    currentMeter=referenceMeter=null;
    epoch++;revision++;
    project=measure=photo=uv=match=null;
    render.removeAttribute('src');box.hidden=true;
  }
  dialog.onclose=cleanup;
  const reset=()=>{if(dialog.open)dialog.close();cleanup();bind(null);};
  async function open(){
    if(dialog.open)return;
    pause();project=state();
    const {duration,fps,width,height,seconds}=project;
    const frame=sceneTimeline(duration,fps).frameAt(seconds),ticket=++epoch;
    zoom=false;box.hidden=true;message.hidden=false;message.textContent='正在按成片质量渲染…';
    get('.sm-meta').textContent='F '+String(frame).padStart(4,'0');
    result.textContent='';result.title='';copy.disabled=focus.disabled=target.disabled=true;
    get('.sm-tone').textContent='';get('.sm-plane').hidden=true;
    marker.hidden=true;display();dialog.showModal();
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    if(!dialog.open||ticket!==epoch)return;
    try{
      const factor=Math.min(1,3840/width,2160/height);
      const shot=await inspect({frames:[frame],width:Math.max(128,Math.round(width*factor)),height:Math.max(128,Math.round(height*factor))});
      if(!dialog.open||ticket!==epoch||state()!==project)return;
      photo=shot;render.src=photo.dataUrl;box.hidden=false;message.hidden=true;
      get('.sm-meta').textContent+='  ·  '+photo.width+' × '+photo.height+(factor<1?'  ·  缩幅':'')+'  ·  参考图不写入工程或输出';
      updateMeter();
      target.replaceChildren();
      const tiles=project.objects.filter(measurableTile);
      if(tiles.length)target.add(new Option('最近地形','ground'));
      for(const o of tiles)target.add(new Option(o.name,'tile:'+o.id));
      for(const k of ['y','z','x'])target.add(new Option(k.toUpperCase()+' 平面','plane:'+k));
      target.disabled=false;
      resize();display();calibrate();
    }catch(e){if(ticket===epoch){message.textContent=e.message;report(e.message,null,true);}}
  }
  return {open,reset,dispose(){reset();obs.disconnect();dialog.remove();}};
}
