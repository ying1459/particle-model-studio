import { openLightStudy } from './light-study.js';
import { evenlySpaced } from '../core/shot-moments.js';
import { sceneTimeline } from '../core/studio-transport.js';
import { compactShotPlan } from '../core/shot-director.js';
import tracking from '../../examples/shots/blue-tracking.json';
import product from '../../examples/shots/product-turntable.json';
import studio from '../../examples/shots/studio-push.json';
import { button } from './studio-controls.js';
import { X, Check, Film, ClipboardCopy, FolderOpen, Download } from 'lucide';

// The human editor and the assistant use the same declarative shot operations.
// This is a plan reader, not a JS console: unknown fields fail before any edit.
export function createDirectorPanel({read,apply,inspect,seek,focus}) {
  const panel=document.createElement('dialog');panel.className='shot-director';
  panel.setAttribute('aria-label','镜头配方');
  panel.innerHTML=`<header><strong>镜头配方</strong><span>与 CLI / MCP 共用同一份参数</span></header>
  <nav></nav>
  <textarea spellcheck="false" aria-label="镜头配方 JSON" maxlength="524288"></textarea>
  <output role="status"></output><footer></footer>
  <input type="file" hidden accept=".json"></input>`;
  const $=s=>panel.querySelector(s),query=$('textarea'),message=$('output'),file=$('input');
  const proof=document.createElement('dialog');proof.className='shot-proof';
  proof.setAttribute('aria-label','镜头检查');
  proof.innerHTML='<header><strong>镜头检查</strong><span>点击一帧定位时间轴</span></header><img alt="实渲多帧检查"><nav></nav><output></output>';
  document.body.append(panel,proof);
  const close=d=>button('close-plan','关闭',()=>d.close(),X);
  $('header').append(close(panel));proof.querySelector('header').append(close(proof));
  let revision=0;
  const show=(value,failed=false)=>{
    message.textContent=value;
    message.classList.toggle('error',failed);
  };
  const put=data=>{
    query.value=JSON.stringify(data,null,2).replace(/\[\n[\d\s.,e+-]+\]/gi,match=>match.replace(/\s+/g,' ').replace('[ ','[').replace(' ]',']'));
    query.setSelectionRange(0,0);query.scrollTop=0;
    show('可只填要改的字段。含 blank 或 template 会重建场景，Ctrl+Z 撤销整次应用。');
  };
  function compact() {
    const {recipe}=read();
    const linked=recipe.objects.some(o=>o.type==='asset');
    put(compactShotPlan(recipe));
    if(linked)show('含自带 GLB：配方只保留素材编号，跨电脑请另存 .pms。');
  }
  async function check(dryRun) {
    try {
      const raw=JSON.parse(query.value.replace(/^\uFEFF/,''));
      if(!raw||Array.isArray(raw)||typeof raw!=='object')throw Error('请粘贴一个 JSON 对象。');
      const result=await apply({...raw,dryRun,revision});
      if(dryRun)show('通过 · '+result.actors+' 个部件 / '+result.frames+' 帧　'+result.warnings.join(' '));
      else {panel.close();focus();}
      return true;
    } catch(e){show(e.message,true);return false;}
  }
  const presets=document.createElement('select');
  presets.setAttribute('aria-label','插入样例配方');
  const examples=[tracking,product,studio];
  ['样例配方…','蓝调 · 人物跟拍','棚拍 · 单车转台','静物 · 自动推进'].forEach((label,i)=>presets.add(new Option(label,String(i))));
  presets.onchange=()=>{
    const value=examples[Number(presets.value)-1];
    if(value)put(value);
    presets.value='0';
  };
  $('nav').append(
    presets,
    button('plan-read','读取当前参数',compact,Film,'读取当前镜头'),
    button('plan-file','打开 JSON 配方',()=>file.click(),FolderOpen,'导入 JSON'),
    button('plan-copy','复制 JSON',async()=>{
      try { await navigator.clipboard.writeText(query.value);show('已复制配方'); }
      catch {query.select();show('已选中，请按 Ctrl+C 复制。');}
    },ClipboardCopy,'复制'),
    button('plan-download','校验后保存配方，不打包 GLB',async()=>{
      if(!await check(true))return;
      const data=JSON.parse(query.value.replace(/^\uFEFF/,''));
      const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
      const link=document.createElement('a');
      link.download='镜头配方.json';
      link.href=URL.createObjectURL(blob);link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),3000);
    },Download,'保存 JSON')
  );
  async function importRecipe(asset) {
    if(!asset)return false;
    if(asset.size>524288){show('配方不超过 512 KiB，请勿将视频或模型数据贴入。',true);return false;}
    try{
      query.value=await asset.text();
      query.setSelectionRange(0,0);query.scrollTop=0;
      return await check(true);
    }catch(e){show(e.message,true);return false;}
  }
  file.onchange=()=>{
    const asset=file.files[0];file.value='';
    void importRecipe(asset);
  };
  $('footer').append(button('plan-dry','校验但不修改',()=>check(true),null,'检查配方'),
    button('plan-apply','应用为一步编辑',()=>check(false),Check,'应用镜头'));
  function compare(accept,initial) {
    return openLightStudy(proof,{read,inspect,accept,focus,initial});
  }
  async function contact(subject,mode='moments'){
    const {frames,recipe,revision:token}=read();
    const grid=sceneTimeline(recipe.duration,recipe.fps);
    const count=Math.min(6,frames);
    const detail=!!subject||mode==='near';
    let selected;
    if(detail){
      const step=Math.max(1,Math.min(Math.floor((frames-1)/Math.max(1,count-1)),subject?Math.round(recipe.fps*.18):1));
      const center=grid.frameAt(recipe.seconds);
      const first=Math.min(frames-(count-1)*step,Math.max(1,center-(subject?0:Math.floor((count-1)/2))*step));
      selected=Array.from({length:count},(_,i)=>first+i*step);
    }else if(mode==='even')selected=evenlySpaced(frames);
    const nav=proof.querySelector('nav'),img=proof.querySelector('img'),note=proof.querySelector('output');
    const refresh=proof.open;
    if(refresh){
      nav.inert=true;img.inert=true;note.textContent='正在检查镜头…';
    }
    let data;
    try{
      data=await inspect({...(selected?{frames:selected}:{moments:true}),width:1560,subject,audit:!subject});
    }finally{nav.inert=false;img.inert=false;}
    if(refresh&&!proof.open)return;
    const samples=data.frames,cols=Math.ceil(Math.sqrt(samples.length)),rows=Math.ceil(samples.length/cols);
    proof.querySelector('strong').textContent=subject?'单件动作检查':'镜头检查';
    proof.querySelector('header span').textContent='点击画面定位到对应帧';
    const jump=i=>{
      if(i<0||i>=samples.length)return;
      if(token!==read().revision){note.textContent='工程已变化，请重新检查。';return;}
      proof.close();seek(samples[i]);focus();
    };
    const indexAt=e=>{
      const r=img.getBoundingClientRect();
      return Math.floor((e.clientY-r.top)/r.height*rows)*cols+Math.floor((e.clientX-r.left)/r.width*cols);
    };
    nav.replaceChildren();
    const message=data.warnings.join(' ') || (subject?'对照脚底、跨步与关节':mode==='near'?'检查当前帧附近的连续动作':mode==='even'?'按时长等距取样':'优先检查入水、消散与时间转折，无事件时均匀取样');
    if(!subject)for(const [key,name] of [['moments','动作优先'],['even','等距'],['near','当前帧附近']]){
      const item=button('proof-'+key,name,()=>{
        if(key!==mode)contact(null,key).catch(e=>{note.textContent=e.message;});
      },null,name);
      item.setAttribute('aria-pressed',String(mode===key));nav.append(item);
    }
    const download=button('proof-save','保存当前检查图',()=>{
      const link=document.createElement('a');link.href=data.dataUrl;link.download='镜头检查_F'+samples[0]+'–'+samples.at(-1)+'.png';link.click();
    },Download,'保存检查图');
    nav.append(download);
    const steps=document.createElement('div');steps.className='proof-steps';
    samples.forEach((f,i)=>{
      const mark=data.moments?.[i];
      const caption=(mark?mark.label+' · ':'')+'F'+f;
      const who=recipe.objects.find(o=>o.id===mark?.source);
      steps.append(button('proof-jump',(who?who.name+' · ':'')+caption,()=>jump(i),null,caption));
    });
    nav.append(steps);
    img.onclick=e=>jump(indexAt(e));
    img.onmousemove=e=>{
      const i=indexAt(e),b=data.bounds[i];
      if(!b)return;
      const t=b.tone;
      note.textContent='F'+b.frame+'　亮度 '+(t.mean*100).toFixed(1)+'%　近白 '+(t.white*100).toFixed(2)+'%　近黑 '+(t.black*100).toFixed(2)+'%'+
        (b.visibility?'　主体可见 '+(b.visibility.ratio*100).toFixed(1)+'%':'');
    };
    img.onmouseleave=()=>{note.textContent=message;};
    img.src=data.dataUrl;note.textContent=message;
    if(!proof.open)proof.showModal();
  }
  return {
    open(){revision=read().revision;compact();panel.showModal();query.focus();query.setSelectionRange(0,0);query.scrollTop=0;},
    importRecipe,contact,compare,
    dispose(){panel.remove();proof.remove();}
  };
}
