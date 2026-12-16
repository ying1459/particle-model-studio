import './live-composite-workspace.css';
import { isEditingField } from '../core/studio-transport.js';
import { createGestureStudio } from './gesture-studio.js';
import { createRecipe, deliveryDocument } from '../core/gesture-authoring.js';
import { COMPOSITE_NODES, createCompositeGraph, normalizeCompositeGraph, normalizeCompositeParams, compileCompositeGraph } from '../core/live-composite-graph.js';
import { waterSourceTime } from '../core/water-gesture.js';
import { LiveCompositeRenderer } from '../core/live-composite-renderer.js';
import { compositeTimeline, compositeFrameTime } from '../core/live-composite-timeline.js';

const clone = value => structuredClone(value);
const make = (tag, className = '', text) => { const e = document.createElement(tag);e.className = className;if (text !== undefined) e.textContent = text;return e; };
const labels = { image: '图像', foreground: '前景', background: '背景', mask:'遮罩' };
const WIDTH = 208, socketY = index => 57 + index * 24;
const readDataUrl = blob => new Promise((resolve, reject) => { const reader = new FileReader();reader.onload = () => resolve(reader.result);reader.onerror = () => reject(reader.error);reader.readAsDataURL(blob); });

export function createLiveCompositeWorkspace(actions = {}) {
  const root = make('section', 'lc-workspace');root.id = 'liveCompositeWorkspace';root.hidden = true;
  root.setAttribute('aria-label', '实景合成工作区');
  root.innerHTML = `<header class="lc-toolbar"><strong>实景合成</strong><button data-action="plate">导入实景</button><button data-action="overlay">导入粒子素材</button><button data-action="demo">载入星仪示例</button><select class="lc-add-type" aria-label="合成节点类型"></select><button data-action="add">＋ 节点</button><button data-action="undo">撤销</button><button data-action="redo">重做</button><button data-action="save">保存工程</button></header>
  <section class="lc-preview"><div class="lc-preview-tools"><strong>合成监视器</strong><select class="lc-preview-mode" aria-label="预览目标"><option value="output">最终合成</option><option value="plate">原始底片（无粒子）</option><option value="fx-preview">新增粒子层（透明）</option><option value="selected">选中节点（可导出透明层）</option></select><button data-action="preview-only">放大预览</button><button data-action="graph-only">展开节点</button></div><div class="lc-stage" tabindex="-1"><canvas aria-label="实景合成预览"></canvas><div class="lc-preview-error" hidden></div></div><div class="lc-status" role="status">导入实景与透明粒子素材，或载入示例。所有节点均参与实际图像运算。</div></section>
  <aside class="lc-inspector"><div class="lc-inspector-fields"></div><section class="lc-export" tabindex="-1"><strong>合成输出</strong><div class="lc-source-line"><span>输出源</span><output class="lc-export-source"></output></div><button type="button" class="lc-back-output" hidden>切回最终合成</button><label>画幅<select class="lc-resolution"><option value="1920x1080">1920 × 1080</option><option value="2560x1440">2560 × 1440</option><option value="3840x2160">3840 × 2160</option><option value="1080x1920">1080 × 1920</option><option value="1280x720">1280 × 720</option></select></label><label>帧率<input class="lc-fps" type="number" min="1" max="60" step="any" value="24"></label><button data-action="png">导出当前 PNG（RGBA）</button><select class="lc-video-format" aria-label="合成视频格式"><option value="mp4">MP4 · H.264（黑底 / 无音频）</option><option value="mp4-audio">MP4 · 保留底片原声</option><option value="mov">MOV · ProRes 4444（Alpha / 无音频）</option></select><button data-action="video">逐帧渲染视频</button><button data-action="cancel" hidden>取消渲染</button><small>按监视器所选来源导出。检查底色、辅助线和对比滑杆不进入成片。</small><output class="lc-export-status"></output></section></aside>
  <section class="lc-graph" tabindex="0" aria-label="合成节点画布"><div class="lc-graph-world"><svg class="lc-edges"></svg><div class="lc-nodes"></div></div><div class="lc-nav"><button data-action="minus">−</button><button data-action="one" class="lc-zoom">100%</button><button data-action="plus">＋</button><button data-action="fit">适配全图</button><button data-action="focus">定位选中</button><span>滚轮缩放 · 中键 / 空格平移 · 输出端口 → 输入端口连线 · 双击线断开</span></div></section>
  <footer class="lc-timeline" tabindex="0" aria-label="合成时间轴，左右键逐帧，Home 和 End 跳转首尾帧"><div class="lc-transport"><button data-action="first-frame" aria-label="首帧" title="首帧 · Home">⏮</button><button data-action="previous-frame" aria-label="上一帧" title="上一帧 · ←">◀</button><button data-action="play">▶ 播放</button><button data-action="next-frame" aria-label="下一帧" title="下一帧 · →">▶</button><button data-action="last-frame" aria-label="末帧" title="末帧 · End">⏭</button></div><input class="lc-time" aria-label="合成时间" type="range" min="0" max="5" step="0.01" value="0"><output class="lc-time-label">0.00 s</output><label class="lc-frame-entry">帧 <input class="lc-current-frame" aria-label="合成当前帧" type="number" min="1" step="1" value="1"><output class="lc-total-frames">/ 120</output></label><label>时长 <input class="lc-duration" aria-label="合成时长" type="number" min="0.1" max="120" step="0.1" value="5"> s</label><span class="lc-graph-status"></span></footer><input class="lc-file" type="file" accept=".png,.jpg,.jpeg,.webp,.mp4,.m4v,.webm,.mov" hidden>`;
  const $ = selector => root.querySelector(selector), btn = action => $(`[data-action="${action}"]`);
  const supportsVideo = typeof window.electronAPI?.beginCompositeExport === 'function';
  const videoButton = btn('video');
  if (!supportsVideo) {
    $('.lc-video-format').hidden = true;
    videoButton.disabled = true;
    videoButton.textContent = '视频导出仅限桌面版';
  }
  const board = $('.lc-graph'), world = $('.lc-graph-world'), nodeLayer = $('.lc-nodes'), svg = $('.lc-edges');
  const canvas = $('.lc-stage canvas'), status = $('.lc-status'), errorBox = $('.lc-preview-error'), inspector = $('.lc-inspector-fields');
  const progress = make('progress', 'lc-export-progress');progress.max=1;progress.value=0;progress.hidden=true;progress.setAttribute('aria-label','视频导出进度');$('.lc-export-status').before(progress);$('.lc-export-status').setAttribute('aria-live','polite');
  let state = { schemaVersion: 1, graph: createCompositeGraph(), assets: [], width: 1920, height: 1080, fps: 24, duration: 5, time: 0 };
  let selected = 'transform', view = { x: 30, y: 20, zoom: .65 }, active = false, engine = null, dirty = true, rendering = null, raf = 0;
  let drag = null, pan = null, space = false, connection = null, fileNode = 'plate', playing = false, playStarted = 0, playTime = 0;
  let exporting = false, cancelled = false, job = null, lastError = null, revision = 0, fitted = false;
  const past = [], future = [];
  let playDirection = 1, videoFormat = 'mp4', welcoming = true;
  const snapshots = new WeakMap();
  const previousDisabled = new Map();
  const welcome = make('div', 'lc-welcome');
  welcome.innerHTML = `<span class="lc-welcome-label">实景合成</span>
    <strong>从一条实拍底片开始</strong>
    <p>拖入视频或图片，或选择手势合成，让粒子跟随指尖。</p>
    <div><button data-start="plate">导入底片</button><button data-start="gesture">手势合成</button><button data-start="demo">打开示例</button></div>
    <button class="lc-start-graph" data-start="graph">直接编辑节点 →</button>`;
  $('.lc-stage').append(welcome);
  welcome.addEventListener('click', event => {
    const action = event.target.closest('[data-start]')?.dataset.start;
    if (exporting || !action) return;
    if (action === 'graph') { dismissWelcome(); board.focus({ preventScroll: true }); }
    else if (action === 'gesture') studio.openWizard();
    else btn(action)?.click();
  });
  function dismissWelcome() {
    if (!welcoming) return;
    welcoming = false;
    welcome.hidden = true;
    root.classList.remove('lc-start');
    if (active) { fitted = false; fit(); }
    markDirty();
  }
  function updateSource() {
    const mode = $('.lc-preview-mode');
    const target = getTarget();
    const custom = mode.value === 'selected';
    const label = custom ? ('节点 · ' + (sourceNode(target)?.name || '未选中')) : mode.selectedOptions[0]?.textContent;
    const badge = $('.lc-export-source');
    badge.textContent = label;
    badge.title = label;
    badge.dataset.target = target;
    $('.lc-back-output').hidden = target === 'output';
    const title = '输出源：' + label;
    for (const key of ['png','video']) btn(key).title = title;
    root.classList.toggle('lc-export-layer', target !== 'output');
  }
  $('.lc-back-output').onclick = () => {
    $('.lc-preview-mode').value = 'output';
    $('.lc-preview-mode').dispatchEvent(new Event('change'));
  };
  function settings() {
    const { width, height, fps, duration, workRange } = state;
    return { width, height, fps, duration, workRange: workRange?.slice(), videoFormat };
  }
  function syncSettings() {
    const resolution = $('.lc-resolution'), id = state.width + 'x' + state.height;
    resolution.querySelector('[data-custom]')?.remove();
    if (![...resolution.options].some(o => o.value === id)) {
      const option = new Option(state.width + ' × ' + state.height + ' · 底片', id);
      option.dataset.custom = '1';
      resolution.add(option);
    }
    resolution.value = id;
    $('.lc-fps').value = state.fps;
    $('.lc-duration').value = state.duration;
    $('.lc-video-format').value = videoFormat;
  }
  for (const [type, def] of Object.entries(COMPOSITE_NODES)) { const option = make('option', '', def.label);option.value = type;$('.lc-add-type').append(option); }
  $('.lc-add-type').value = 'glow';

  function ensureEngine() { return engine ||= new LiveCompositeRenderer(canvas); }
  function getTarget() { const value=$('.lc-preview-mode').value;return value === 'selected' ? selected : value; }
  function graphSnapshot() {
    // Gesture arrays are replaced, never edited in place. Share those observations
    // across undo steps; keep the actual editable graph/parameter objects independent.
    const tracks=new Map();
    const nodes=state.graph.nodes.map(n=>{
      if(n.type!=='waterbrush')return n;
      tracks.set(n.id,n.params.gesture);
      return {...n,params:{...n.params,gesture:null}};
    });
    const copy=clone({...state.graph,nodes});
    for(const n of copy.nodes)if(tracks.has(n.id))n.params.gesture=tracks.get(n.id);
    // Share immutable media descriptors (including large local videos). The
    // map holds metadata only while the matching 60-step history entry lives.
    snapshots.set(copy, {
      assets: state.assets.slice(), settings: settings(), selected,
      revision: actions.getRevision?.(), time: state.time
    });
    return copy;
  }
  function markDirty() { dirty = true;revision++; }
  function history(before) {
    const previous = snapshots.get(before);
    if (previous && previous.assets.length === state.assets.length &&
        previous.assets.every((item, i) => item === state.assets[i]) &&
        JSON.stringify(previous.settings) === JSON.stringify(settings()) &&
        JSON.stringify(before) === JSON.stringify(state.graph)) return;
    past.push(before);
    if (past.length > 60) past.shift();
    future.length = 0;
    dismissWelcome();
    actions.onEdit?.();
    updateHistory();
    markDirty();
  }
  function changeSettings(change) {
    if (exporting) return;
    const before = graphSnapshot();
    change();
    syncSettings();
    seekFrame(compositeTimeline(state.duration, state.fps, state.time).frame);
    history(before);
  }
  function updateHistory() { btn('undo').disabled = !past.length || exporting;btn('redo').disabled = !future.length || exporting; }
  function message(error) { lastError = error.message || String(error);status.textContent = lastError;errorBox.textContent = lastError;errorBox.hidden = false; }
  function clearError() { lastError = null;errorBox.hidden = true; }
  function setBusy(value) {
    exporting = value;
    root.classList.toggle('lc-busy', value);
    const cancel = btn('cancel');
    if (value) {
      for (const control of root.querySelectorAll('button,input,select')) {
        if (control === cancel || previousDisabled.has(control)) continue;
        previousDisabled.set(control, control.disabled);
        control.disabled = true;
      }
    } else {
      for (const [control, disabled] of previousDisabled) {
        if (root.contains(control)) control.disabled = disabled;
      }
      previousDisabled.clear();
      if (!supportsVideo) videoButton.disabled = true;
    }
    cancel.hidden = !value;
    cancel.disabled = false;
    updateHistory();
    updateTime();
    if(!value&&!supportsVideo)for(const el of inspector.querySelectorAll('[data-gs=segment],[data-gs=package]'))el.disabled=true;
  }
  function sourceNode(id) { return state.graph.nodes.find(n => n.id === id); }
  function renderView() {
    board.classList.toggle('lc-overview', view.zoom < .66);
    board.style.setProperty('--lc-label-size', Math.min(29, 11 / view.zoom) + 'px');
    world.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.zoom})`;board.style.backgroundSize = `${20 * view.zoom}px ${20 * view.zoom}px`;board.style.backgroundPosition = `${view.x}px ${view.y}px`;$('.lc-zoom').textContent = `${Math.round(view.zoom * 100)}%`; }
  function fit() {
    if (!board.clientWidth || !state.graph.nodes.length) return;
    const nodes = state.graph.nodes, left = Math.min(...nodes.map(n => n.position.x)), top = Math.min(...nodes.map(n => n.position.y)), right = Math.max(...nodes.map(n => n.position.x + WIDTH)), bottom = Math.max(...nodes.map(n => n.position.y + 150));
    view.zoom = Math.max(.005, Math.min(1.25, (board.clientWidth - 60) / Math.max(1, right - left), (board.clientHeight - 80) / Math.max(1, bottom - top)));
    view.x = (board.clientWidth - (right - left) * view.zoom) / 2 - left * view.zoom;view.y = (board.clientHeight - 50 - (bottom - top) * view.zoom) / 2 - top * view.zoom;renderView();fitted = true;
  }
  function zoomAt(zoom, x = board.clientWidth / 2, y = board.clientHeight / 2) { const next = Math.max(.005, Math.min(3, zoom)), ratio = next / view.zoom;view.x = x - (x - view.x) * ratio;view.y = y - (y - view.y) * ratio;view.zoom = next;renderView(); }
  function anchor(id, port, output = false) { const n = sourceNode(id);if (!n) return {x:0,y:0};const index = output ? 0 : COMPOSITE_NODES[n.type].inputs.indexOf(port);return { x: n.position.x + (output ? WIDTH : 0), y: n.position.y + socketY(Math.max(0,index)) }; }
  function drawEdges() {
    svg.replaceChildren();
    state.graph.edges.forEach((e, index) => {
      const a = anchor(e.from, '', true), b = anchor(e.to, e.port), h = Math.max(32, Math.min(240, Math.hypot(b.x-a.x,b.y-a.y)*.35));
      const path = document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d', `M ${a.x} ${a.y} C ${a.x+h} ${a.y}, ${b.x-h} ${b.y}, ${b.x} ${b.y}`);
      path.dataset.edge = index;path.setAttribute('stroke', '#b5a6cb');path.addEventListener('dblclick', e => { e.stopPropagation();if(exporting)return;const before=graphSnapshot();state.graph.edges.splice(index,1);history(before);renderGraph(); });svg.append(path);
    });
    $('.lc-graph-status').textContent = `${state.graph.nodes.length} 节点 · ${state.graph.edges.length} 连线`;
  }
  function select(id) { dismissWelcome(); selected = id; updateSource();nodeLayer.querySelectorAll('.lc-node').forEach(e => e.classList.toggle('selected',e.dataset.id === id));renderInspector();if($('.lc-preview-mode').value==='selected')markDirty(); }
  function connect(to, port) {
    if (!connection) return;const from = connection;connection = null;root.classList.remove('lc-connecting');
    if(from === to)return message(new Error('节点不能连接到自身。'));
    const edges=state.graph.edges.filter(e=>!(e.to===to&&e.port===port));
    const reachable = id => { const seen=new Set(), queue=[id];while(queue.length){const n=queue.pop();if(n===from)return true;if(seen.has(n))continue;seen.add(n);edges.filter(e=>e.from===n).forEach(e=>queue.push(e.to));}return false; };
    if(reachable(to))return message(new Error('该连线会形成循环。'));
    const before=graphSnapshot();state.graph.edges=[...edges,{from,to,port}];history(before);renderGraph();
  }
  function renderGraph() {
    for(const option of $('.lc-preview-mode').options){if(!['output','selected'].includes(option.value))option.disabled=!sourceNode(option.value);}
    if($('.lc-preview-mode').selectedOptions[0]?.disabled)$('.lc-preview-mode').value='output';
    welcome.hidden = !welcoming;
    root.classList.toggle('lc-start', welcoming);
    updateSource();
    nodeLayer.replaceChildren();
    for (const n of state.graph.nodes) {
      const def = COMPOSITE_NODES[n.type], card = make('article', `lc-node${n.id === selected ? ' selected' : ''}${n.bypass ? ' bypassed' : ''}`);
      card.dataset.id=n.id;card.style.left=`${n.position.x}px`;card.style.top=`${n.position.y}px`;card.style.setProperty('--node-color',def.color);
      const head=make('header','lc-node-head');head.title=n.name;head.append(make('small','',n.type.toUpperCase()),make('strong','',n.name));card.append(head);
      const rows=make('div','lc-port-rows');
      for(let i=0;i<Math.max(1,def.inputs.length);i++){
        const row=make('div','lc-port-row');
        if(def.inputs[i]){const socket=make('button','lc-socket input');socket.dataset.port=def.inputs[i];socket.title=`${n.name} · ${labels[def.inputs[i]]}`;socket.setAttribute('aria-label',socket.title);socket.addEventListener('click',e=>{e.stopPropagation();connect(n.id,def.inputs[i]);});row.append(socket,make('span','',labels[def.inputs[i]]));}
        if(i===0){row.append(make('span','lc-output-label','图像'));const output=make('button','lc-socket output');output.title=`${n.name} · 输出`;output.setAttribute('aria-label',output.title);output.addEventListener('click',e=>{e.stopPropagation();connection=n.id;root.classList.add('lc-connecting');status.textContent='点击目标节点的输入端口连接；Esc 取消。';});row.append(output);}
        rows.append(row);
      }
      card.append(rows);
      const summary=make('div','lc-node-summary');
      if(n.type==='media') summary.textContent=state.assets.find(a=>a.id===n.params.asset)?.name || '尚未导入素材';
      else Object.entries(def.fields).slice(0,2).forEach(([key,field])=>{const row=make('div','');const value=field.kind==='track'?`${n.params[key].frames.length} 帧`:field.kind==='polygon'?`${n.params[key].length} 个顶点`:field.options?.[n.params[key]]??String(n.params[key]);row.append(make('span','',field.label.split(' / ')[0]),make('b','',value));summary.append(row);});
      if(n.type==='output')summary.textContent='RGBA · 真实逐节点合成';card.append(summary);
      card.addEventListener('pointerdown',()=>{if(!space&&!exporting)select(n.id)});nodeLayer.append(card);
    }
    drawEdges();renderView();renderInspector();updateHistory();
  }
  function gestureControls(n,container=inspector) {
    const { gesture, offset } = n.params;
    const cues = make('div', 'lc-water-cues');
    for (const [name, t] of [['试点',24.34],['画圈',32.62],['描浪',39.32],['展掌',45.82],
      ['握拳',47.04],['放流',48.48],['手套',59.45],['空镜',69.83]]) {
      const time = waterSourceTime(gesture, t) - offset;
      if (time < 0 || time >= state.duration) continue;
      const button = make('button', '', name);
      button.title = '跳至 ' + time.toFixed(2) + ' 秒';
      button.addEventListener('click', () => seekFrame(Math.round(time * state.fps)));
      cues.append(button);
    }
    if (cues.childElementCount) container.append(cues);
  }
  function gestureImport(n,container=inspector) {
    const g = n.params.gesture;
    const info = make('div', 'lc-gesture-info');
    info.append(make('small','', '笔尖 ' + g.tip.length + ' 点 · 画布 ' + g.plane.length + ' 帧 · ' + g.fps + ' fps'));
    const load = make('button', '', '导入手势 JSON'), save = make('button', '', '导出手势 JSON');
    load.addEventListener('click', () => {
      const input = make('input');input.type = 'file';input.accept = '.json';
      input.onchange = async () => {
        if (!input.files[0] || exporting) return;
        try {
          if (input.files[0].size > 4 * 1024 * 1024) throw new Error('轨迹文件最大 4 MB。');
          const gesture = await input.files[0].text();
          if (sourceNode(n.id) === n) api.setNodeParams(n.id, {gesture});
        } catch (e) { message(e); }
      };
      input.click();
    });
    save.addEventListener('click', () => {
      const a = make('a');a.download = '水流手势.json';
      a.href = URL.createObjectURL(new Blob([JSON.stringify(g)], { type:'application/json' }));
      a.click();setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    info.append(load, save);container.append(info);
  }
  function previewOnly(enabled) {
    root.classList.toggle('lc-preview-only', enabled);
    root.classList.remove('lc-graph-only');
    btn('preview-only').textContent = enabled ? '恢复分屏' : '放大预览';
    btn('graph-only').textContent = '展开节点';
    fitted = false;
    if (!enabled && active) fit();
    markDirty();
  }
  function renderInspector() {
    const scroll=inspector.parentElement.scrollTop;
    inspector.replaceChildren();const n=sourceNode(selected);
    if(studio.render(n)){inspector.parentElement.scrollTop=scroll;return;}
    if(!n)return;
    inspector.append(make('h3','',n.name),make('small','lc-description','修改参数立即参与渲染；连线决定实际执行顺序。'));
    for(const [key,field] of Object.entries(COMPOSITE_NODES[n.type].fields)){
      if(field.kind==='track'||field.kind==='polygon'){
        const label=make('label','lc-json-field'),input=make('textarea');label.append(make('span','',field.label),input);input.rows=4;input.value=JSON.stringify(n.params[key]);input.disabled=exporting;
        const update=text=>{try{const params=normalizeCompositeParams(n.type,{...n.params,[key]:text}),before=graphSnapshot();n.params=params;history(before);renderGraph();}catch(error){message(error)}};
        input.addEventListener('change',()=>{if(!exporting)update(input.value)});inspector.append(label);
        if(field.kind==='track'){const button=make('button','','导入跟踪 JSON');button.addEventListener('click',()=>{const file=make('input');file.type='file';file.accept='.json';file.onchange=async()=>{if(file.files[0])update(await file.files[0].text());};file.click();});inspector.append(button);}
        continue;
      }
      const label=make('label','lc-field'),input=make(field.kind==='select'||field.kind==='asset'?'select':'input');label.append(make('span','',field.label));input.dataset.param=key;
      if(field.kind==='select'||field.kind==='asset'){
        const options=field.kind==='asset'?Object.fromEntries([['','透明空输入'],...state.assets.map(a=>[a.id,a.name])]):field.options;
        Object.entries(options).forEach(([value,text])=>{const option=make('option','',text);option.value=value;input.append(option);});
      }else{input.type=field.kind==='color'?'color':'number';if(field.kind==='number'){input.min=field.min;input.max=field.max;input.step=field.step;}}
      input.value=n.params[key];input.disabled=exporting;
      input.addEventListener('change',()=>{if(exporting)return;const before=graphSnapshot();n.params=normalizeCompositeParams(n.type,{...n.params,[key]:input.value});history(before);renderGraph();});label.append(input);inspector.append(label);
    }
    if(n.type==='media'){
      const importButton=make('button','','替换此节点素材');importButton.addEventListener('click',()=>pickFile(n.id));inspector.append(importButton);
      const asset=state.assets.find(a=>a.id===n.params.asset);
      if(asset?.path&&/^(mp4|m4v|mov|webm)$/i.test(asset.extension)&&window.electronAPI?.trackCompositePlane){
        const label=make('label','lc-json-field'),roi=make('input');roi.value='[0.25,0.2,0.5,0.6]';label.append(make('span','','跟踪区域 [X,Y,宽,高] · 0–1'),roi);inspector.append(label);
        const button=make('button','','分析平面 → 创建跟踪节点');button.addEventListener('click',async()=>{
          if(exporting||state.graph.nodes.length>=128)return;
          try{const region=JSON.parse(roi.value);setBusy(true);btn('cancel').hidden=true;status.textContent='后台分析特征点、双向光流和 RANSAC（最长 120 秒）；需要本机 OpenCV…';const track=await window.electronAPI.trackCompositePlane({path:asset.path,roi:region});
            const before=graphSnapshot(),id=`track-${crypto.randomUUID()}`;state.graph.nodes.push({id,type:'cornerpin',name:'平面跟踪 · 连接特效层',position:{x:n.position.x+270,y:n.position.y+180},params:normalizeCompositeParams('cornerpin',{track})});selected=id;history(before);renderGraph();status.textContent=`已跟踪 ${track.frames.length} 帧。将需要贴合镜头的特效连接到此节点。`;
          }catch(error){message(error)}finally{setBusy(false);}
        });inspector.append(button);
      }
    }
    nodeActions(n,inspector);
  }
  function nodeActions(n,container){
    const row=make('div','lc-inspector-actions');
    if(!['media','particles','orbit','polygon','output'].includes(n.type)){const bypass=make('button','',n.bypass?'恢复节点':'旁路节点');bypass.addEventListener('click',()=>{if(exporting)return;const before=graphSnapshot();n.bypass=!n.bypass;history(before);renderGraph();});row.append(bypass);}
    if(n.id!=='output'){const remove=make('button','','删除节点');remove.addEventListener('click',()=>{if(exporting)return;const before=graphSnapshot();state.graph.nodes=state.graph.nodes.filter(a=>a.id!==n.id);state.graph.edges=state.graph.edges.filter(e=>e.from!==n.id&&e.to!==n.id);selected='output';history(before);renderGraph();});row.append(remove);}
    container.append(row);
  }
  function finishDrag(cancel=false) {
    if(!drag)return;const d=drag;drag=null;if(d.handle.hasPointerCapture(d.id))d.handle.releasePointerCapture(d.id);
    if(cancel)state.graph=d.before;else history(d.before);renderGraph();
  }
  board.addEventListener('pointerdown',e=>{
    if(exporting||e.target.closest('.lc-nav,.lc-socket'))return;
    const head=e.target.closest('.lc-node-head');
    const blank = !e.target.closest('.lc-node') && !e.target.closest('path');
    if(e.button===1 || (e.button===0 && (space || blank))){
      e.preventDefault();e.stopPropagation();pan={id:e.pointerId,x:e.clientX,y:e.clientY,view:{...view}};board.setPointerCapture(e.pointerId);board.classList.add('panning');return;
    }
    if(e.button===0&&head){e.preventDefault();const n=sourceNode(head.parentElement.dataset.id);select(n.id);drag={id:e.pointerId,handle:head,node:n,x:e.clientX,y:e.clientY,position:{...n.position},before:graphSnapshot()};head.setPointerCapture(e.pointerId);board.focus({preventScroll:true});}
  },true);
  board.addEventListener('pointermove',e=>{
    if(pan&&pan.id===e.pointerId){view.x=pan.view.x+e.clientX-pan.x;view.y=pan.view.y+e.clientY-pan.y;renderView();}
    if(drag&&drag.id===e.pointerId){drag.node.position={x:drag.position.x+(e.clientX-drag.x)/view.zoom,y:drag.position.y+(e.clientY-drag.y)/view.zoom};const card=drag.handle.parentElement;card.style.left=`${drag.node.position.x}px`;card.style.top=`${drag.node.position.y}px`;drawEdges();}
  });
  const endPan=()=>{if(!pan)return;const id=pan.id;pan=null;if(board.hasPointerCapture(id))board.releasePointerCapture(id);board.classList.remove('panning');};
  board.addEventListener('pointerup',()=>{finishDrag();endPan()});board.addEventListener('pointercancel',()=>{finishDrag(true);endPan()});
  board.addEventListener('lostpointercapture',()=>{if(drag)finishDrag(true);endPan()});
  board.addEventListener('wheel',e=>{e.preventDefault();if(drag||pan||exporting)return;const b=board.getBoundingClientRect();zoomAt(view.zoom*Math.exp(-Math.max(-400,Math.min(400,e.deltaY))*.0015),e.clientX-b.left,e.clientY-b.top)},{passive:false});
  root.addEventListener('keydown',e=>{
    if(e.defaultPrevented || e.isComposing || e.keyCode===229 || isEditingField(e.target) || exporting || e.target.closest('dialog'))return;
    if(e.code==='Space'&&board.contains(e.target)&&!e.target.closest('button')){e.preventDefault();space=true;}
    if(e.key==='Home'&&board.contains(e.target)){e.preventDefault();fit();}
    if(e.key==='Escape'){finishDrag(true);endPan();connection=null;root.classList.remove('lc-connecting');}
    if(e.ctrlKey&&e.key.toLowerCase()==='z'){e.preventDefault();e.stopPropagation();historyStep(e.shiftKey);}
    if(e.ctrlKey&&e.key.toLowerCase()==='y'){e.preventDefault();e.stopPropagation();historyStep(true);}
  });
  root.addEventListener('keyup',e=>{if(e.code==='Space')space=false});
  const blur=()=>{space=false;finishDrag(true);endPan();connection=null;root.classList.remove('lc-connecting')};window.addEventListener('blur',blur);
  function historyStep(redo = false) {
    const source = redo ? future : past, dest = redo ? past : future;
    if (!source.length || exporting || drag) return;
    pauseEditing();
    dest.push(graphSnapshot());
    const next = source.pop();
    const saved = snapshots.get(next);
    const timingChanged = state.duration !== saved.settings.duration || state.fps !== saved.settings.fps;
    const { videoFormat: format, ...values } = saved.settings;
    Object.assign(state, values, { graph: next, assets: saved.assets.slice() });
    if (!values.workRange) delete state.workRange;
    snapshots.delete(next);
    videoFormat = format;
    selected = sourceNode(saved.selected) ? saved.selected : 'output';
    if (timingChanged) state.time = saved.time;
    actions.onEdit?.(saved.revision);
    syncSettings();
    markDirty();
    renderGraph();
    updateTime();
  }
  function addNode(type){if(state.graph.nodes.length>=128)return message(new Error('当前合成图已达到 128 个节点上限。'));const before=graphSnapshot(),id=`${type}-${crypto.randomUUID()}`;state.graph.nodes.push({id,type,name:COMPOSITE_NODES[type].label,position:{x:(board.clientWidth/2-view.x)/view.zoom-WIDTH/2,y:(board.clientHeight/2-view.y)/view.zoom-60},params:normalizeCompositeParams(type)});selected=id;history(before);renderGraph();}
  function pickFile(id){if(exporting)return;fileNode=id;$('.lc-file').click();}
  async function importAsset(descriptor,nodeId='overlay'){
    if(exporting)throw new Error('渲染期间请等待完成后再导入。');
    const id=descriptor.id||crypto.randomUUID();const asset={...descriptor,id};const before=graphSnapshot();
    let node=sourceNode(nodeId);if(!node){if(state.graph.nodes.length>=128)throw new Error('当前合成图已达到节点上限。');node={id:nodeId,type:'media',name:nodeId==='plate'?'实景底片':'粒子素材',position:{x:0,y:0},params:normalizeCompositeParams('media')};state.graph.nodes.push(node);}
    if(node.type!=='media')throw new Error('素材只能导入图片 / 视频节点。');
    state.assets=state.assets.filter(a=>a.id!==id);state.assets.push(asset);node.params.asset=id;selected=node.id;history(before);renderGraph();markDirty();return id;
  }
  $('.lc-file').addEventListener('change',async()=>{
    const file=$('.lc-file').files[0];$('.lc-file').value='';if(!file)return;
    try{await importAsset(await descriptor(file),fileNode);}catch(e){message(e)}
  });
  async function loadDemo(){
    if(exporting)return;
    if((state.assets.length || past.length)&&!window.confirm('载入示例会替换当前合成图。请先保存需要保留的工程，是否继续？'))return;
    playing=false;btn('play').textContent='▶ 播放';setBusy(true);btn('cancel').hidden=true;
    status.textContent='正在载入无粒子原片与程序粒子节点…';
    try{
      await rendering;
      const [graphResponse,videoResponse]=await Promise.all([fetch('./studio-demo/observatory.json'),fetch('./studio-demo/observatory.mp4')]);
      if(!graphResponse.ok||!videoResponse.ok)throw new Error('星仪展厅示例读取失败。');
      const document=await graphResponse.json(),blob=await videoResponse.blob();
      document.assets=[{id:'observatory',name:'星仪展厅 · 无粒子底片',extension:'mp4',size:blob.size,dataUrl:await readDataUrl(blob)}];
      setBusy(false);api.setDocument(document);selected='front-orbit';renderGraph();actions.onDemo?.();
      $('.lc-export-status').textContent='底片来自建模工作区，前后两层星尘由粒子节点生成。可切换原始底片 / 新增粒子层 / 最终合成对照。';
    }finally{setBusy(false);markDirty();}
  }
  async function importDroppedFiles(files,targetId=null){
    if(exporting)throw new Error('当前合成正在处理，请等待完成后导入。');
    if(state.graph.nodes.length+files.length*2>128)throw new Error('本批素材可能超出 128 个节点上限，请减少文件数量。');
    playing=false;btn('play').textContent='▶ 播放';setBusy(true);btn('cancel').hidden=true;
    try{
      await rendering;
      const assets=[];
      for(const file of files){
        assets.push(await descriptor(file));
      }
      const before=graphSnapshot();
      assets.forEach((asset,index)=>{
        let node=index===0&&sourceNode(targetId)?.type==='media'?sourceNode(targetId):state.graph.nodes.find(n=>n.type==='media'&&!n.params.asset);
        if(!node){
          const output=sourceNode('output'),id=`media-${crypto.randomUUID()}`;
          node={id,type:'media',name:asset.name,position:{x:(output?.position.x||0)-540,y:(output?.position.y||0)+200+index*190},params:normalizeCompositeParams('media')};state.graph.nodes.push(node);
          if(output){
            const previous=state.graph.edges.find(e=>e.to==='output'&&e.port==='image');
            if(previous){
              const mergeId=`merge-${crypto.randomUUID()}`;
              state.graph.nodes.push({id:mergeId,type:'merge',name:`叠加 · ${asset.name}`,position:{x:output.position.x-270,y:node.position.y},params:normalizeCompositeParams('merge')});
              state.graph.edges=state.graph.edges.filter(e=>e!==previous);
              state.graph.edges.push({from:previous.from,to:mergeId,port:'background'},{from:id,to:mergeId,port:'foreground'},{from:mergeId,to:'output',port:'image'});
            }else state.graph.edges.push({from:id,to:'output',port:'image'});
          }
        }
        node.params.asset=asset.id;state.assets.push(asset);selected=node.id;
      });
      history(before);renderGraph();markDirty();fit();
      return {ok:true,count:assets.length};
    }finally{setBusy(false);}
  }
  function updateTime(){
    const timeline=compositeTimeline(state.duration,state.fps,state.time);
    studio.updateTime();
    $('.lc-time').max=timeline.lastTime;$('.lc-time').step=1/timeline.fps;$('.lc-time').value=state.time;
    $('.lc-time-label').textContent=`${state.time.toFixed(3)} s`;
    if(document.activeElement!==$('.lc-current-frame'))$('.lc-current-frame').value=timeline.frame+1;
    $('.lc-current-frame').max=timeline.frames;$('.lc-total-frames').textContent=`/ ${timeline.frames}`;
    btn('first-frame').disabled=btn('previous-frame').disabled=exporting||timeline.frame===0;
    btn('last-frame').disabled=btn('next-frame').disabled=exporting||timeline.frame===timeline.frames-1;
  }
  function seekFrame(frame){
    if(exporting)return;playing=false;engine?.stopPlayback();btn('play').textContent='▶ 播放';
    state.time=compositeFrameTime(frame,state.duration,state.fps);updateTime();dirty=true;
  }
  let prepared;
  async function renderAt(time,width,height,target=getTarget(),preview=false,inspect=false,variant=null){
    const renderer=ensureEngine();
    let input=prepared;
    if(variant||!input||input.target!==target||input.revision!==revision){
      const plan=compileCompositeGraph(variant||state.graph,target);
      input={target,revision,plan,demanded:{nodes:plan.order}};
      if(!variant)prepared=input;
    }
    const {plan,demanded}=input;
    await renderer.prepare(demanded,state.assets);
    if(preview && playing && playDirection === 1){
      const origin=playStarted;
      time=await renderer.preview(demanded,time,state.fps,mediaTime=>{
        // Decoding the first frame can take longer than the drift threshold.
        // Start the wall clock *after* play resolves, not before the keyframe seek.
        if(playing&&origin===playStarted){playTime=mediaTime;playStarted=performance.now();}
      });
    }
    else await renderer.seek(demanded,time);
    return renderer.render(plan.graph,time,width,height,target,plan,inspect?studio.proof():null);
  }
  function tick(now){
    if(!active)return;raf=requestAnimationFrame(tick);
    if(playing&&!exporting){
      const elapsed=(now-playStarted)/1000,r=studio.loop()?studio.range():null;
      const start=r?r.start:0,duration=r?r.frames/state.fps:state.duration;
      const t=start+((playTime-start+elapsed*playDirection)%duration+duration)%duration;
      const time=compositeTimeline(state.duration,state.fps,t).frame/state.fps;
      if(time!==state.time){state.time=time;updateTime();dirty=true;}
    }
    if(!dirty||rendering||exporting||welcoming)return;
    dirty=false;const version=revision,scale=Math.min(1,(root.classList.contains('lc-preview-only')?1440:960)/Math.max(state.width,state.height));
    rendering=renderAt(state.time,Math.max(16,Math.round(state.width*scale)),Math.max(16,Math.round(state.height*scale)),studio.target(getTarget()),playing,true)
      .then(stats=>{if(version!==revision){dirty=true;return;}clearError();status.textContent=`GPU 合成 · 更新 ${stats.computedNodes}/${stats.nodes} 节点 · 缓存 ${stats.cacheHits} · ${stats.width} × ${stats.height} · 提交 ${stats.milliseconds.toFixed(1)} ms · ${stats.time.toFixed(2)} s`;})
      .catch(message).finally(()=>{rendering=null});
  }
  function effectContext(){
    if(exporting)throw Error('请先结束合成输出。');
    const part=sourceNode(selected);
    const brush=part?.type==='waterbrush'?part:state.graph.nodes.find(n=>n.type==='waterbrush');
    if(!brush)throw Error('请先导入带水流笔刷的工程，或在合成图中添加水流节点。');
    playing=false;engine?.stopPlayback();btn('play').textContent='▶ 播放';
    const grid=compositeTimeline(state.duration,state.fps,state.time);
    const zoom=Math.min(1,1280/state.width,800/state.height);
    const before=brush.params;
    const check=()=>{
      if(!active||sourceNode(brush.id)?.params!==before)throw Error('水流节点已改变，请重新打开效果库。');
    };
    return {
      target:{kind:'water',id:brush.id,params:before},title:brush.name||'水流笔刷',
      frame:grid.frame+1,frames:grid.frames,fps:state.fps,
      preview(diff,frame){
        check();
        // Render a detached graph at the same plate frame. The reference is
        // never a replacement for the active mask, plate or tracked gesture.
        const graph=diff?.count?{...state.graph,nodes:state.graph.nodes.map(n=>n===brush?
          {...n,params:normalizeCompositeParams(n.type,{...before,...diff.water})}:n)}:state.graph;
        return renderFrame(compositeFrameTime(frame-1,state.duration,state.fps),
          Math.round(state.width*zoom),Math.round(state.height*zoom),'output',graph);
      },
      apply(diff){check();api.setNodeParams(brush.id,diff.water);}
    };
  }
  async function renderFrame(time=state.time,width=state.width,height=state.height,target='output',variant=null){
    if(exporting)throw new Error('当前正在导出。');playing=false;btn('play').textContent='▶ 播放';setBusy(true);btn('cancel').hidden=true;
    try{await rendering;await renderAt(time,width,height,target,false,false,variant);clearError();return ensureEngine().png();}finally{setBusy(false);updateTime();markDirty();}
  }
  async function exportPng(){try{const dataUrl=await renderFrame(state.time,state.width,state.height,getTarget());if(window.electronAPI?.saveCompositePng){const r=await window.electronAPI.saveCompositePng({dataUrl});$('.lc-export-status').textContent=r.cancelled?'已取消':`已保存：${r.path}`;}else{const a=make('a');a.download='实景合成.png';a.href=dataUrl;a.click();}}catch(e){message(e)}}
  let packing=false;
  async function cancelJob(){
    const id=job;
    if(id)await (packing?window.electronAPI.cancelCompositeBundle({id}):window.electronAPI.cancelCompositeExport({id})).catch(()=>{});
  }
  async function exportVideo(options={}){
    if(exporting||!supportsVideo)return;
    pauseEditing();packing=options.pack===true;
    const previousTime=state.time,target=options.segment||packing?'output':getTarget();
    const report=$('.lc-export-status'),desktop=window.electronAPI;
    let completed=false;cancelled=false;
    setBusy(true);progress.hidden=false;progress.removeAttribute('value');
    report.textContent='准备素材与输出位置…';
    if(packing||options.segment)report.scrollIntoView({block:'nearest'});
    try{
      await rendering;if(cancelled)return;
      const plan=compileCompositeGraph(state.graph,target);
      const raw=packing||plan.order.some(n=>n.type==='waterbrush');
      const brush=plan.order.find(n=>n.id===selected&&n.type==='waterbrush');
      if(packing&&!brush)throw Error('选中的手势水流没有连接到最终合成，请先连接节点。');
      const range=options.segment?studio.range():null;
      const frames=range?range.frames:compositeTimeline(state.duration,state.fps).frames;
      const outputFormat=options.segment?'mp4':$('.lc-video-format').value;
      let plateAudio;
      if(outputFormat==='mp4-audio'){
        const p=sourceNode('plate')?.params,asset=state.assets.find(a=>a.id===p?.asset);
        if(target!=='output'||!asset||!['mp4','m4v','mov','webm'].includes(asset.extension)||p.offset!==0||p.speed!==1||p.loop!=='hold')
          throw Error('保留原声需预览「最终合成」，底片为原速、零偏移、非循环的视频。单独图层请选择无音频格式。');
        plateAudio={...(asset.url?.startsWith('/__runtime-asset/')?{url:asset.url}:{dataUrl:asset.dataUrl}),audioCodec:asset.audioCodec};
      }
      const settings={width:state.width,height:state.height,fps:state.fps,frames};
      const response=packing?
        await desktop.beginCompositeBundle({...settings,live:deliveryDocument(api.getDocument(),plan),alpha:options.alpha,player:options.player,
          layer:brush.id,recipe:createRecipe(brush.params)}):
        await desktop.beginCompositeExport({...settings,format:outputFormat==='mov'?'mov':'mp4',plateAudio,raw});
      if(response.cancelled){cancelled=true;return;}
      job=response.id;
      const native=raw&&!cancelled?await ensureEngine().beginSequence({nodes:plan.order},state.assets,state.fps,range?.start||0,frames):0;
      const began=performance.now();
      for(let frame=0;frame<frames;frame++){
        if(cancelled)throw Error('已取消渲染。');
        state.time=(frame+(range?.first||0))/state.fps;
        updateTime();await renderAt(state.time,state.width,state.height,target);
        if(cancelled)throw Error('已取消渲染。');
        if(packing){
          const bytes=ensureEngine().readDelivery(options.alpha?brush.id:null);
          await desktop.writeCompositeBundleFrame({id:job,index:frame,...bytes});
        }else if(raw)await desktop.writeCompositeFrame({id:job,index:frame,raw:ensureEngine().readDelivery().color});
        else await desktop.writeCompositeFrame({id:job,index:frame,dataUrl:ensureEngine().png()});
        progress.value=(frame+1)/frames;
        const remain=Math.ceil((performance.now()-began)*(frames-frame-1)/(frame+1)/1000);
        const eta=frame>=10&&remain>0?' · 预计剩余 '+(remain>=60?Math.floor(remain/60)+' 分 ':'')+remain%60+' 秒':'';
        report.textContent=(packing?'交接渲染 ':'渲染 ')+(frame+1)+' / '+frames+' 帧 · '+Math.round((frame+1)/frames*100)+'%'+eta+(native?' · 顺序解码':'');
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      if(cancelled)throw Error('已取消渲染。');
      progress.removeAttribute('value');
      report.textContent=packing?'编码、计算校验值并写入 ZIP…':'帧渲染完成，正在编码与封装…';
      const result=packing?await desktop.finishCompositeBundle({id:job}):await desktop.finishCompositeExport({id:job});
      job=null;completed=true;report.textContent='已保存：'+result.path;
    }catch(e){
      await cancelJob();job=null;report.textContent=e.message;
      if(!cancelled&&packing)studio.notice(e.message,true);
    }finally{
      await engine?.endSequence();
      if(cancelled&&!completed)report.textContent='已取消渲染。';
      progress.hidden=true;state.time=previousTime;packing=false;setBusy(false);updateTime();markDirty();
    }
  }
  function transport(command) {
    if (exporting) return;
    dismissWelcome();
    const { frame, frames } = compositeTimeline(state.duration, state.fps, state.time);
    if (command.type === 'step') return seekFrame(frame + command.amount);
    if (command.type === 'start') return seekFrame(0);
    if (command.type === 'end') return seekFrame(frames - 1);
    if (command.type === 'pause' || (command.type === 'toggle' && playing)) return seekFrame(frame);
    if (playing && playDirection === command.direction) return;
    engine?.stopPlayback();
    playing = true;
    playDirection = command.direction || 1;
    playStarted = performance.now();
    playTime = state.time;
    if (studio.loop() && (playTime < studio.range().start || playTime > studio.range().end)) {
      playTime = playDirection > 0 ? studio.range().start : studio.range().end;
    }
    btn('play').textContent = playDirection === -1 ? '❚❚ 倒放' : '❚❚ 暂停';
    dirty = true;
  }
  const handlers={plate:()=>pickFile('plate'),overlay:()=>pickFile('overlay'),demo:()=>loadDemo().catch(message),add:()=>addNode($('.lc-add-type').value),undo:()=>historyStep(),redo:()=>historyStep(true),save:()=>actions.saveProject?.(),minus:()=>zoomAt(view.zoom/1.2),plus:()=>zoomAt(view.zoom*1.2),one:()=>zoomAt(1),fit,
    focus:()=>{const n=sourceNode(selected);if(n){view.x=board.clientWidth/2-(n.position.x+WIDTH/2)*view.zoom;view.y=board.clientHeight/2-(n.position.y+65)*view.zoom;renderView();}},
    'first-frame':()=>seekFrame(0),'previous-frame':()=>seekFrame(compositeTimeline(state.duration,state.fps,state.time).frame-1),
    'next-frame':()=>seekFrame(compositeTimeline(state.duration,state.fps,state.time).frame+1),'last-frame':()=>seekFrame(compositeTimeline(state.duration,state.fps).frames-1),
    play:()=>transport({type:'toggle'}),png:exportPng,video:exportVideo,cancel:()=>{cancelled=true;btn('cancel').disabled=true;$('.lc-export-status').textContent='正在取消渲染…';if(job)void cancelJob();},'preview-only':()=>previewOnly(!root.classList.contains('lc-preview-only')),'graph-only':()=>{if(root.classList.contains('lc-preview-only'))previewOnly(false);root.classList.toggle('lc-graph-only');btn('graph-only').textContent=root.classList.contains('lc-graph-only')?'恢复预览':'展开节点';fit();}};
  Object.entries(handlers).forEach(([action,handler])=>btn(action).addEventListener('click',handler));
  $('.lc-time').addEventListener('input',()=>seekFrame(compositeTimeline(state.duration,state.fps,Number($('.lc-time').value)).frame));
  $('.lc-current-frame').addEventListener('change',()=>{const timeline=compositeTimeline(state.duration,state.fps,state.time),value=Number($('.lc-current-frame').value);seekFrame(Number.isFinite(value)&&value>=1?value-1:timeline.frame);$('.lc-current-frame').value=compositeTimeline(state.duration,state.fps,state.time).frame+1;});
  $('.lc-duration').addEventListener('change', () => changeSettings(() => {
    state.duration = compositeTimeline(Number($('.lc-duration').value) || 5, state.fps).duration;
  }));
  $('.lc-fps').addEventListener('change', () => changeSettings(() => {
    state.fps = compositeTimeline(state.duration, Number($('.lc-fps').value) || 24).fps;
  }));
  $('.lc-resolution').addEventListener('change', () => changeSettings(() => {
    [state.width,state.height] = $('.lc-resolution').value.split('x').map(Number);
  }));
  $('.lc-video-format').addEventListener('change', () => changeSettings(() => {
    videoFormat = $('.lc-video-format').value;
  }));
  $('.lc-preview-mode').addEventListener('change', () => { dismissWelcome(); updateSource(); markDirty(); });
  $('.lc-stage').addEventListener('pointerdown', e => {
    if (!e.target.closest('input,button,select,textarea,dialog')) $('.lc-stage').focus({preventScroll:true});
  });
  $('.lc-timeline').addEventListener('pointerdown', dismissWelcome);
  const resize=new ResizeObserver(()=>{if(active&&!fitted)fit()});resize.observe(board);
  async function descriptor(file) {
    const path=window.electronAPI?.getPathForFile?.(file);
    const asset=path&&window.electronAPI?.registerCompositeMedia
      ?await window.electronAPI.registerCompositeMedia({path})
      :{name:file.name,extension:file.name.split('.').pop().toLowerCase(),size:file.size,dataUrl:await readDataUrl(file)};
    return {...asset,id:crypto.randomUUID()};
  }
  function pauseEditing(){
    playing=false;engine?.stopPlayback();btn('play').textContent='▶ 播放';
  }
  async function withPlate(action){
    if(exporting)throw Error('当前合成正在处理。');
    const plate=sourceNode('plate'),asset=state.assets.find(a=>a.id===plate?.params.asset);
    if(!asset)throw Error('请先导入实景底片。');
    pauseEditing();setBusy(true);btn('cancel').hidden=true;
    try{
      await rendering;
      const scale=Math.min(1,1280/Math.max(state.width,state.height));
      await renderAt(state.time,Math.max(16,Math.round(state.width*scale)),Math.max(16,Math.round(state.height*scale)),'plate');
      const media=engine.media.get('plate');
      return await action({plate,asset,media,canvas});
    }finally{setBusy(false);markDirty();}
  }
  function addMask(n,asset,clean,method='difference'){
    if(exporting||sourceNode(n.id)!==n)return;
    const before=graphSnapshot(),graph=graphSnapshot();
    graph.edges=graph.edges.filter(e=>!(e.to===n.id&&e.port==='mask'));
    if(asset){
      const id='matte-'+crypto.randomUUID();
      const x=n.position.x-274,y=n.position.y+182;
      graph.nodes.push({id,type:'media',name:clean?'空镜参考':'手部遮挡',position:{x:clean?x-274:x,y},params:{asset:asset.id}});
      let from=id;
      if(clean){
        from='difference-'+crypto.randomUUID();
        graph.nodes.push({id:from,type:'cleanplate',name:'空镜差分',position:{x,y},params:{method}});
        graph.edges.push({from:'plate',to:from,port:'image'},{from:id,to:from,port:'background'});
      }
      graph.nodes.find(item=>item.id===n.id).params.channel='luma';
      graph.edges.push({from,to:n.id,port:'mask'});
    }
    const checked=normalizeCompositeGraph(graph);
    if(asset)state.assets.push(asset);
    state.graph=checked;history(before);renderGraph();
    studio.notice(asset?'已连接遮挡，切到「遮挡检查」查看。':'已断开外部遮罩；如有手部采样，可自动估计遮挡。');
  }
  function pickMask(n){
    const input=make('input');input.type='file';input.accept='.mp4,.webm,.mov,.png,.jpg,.jpeg,.webp';
    input.onchange=async()=>{try{if(input.files[0])addMask(n,await descriptor(input.files[0]),false)}catch(e){studio.notice(e.message,true)}};
    input.click();
  }
  function gestureField(n,key){
    const spec=COMPOSITE_NODES[n.type].fields[key];
    const label=make('label','gs-field');label.append(make('span','',spec.label));
    const input=make(spec.kind==='select'?'select':'input');
    input.dataset.param=key;input.setAttribute('aria-label',spec.label);
    let slider=null,before=null;
    if(spec.kind==='select'){
      for(const [id,name] of Object.entries(spec.options))input.add(new Option(name,id));
    }else if(spec.kind==='color') input.type='color';
    else {
      input.type='number';input.min=spec.min;input.max=spec.max;input.step=spec.step;
      if(key!=='seed'&&key!=='offset'){
        slider=make('input');slider.type='range';slider.min=spec.min;slider.max=spec.max;slider.step=spec.step;
        slider.value=n.params[key];slider.setAttribute('aria-label',spec.label+' 滑动调节');
        label.append(slider);label.classList.add('has-range');
      }
    }
    input.value=n.params[key];
    const preview=value=>{
      if(exporting||sourceNode(n.id)!==n)return;
      before ||= graphSnapshot();
      let result=value;
      if(spec.kind==='number'){
        const number=Number(value);
        if(value===''||!Number.isFinite(number))return;
        result=Math.max(spec.min,Math.min(spec.max,number));
      }
      n.params={...n.params,[key]:result};
      if(slider)slider.value=result;
      markDirty();
    };
    const finish=()=>{
      if(exporting||!before||sourceNode(n.id)!==n)return;
      input.value=n.params[key];history(before);before=null;updateSummary(n);
      if(key==='offset')renderInspector();
    };
    if(slider){
      slider.addEventListener('input',()=>{preview(slider.value);input.value=slider.value});
      slider.addEventListener('change',finish);
    }
    input.addEventListener('input',()=>preview(input.value));
    input.addEventListener('change',()=>{preview(input.value);finish()});
    input.addEventListener('blur',finish);
    label.append(input);return label;
  }
  function updateSummary(n){
    const card=[...nodeLayer.querySelectorAll('.lc-node')].find(c=>c.dataset.id===n.id);
    const values=card?.querySelectorAll('.lc-node-summary b');
    if(!values)return;
    Object.entries(COMPOSITE_NODES[n.type].fields).slice(0,2).forEach(([k,field],i)=>{
      if(values[i])values[i].textContent=field.options?.[n.params[k]]??n.params[k];
    });
  }
  const studio=createGestureStudio({
    root,stage:$('.lc-stage'),inspector,
    get state(){return state},get selected(){return selected},get busy(){return exporting},get active(){return active},
    desktop:supportsVideo,includeAlpha:false,descriptor,mask:addMask,pickMask,
    commit(params){api.setNodeParams(selected,params)},
    pause:pauseEditing,dirty:()=>{dirty=true;updateSource()},changeSettings,seek:seekFrame,select,enlarge:previewOnly,
    field:gestureField,importer:gestureImport,cues:gestureControls,nodeActions,
    withPlate,redraw:renderInspector,openNew(doc){
      api.setDocument(doc);
      actions.onGestureProject?.(doc.assets[0]?.name);
    },
    segment(){return exportVideo({segment:true})},
    package(){return exportVideo({pack:true,alpha:this.includeAlpha,player:this.includePlayer})}
  });
  renderGraph();updateTime();
  const api={root,effectContext,
    activate(){active=true;root.hidden=false;if(!fitted)fit();markDirty();cancelAnimationFrame(raf);raf=requestAnimationFrame(tick);},
    deactivate(){studio.onPause();active=false;root.hidden=true;playing=false;engine?.stopPlayback();btn('play').textContent='▶ 播放';cancelAnimationFrame(raf);blur();},
    getDocument(){const used=new Set(state.graph.nodes.filter(n=>n.type==='media').map(n=>n.params.asset));return clone({...state,openOnLoad:active,keepAudio:$('.lc-video-format').value==='mp4-audio',videoFormat:$('.lc-video-format').value,previewOnly:root.classList.contains('lc-preview-only'),assets:state.assets.filter(a=>used.has(a.id)),viewport:view});},
    setDocument(document){
      if(exporting)throw new Error('正在渲染，请先取消或等待完成。');
      engine?.stopPlayback();
      const d=document||{schemaVersion:1,graph:createCompositeGraph(),assets:[]};if(d.schemaVersion!==1||!Array.isArray(d.assets))throw new Error('实景合成工程版本不正确。');
      const graph=normalizeCompositeGraph(d.graph);const assets=clone(d.assets);if(assets.length>128||assets.some(a=>!a.id||!a.extension))throw new Error('合成素材列表不正确。');
      const validSize=[d.width,d.height].every(q=>Number.isInteger(q)&&q>=16&&q<=3840&&q%2===0)&&d.width*d.height<=3840*2160;
      studio.newDoc();
      state={schemaVersion:1,graph,assets,width:validSize?d.width:1920,height:validSize?d.height:1080,fps:Math.max(1,Math.min(60,Number(d.fps)||24)),duration:Math.max(.1,Math.min(120,Number(d.duration)||5)),time:Math.max(0,Number(d.time)||0)};
      if(d.standalone===true)state.standalone=true;
      if(Array.isArray(d.workRange)&&d.workRange.length===2&&d.workRange.every(Number.isFinite))state.workRange=d.workRange.slice();
      videoFormat = ['mp4','mov','mp4-audio'].includes(d.videoFormat) ? d.videoFormat : d.keepAudio ? 'mp4-audio' : 'mp4';
      welcoming = !document;
      state.time = compositeFrameTime(compositeTimeline(state.duration,state.fps,state.time).frame,state.duration,state.fps);
      past.length = future.length = 0;
      playing = false;
      $('.lc-preview-mode').value = 'output';
      btn('play').textContent = '▶ 播放';
      selected = graph.nodes.find(n=>n.type==='waterbrush')?.id ?? (graph.nodes.some(n=>n.id==='transform')?'transform':graph.nodes[0]?.id);
      previewOnly(d.previewOnly===true);
      syncSettings();updateTime();fitted=false;markDirty();renderGraph();if(active)fit();
      if(d.viewport&&[d.viewport.x,d.viewport.y,d.viewport.zoom].every(Number.isFinite)&&d.viewport.zoom>0){view={x:d.viewport.x,y:d.viewport.y,zoom:Math.max(.005,Math.min(3,d.viewport.zoom))};fitted=true;renderView();}
    },
    setNodeParams(id,params){if(exporting)throw new Error('正在渲染，请先等待完成。');const n=sourceNode(id);if(!n)throw new Error('节点不存在。');const before=graphSnapshot();n.params=normalizeCompositeParams(n.type,{...n.params,...params});history(before);renderGraph();},
    undo:()=>historyStep(),redo:()=>historyStep(true),canUndo:()=>past.length>0&&!exporting,canRedo:()=>future.length>0&&!exporting,
    standalone(){return active&&state.standalone===true},
    supportsVideo,exportPng,exportVideo,pickFile:()=>pickFile(sourceNode(selected)?.type==='media'?selected:'overlay'),
    openGesture: () => studio.openWizard(),
    commands:()=>[
      {id:'comp-plate',group:'实景合成',label:'导入实景底片',run:()=>pickFile('plate')},
      {id:'comp-overlay',group:'实景合成',label:'导入粒子素材',run:()=>pickFile('overlay')},
      {id:'comp-final',group:'实景合成',label:'查看最终合成',run:()=>$('.lc-back-output').click()},
      ...[...root.querySelectorAll('.gs-tabs [data-gs]')].map(b=>({
        id:'comp-'+b.dataset.gs,label:'手势 · '+b.textContent,group:'实景合成',run:()=>b.click()
      })),
      ...state.graph.nodes.map(n=>({id:'comp-node-'+n.id,label:n.name,alias:n.type,group:'合成 / 节点',run:()=>{
        if(!exporting){select(n.id);btn('focus').click();}
      }}))
    ],
    transport,
    focusExport() {
      if (exporting) return;
      dismissWelcome();
      pauseEditing();
      if (root.classList.contains('lc-graph-only')) btn('graph-only').click();
      studio.focusExport();
      markDirty();
      updateSource();
      const section = $('.lc-export');
      section.scrollIntoView({ block:'nearest' });
      section.focus({ preventScroll:true });
    },
    importAsset,importDroppedFiles,loadDemo,renderFrame,seek(time){seekFrame(compositeTimeline(state.duration,state.fps,time).frame);},
    getStats(){return {active,playing,direction:playDirection,exporting,target:getTarget(),source:$('.lc-export-source').textContent,error:lastError,render:engine?.lastStats||null};},
    dispose(){api.deactivate();studio.dispose();resize.disconnect();window.removeEventListener('blur',blur);engine?.dispose();root.remove();}
  };
  return api;
}
