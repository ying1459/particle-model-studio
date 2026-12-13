import { auditVersion, capabilities, capabilityGroups, capabilityTotals, reviewStates, selectChecks } from '../core/studio-capabilities.js';

function tag(type,className,text) {
  const el=document.createElement(type);
  if(className)el.className=className;
  if(text!=null)el.textContent=text;
  return el;
}
function action(className,text,run) {
  const button=tag('button',className,text);
  button.type='button';button.onclick=run;
  return button;
}
function link(url,title){
  const el=tag('a','cp-link',title+' ↗');
  el.href=url;el.target='_blank';el.rel='noopener noreferrer';
  return el;
}
const pressed=(el,value)=>el.setAttribute('aria-pressed',String(value));
const status=row=>{
  const badge=tag('span','cp-state',row.status);badge.dataset.level=row.state;return badge;
};

export function mountCapabilities(element,settings={}){
  const offline=!!settings.offline;
  const totals=capabilityTotals();
  const root=tag('section','pms-check');
  root.setAttribute('aria-label','技术能力核对表');
  root.innerHTML=`
    <div class="cp-header">
      <div><h2>能力核对 <small>Studio ${auditVersion}</small></h2>
        <p>按效果查实现、适用范围与限制。条目有重叠，数量不代表完成率。</p>
      </div>
      <div class="cp-corner"></div>
    </div>
    <div class="cp-tools">
      <input type="search" aria-label="查找技术" placeholder="搜索名称、缩写或编号，如 全局、PCSS、WA03" autocomplete="off" spellcheck="false" maxlength="128">
      <select aria-label="查看技术类别"></select>
      <button type="button" class="cp-reset">清除筛选</button>
    </div>
    <div class="cp-filters" aria-label="按验证状态筛选"></div>
    <div class="cp-columns">
      <div class="cp-column">
        <div class="cp-headings"><span>技术与检查项</span><output aria-live="polite"></output></div>
        <div class="cp-rows"></div>
      </div>
      <div class="cp-detail" aria-live="polite"></div>
    </div>
    <div class="cp-footer"><span>按本地版本人工复核，不是显卡检测。</span><span>↑ ↓ 切换条目</span></div>`;
  element.append(root);
  const get=q=>root.querySelector(q);
  const input=get('input'),category=get('select'),rows=get('.cp-rows'),detail=get('.cp-detail');
  const corner=get('.cp-corner');
  if(offline){
    corner.append(link('00_开始.html','返回工程预览'));
    if(settings.source)get('.cp-footer').lastElementChild.replaceWith(link(settings.source,'核对范围 · 原帖'));
    const params=new URLSearchParams(location.search);
    input.value=(params.get('q')||'').slice(0,128);
  }else {
    const close=action('cp-close','×',()=>element.close());
    close.setAttribute('aria-label','关闭能力核对');corner.append(close);
  }

  category.add(new Option('全部类别 · '+capabilityGroups.length,''));
  for(const item of capabilityGroups)category.add(new Option(item.name+' · '+item.count,item.code));
  let state='',matches=[],index=0;
  const filters=new Map();
  for(const [k,text,count] of [['','全部',capabilities.length],
    ...Object.entries(reviewStates).map(([k,v])=>[k,v.name,totals[k]])]){
    const b=action('cp-filter',text,()=>{state=k;draw();});
    b.dataset.level=k;b.append(tag('span','',String(count)));
    if(k)b.title=reviewStates[k].hint;
    filters.set(k,b);get('.cp-filters').append(b);
  }
  function inspect(row){
    detail.replaceChildren();detail.scrollTop=0;
    if(!row){
      detail.append(tag('h3','', '没有匹配的技术'),tag('p','cp-note','试试中文短词、缩写或编号；也可清除类别和状态。没有匹配项不表示支持。'));
      return;
    }
    const top=tag('div','cp-top');
    top.append(status(row),tag('span','cp-id',row.id+'   /   '+row.scope));
    const topic=tag('h3','',row.label);
    const tags=tag('span','cp-kicker',row.group);
    const info=tag('p','cp-info',row.detail);
    const note=tag('p','cp-note',reviewStates[row.state].hint);
    detail.append(top,tags,topic,info,note);
    function fact(label,data,mono=false){
      const div=tag('div','cp-fact');
      div.append(tag('b','',label),tag(mono?'code':'span','',data));
      detail.append(div);return div;
    }
    if(row.state!=='N')fact(row.state==='D'?'辅助工具':'相关入口',row.location);
    fact(row.state==='N'?'排查范围':'代码定位',row.file+' · '+row.symbol,true);
    if(row.proof){
      const proof=fact('核对材料',row.proof);
      const sample=Number(row.proof.match(/示范工程 (\d+)/)?.[1]);
      if(sample&&settings.examples?.[sample-1])proof.lastElementChild.append('　',link(settings.examples[sample-1],'看六帧'));
    }
    const cmd='node automation/director.js --support '+row.id;
    const command=tag('div','cp-command');
    const code=tag('code','',cmd);
    const copy=action('cp-copy','复制查询',async()=>{
      try{
        await navigator.clipboard.writeText(cmd);
        copy.textContent='已复制';
      }catch{
        const range=document.createRange();range.selectNodeContents(code);
        const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
        copy.textContent='按 Ctrl+C';
      }
    });
    command.append(code,copy);
    detail.append(command);
  }
  function focus(i,keyboard=false){
    if(!matches.length)return;
    const prev=rows.children[index];
    if(prev){pressed(prev,false);prev.tabIndex=-1;}
    index=Math.max(0,Math.min(matches.length-1,i));
    const current=rows.children[index];
    current.tabIndex=0;pressed(current,true);
    if(keyboard){current.focus({preventScroll:true});current.scrollIntoView({block:'nearest'});}
    inspect(matches[index]);
  }
  function draw(){
    for(const [id,b] of filters)pressed(b,state===id);
    matches=selectChecks(input.value.trim()==='*'?'':input.value,category.value,state);
    get('.cp-headings output').textContent=matches.length+' / '+capabilities.length;
    const fragment=document.createDocumentFragment();
    for(const [i,row] of matches.entries()){
      const entry=action('cp-entry','',()=>focus(i));
      entry.dataset.row=row.id;entry.tabIndex=-1;
      entry.title=row.id+' · '+row.label+' · '+row.group;
      const name=tag('span','cp-name',row.label);
      const first=row.aliases.split(' ')[0];
      if(first&&/^(?:gi|ddgi|rtgi|ssgi|vxgi|ibl|hdri|ltc|ies|csm|pcf|pcss|ao|ssao|hbao\+|gtao|rtao|dfao|ssr|bvh|tlas|svgf|nrd|pbr|ggx|sss|pom|lod|hlod|fft|dof|lut|taa|tsr|dlss|fsr|xess|msaa|fxaa|smaa|ik|pcg|vrs|pso|hrtf)$/.test(first)&&!row.label.toLowerCase().includes(first))
        name.append(tag('small','',first.toUpperCase()));
      entry.append(tag('span','cp-id',row.id),name,status(row));
      pressed(entry,false);fragment.append(entry);
    }
    if(!matches.length)fragment.append(tag('p','cp-empty','没有结果'));
    rows.replaceChildren(fragment);
    rows.scrollTop=0;index=0;
    if(matches.length)focus(0);else inspect(null);
  }
  function reset(){
    input.value='';state='';category.value='';draw();input.focus();
  }
  get('.cp-reset').onclick=reset;input.oninput=category.onchange=draw;
  rows.onkeydown=e=>{
    if(['ArrowUp','ArrowDown','Home','End'].includes(e.key)){
      const dir={ArrowUp:index-1,ArrowDown:index+1,Home:0,End:matches.length-1};
      e.preventDefault();focus(dir[e.key],true);
    }
  };
  input.onkeydown=e=>{
    if(!e.isComposing&&['ArrowDown','Enter'].includes(e.key)){e.preventDefault();focus(0,true);}
  };
  root.addEventListener('keydown',e=>{
    if(!offline&&e.key==='Escape'&&!e.isComposing){
      e.stopPropagation();e.preventDefault();element.close();return;
    }
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){e.preventDefault();input.focus();input.select();}
  });
  draw();
  return {input};
}

export function openCapabilityBrowser(){
  const existing=document.querySelector('dialog.pms-check-dialog');
  if(existing)return existing.querySelector('input')?.focus();
  const dialog=tag('dialog','pms-check-dialog');
  dialog.setAttribute('aria-label','能力核对');
  document.body.append(dialog);
  const {input}=mountCapabilities(dialog);
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  dialog.showModal();input.focus();
}
