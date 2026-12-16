import { COURSE_FIELDS,courseStart } from '../core/cladding.js';
import { regionData,STATIC_TYPES } from '../core/form-tools.js';
import { componentFromObjects, normalizeDefinitions } from '../core/assembly-kit.js';
import { makeModelObject, SHAPE_FIELDS } from '../core/modeling-recipe.js';
import { button } from './studio-controls.js';
import { openProfileEditor } from './profile-editor.js';

function sheet(title,body,done) {
  const dialog=document.createElement('dialog');dialog.className='forge-dialog forge-kit';
  dialog.innerHTML='<header><strong></strong></header><section></section><footer><output role="status"></output><div></div></footer>';
  dialog.setAttribute('aria-label',title);
  dialog.querySelector('strong').textContent=title;
  const status=dialog.querySelector('output'),footer=dialog.querySelector('footer div');
  const fail=err=>{status.classList.add('error');status.textContent=err.message||err;};
  const info=text=>{status.textContent=text;status.classList.remove('error');};
  const content=dialog.querySelector('section');
  const save=button('kit-apply','应用组件',()=>{
    try{if(done()!==false)dialog.close();}catch(e){fail(e);}
  },null,'应用');
  footer.append(button('kit-cancel','取消',()=>dialog.close(),null,'取消'),save);
  dialog.onclose=()=>dialog.remove();
  body({content,fail,info});
  document.body.append(dialog);dialog.showModal();
}
function element(tag,name,text){
  const el=document.createElement(tag);el.className=name;
  if(text!==undefined)el.textContent=text;
  return el;
}
function input(parent,title,value,change,type='text'){
  const label=element('label','',title),control=document.createElement('input');
  control.setAttribute('aria-label',title);
  control.type=type;control.value=value;control.maxLength=40;
  if(type==='number')control.step='any';
  control.oninput=()=>change(type==='number'?control.valueAsNumber:control.value);
  label.append(control);parent.append(label);return control;
}
function select(parent,title,items,chosen,change) {
  const control=document.createElement('select');
  control.setAttribute('aria-label',title);control.title=title;
  for(const [key,label] of items)control.add(new Option(label,key));
  control.value=chosen;
  control.onchange=()=>change(control.value);
  parent.append(control);return control;
}

export function collectParts(host){
  const scene=host.state(),selected=host.current();
  const tracks=new Set(scene.objects.flatMap(o=>[o.motion?.track,o.along?.track,...(o.sim?.handles||[]).map(h=>h.target)]));
  const possible=scene.objects.filter(o=>STATIC_TYPES.includes(o.type)&&!o.motion&&!o.collider&&!o.along&&!o.buoy&&!o.scatter&&!tracks.has(o.id));
  if(!possible.length)return host.report('请先添加不含路线或碰撞的造型。',null,true);
  host.pause();
  const ids=new Set([possible.includes(selected)?selected.id:possible[0].id]);
  let id='part-'+crypto.randomUUID().slice(0,8),name='自制组件 '+((scene.components?.length||0)+1);
  sheet('收为组件',({content,info})=>{
    info('按选择顺序，以第一件的位置为组件原点。');
    const row=element('div','kit-inputs');
    input(row,'组件名',name,value=>name=value);input(row,'调用 ID',id,value=>id=value);
    const list=element('div','kit-parts');content.append(row,list);
    for(const o of possible) {
      const label=element('label',''),box=document.createElement('input');
      box.type='checkbox';box.value=o.id;box.checked=ids.has(o.id);
      box.onchange=()=>{if(box.checked)ids.add(o.id);else ids.delete(o.id);info('选中 '+ids.size+' 件，应用后可整组调整。');};
      const title=element('span','',o.name);title.title=o.id;
      label.append(box,title);list.append(label);
    }
  },()=>{
    if(scene!==host.state())throw Error('工程已变化，请重新选择。');
    if(scene.components?.some(c=>c.id===id))throw Error('调用 ID 已占用，请更换名称。');
    const members=[...ids].map(key=>possible.find(o=>o.id===key));
    const def=componentFromObjects(id,name,members,makeModelObject);
    const root=members[0],edit={id:root.id,type:'assembly',source:id,name:def.name,position:root.position};
    const patch={objects:[edit],components:[def],remove:members.slice(1).map(o=>o.id),select:root.id};
    if(scene.camera?.follow&&ids.has(scene.camera.follow))patch.camera={follow:root.id};
    return host.patch(patch,'收为组件');
  });
}

