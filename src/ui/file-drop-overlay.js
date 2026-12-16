export function installFileDrop({describe,onDrop}) {
  const overlay=document.createElement('div');overlay.className='file-drop-overlay';overlay.hidden=true;
  overlay.setAttribute('aria-live','polite');const label=document.createElement('strong'),hint=document.createElement('span');
  label.textContent='松开鼠标导入文件';overlay.append(label,hint);document.body.append(overlay);
  let depth=0,busy=false,wasInert=false,highlight=null;
  const app=document.querySelector('#app');
  const hasFiles=event=>!event.target.closest?.('.effect-shelf[open],.reel-panel[open],.light-study[open]')&&
    Array.from(event.dataTransfer?.types||[]).includes('Files');
  const reset=()=>{depth=0;overlay.hidden=!busy;highlight?.classList.remove('file-drop-target');highlight=null;document.querySelectorAll('.drop-zone.dragging').forEach(element=>element.classList.remove('dragging'));};
  const highlightTarget=target=>{const candidate=target?.closest?.('.lc-node,#dropZone,#worldDropZone,#morphTargetDropZone');const next=candidate?.matches('.lc-node')&&candidate.querySelector('.lc-node-head small')?.textContent!=='MEDIA'?null:candidate;if(next===highlight)return;highlight?.classList.remove('file-drop-target');highlight=next;highlight?.classList.add('file-drop-target');};
  document.addEventListener('dragenter',event=>{if(!hasFiles(event))return;event.preventDefault();event.stopPropagation();depth++;overlay.hidden=false;hint.textContent=describe(event.target);},true);
  document.addEventListener('dragover',event=>{if(!hasFiles(event))return;event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='copy';hint.textContent=describe(event.target);if(!busy)highlightTarget(event.target);},true);
  document.addEventListener('dragleave',event=>{if(!hasFiles(event))return;depth=Math.max(0,depth-1);if(!depth)reset();},true);
  document.addEventListener('drop',event=>{
    if(!hasFiles(event))return;
    event.preventDefault();event.stopImmediatePropagation();reset();
    const files=Array.from(event.dataTransfer.files),directories=Array.from(event.dataTransfer.items||[]).map(item=>item.webkitGetAsEntry?.()).filter(entry=>entry?.isDirectory).map(entry=>entry.name);
    void onDrop(files,{target:event.target,directories});
  },true);
  window.addEventListener('blur',reset);window.addEventListener('dragend',reset);
  document.addEventListener('keydown',event=>{if(busy){event.preventDefault();event.stopImmediatePropagation();}},true);
  return {setBusy(value,message=''){
    if(value&&!busy){wasInert=app?.inert||false;if(app)app.inert=true;}
    if(!value&&busy&&app)app.inert=wasInert;
    busy=value;overlay.classList.toggle('is-busy',value);label.textContent=value?'正在导入文件…':'松开鼠标导入文件';hint.textContent=message;reset();
  }};
}
