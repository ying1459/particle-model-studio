import { Download,FolderOpen,ImageDown } from 'lucide';
import { lightAxes,lightSweep,lightLabel,lightDelta,readLightTable,LIGHT_TABLE_BYTES } from '../core/light-study.js';
import { sceneTimeline } from '../core/studio-transport.js';
import { button } from './studio-controls.js';
import { saveData } from './profile-editor.js';

// The initial comparison is relative to the user's light, never a scenic look.
function directions(recipe){
  const {sunX:x,sunY:y,lightAngle:a}=recipe;
  const wrap=d=>Math.round((((d+540)%360)-180)*100)/100;
  const options=recipe.daylight&&recipe.pipeline==='physical'?[
    {lightAngle:wrap(a-38),sunTilt:Math.max(6,recipe.sunTilt-11)},
    {lightAngle:wrap(a+31),sunTilt:Math.min(84,recipe.sunTilt+13)},
    {lightAngle:wrap(a+151),sunTilt:Math.max(7,recipe.sunTilt*.75)}
  ]:recipe.environment?[
    {sunX:Math.max(-6,x-.52),sunY:Math.min(4,Math.max(.07,y*.67))},
    {sunX:Math.min(6,x+.53),sunY:Math.min(4,Math.max(.07,y*1.25))},
    {sunX:-x,sunY:Math.min(4,y+.22)}
  ]:[{lightAngle:Math.max(-180,a-67)},{lightAngle:Math.min(180,a+67)},{lightAngle:-a}];
  return [{},...options.map(set=>({pipeline:'physical',...set}))];
}

const fmt=v=>typeof v==='number'?Number(v.toFixed(6)):String(v);
const line=([key,v])=>lightLabel(key)+' '+fmt(v);
function summary(changes){
  const fields=Object.keys(changes);
  if(!fields.length)return '当前';
  if(changes.sunTemperature!=null)return changes.sunTemperature+' K';
  if(changes.lightAngle!=null)return fmt(changes.lightAngle)+'°';
  if(changes.sunTilt!=null)return fmt(changes.sunTilt)+'°';
  if(changes.sunX!=null)return 'X '+fmt(changes.sunX);
  return fields.length===1?fmt(changes[fields[0]]):fields.length+' 项';
}
const detail=({changes,skipped})=>{
  const entries=Object.entries(changes);
  const short=entries.length>3?entries.slice(0,2).map(line).join('，')+' 等 '+entries.length+' 项':entries.map(line).join('，')||'当前';
  return short+(skipped.length?' · 曲线优先，略过 '+skipped.map(lightLabel).join('、'):'');
};

