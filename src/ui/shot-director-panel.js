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
  async function compare(accept) {
    const {recipe,revision:token}=read();
    const {sunX:x,sunY:y,lightAngle:a}=recipe;
    const options=recipe.environment?[
      {sunX:Math.max(-6,x-.52),sunY:Math.min(4,Math.max(.07,y*.67))},
      {sunX:Math.min(6,x+.53),sunY:Math.min(4,Math.max(.07,y*1.25))},
      {sunX:-x,sunY:Math.min(4,y+.22)}
    ]:[{lightAngle:Math.max(-180,a-67)},{lightAngle:Math.min(180,a+67)},{lightAngle:-a}];
    const looks=[{},...options.map(set=>({pipeline:'physical',...set}))];
    const data=await inspect({looks,width:1920});
    const img=proof.querySelector('img'),note=proof.querySelector('output');
    proof.querySelector('strong').textContent='同帧试光';
    proof.querySelector('header span').textContent='L1 为当前，点击其他画面应用布光';
    const cell=e=>{
      const b=img.getBoundingClientRect();
      return Math.min(3,Math.floor((e.clientY-b.top)*2/b.height)*2+Math.floor((e.clientX-b.left)*2/b.width));
    };
    img.src=data.dataUrl;
    img.onmousemove=e=>{
      const i=cell(e),tone=data.bounds[i].tone;
      note.textContent='L'+(i+1)+' · 平均亮度 '+(tone.mean*100).toFixed(1)+'% · 接近纯白 '+(tone.white*100).toFixed(2)+'% · 接近纯黑 '+(tone.black*100).toFixed(2)+'%';
    };
    img.onclick=e=>{
      if(token!==read().revision){note.textContent='工程有更新，请重新试光。';return;}
      const i=cell(e);proof.close();if(i)accept(looks[i]);focus();
    };
    note.textContent='移动到画面上查看亮度。按 Esc 保持当前设置。';
    proof.showModal();
  }
  async function contact(subject) {
    const {frames,recipe}=read();
    const sampleFrames=Array.from({length:6},(_,i)=>subject ?
      Math.min(frames,Math.max(1,Math.round(recipe.seconds*recipe.fps)+1+Math.round(i*recipe.fps*.18))) :
      1+Math.round((frames-1)*i/5));
    if(subject && sampleFrames.at(-1)===frames) {
      const step=Math.max(1,Math.min(Math.floor((frames-1)/5),Math.round(recipe.fps*.18)));
      for(let i=0;i<6;i++)sampleFrames[i]=Math.max(1,frames-(5-i)*step);
    }
    const data=await inspect({frames:sampleFrames,width:1560,subject,audit:!subject});
    const img=proof.querySelector('img');
    proof.querySelector('strong').textContent='镜头检查';
    proof.querySelector('header span').textContent='点击一帧定位时间轴';
    img.onmousemove=null;
    img.src=data.dataUrl;
    img.onclick=e=>{
      const rect=img.getBoundingClientRect();
      const i=Math.min(5,Math.floor((e.clientY-rect.top)/rect.height*2)*3+Math.floor((e.clientX-rect.left)/rect.width*3));
      proof.close();seek(sampleFrames[i]);focus();
    };
    const note=proof.querySelector('output');
    note.textContent=data.warnings.join(' ') || (subject?'单件检查 · 对照脚底、跨步与动作关节':'六帧全景 · 检查取景、遮挡与首尾位置');
    proof.showModal();
  }
  return {
    open(){revision=read().revision;compact();panel.showModal();query.focus();query.setSelectionRange(0,0);query.scrollTop=0;},
    importRecipe,contact,compare,
    dispose(){panel.remove();proof.remove();}
  };
}
