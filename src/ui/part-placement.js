import { ALIGNMENT } from '../core/placement.js';
import { button } from './studio-controls.js';
import { Check, X } from 'lucide';

const rigid=o=>o.visible&&!o.sim&&!o.surface&&!o.buoy;
export function editPlacement(host){
  host.pause();host.end();
  const part=host.current(),scene=host.state(),targets=scene.objects.filter(o=>o!==part&&rigid(o));
  const dimensions=host.measurePart(part);
  if(!dimensions)return host.report('请先选择包含可见几何的部件。',null,true);
  const dialog=document.createElement('dialog');
  dialog.className='mw-precision';
  dialog.setAttribute('aria-label','尺寸与对齐');
  dialog.innerHTML=`<header><strong>尺寸与对齐</strong><span></span></header>
    <section>
      <h4>局部尺寸 / 米</h4>
      <div class="mp-lengths"></div>
      <label class="mp-linked"><input type="checkbox" checked>等比缩放</label>
      <h4>摆放位置</h4>
      <label>方向<select aria-label="对齐方向"></select></label>
      <label>参照部件<select aria-label="参照部件"></select></label>
      <label>间距 / 米<input type="number" aria-label="对齐间距" step=".01" min="-100" max="100" value="0"></label>
      <p>尺寸沿部件自身的三轴测量。对齐依据当前帧的世界包围盒，只执行一次，不建立持续约束。</p>
    </section><footer><output role="status"></output></footer>`;
  const get=s=>dialog.querySelector(s);
  get('header span').textContent=part.name;
  const [side,reference]=dialog.querySelectorAll('select');
  const linked=get('.mp-linked input'),gap=get('[aria-label=对齐间距]'),status=get('output');
  const size=dimensions.localSize;
  const adjustable=!part.repeat&&!part.along&&!part.scatter&&size.every(v=>v>=.0001&&v<=500);
  const values=size.slice();
  const update=v=>String(+v.toFixed(6));
  let sizeChanged=false;
  const inputs=size.map((n,i)=>{
    const axis='XYZ'[i],label=document.createElement('label'),input=document.createElement('input');
    label.textContent=axis;
    input.setAttribute('aria-label','局部尺寸 '+axis);
    Object.assign(input,{type:'number',step:'any',min:.0001,max:500,disabled:!adjustable,value:update(n)});
    input.onchange=()=>{
      if(!input.value||!input.checkValidity()){input.value=update(values[i]);return;}
      if(linked.checked){
        const ratio=input.valueAsNumber/values[i];
        for(const [k,field] of inputs.entries())if(i!==k){
          values[k]*=ratio;field.value=update(values[k]);
        }
      }
      values[i]=input.valueAsNumber;
      sizeChanged=true;
    };
    label.append(input);get('.mp-lengths').append(label);return input;
  });
  if(!adjustable)get('.mp-linked').textContent='当前整体尺寸只读，可直接对齐位置。';
  side.add(new Option('保持位置',''));
  const free=['ground','origin'];
  const tiles=targets.filter(o=>o.type==='terrain'&&!o.motion&&!o.rotation[0]&&!o.rotation[2]);
  for(const [id,label] of Object.entries(ALIGNMENT)){
    if(id==='terrain'&&(!tiles.length||part.along||part.scatter||part.type==='terrain'))continue;
    if(targets.length||free.includes(id))side.add(new Option(label,id));
  }
  const needsReference=()=>side.value&&!free.includes(side.value);
  const help=get('section p'),general=help.textContent;
  side.onchange=()=>{
    const terrain=side.value==='terrain';
    const last=reference.value;
    reference.replaceChildren();
    for(const o of terrain?tiles:targets)reference.add(new Option(o.name+' · '+o.id.slice(0,10),o.id));
    if([...reference.options].some(opt=>opt.value===last))reference.value=last;
    help.textContent=terrain?'以部件原点的 XZ 采样三角面，将包围盒底面移至该高度。地形改变后可再次执行。':general;
    reference.parentElement.hidden=!needsReference();
    gap.parentElement.hidden=!side.value||side.value==='center';
  };
  side.onchange();
  const close=()=>dialog.close();
  const accept=()=>{
    try{
      if(scene!==host.state()||part!==host.current())throw Error('部件已变更，请重新选择。');
      const entry={id:part.id};
      if(sizeChanged)entry.size=values;
      if(side.value){
        entry.side=side.value;entry.gap=gap.valueAsNumber;
        if(needsReference())entry.reference=reference.value;
      }
      if(!side.value&&!sizeChanged){close();return;}
      host.patch({place:[entry]},'尺寸与对齐',{raise:true});
      close();
    }catch(e){status.textContent=e.message;}
  };
  get('header').append(button('placement-close','关闭',close,X));
  get('footer').append(button('placement-cancel','取消',close,null,'取消'),button('placement-apply','应用尺寸与对齐',accept,Check,'应用'));
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);dialog.showModal();
}