// Shared proof dialog, independent lifetime from timeline checks. Imports
// supply bounded numbers and enums; the image is always rendered locally.
export async function lightTableFromFile(file){
  if(file.size>LIGHT_TABLE_BYTES)throw Error('试光表上限为 128 KiB。');
  return readLightTable(await file.text());
}
export async function openLightStudy(proof,{read,inspect,accept,focus,initial}){
  if(proof.open)throw Error('请先关闭当前镜头检查。');
  const {recipe,revision}=read();
  const frame=sceneTimeline(recipe.duration,recipe.fps).frameAt(recipe.seconds);
  const axes=lightAxes(recipe);
  const img=proof.querySelector('img'),note=proof.querySelector('output'),nav=proof.querySelector('nav');
  const sub=proof.querySelector('header span');
  proof.classList.add('light-study');
  proof.setAttribute('aria-label','同帧试光');
  proof.querySelector('strong').textContent='同帧试光';
  img.alt='同一机位下的布光对照';img.hidden=true;
  img.onmousemove=img.onclick=img.onmouseleave=null;
  const q=s=>nav.querySelector(s);
  nav.innerHTML=`<div class="ls-range">
    <select aria-label="试光变量"><option value="">相对光向</option></select>
    <span class="ls-bracket" hidden><input type="number" aria-label="试光起值">至<input type="number" aria-label="试光终值">
      <select aria-label="试光档数"><option value="3">3 档</option><option value="5">5 档</option><option value="8">8 档</option></select>
    </span></div>
    <input type="file" accept=".json,application/json" hidden>
    <div class="ls-files"></div><div class="ls-picks" role="group" aria-label="选择布光"></div>`;
  const axis=q('select'),bracket=q('.ls-bracket'),[from,to]=bracket.querySelectorAll('input');
  const count=bracket.querySelector('select'),file=q('[type=file]'),picks=q('.ls-picks');
  const selected=()=>axes.find(a=>a.key===axis.value);
  for(const a of axes)axis.add(new Option(a.label,a.key));
  axis.onchange=()=>{
    const a=selected();
    bracket.hidden=!a;
    if(!a)return;
    for(const el of [from,to])Object.assign(el,{min:a.min,max:a.max,step:a.step===1?1:'any',
      title:'当前 '+fmt(a.value)+' · 允许 '+a.min+' ～ '+a.max,value:el===from?a.start:a.end});
  };
  let active=true,pending=false,sets=[],imported=null,url='',rest='',invalid=false;
  const state=(s,error=false)=>{
    note.textContent=s;note.classList.toggle('error',error);
  };
  const announce=(s,error=false)=>{rest=s;invalid=error;state(s,error);};
  const guard=()=>{
    if(revision!==read().revision)throw Error('工程已更新，请关闭后重新试光。');
  };
  const draw=async(getTable,title,loaded=false)=>{
    if(pending||!active)return;
    pending=true;nav.inert=img.inert=true;proof.setAttribute('aria-busy','true');
    img.onmouseleave=null;
    state('正在用当前镜头计算光照…');
    try{
      const table=await getTable();
      if(!active)return;
      guard();
      const data=await inspect({looks:table,frames:[frame],width:1920,revision});
      if(!active)return;
      const next=new Image();next.src=data.dataUrl;await next.decode();
      if(!active)return;
      guard();
      const delta=table.map(set=>lightDelta(recipe,set));
      const choose=i=>{
        if(!active||pending||!delta[i])return;
        try{
          guard();
          const {changes}=delta[i];
          if(Object.keys(changes).length)accept(changes);
          proof.close();focus();
        }catch(e){announce(e.message,true);}
      };
      const hover=i=>{
        if(pending)return;
        picks.querySelector('.is-hover')?.classList.remove('is-hover');
        if(!delta[i]){state(rest,invalid);return;}
        const t=data.bounds[i].tone;
        picks.children[i].classList.add('is-hover');
        state('L'+(i+1)+' · '+detail(delta[i])+'　平均亮度 '+(t.mean*100).toFixed(1)+'% · 近白 '+(t.white*100).toFixed(2)+'% · 近黑 '+(t.black*100).toFixed(2)+'%');
      };
      const cols=Math.ceil(Math.sqrt(table.length)),rows=Math.ceil(table.length/cols);
      const cell=e=>{
        const r=img.getBoundingClientRect();
        const col=Math.floor((e.clientX-r.left)*next.naturalWidth/r.width/Math.floor(next.naturalWidth/cols));
        const row=Math.floor((e.clientY-r.top)*next.naturalHeight/r.height/Math.floor(next.naturalHeight/rows));
        return col<0||col>=cols||row<0||row>=rows?-1:row*cols+col;
      };
      picks.replaceChildren();
      delta.forEach((change,i)=>{
        const title=Object.entries(change.changes).map(line).join('\n')||'当前';
        const label='L'+(i+1);
        const b=button('light-pick',label+' · '+title,()=>choose(i),null,label+'   ·   '+summary(change.changes));
        b.onfocus=b.onmouseenter=()=>hover(i);
        b.onblur=b.onmouseleave=()=>hover(-1);
        picks.append(b);
      });
      if(loaded){
        if(!imported)axis.add(new Option('文件中的参数','import'));
        imported=table;axis.value='import';axis.onchange();
      }
      sets=table;url=data.dataUrl;
      img.src=url;img.hidden=false;
      img.onmousemove=e=>hover(cell(e));
      img.onclick=e=>choose(cell(e));
      sub.textContent='F'+frame+'　'+title+' · '+table.length+' 组';
      const skipped=Array.from(new Set(delta.flatMap(d=>d.skipped)));
      announce(skipped.length?'保留已有动画，略过 '+skipped.map(lightLabel).join('、')+'。点击采用其他变化。':
        '悬停查看参数和亮度，点击画面或下方编号采用。Esc 退出，应用后可用 Ctrl+Z 撤销。');
    }catch(e){
      if(!active)return;
      if(!sets.length){proof.close();throw e;}
      announce(e.message,true);
    }finally{
      pending=false;
      if(active){proof.removeAttribute('aria-busy');nav.inert=img.inert=false;img.onmouseleave=()=>state(rest,invalid);}
    }
  };
  const compute=()=>{
    if(axis.value==='import')return draw(()=>imported,'导入试光表');
    const a=selected();
    return draw(()=>a?lightSweep(a,from.valueAsNumber,to.valueAsNumber,Number(count.value)):directions(recipe),a?.label||'相对光向');
  };
  q('.ls-range').append(button('light-run','按当前范围重新试光',compute,null,'重新试光'));
  const load=item=>item&&draw(()=>lightTableFromFile(item),'导入试光表',true);
  file.onchange=()=>{void load(file.files[0]);file.value='';};
  proof.ondragover=e=>{e.preventDefault();};
  proof.ondrop=e=>{
    e.preventDefault();
    if(e.dataTransfer.files.length===1)void load(e.dataTransfer.files[0]);
    else announce('每次请只拖入一张试光表。',true);
  };
  q('.ls-files').append(
    button('light-import','导入 2～9 组参数或 CLI 的 looks.json',()=>file.click(),FolderOpen,'导入试光表'),
    button('light-save','保存屏幕上各组参数，可用 --looks 复现',()=>saveData(JSON.stringify(sets,null,2),'试光表_F'+frame+'.json'),Download,'保存参数'),
    button('light-image','保存布光对照图',()=>{
      const link=document.createElement('a');link.href=url;link.download='同帧试光_F'+frame+'.png';link.click();
    },ImageDown,'存图'));
  proof.addEventListener('close',()=>{
    active=false;nav.inert=img.inert=img.hidden=false;
    proof.ondragover=proof.ondrop=null;
    proof.classList.remove('light-study');proof.removeAttribute('aria-busy');
    proof.setAttribute('aria-label','镜头检查');
    img.onclick=img.onmousemove=img.onmouseleave=null;img.alt='实渲多帧检查';
    img.removeAttribute('src');nav.replaceChildren();state('');
  },{once:true});
  sub.textContent='F'+frame;
  proof.showModal();
  if(initial)await draw(()=>initial,'导入试光表',true);
  else await compute();
}