function targets(part) {
  const opts=[['shape',SHAPE_FIELDS[part.type][0]]];
  for(const [field,label] of [['position','位置'],['rotation','旋转'],['scale','缩放']]){
    for(const axis of 'xyz')opts.push([field+'.'+axis,label+' '+axis.toUpperCase()]);
  }
  if(part.type==='extrude'){
    opts.push(['bevel','倒角'],['rake','纵倾 ΔZ / Y']);
    if(part.courses)for(const [k,[name]] of Object.entries(COURSE_FIELDS))opts.push(['courses.'+k,'铺砌 · '+name]);
  }
  if(part.type==='sweep')opts.push(['twist','扭转'],['endScale','末端倍率']);
  for(let i=0;i<(part.repeat||[]).length;i++){
    const stem='repeat.'+i+'.';
    opts.push([stem+'count','阵列 '+(i+1)+' 数量'],[stem+'angle','阵列 '+(i+1)+' 角度']);
    for(const axis of 'xyz')opts.push([stem+'step.'+axis,'阵列 '+(i+1)+' 间距 '+axis.toUpperCase()]);
  }
  return opts;
}

export function editDefinition(host,source){
  host.pause();
  const scene=host.state(),copy=structuredClone(source);
  let active=copy.parts[0],panel=0;
  const refs=scene.objects.filter(o=>o.source===source.id);
  sheet('组件定义 · '+source.name,({content,info})=>{
    info('修改会同步到 '+refs.length+' 个实例。单个实例的参数在造型面板里调。');
    function draw() {
      content.replaceChildren();
      const head=element('div','kit-inputs');content.append(head);
      input(head,'组件名称',copy.name,v=>copy.name=v);
      const choices=copy.parts.map(p=>[p.id,p.name]);
      select(head,'成员',choices,active.id,id=>{active=copy.parts.find(p=>p.id===id);draw();});
      const color=input(head,'颜色',active.color,v=>active.color=v,'color');color.title=active.id;
      if(active.profile)head.append(button('kit-profile','修改成员轮廓',()=>openProfileEditor(active,next=>{
        if(next.type!==active.type)throw Error('定义内只修改轮廓，切换成形方式请创建新零件。');
        delete next.variant;Object.assign(active,next);draw();
      }),null,'编辑轮廓'));
      if(active.rail)head.append(button('kit-rail','修改成员空间路径',()=>openProfileEditor(active,next=>{
        delete next.variant;Object.assign(active,next);draw();
      },{rail:true}),null,'空间路径'));
      const values=element('div','kit-inputs');content.append(values);
      input(values,SHAPE_FIELDS[active.type][0],active.shape,v=>active.shape=v,'number');
      for(let k=0;k<3;k++)input(values,'位置 '+'XYZ'[k],active.position[k],v=>active.position[k]=v,'number');
      if(active.type==='extrude'){
        const row=element('div','kit-inputs');content.append(row);
        input(row,'倒角 / 米',active.bevel,v=>active.bevel=v,'number');
        input(row,'纵倾 ΔZ / Y',active.rake??0,v=>active.rake=v,'number');
        select(row,'实体铺砌',[['off','关闭'],['on','正面 +Z']],active.courses?'on':'off',mode=>{
          if(mode==='off')delete active.courses;else active.courses=courseStart(regionData(active));
          draw();
        });
        const c=active.courses;
        if(c){
          const details=element('details','kit-courses');
          details.append(element('summary','','砌块尺寸、损耗与灰缝'));content.append(details);
          input(row,'灰缝',c.jointColor,v=>c.jointColor=v,'color');
          input(row,'砌块次色',c.accent,v=>c.accent=v,'color');
          select(details,'排布方式',[['running','平行错缝'],['radial','放射拱券']],c.bond,bond=>{c.bond=bond;draw();content.querySelector('.kit-courses').open=true;});
          const fields=Object.entries(COURSE_FIELDS).filter(([k])=>c.bond==='radial'||!k.startsWith('center'));
          let group;
          for(const [i,[k,[label,min,max,step]]] of fields.entries()){
            if(i%4===0){group=element('div','kit-inputs');details.append(group);}
            const field=input(group,label,c[k],v=>c[k]=v,'number');Object.assign(field,{min,max,step});
          }
        }
      }
      const nav=element('div','kit-nav');content.append(nav);
      for(const [i,c] of copy.controls.entries()){
        const item=button('kit-param-'+i,c.label,()=>{panel=i;draw();},null,c.label);
        item.setAttribute('aria-pressed',String(i===panel));nav.append(item);
      }
      nav.append(button('kit-new-control','新建联动参数',()=>{
        const [,min,max]=SHAPE_FIELDS[active.type];
        const suggested='size'+(copy.controls.length+1);
        copy.controls.push({key:suggested,label:active.name+'尺寸',min,max,value:active.shape,
          targets:[{part:active.id,field:'shape',factor:1,offset:0,round:SHAPE_FIELDS[active.type][3]===1}]});
        panel=copy.controls.length-1;draw();
      },null,'＋ 联动参数'));
      if(!copy.controls.length){
        content.append(element('p','mw-hint','给成员的尺寸、位置或重复数量命名，其他人就可以只填参数来复用。'));
        return;
      }
      const c=copy.controls[panel],edit=element('div','kit-inputs');
      content.append(edit);
      input(edit,'参数名',c.label,v=>c.label=v);
      input(edit,'调用键',c.key,v=>c.key=v);
      input(edit,'下限',c.min,v=>c.min=v,'number');
      input(edit,'默认',c.value,v=>c.value=v,'number');
      input(edit,'上限',c.max,v=>c.max=v,'number');
      content.append(element('p','mw-hint','成员值 = 参数 × 倍率 + 偏移。环形等分可选「倒数」，倍率填 360。'));
      for(const [index,t] of c.targets.entries()){
        const row=element('div','kit-inputs kit-link'),part=copy.parts.find(p=>p.id===t.part);
        select(row,'目标零件',choices,t.part,id=>{t.part=id;t.field='shape';draw();});
        const opts=targets(part);
        if(!opts.some(([field])=>field===t.field))opts.push([t.field,t.field]);
        select(row,'驱动属性',opts,t.field,k=>{t.field=k;t.round=k.endsWith('count')||k==='courses.seed';});
        select(row,'方式',[['linear','线性'],['reciprocal','倒数']],t.reciprocal?'reciprocal':'linear',mode=>{t.reciprocal=mode==='reciprocal';});
        input(row,'倍率',t.factor,v=>t.factor=v,'number');
        input(row,'偏移',t.offset,v=>t.offset=v,'number');
        const rounding=element('label','','取整'),check=document.createElement('input');
        check.type='checkbox';check.checked=t.round;check.onchange=()=>t.round=check.checked;rounding.append(check);row.append(rounding);
        row.append(button('kit-drop-link-'+index,'移除联动目标',()=>{c.targets.splice(index,1);draw();},null,'移除'));
        content.append(row);
      }
      const actions=element('div','kit-nav');
      actions.append(button('kit-link','增加联动目标',()=>{
        c.targets.push({part:active.id,field:'position.x',factor:1,offset:0,round:false});draw();
      },null,'＋ 目标'),button('kit-delete-control','删除此参数',()=>{
        copy.controls.splice(panel,1);panel=0;draw();
      },null,'删除参数'));
      content.append(actions);
    }
    draw();
  },()=>{
    if(scene!==host.state())throw Error('工程已变化，请重新打开定义。');
    const [def]=normalizeDefinitions([copy],makeModelObject);
    const objects=refs.map(o=>({id:o.id,params:o.params.filter(p=>def.controls.some(c=>c.key===p.key))}));
    // Replacing controls is explicit; generic sparse instance edits merge by
    // key. Clear removed overrides only inside this single undo transaction.
    return host.patch({components:[def],objects},'修改组件定义',{replaceParams:true});
  });
}
