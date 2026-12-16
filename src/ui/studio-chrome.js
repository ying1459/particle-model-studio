import {
  Orbit, Cuboid, Workflow, Layers3, Film, Send, MousePointer2, Move3d,
  Rotate3d, Maximize2, Camera, Lightbulb, Pin, Undo2, Redo2, Search, Save, Plus,
  ChevronUp, ChevronDown, X, ArrowUpRight, StepBack, StepForward, FolderOpen,
  Waves, Box, SlidersHorizontal, CornerDownLeft, BookMarked, Clapperboard
} from 'lucide';
import { button, icon, createStudioControls, readIds, writeIds } from './studio-controls.js';
import { rankCommands, rememberCommand } from '../core/studio-commands.js';
import './studio-chrome.css';

const alias = {
  'reel-panel': '多镜头 组片 剪辑 交付 配乐 音轨 导出 分镜 reel sequence audio',
  'effect-shelf': '效果库 复用 对比 配方 调色 试用 look style import',
  capabilities: '能力 查询 核对 技术 支持 参考 capability support pbr gi dlss',
  'start-modeling': '建模 空白工程 场景 程序化 模型 绘制 procedural modeling blank',
  'new-shot': '镜头 配方 AI 自动运镜 模板 JSON director recipe shot',
  'new-particles': '纯粒子 新建 烟雾 发射 smoke particles new',
  'new-gesture': '手势 水流 跟踪 合成 动作 gesture water',
  'output-settings': '输出 渲染 视频 导出 export render', 'camera-view': 'camera',
  open: '打开 open pms', save: '保存 save pms', 'save-as': 'save as',
  import: '导入 import model image video 素材', undo: 'undo', redo: 'redo',
  png: '截图 静帧 透明 png', video: 'mp4 mov 视频', guide: '帮助 help 快捷键',
  'workspace-graph': 'graph 节点', 'workspace-animation': '动画 关键帧 animation',
  'workspace-composite': '合成 composite 实拍', 'workspace-output': '三维输出 渲染 3d'
};
const shapes = { 'start-modeling': Cuboid, 'new-shot': Film, 'new-particles': Orbit, 'new-gesture': Waves, open: FolderOpen, import: Box,
  undo: Undo2, redo: Redo2, save: Save, 'pin-settings': Pin, 'output-settings': Send };

function createPicker(run) {
  const dialog = document.createElement('dialog');
  dialog.className = 'studio-picker';
  dialog.id = 'studioPicker';
  dialog.setAttribute('aria-labelledby', 'studioPickerTitle');
  dialog.innerHTML = `<header><strong id="studioPickerTitle"></strong><span></span></header>
    <label><input id="studioQuery" type="search" autocomplete="off" spellcheck="false"
      aria-label="搜索命令或参数" role="combobox" aria-expanded="true" aria-controls="studioMatches" aria-autocomplete="list"></label>
    <div role="listbox" id="studioMatches" aria-label="搜索结果"></div>
    <footer>↑ ↓ 选择　　Enter 执行　　Esc 关闭</footer>`;
  const query = dialog.querySelector('input');
  const list = dialog.querySelector('[role=listbox]');
  const title = dialog.querySelector('strong');
  const hint = dialog.querySelector('header span');
  query.before(icon(Search, 18));
  dialog.querySelector('header').append(button('close-picker', '关闭 · Esc', () => dialog.close(), X));
  document.body.append(dialog);
  let items = [], results = [], index = -1, mode = '', recent = readIds('recent');
  function choose(i) {
    if (!results[i] || list.children[i]?.disabled) return;
    list.children[index]?.setAttribute('aria-selected','false');
    index = i;
    const row = list.children[i];
    row.setAttribute('aria-selected','true');
    query.setAttribute('aria-activedescendant', row.id);
    row.scrollIntoView({ block:'nearest' });
  }
  function step(direction) {
    for (let i = 1; i <= results.length; i++) {
      const n = (index + direction * i + results.length) % results.length;
      if (!list.children[n].disabled) return choose(n);
    }
  }
  function activate(i) {
    const item = results[i];
    if (!item || list.children[i]?.disabled) return;
    if (mode === 'search') {
      recent = rememberCommand(recent, item.id);
      writeIds('recent', recent);
    }
    dialog.close();
    run(item);
  }
  function render() {
    index = -1;
    query.removeAttribute('aria-activedescendant');
    results = rankCommands(items, query.value, mode === 'search' ? recent : []);
    const rows = results.map((item, i) => {
      const row = document.createElement('button');
      row.id = 'studioMatch-' + i;
      row.type = 'button';
      row.tabIndex = -1;
      row.dataset.result = item.id;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected','false');
      row.disabled = !!item.enabled && !item.enabled();
      const label = document.createElement('span');
      const tag = document.createElement('small');
      const shortcut = document.createElement('kbd');
      tag.textContent = item.group;
      label.textContent = item.label;
      if (item.shortcut) shortcut.textContent = item.shortcut;
      else shortcut.append(icon(CornerDownLeft, 14));
      row.append(icon(shapes[item.id] || (mode === 'pins' && item.glyph) ||
        (item.id.startsWith('find:') ? SlidersHorizontal : ArrowUpRight)), label, tag, shortcut);
      row.addEventListener('mousedown', e => e.preventDefault());
      row.addEventListener('click', () => activate(i));
      return row;
    });
    list.replaceChildren(...rows);
    if (!rows.length) {
      const empty = document.createElement('p');
      empty.textContent = '没有匹配项，试试更短的关键词';
      list.append(empty);
    }
    list.scrollTop = 0;
    step(1);
  }
  query.addEventListener('input', render);
  dialog.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229 || e.target !== query) return;
    if (e.key === 'ArrowDown') step(1);
    else if (e.key === 'ArrowUp') step(-1);
    else if (e.key === 'Enter') activate(index);
    else if (e.key === 'Escape') dialog.close();
    else return;
    e.preventDefault();
  });
  dialog.addEventListener('pointerdown', e => {
    if (e.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) dialog.close();
  });
  return (type, options) => {
    mode = type; items = options;
    dialog.dataset.mode = mode;
    title.textContent = mode === 'new' ? '开始创作' : mode === 'pins' ? '固定常用参数' : '命令与参数';
    hint.textContent = mode === 'new' ? '选择起点' : mode === 'pins' ? '最多 6 项' : 'Ctrl K';
    query.placeholder = mode === 'new' ? '搜索起点…' : mode === 'pins' ? '搜索要固定的滑杆…' : '试试「消散」或「glow」…';
    query.value = '';
    if (!dialog.open) dialog.showModal();
    render();
    query.focus();
  };
}

