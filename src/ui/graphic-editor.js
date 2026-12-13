import { graphicData, graphicFromSvg } from '../core/graphic.js';
import { artworkCanvas } from '../modeling/graphic-map.js';
import { button } from './studio-controls.js';

// Author the artwork once. The same saved layers drive the object's albedo,
// luminous map and any spot projector referencing its stable ID.
export function editGraphic(host,object) {
  const scene=host.state();host.pause();
  const draft=structuredClone(object.graphic||graphicData({caption:object.name,aspect:2}));
  const box=document.createElement('dialog');box.className='forge-dialog forge-print';
  box.setAttribute('aria-label','矢量贴花');
  box.innerHTML=`<header><strong>矢量贴花</strong><span>可作为聚光灯投影片</span></header>
  <section class="print-split"><div class="print-board"></div>
    <div class="print-fields">
      <div class="kit-inputs">
        <label>文字<input type="text" maxlength="80" data-key="caption" aria-label="贴花文字"></label>
        <label>底色<input type="color" data-key="paper" aria-label="贴花底色"></label>
        <label>字色<input type="color" data-key="ink" aria-label="贴花字色"></label>
      </div>
      <div class="kit-inputs">
        <label>长宽比<input type="number" data-key="aspect" step=".1" min=".1" max="10" aria-label="图案长宽比"></label>
        <label>字号<input type="number" data-key="textSize" step=".01" min=".025" max="1" aria-label="字号"></label>
        <label>行位置<input type="number" data-key="textY" step=".01" min="-.5" max=".5" aria-label="行位置"></label>
        <label>投影面<select data-key="plane" aria-label="投影面"><option value="xy">XY</option><option value="xz">XZ</option><option value="zy">ZY</option></select></label>
      </div>
      <div class="kit-nav"><input type="file" accept=".svg" hidden><button type="button" class="studio-button" data-studio-action="graphic-svg">读入 SVG 色层</button></div>
      <div class="print-layers"></div>
      <p class="mw-hint">纯色路径按文档顺序叠加。底材为白色时最接近左侧预览；在物体上调整缩放以改变实际尺寸。</p>
    </div></section><footer><output role="status"></output><div></div></footer>`;
  const $=q=>box.querySelector(q);
  const fields=[...box.querySelectorAll('[data-key]')];
  const apply=button('graphic-apply','应用贴花',()=>{
    try {
      if(host.state()!==scene)throw Error('工程已更新，请重新打开。');
      if(host.patch({objects:[{id:object.id,graphic:graphicData(draft)}]},'编辑贴花',{raise:true}))box.close();
    }catch(e){error(e);}
  },null,'应用贴花');
  function error(e){
    $('output').textContent=e.message;$('output').classList.add('error');apply.disabled=true;
  }
  function preview(){
    try {
      const data=graphicData(draft);
      $('.print-board').replaceChildren(artworkCanvas(data,576));
      $('output').classList.remove('error');
      $('output').textContent='矢量色层 '+data.layers.length+' · 修改会同步到关联投影灯';
      apply.disabled=false;
    }catch(e){error(e);}
  }
  function draw(){
    for(const input of fields) {
      const key=input.dataset.key;
      input.value=draft[key];
      input.oninput=()=>{draft[key]=input.type==='number'?input.valueAsNumber:input.value;preview();};
    }
    const list=$('.print-layers');list.replaceChildren();
    for(const [i,layer] of draft.layers.entries()){
      const row=document.createElement('div');row.className='kit-inputs';
      for(const [key,title,type,step] of [['fill','色层 '+(i+1),'color'],['count','环数','number',1],['angle','旋转','number',1],['stroke','线宽','number',.002]]){
        const label=document.createElement('label');label.textContent=title;
        const input=document.createElement('input');input.type=type;input.value=layer[key];
        if(step)input.step=step;
        input.setAttribute('aria-label',key+'-'+i);
        input.oninput=()=>{layer[key]=type==='number'?input.valueAsNumber:input.value;preview();};
        label.append(input);row.append(label);
      }
      row.append(button('graphic-remove-'+i,'删除第 '+(i+1)+' 层',()=>{draft.layers.splice(i,1);draw();},null,'×'));
      list.append(row);
    }
    preview();
  }
  const file=$('input[type=file]');
  $('.kit-nav button').onclick=()=>file.click();
  file.onchange=async()=>{
    const f=file.files[0];file.value='';
    if(!f)return;
    try{
      if(f.size>262144)throw Error('请使用不超过 256 KiB 的 SVG。');
      Object.assign(draft,graphicFromSvg(await f.text()));draw();
    }catch(e){error(e);}
  };
  $('footer div').append(button('graphic-cancel','取消',()=>box.close(),null,'取消'),apply);
  document.body.append(box);box.onclose=()=>box.remove();box.showModal();draw();
}
