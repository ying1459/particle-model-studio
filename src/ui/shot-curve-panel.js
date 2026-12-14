import { X } from 'lucide';
import { CURVE_FIELDS } from '../core/modeling-recipe.js';
import { CLOCK_FIELDS, CURVE_LIMIT, curveAt } from '../core/shot-curves.js';
import { sceneTimeline } from '../core/studio-transport.js';
import { button } from './studio-controls.js';

// A curve belongs to the shot, not the current selection. Its sample is
// displayed at the playhead without overwriting the original static value.
export function createCurvePanel({host,body,line,num,render}){
  let active='touchTime',open=false,update=null;
  function build(scene){
    const curves=scene.curves||{};
    const n=Object.keys(curves).length;
    const panel=line('details','mw-fold');
    panel.append(line('summary','',n?'时间与光影曲线 · '+n:'时间与光影曲线'));
    panel.open=open;
    panel.ontoggle=()=>{if(panel.isConnected)open=panel.open;};
    const row=line('label','mw-select','参数');
    const select=document.createElement('select');
    select.setAttribute('aria-label','曲线参数');
    for(const [name,[label]] of Object.entries(CURVE_FIELDS)){
      select.add(new Option(label+(curves[name]?' · '+curves[name].length:''),name));
    }
    select.value=active;
    select.onchange=()=>{active=select.value;open=true;render();};
    row.append(select);panel.append(row);
    const keys=curves[active]||[],clock=Object.hasOwn(CLOCK_FIELDS,active);
    const [,min,max]=CURVE_FIELDS[active];
    const grid=sceneTimeline(scene.duration,scene.fps);
    const same=t=>keys.findIndex(k=>Math.abs(t-k.time)<.5/scene.fps);
    const input=num(min,max,'any',0,'当前帧曲线值');
    input.addEventListener('focus',()=>host.pause());
    const commit=list=>host.patch({curves:{[active]:list}},'修改'+CURVE_FIELDS[active][0]+'曲线');
    const save=button('curve-save','记录或替换当前帧的数值',()=>{
      if(!input.checkValidity()||!Number.isFinite(input.valueAsNumber))return input.reportValidity();
      const index=same(scene.seconds);
      const next=keys.filter((_,i)=>i!==index);
      next.push({time:scene.seconds,value:input.valueAsNumber});
      commit(next.sort((a,b)=>a.time-b.time));
    },null,'记录此帧');
    input.required=true;
    input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();save.click();}});
    const fields=line('div','mw-name');
    fields.append(input,save);panel.append(fields);
    update=time=>{
      if(document.activeElement!==input)input.value=Number(Math.max(min,keys.length?curveAt(keys,time):clock?time:scene[active]).toFixed(4));
      const existing=same(time)>=0;
      save.textContent=existing?'替换此帧':'记录此帧';
      save.disabled=keys.length>=CURVE_LIMIT&&!existing;
    };
    update(scene.seconds);
    if(keys.length){
      const list=line('div','mw-key-list');
      for(const key of keys){
        const frame=grid.frameAt(key.time);
        const jump=button('curve-jump',key.time.toFixed(3)+' 秒 → '+key.value,()=>{
          host.view('shot');host.seek(frame);
        },null,key.time>scene.duration?'超时':'F'+frame);
        jump.disabled=key.time>scene.duration;
        list.append(jump,button('curve-remove','删除第 '+frame+' 帧的曲线记录',()=>commit(keys.filter(k=>k!==key)),X));
      }
      panel.append(list);
    }
    panel.append(line('p','mw-hint',clock?
      '数值为源时间（秒）。同值停驻，减小倒放。感应回放仅作用于录制轨迹，现场悬停不受影响。':
      '切换时间轴帧后输入数值。曲线优先于静态设置，删除最后一个记录可还原。'));
    body.append(panel);
  }
  return {build,reset(){update=null;},clock(t){update?.(t);}};
}