export function createStudioChrome(actions) {
  const { topbar, toolbar, dock, properties, groups, project } = actions;
  const commands = groups.flatMap(group => group.items.filter(Boolean).map(command => ({
    ...command, group: group.label, alias: alias[command.id]
  })));
  const byId = id => commands.find(item => item.id === id);
  const run = async item => {
    if (!item || (item.enabled && !item.enabled())) return;
    try { await item.run(); } catch (error) { actions.announce(error.message); }
    refresh();
  };
  const picker = createPicker(run);
  const controls = createStudioControls({ properties, reveal: actions.reveal, announce: actions.announce, stage: actions.stage });
  const open = (type = 'search') => {
    if (document.querySelector('dialog[open]')) return;
    const context = actions.contextCommands?.();
    const candidates = type === 'new'
      ? ['new-particles','new-gesture','start-modeling','new-shot','import','open'].map(byId)
      : type === 'pins' ? controls.commands(true)
      : context ? [...context, ...commands] : [...commands, ...controls.commands()];
    picker(type, candidates);
  };

  const mark = topbar.querySelector('.workspace-app-mark');
  mark.textContent = '';
  mark.title = 'Particle Model Studio';
  const brand = document.createElement('span');
  brand.textContent = 'Particle Studio';
  mark.append(icon(Orbit, 21), brand);
  const workspaceIcons = { layout: Orbit, modeling: Cuboid, graph: Workflow, animation: Film, composite: Layers3, output: Send };
  for (const tab of topbar.querySelectorAll('[data-workspace-mode]')) {
    const label = document.createElement('span');
    label.textContent = tab.textContent;
    tab.replaceChildren(icon(workspaceIcons[tab.dataset.workspaceMode],15), label);
  }
  const tools = [[MousePointer2,''],[Move3d,' · G / W'],[Rotate3d,' · R / E'],[Maximize2,' · S'],[Camera,'属性'],[Lightbulb,'属性']];
  toolbar.querySelectorAll('button').forEach((item, i) => {
    item.replaceChildren(icon(tools[i][0], 17));
    item.title += tools[i][1];
    item.setAttribute('aria-label', item.title);
  });

  const file = document.createElement('div');
  file.className = 'studio-project';
  file.id = 'studioProject';
  const name = document.createElement('span'), flag = document.createElement('i');
  const scopeLabel = document.createElement('strong');
  file.append(scopeLabel, flag, name);
  const bar = document.createElement('nav');
  bar.className = 'studio-actions';
  bar.setAttribute('aria-label', '常用命令');
  function quickAction(id,label,shape){
    const command=byId(id);
    if(!command)return;
    const el=button(id,command.label,()=>run(command),shape);
    const caption=document.createElement('span');caption.textContent=label;el.append(caption);
    el.classList.add('studio-quick-action');bar.append(el);
    return el;
  }
  const shelf=quickAction('effect-shelf','效果库',BookMarked);
  quickAction('reel-panel','组片',Clapperboard);
  const entries = ['undo','redo','save'].map(id => {
    const item = byId(id);
    const el = button(id, item.label + ' · ' + item.shortcut, () => run(item), shapes[id]);
    bar.append(el);
    return { el, item };
  });
  const quick = button('search', '搜索命令与参数 · Ctrl+K', () => open(), Search);
  const keys = document.createElement('kbd');
  keys.textContent = 'Ctrl K';
  quick.append(keys);
  bar.append(quick, button('new', '新建 · Ctrl+N', () => open('new'), Plus, '新建'));
  topbar.append(file, bar);
  const propertyHeading = properties.querySelector('.workspace-pane-header');
  propertyHeading.append(
    button('pins', '管理常用参数 · 也可右键参数名称固定', () => open('pins'), Pin, '固定'),
    button('find', '查找命令或参数 · Ctrl+K', () => open(), Search)
  );
  const header = dock.querySelector('.workspace-timeline-head');
  const fold = button('fold-timeline', '收起时间轴', () => setFolded(!folded), ChevronDown);
  const back = button('frame-back','上一帧 · ←', () => actions.transport({ type:'step', amount:-1 }), StepBack);
  const next = button('frame-next','下一帧 · →', () => actions.transport({ type:'step', amount:1 }), StepForward);
  const play = dock.querySelector('#playTimeline');
  play.title = '播放 / 暂停 · 空格　J 倒放　K 暂停　L 正放';
  play.before(back); play.after(next);
  const legend = document.createElement('div');
  legend.className = 'studio-tracks';
  legend.innerHTML = '<span>相机</span><span>参数</span><span>视频</span>';
  header.querySelector('.workspace-timeline-title').after(legend);
  header.append(fold);
  let folded = false;
  function setFolded(value) {
    folded = Boolean(value);
    document.body.classList.toggle('studio-folded', folded);
    fold.replaceChildren(icon(folded ? ChevronUp : ChevronDown));
    fold.setAttribute('aria-expanded', String(!folded));
    fold.title = folded ? '展开时间轴' : '收起时间轴';
    fold.setAttribute('aria-label', fold.title);
    writeIds('timeline', folded ? ['folded'] : []);
    actions.resize();
  }
  setFolded(readIds('timeline').includes('folded'));

  const overlay = document.createElement('div');
  overlay.className = 'studio-scene-badge';
  const kind = document.createElement('span'), dimensions = document.createElement('span');
  overlay.append(icon(Camera, 14), kind, dimensions);
  document.getElementById('app').append(overlay);
  const output = topbar.querySelector('[data-workspace-mode=output]');
  const outputLabel = output.querySelector('span');
  let lastStatus = '', lastSource = '';
  function refresh() {
    const state = project();
    if(shelf)shelf.hidden=!state.modeling&&!state.composite&&!document.body.classList.contains('free-particle-scene');
    const status = [state.name, state.dirty, state.busy, state.scope].join('/');
    if (lastStatus !== status) {
      lastStatus = status;
      file.dataset.dirty = String(state.dirty);
      file.dataset.scope = state.scope;
      const scope = state.scope === 'modeling' ? '建模' : state.scope === 'gesture' ? '合成' : '场景';
      scopeLabel.textContent = scope;
      const save = entries.find(entry => entry.item.id === 'save').el;
      save.title = '保存' + scope + '工程 · Ctrl+S';
      save.setAttribute('aria-label', save.title);
      name.textContent = state.busy || state.name || '未命名工程';
      const saveStatus = state.dirty ? '有未保存的编辑' : state.name ? '无新修改' : '尚未保存';
      file.title = (state.scope === 'modeling' ? '独立建模' : state.scope === 'gesture' ? '独立合成' : '场景工程') + ' · ' + name.textContent + ' · ' + saveStatus;
      file.setAttribute('aria-label', file.title);
    }
    for (const { el, item } of entries) {
      const disabled = !item.enabled();
      if (el.disabled !== disabled) el.disabled = disabled;
    }
    if (lastSource !== state.source) {
      lastSource = state.source;
      outputLabel.textContent = state.modeling ? '建模输出' : state.composite ? '合成输出' : '输出';
      output.title = '输出源：' + state.source;
      output.dataset.source = state.modeling ? 'modeling' : state.composite ? 'composite' : 'scene';
    }
    const currentKind = state.output ? '三维输出' : state.locked ? '相机视图' : '自由视图';
    if (kind.textContent !== currentKind) kind.textContent = currentKind;
    if (dimensions.textContent !== state.dimensions) dimensions.textContent = state.dimensions;
    if (!state.composite && !state.modeling) {
      const selected = actions.transformMode();
      ['select','translate','rotate','scale'].forEach((mode,index)=>{
        const pressed = String(selected === mode);
        const tool = toolbar.children[index];
        if (tool.getAttribute('aria-pressed') !== pressed) tool.setAttribute('aria-pressed',pressed);
      });
      controls.sync();
    }
  }
  // No full scene captures in the UI refresh path. Keep it off the GPU frame loop.
  window.setInterval(() => { if (!document.hidden) refresh(); }, 180);
  return { open, refresh, run: id => run(byId(id)), setFolded, refreshPins: controls.render,
    refreshGraph: actions.refreshGraph };
}
