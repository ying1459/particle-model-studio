import { emitterPaths, jetPoint, sanitizePaths } from '../core/free-particle-source.js';

const WIDTH = 720, HEIGHT = 408, SCALE = 278;
const xy = ([x,y]) => [WIDTH*0.5+x*SCALE, HEIGHT*0.5-y*SCALE];
const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);

// Resample long gestures, then smooth only the interior control points. A
// short tap does not create a degenerate emitter and endpoints stay pinned.
function simplify(input) {
  let nodes = input;
  if (nodes.length > 100) {
    nodes = Array.from({ length:100 },(_,i) => nodes[Math.round(i*(input.length-1)/99)]);
  }
  return nodes.map((p,i,a) => i===0 || i===a.length-1 ? p :
    p.map((v,k) => (a[i-1][k]+v*2+a[i+1][k])*0.25));
}

export function createEmitterPathEditor({ apply, checkpoint }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'pf-dialog pf-drawing';
  dialog.setAttribute('aria-labelledby','pf-path-title');
  dialog.innerHTML = `
    <header><div><h2 id="pf-path-title"></h2><p></p></div>
      <button class="pf-close" type="button" aria-label="关闭">×</button></header>
    <canvas width="${2*WIDTH}" height="${2*HEIGHT}" aria-label="发射线画布"></canvas>
    <div class="pf-path-tools">
      <button type="button" data-tool="undo">撤销一笔</button>
      <button type="button" data-tool="clear">清空</button>
      <button type="button" data-tool="reset">还原</button>
      <output></output>
    </div>
    <footer><p class="pf-note"></p>
      <button type="button" class="pf-cancel">取消</button>
      <button type="button" class="pf-apply">应用发射线</button>
    </footer>`;
  document.body.append(dialog);
  const canvas = dialog.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  ctx.scale(2,2);
  const btn = id => dialog.querySelector('[data-tool="'+id+'"]');
  const confirm = dialog.querySelector('.pf-apply');
  const info = dialog.querySelector('output');
  const note = dialog.querySelector('.pf-note');
  let paths = [], history = [], source, mist, drag, pending = false;
  const coord = e => {
    const rect = canvas.getBoundingClientRect();
    const u = Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width));
    const v = Math.max(0,Math.min(1,(e.clientY-rect.top)/rect.height));
    return [(u-0.5)*WIDTH/SCALE,(0.5-v)*HEIGHT/SCALE];
  };
  function draw() {
    ctx.clearRect(0,0,WIDTH,HEIGHT);
    for (let k=-6;k<=6;k++) {
      ctx.strokeStyle = k===0 ? '#354352' : '#1b2632';
      ctx.lineWidth = k===0 ? 1 : 0.6;
      ctx.beginPath();
      ctx.moveTo(...xy([k/5,-1])); ctx.lineTo(...xy([k/5,1]));
      ctx.moveTo(...xy([-2,k/5])); ctx.lineTo(...xy([2,k/5]));
      ctx.stroke();
    }
    paths.forEach((path,j) => {
      const c = mist && j>=4 ? '#7896ff' : '#59e2de';
      const active = drag && drag.path === j;
      if (path.length>1) {
        ctx.beginPath();
        ctx.moveTo(...xy(path[0]));
        const n = 12*path.length;
        for (let i=1;i<=n;i++) ctx.lineTo(...xy(jetPoint(path,i/n)));
        ctx.lineWidth = 11;
        ctx.strokeStyle = c+'1f';
        ctx.stroke();
        ctx.lineWidth = active ? 2.4 : 1.6;
        ctx.strokeStyle = c;
        ctx.stroke();
      }
      path.forEach((p,i) => {
        if (!mist && !active && path.length>16 && i!==0 && i!==path.length-1 && i%3!==0) return;
        ctx.beginPath();
        ctx.arc(...xy(p),i===0 ? 4.7 : active && drag.point===i ? 5 : mist ? 3.6 : 2.4,0,Math.PI*2);
        ctx.fillStyle = i===0 || active && drag.point===i ? c : '#101b28';
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = c;
        ctx.stroke();
      });
    });
    info.textContent = paths.length+' 条发射线'+(mist ? '' : ' / 16');
    btn('undo').disabled = !history.length;
    btn('clear').disabled = !paths.length;
    confirm.disabled = pending || !paths.length || !!drag;
  }
  const close = () => { if (!pending) dialog.close(); };
  const remember = () => {
    if (history.length===36) history.shift();
    history.push(structuredClone(paths));
  };
  function undo() {
    if (history.length && !pending && !drag) { paths=history.pop(); draw(); }
  }
  btn('clear').onclick = () => { remember(); paths=[]; draw(); };
  btn('reset').onclick = () => { remember(); paths=emitterPaths({},mist); draw(); };
  btn('undo').onclick = undo;
  dialog.querySelector('.pf-close').onclick = dialog.querySelector('.pf-cancel').onclick = close;
  dialog.addEventListener('keydown',e => {
    e.stopPropagation();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='z') { e.preventDefault(); undo(); }
  });
  dialog.oncancel = e => { if (pending) e.preventDefault(); };
  canvas.onpointerdown = e => {
    if (pending || drag || e.button!==0) return;
    const p = coord(e);
    let hit = null, radius=11/SCALE;
    paths.forEach((path,i) => path.forEach((v,k) => {
      if (distance(v,p)<radius) { hit={path:i,point:k}; radius=distance(v,p); }
    }));
    if (!hit && (mist || paths.length>=16)) return;
    remember();
    drag = { id:e.pointerId,...(hit || { path:paths.length, point:-1 }) };
    if (!hit) paths.push([p]);
    canvas.setPointerCapture(e.pointerId);
    draw();
  };
  canvas.onpointermove = e => {
    if (!drag || e.pointerId!==drag.id) return;
    const p=coord(e), path=paths[drag.path];
    if (drag.point!==-1) path[drag.point]=p;
    else if (path.length<1024 && distance(path.at(-1),p)>0.035) path.push(p);
    draw();
  };
  canvas.onpointerup = e => {
    if (!drag || e.pointerId!==drag.id) return;
    const path = paths[drag.path];
    if (drag.point===-1) {
      const p = coord(e);
      if (distance(path.at(-1),p)>0.014) path.push(p);
      if (path.length===1) paths=history.pop();
      else paths[drag.path]=simplify(path);
    }
    drag=null;
    draw();
  };
  canvas.onpointercancel = canvas.onlostpointercapture = e => {
    if (drag && e.pointerId===drag.id) { drag=null; paths=history.pop(); draw(); }
  };
  confirm.onclick = async () => {
    const clean = sanitizePaths(paths);
    if (clean.length!==paths.length || !clean.length) {
      note.textContent = '发射线太短，请撤销后重新绘制。'; return;
    }
    try {
      pending=true; draw();
      checkpoint();
      const updated = mist ? { ...source,mistPaths:clean }
        : { ...source,shape:'strokes',rotation:0,strokes:clean };
      await apply(updated);
      dialog.close();
    } catch (error) {
      note.textContent = error.message;
    } finally { pending=false; draw(); }
  };
  return {
    open(value, editMist=false) {
      source=value;
      mist=editMist;
      history=[]; drag=null;
      paths=mist || value.strokes ? emitterPaths(value,mist) : [];
      btn('clear').hidden=mist;
      btn('reset').textContent=mist?'恢复雾团':'示例曲线';
      dialog.querySelector('h2').textContent=mist?'调整雾团发射线':'画线发射';
      dialog.querySelector('header p').textContent=mist
        ? '拖动控制点，改变雾团初始走向。青色与蓝色分别对应两侧涡流。'
        : '在空白处按住拖动。粒子沿笔画方向发射，拖动已有点可以修形。';
      note.textContent=mist?'只调整发射分布，保留当前流场与光迹。'
        :'按源半径缩放，方向角归零。绘制的是初始位置，不是运动轨迹。';
      draw();
      dialog.showModal();
    }
  };
}
