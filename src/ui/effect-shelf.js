import { Crosshair, ArrowDownToLine, BookMarked, Check, ChevronLeft, ChevronRight, FolderInput, Trash2, X } from 'lucide';
import { button } from './studio-controls.js';
import { captureLook, compareLook, lookFromFile, LOOK_KINDS, parseLook, protectedSettings } from '../core/effect-transfer.js';
import './effect-shelf.css';

const storageKey='studio.effect-shelf.v1';
const cap=40;
function read(){
  try{
    return JSON.parse(localStorage.getItem(storageKey)||'[]').slice(0,cap).flatMap(x=>{
      try{return [{name:String(x.name).slice(0,36),look:parseLook(x.look),id:String(x.id)}];}catch{return [];}
    });
  }catch{return [];}
}
const create=(tag,cls,copy)=>{
  const x=document.createElement(tag);if(cls)x.className=cls;if(copy)x.textContent=copy;return x;
};
const safeName=value=>String(value||'').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'').trim().slice(0,36);
const labels={model:'镜头表面',water:'合成水光',free:'粒子图谱'};

export function showEffectShelf(ctx,announce){
  const kind=ctx.target.kind,here=LOOK_KINDS[kind],current=captureLook(ctx.target);
  const d=create('dialog','effect-shelf');d.setAttribute('aria-label','效果库');
  d.innerHTML=`<header><strong>效果库</strong><i></i><span></span></header>
    <div class="es-work">
      <aside>
        <div class="es-store"><label>收藏当前效果<input maxlength="36" aria-label="收藏名称"></label></div>
        <div class="es-collection"><strong>本机收藏</strong><small></small></div>
        <div class="es-list"></div>
        <div class="es-import"><input type="file" hidden accept=".pms,.pmslook,.json"><small>只读取效果参数，不会打开或替换工程</small></div>
      </aside>
      <section class="es-view">
        <div class="es-source"><strong></strong><span></span><button type="button" class="es-layout" aria-pressed="false">并排查看</button></div>
        <div class="es-wall"><div class="es-images">
          <img alt="当前设置" class="es-a"><img alt="试用设置" class="es-b">
          <span class="es-tag es-before">A　当前</span><span class="es-tag es-after">B　试用</span>
          <div class="es-wipe"><b>‹ ›</b></div>
          <input type="range" min="0" max="100" value="50" aria-label="拖动对比原效果与新效果" class="es-split">
        </div><output class="es-wait" role="status"></output></div>
        <div class="es-seek"><span></span><input type="range" min="1" step="1" aria-label="对比帧">
          <label>帧<input type="number" min="1" step="1" aria-label="对比帧号"></label><small></small>
        </div>
      </section>
      <aside class="es-changes"><div class="es-summary"><strong>选择要复用的参数</strong></div>
        <label class="es-intensity" title="在两个版本的参数之间插值；开关与模式在 50% 时切换">复用强度 <input type="range" min="0" max="100" value="100" aria-label="复用强度"><b>100%</b></label>
        <div class="es-trial"><label hidden><input type="checkbox">为所选部件开启感应</label></div>
        <div class="es-fields"></div><p></p></aside>
    </div><footer><output role="status"></output></footer>`;
  const $=s=>d.querySelector(s),name=$('.es-store input'),file=$('input[type=file]'),list=$('.es-list'),
    fields=$('.es-fields'),note=$('footer output'),images=$('.es-images'),a=$('.es-a'),b=$('.es-b'),
    split=$('.es-split'),wait=$('.es-wait'),range=$('.es-seek input[type=range]'),number=$('.es-seek input[type=number]');
  let saved=read(),active=null,frame=ctx.frame,chosen,diff,busy=false,ready=false,writing=false;
  let sequence=0,shownFrame=0,pending=false;
  const amount=$('.es-intensity input'),layout=$('.es-layout');
  let sideBySide=kind==='free';
  function changeLayout(){
    images.classList.toggle('es-side',sideBySide);
    layout.setAttribute('aria-pressed',String(sideBySide));
    layout.textContent=sideBySide?'滑动对比':'并排查看';
  }
  layout.onclick=()=>{sideBySide=!sideBySide;changeLayout();};
  amount.oninput=()=>{$('.es-intensity b').textContent=amount.value+'%';apply.disabled=true;};
  amount.onchange=()=>draw(true);
  changeLayout();
  const message=(s,error=false)=>{note.textContent=s;note.classList.toggle('es-error',error);};
  const fail=e=>message(e instanceof SyntaxError?'文件内容无法解析，请选取有效的工程或效果配方。':e.message||String(e),true);
  const persist=next=>{
    try{localStorage.setItem(storageKey,JSON.stringify(next));saved=next;return true;}
    catch{message('本机收藏空间不足，请先导出效果文件。',true);return false;}
  };
  const title=safeName(ctx.title)||here;
  $('header i').textContent=here;$('header span').textContent='目标 · '+title;
  $('header').append(button('look-close','关闭效果库',()=>d.close(),X));
  name.value=title;
  const close=()=>{if(!writing)d.close();};
  const apply=button('look-apply','应用选中的效果参数，一次撤销',async()=>{
    if(!ready||!diff?.count||writing||busy)return;
    try{
      writing=true;apply.disabled=true;
      await ctx.apply(diff);
      d.close();announce('已应用 '+diff.count+' 项参数 · Ctrl+Z 可一次撤销');
    }catch(e){fail(e);writing=false;apply.disabled=false;}
  },Check,'应用所选');
  $('footer').append(button('look-cancel','不修改工程',close,null,'取消'),apply);
  function select(item){
    active=item;chosen=undefined;enable.checked=false;amount.value='100';$('.es-intensity b').textContent='100%';amount.disabled=!item;renderList();draw(true);
  }
  function storeLook(value,label){
    const safe=safeName(label);
    if(!safe){message('请填写收藏名称。',true);name.focus();return;}
    const latest=read();
    const existing=latest.find(x=>x.look.kind===kind&&x.name===safe);
    if(existing&&!confirm('要替换本机收藏「'+safe+'」吗？工程文件不会改变。'))return;
    if(!existing&&latest.length>=cap)return message('已有 '+cap+' 个收藏，请先导出并移除不用的效果。',true);
    const item={id:crypto.randomUUID(),name:safe,look:value};
    if(persist([item,...latest.filter(x=>x!==existing)]))select(item);
  }
  const save=button('look-save','收藏当前工程的设置，不含媒体',()=>storeLook(current,name.value),BookMarked,'收藏当前设置');
  $('.es-store').append(save);
  $('.es-import').prepend(button('look-import','从 .pms 工程、.pmslook 或水光配方导入',()=>file.click(),FolderInput,'从工程或配方提取'));
  async function ingest(f){
    if(!f)return;
    const project=/\.pms$/i.test(f.name);
    if(f.size>(project?384*1024*1024:256*1024))throw Error('文件过大，请在源工程中直接导出 .pmslook。');
    const data=JSON.parse((await f.text()).replace(/^\uFEFF/,''));
    const look=lookFromFile(data);
    if(look.kind!==kind)throw Error('这份效果属于「'+LOOK_KINDS[look.kind]+'」，当前是「'+here+'」。');
    if(!d.open)return;
    select({look,name:safeName(f.name.replace(/\.[^.]+$/,''))||'导入效果'});
  }
  file.onchange=()=>{const f=file.files[0];file.value='';ingest(f).catch(fail);};
  d.ondragover=e=>{e.stopPropagation();e.preventDefault();};
  d.ondrop=e=>{e.stopPropagation();e.preventDefault();ingest(e.dataTransfer.files[0]).catch(fail);};
  const download=button('look-download','仅导出标量参数，不携带素材、文件路径或轨迹',()=>{
    const link=create('a');
    const look=active?.look||current;
    link.href=URL.createObjectURL(new Blob([JSON.stringify(look,null,2)],{type:'application/json'}));
    link.download=(active?.name||safeName(name.value)||here)+'.pmslook';link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),2000);
  },ArrowDownToLine,'导出效果');
  const keep=button('look-keep','将提取到的效果加入本机收藏',()=>storeLook(active.look,active.name),BookMarked,'加入收藏');
  const remove=button('look-remove','移除这条本机收藏',()=>{
    if(active?.id&&confirm('移除收藏「'+active.name+'」？不会修改工程。')&&persist(read().filter(x=>x.id!==active.id)))select(null);
  },Trash2);
  $('.es-source').append(keep,download,remove);
  function renderList(){
    const entries=saved.filter(x=>x.look.kind===kind);
    $('.es-collection small').textContent=here+' · '+entries.length;list.replaceChildren();
    for(const item of [null,...(active&&!active.id?[active]:[]),...entries]){
      const btn=create('button','es-card');
      btn.type='button';btn.setAttribute('aria-pressed',String(item===active||!!item?.id&&active?.id===item.id));
      const look=item?.look||current;
      btn.append(create('strong','',item?.name||'当前设置'),create('small','',(item?(item.id?labels[kind]:'临时提取'):'当前工程')+' · '+Object.keys(look.values).length+' 项'));
      btn.onclick=()=>select(item);list.append(btn);
    }
    if(!entries.length&&!active)list.append(create('p','','先收藏当前配置，再调参或打开新工程。回到这里可按组比较和复用。'));
    $('.es-source strong').textContent=active?.name||'当前设置';
    keep.hidden=!active||!!active.id;remove.hidden=!active?.id;
  }
  const enable=$('.es-trial input');
  const trialButton=button('look-touch','在画面上点选临时触点，不写入轨迹',()=>{
    trial=null;shownFrame=0;
    if(probing||trialButton.dataset.test==='held'){
      probing=false;draw(false);
    }else{
      probing=true;images.classList.add('es-probing');
      trialButton.lastChild.textContent='取消选点';
      message('点击预览里的目标表面 · 只试触，不改已有轨迹');
    }
  },Crosshair,'试触表面');
  $('.es-trial').append(trialButton);
  let probing=false,trial=null;
  enable.onchange=()=>{chosen=undefined;draw(true);};
  images.addEventListener('click',async e=>{
    if(!probing||busy||!ctx.probe)return;
    const rect=images.getBoundingClientRect();
    let x=(e.clientX-rect.left)/rect.width;
    if(sideBySide&&images.classList.contains('es-compare'))x=x*2%1;
    const token=sequence;apply.disabled=true;busy=true;
    try{
      const picked=await ctx.probe(frame,x,(e.clientY-rect.top)/rect.height);
      if(!d.open||token!==sequence)return;
      trial=picked;shownFrame=0;probing=false;
      draw(false);
    }catch(e){fail(e);}
    finally{busy=false;if(pending)run();else apply.disabled=!ready||!diff?.count;}
  });
  const handle=()=>images.style.setProperty('--point',split.value+'%');
  split.oninput=handle;handle();
  function paintFields(){
    fields.replaceChildren();
    if(!diff.blocks.length){
      fields.append(create('p','es-empty',active?(amount.value==='0'?'强度为 0%，正在显示原设置。':'可用参数与当前设置一致。'):'从左侧选取一个收藏，或拖入以前的工程。参数差异会显示在这里。'));
    }
    for(const g of diff.blocks){
      const row=create('div','es-row'),label=create('label'),flag=create('input');
      flag.type='checkbox';flag.checked=g.enabled;flag.dataset.group=g.id;
      flag.onchange=()=>{
        chosen=[...fields.querySelectorAll(':checked')].map(n=>n.dataset.group);
        draw(false);
      };
      label.append(flag,create('strong','',g.label));
      const more=create('details'),summary=create('summary','',g.changes.length+' 项');
      const table=create('div','es-diff');
      for(const x of g.changes){
        const line=create('div');line.append(create('span','',x.title),create('del','',x.from),create('b','',x.to));
        line.title=x.title+'：'+x.from+' → '+x.to;table.append(line);
      }
      more.append(summary,table);row.append(label,more);fields.append(row);
    }
    $('.es-changes>p').textContent=[protectedSettings[kind],...diff.skipped].join('。');
  }
  function draw(rebuild){
    probing=false;images.classList.remove('es-probing');
    const canArm=!!ctx.initial&&!!active&&Object.keys(active.look.values).some(k=>k.startsWith('touch.'));
    $('.es-trial label').hidden=!canArm;
    const arm=canArm&&enable.checked&&amount.valueAsNumber>0;
    const target=arm?{...ctx.target,object:{...ctx.target.object,touch:ctx.initial}}:ctx.target;
    const plan=compareLook(target,active?.look||current,chosen,amount.valueAsNumber/100);
    if(arm){
      const changes=plan.plan.objects?.[0]?.touch;
      const base=ctx.target.object.touch?{enabled:true}:ctx.initial;
      plan.plan.objects=[{id:target.object.id,touch:{...base,...changes}}];
      plan.skipped.push('将开启感应，按目标尺寸使用 '+target.object.touch.radius+' m 半径');
      plan.count++;
    }
    trialButton.hidden=!ctx.probe||!target.object?.touch?.enabled;
    if(trialButton.hidden&&trial){trial=null;shownFrame=0;}
    trialButton.dataset.test=trial?'held':'idle';
    trialButton.lastChild.textContent=trial?'清除试触 · 1.65 s':'试触表面';
    $('.es-trial').hidden=!canArm&&trialButton.hidden;
    diff=plan;
    if(rebuild)paintFields();
    layout.hidden=!active;
    ready=false;apply.disabled=true;
    apply.lastChild.textContent=plan.count?'应用 '+plan.count+' 项':'应用所选';
    message(trial?'试触预览 · 应用时只带参数，不会写入这个触点':plan.count?'仅预览 · 拖动分界线比较，应用后可一次撤销':'预览不会改变工程或播放头');
    schedule();
  }
  function schedule(){
    sequence++;ready=false;apply.disabled=true;pending=true;
    const t=(frame-1)/ctx.fps;
    numbers();wait.textContent='渲染对照帧…';wait.hidden=false;
    $('.es-seek>span').textContent=t.toFixed(2)+' s';
    if(!busy)run();
  }
  async function run(){
    if(busy||!d.open)return;
    busy=true;
    try{
      while(pending&&d.open){
        pending=false;
        const token=sequence,f=frame,plan=diff;
        try{
          if(shownFrame!==f){
            const original=await ctx.preview(null,f,trial);
            if(token!==sequence||!d.open)continue;
            a.src=original;await a.decode();shownFrame=f;
            images.style.aspectRatio=a.naturalWidth+'/'+a.naturalHeight;
            images.style.setProperty('--ratio',a.naturalWidth/a.naturalHeight);
          }
          if(plan.count){
            const candidate=await ctx.preview(plan,f,trial);
            if(token!==sequence||!d.open)continue;
            b.src=candidate;await b.decode();
          }
          if(token!==sequence||!d.open)continue;
          images.classList.toggle('es-compare',!!plan.count);
          ready=true;wait.hidden=true;
        }catch(e){
          if(token!==sequence||!d.open)continue;
          wait.textContent='当前帧预览失败';fail(e);ready=false;
        }
      }
    }finally{busy=false;apply.disabled=!ready||!diff?.count;}
  }
  function numbers(){range.value=number.value=String(frame);}
  function seek(n){
    const next=Math.max(1,Math.min(ctx.frames,Math.round(n)||1));
    if(frame!==next){frame=next;schedule();}else {numbers();apply.disabled=!ready||!diff?.count||busy;}
  }
  range.max=number.max=String(ctx.frames);
  $('.es-seek small').textContent='/ '+ctx.frames;
  number.onchange=()=>seek(number.valueAsNumber);
  range.oninput=()=>{number.value=range.value;apply.disabled=true;};
  range.onchange=()=>seek(range.valueAsNumber);
  range.before(button('look-prev','前一帧',()=>seek(frame-1),ChevronLeft));
  range.after(button('look-next','后一帧',()=>seek(frame+1),ChevronRight));
  d.onkeydown=e=>{if(e.key==='Escape'&&writing)e.preventDefault();e.stopPropagation();};
  d.oncancel=e=>{if(writing)e.preventDefault();};
  d.onclose=()=>{sequence++;d.remove();};
  document.body.append(d);d.showModal();
  select(null);
}
