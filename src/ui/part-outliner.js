import { Eye, EyeOff } from 'lucide';
import { copiesOf } from '../core/form-tools.js';
import { MODEL_TYPES } from '../core/modeling-recipe.js';
import { objectLinks, sceneLinks } from '../core/scene-links.js';
import { button } from './studio-controls.js';

const roles={track:'运动路径',along:'沿线阵列',ground:'贴地散布',handle:'布料牵引',buoy:'水面',gobo:'灯光投影',follow:'机位跟随',instance:'组件',asset:'素材'};
const scopes={all:'全部',related:'有关联',motion:'有运动',physics:'有物理',copies:'多实例',hidden:'已隐藏'};
const fold=value=>String(value).normalize('NFKC').toLowerCase();

// The view's query and navigation never become part of a saved scene.
export function createPartOutliner({host,body,line,switchTo}) {
  let query='',scope='all',last='';
  function reset(){query='';scope='all';last='';}
  function render(scene){
    const {objects,selected}=scene;
    if(!objects.length){reset();return;}
    const links=sceneLinks(scene);
    const attached=new Set(links.flatMap(l=>[l.source==='object'&&l.from,l.target==='object'&&l.to]));
    const tests={
      all:()=>true,related:o=>attached.has(o.id),
      motion:o=>!!o.motion||o.type==='walker'||!!o.buoy,
      physics:o=>!!(o.sim||o.surface||o.collider||o.buoy),
      copies:o=>!!(o.source||o.repeat||o.scatter||o.along),hidden:o=>!o.visible
    };
    const bar=line('div','mw-finder');
    const input=line('input','');
    Object.assign(input,{type:'search',placeholder:'搜索名称、ID 或类型',value:query,spellcheck:false});
    input.setAttribute('aria-label','搜索部件');
    input.title='按名称、ID、组件或类型搜索 · Ctrl+F';
    const group=line('select','');
    group.setAttribute('aria-label','筛选部件');
    for(const [key,label] of Object.entries(scopes))group.add(new Option(label,key));
    group.value=scope;
    const count=line('output','');
    count.setAttribute('aria-live','polite');
    bar.append(input,count,group);
    const list=line('div','mw-list');
    list.setAttribute('aria-label','部件列表');
    const entries=objects.map(o=>{
      const row=line('div','mw-item');
      row.classList.toggle('selected',selected===o.id);
      row.classList.toggle('muted',!o.visible);
      const type=MODEL_TYPES[o.type];
      const select=button('select-part',o.name+' · '+type+' / '+o.id+' · 双击定位',()=>host.select(o.id),null,o.name);
      const copies=copiesOf(o);
      if(copies>1)select.append(line('small','mw-copies',' × '+copies));
      select.dataset.modelId=o.id;
      select.setAttribute('aria-pressed',String(selected===o.id));
      select.addEventListener('dblclick',()=>host.focus(o.id));
      const visibility=button('visible-part',(o.visible?'隐藏':'显示')+o.name,()=>{
        host.edit('部件显隐',()=>{o.visible=!o.visible},true);
      },o.visible?Eye:EyeOff);
      visibility.dataset.toggleId=o.id;
      row.append(line('i',''),select,visibility);
      row.firstChild.style.backgroundColor=o.color;
      list.append(row);
      const component=scene.components?.find(d=>d.id===o.source);
      const index=fold([o.id,o.name,type,o.type,o.source,component?.name,o.pbr?.pattern].join(' '));
      return {row,o,index,select};
    });
    const empty=line('div','mw-no-results','没有匹配的部件');
    const clear=button('parts-reset','清除筛选',()=>{reset();apply();input.focus();},null,'清除筛选');
    empty.append(clear);list.append(empty);
    function apply(){
      const terms=fold(query.trim()).split(/\s+/);
      input.value=query;group.value=scope;
      let matches=0;
      for(const {o,row,index} of entries){
        row.hidden=!tests[scope](o)||!terms.every(t=>index.includes(t));
        if(!row.hidden)matches++;
      }
      count.textContent=matches+'/'+objects.length;
      count.title='当前匹配 '+matches+' 个部件';
      empty.hidden=matches!==0;
      list.scrollTop=0;
    }
    apply();
    // A canvas pick or newly added object must never get lost under an old filter.
    if(last!==selected&&entries.some(e=>e.o.id===selected&&e.row.hidden)){reset();apply();}
    last=selected;
    input.oninput=()=>{query=input.value;apply();};
    group.onchange=()=>{scope=group.value;apply();};
    input.onkeydown=e=>{
      if(e.isComposing)return;
      const first=entries.find(e=>!e.row.hidden);
      if(e.key==='Enter')first?.select.click();
      else if(e.key==='ArrowDown')first?.select.focus();
      else if(e.key==='Escape'){reset();apply();}
      else return;
      e.stopPropagation();e.preventDefault();
    };
    body.append(bar,list);
    if(!selected||!objects.some(o=>o.id===selected))return;
    const {uses,usedBy,siblings}=objectLinks(scene,selected,links);
    if(!uses.length&&!usedBy.length&&!siblings.length)return;
    const panel=line('details','mw-related');
    const info=[uses.length&&'引用 '+uses.length,usedBy.length&&'被引用 '+usedBy.length,siblings.length&&'同源 '+siblings.length].filter(Boolean);
    const summary=line('summary','',info.join('　'));
    summary.append(line('code','',selected));
    const refs=line('div','');
    function add(id,kind,role){
      const options={object:objects,light:scene.fixtures,component:scene.components,asset:scene.assets};
      const name=options[kind]?.find(o=>o.id===id)?.name||id;
      const item=button('parts-link',role+' · '+name+' / '+id,()=>{
        if(kind==='object'){reset();host.select(id);}
        else switchTo(kind==='light'?'light':kind==='camera'?'shot':kind==='asset'?'motion':'form');
      });
      item.dataset.ref=id;item.dataset.kind=kind;
      item.append(line('span','',role),line('b','',name));
      refs.append(item);
    }
    for(const l of uses)add(l.to,l.target,roles[l.relation]);
    for(const l of usedBy)add(l.from,l.source,'← '+roles[l.relation]);
    for(const id of siblings)add(id,'object','同源实例');
    panel.append(summary,refs);
    body.append(panel);
  }
  return {render,reset,search(){
    switchTo('objects');
    const input=body.querySelector('.mw-finder input');
    input?.focus();input?.select();
  }};
}
