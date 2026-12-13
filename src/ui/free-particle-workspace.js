import { FREE_PARTICLE_PRESETS, PARTICLE_SHAPES } from '../core/free-particle-source.js';
import { BUILTIN_OPERATOR_DEFINITIONS } from '../core/operator-graph.js';
import { createEmitterPathEditor } from './emitter-path-editor.js';
import './free-particle-workspace.css';

const descriptions = {
  smoke: '底部升起 · 细烟自然翻卷',
  orb: '球面约束 · 两股射流交织',
  mist: '双向涡旋 · 雾团扩散',
  point: '从一个点开始，自定发射形状'
};
const sections = {
  spawn: {
    label: '发射',
    hint: '更换形状只改变初始分布。想同时更换力场和配色，请点「纯粒子」。',
    fields: [
      ['source','shape','发射形状',PARTICLE_SHAPES],
      ['source','radius','源半径',0.01,6,0.001],
      ['source','width','发射宽度',0,4,0.01],
      ['source','launch','初始速度',0,5,0.01],
      ['source','rotation','方向角',-180,180,1],
      ['source','seed','随机种子',0,999999,1],
      ['particle-emitter','mode','出生方式',{all:'全部出生',continuous:'持续发射',burst:'爆发'}],
      ['particle-emitter','startTime','开始 / 秒',0,10,0.05],
      ['particle-emitter','rate','每秒发射',1,200000,1],
      ['particle-emitter','burstCount','爆发数量',1,500000,1]
    ]
  },
  smoke: {
    label:'烟雾',
    hint:'先留黑场，再从底部发射。侧风可正可负，起卷高度越高，烟柱保持笔直的距离越长。',
    fields: [
      ['particle-convection','enabled','烟雾对流','check'],
      ['particle-convection','rise','上升速度',0.1,2.4,0.01],
      ['particle-convection','breeze','侧风',-0.9,0.9,0.01],
      ['particle-convection','sway','摇曳',0,0.9,0.01],
      ['particle-convection','roll','翻卷',0,1.8,0.01],
      ['particle-convection','diffusion','扩散',0,1,0.01],
      ['particle-convection','transitionHeight','起卷高度',0,4,0.01],
      ['particle-convection','plumeWidth','旋涡半径',0.1,1.5,0.01],
      ['particle-convection','pulse','脉动',0,0.8,0.01]
    ]
  },
  motion: {
    label: '流场',
    hint: '旋转力为负时反转。球面约束只限制位置，不生成实体。数值改动后从起点重算。',
    fields: [
      ['particle-fluid','enabled','三维流体','check'],
      ['particle-fluid','gridSize','网格精度',{32:'32³ · 快速',48:'48³ · 标准',64:'64³ · 精细'}],
      ['particle-fluid','coupling','流体跟随',0,12,0.01],
      ['particle-fluid','stirring','搅动强度',0,3,0.01],
      ['particle-fluid','microCurl','细涡强度',0,0.5,0.001],
      ['particle-fluid','vorticity','涡量增强',0,20,0.1],
      ['particle-fluid','buoyancy','浮力',-3,3,0.01],
      ['particle-vortex','spin','旋转力',-6,6,0.01],
      ['return-vortex','spin','右侧旋转',-4,4,0.01],
      ['particle-feedback','drag','空气阻力',0,4,0.01],
      ['particle-feedback','timeScale','模拟倍速',0,3,0.05],
      ['particle-sphere','enabled','球面约束','check'],
      ['particle-sphere','radius','约束半径',0.01,6,0.01],
      ['particle-sphere','rimWidth','贴壁比例',0,1,0.01]
    ]
  },
  light: {
    label: '光迹',
    hint: '密度发光需要三维流体。下方「粒子外观」调点径与辉光。拖尾只在粒子运动时产生。',
    fields: [
      ['particle-render','blendMode','混合方式',{energy:'发光叠加',vapor:'柔雾累积',surface:'实体表面'}],
      ['particle-render','energyGain','叠加亮度',0,5,0.001],
      ['viewport-output','colorRetention','高光保色',0,1,0.01],
      ['particle-fluid','densityGlow','密度发光',0,6,0.01],
      ['source','evolution','光能演变',0,2,0.01],
      ['particle-trail','enabled','粒子拖尾','check'],
      ['particle-trail','style','拖尾样式',{ribbon:'连续光丝',points:'分离点迹'}],
      ['particle-trail','opacity','不透明度',0,1,0.01],
      ['particle-trail','size','宽度',0.1,2,0.01],
      ['particle-trail','samples','采样段数',1,8,1],
      ['particle-trail','interval','间隔 / 秒',0.005,0.25,0.005],
      ['particle-trail','strands','光丝上限',100,120000,100]
    ]
  }
};

export function createFreeParticleWorkspace(actions) {
  const launch = document.createElement('button');
  launch.id = 'newParticleScene';
  launch.type = 'button';
  launch.className = 'workspace-pane-action pf-launch';
  launch.title = '从空场景创建发射器，无需导入模型';
  launch.textContent = '＋ 纯粒子';
  const outliner = document.createElement('section');
  outliner.className = 'pf-source';
  outliner.hidden = true;
  outliner.innerHTML = `
    <div class="pf-current"><span class="pf-dot"></span><strong></strong><span>无模型</span></div>
    <output class="pf-stats"></output>
    <div class="pf-tools">
      <button type="button" data-action="edit">调粒子</button>
      <button type="button" data-action="replay">从头播放</button>
      <button type="button" data-action="back">返回上个场景</button>
    </div>`;
  const editor = document.createElement('section');
  editor.className = 'pf-editor';
  editor.hidden = true;
  editor.innerHTML = `
    <div class="pf-tabs" role="group" aria-label="纯粒子控制">
      ${Object.entries(sections).map(([id,s]) => `<button type="button" data-section="${id}">${s.label}</button>`).join('')}
    </div>
    <div class="pf-fields"></div>
    <p class="pf-tip"></p>`;
  const page = document.querySelector('[data-property-page="particle"]');
  page.querySelector('.workspace-pane-header').after(editor);
  const subtitle = page.querySelector('.workspace-pane-subtitle');
  const originalSubtitle = subtitle.textContent;
  const material = document.getElementById('colorA').closest('details');
  const materialAnchor = document.createComment('material');
  material.before(materialAnchor);
  const visible = document.getElementById('modelVisibility').closest('label').querySelector('span');
  const visibilityGroup = visible.closest('details').querySelector('summary');
  const sourceActions = outliner.querySelector('.pf-tools');
  sourceActions.querySelector('[data-action="edit"]').onclick = actions.show;
  sourceActions.querySelector('[data-action="replay"]').onclick = actions.replay;
  const stats = outliner.querySelector('.pf-stats');
  const fields = editor.querySelector('.pf-fields');
  const pathTools = document.createElement('div');
  pathTools.className = 'pf-tools pf-sketch';
  pathTools.innerHTML = '<button type="button" id="pfDraw">画线发射…</button><button type="button" id="pfEditMist">调整雾团…</button>';
  const pathEditor = createEmitterPathEditor({ apply: actions.draw, checkpoint: actions.checkpoint });
  pathTools.firstChild.onclick = () => { if (!busy && actions.ready()) pathEditor.open(current); };
  pathTools.lastChild.onclick = () => { if (!busy && actions.ready()) pathEditor.open(current,true); };
  const tabs = [...editor.querySelectorAll('[data-section]')];
  let activeTab = 'spawn', current, graph, busy = false;
  const rows = [];
  const node = id => graph?.nodes?.find(n => n.id === id);
  function read(owner,key) {
    if (owner === 'source') return current[key];
    const n = node(owner);
    return n?.params[key] ?? BUILTIN_OPERATOR_DEFINITIONS[n?.type]?.defaultParams[key];
  }
  function updateFields() {
    for (const button of tabs) {
      button.hidden = button.dataset.section === 'smoke' && !node('particle-convection');
      button.setAttribute('aria-pressed', String(button.dataset.section === activeTab));
    }
    if (!current) return;
    editor.querySelector('.pf-tip').textContent = sections[activeTab].hint;
    pathTools.hidden = activeTab !== 'spawn';
    pathTools.lastChild.hidden = current.shape !== 'mist';
    pathTools.firstChild.textContent = current.shape === 'strokes' ? '编辑发射线…' : '画线发射…';
    for (const { section, owner,key,row,input,number } of rows) {
      const n = node(owner);
      const value = read(owner,key);
      row.hidden = section !== activeTab || value == null ||
        (key === 'evolution' && !['orb','mist'].includes(current.shape)) ||
        (key === 'rate' && read(owner,'mode') !== 'continuous') ||
        (key === 'burstCount' && read(owner,'mode') !== 'burst') ||
        (key === 'strands' && read(owner,'style') !== 'ribbon');
      if (row.hidden) continue;
      const disabled = (key !== 'enabled' && (n?.params.enabled === false || n?.bypass)) ||
        (key === 'energyGain' && read(owner,'blendMode') === 'surface');
      if (key === 'energyGain') {
        const vapor = read(owner,'blendMode') === 'vapor';
        input.max = vapor ? 0.15 : 5;
        input.step = vapor ? 0.0001 : 0.001;
        row.firstChild.textContent = vapor ? '烟雾浓度' : '叠加亮度';
      }
      if (key === 'radius' && owner === 'source') input.max = current.shape === 'smoke' ? 0.24 : 6;
      input.disabled = disabled || busy;
      if (input.type === 'checkbox') input.checked = !!value && !n?.bypass;
      else input.value = value;
      if (number) {
        number.value = +Number(value).toFixed(4);
        number.disabled = input.disabled;
      }
    }
  }
  for (const [section, spec] of Object.entries(sections)) {
    for (const [owner,key,label,kind,max,step] of spec.fields) {
      const row = document.createElement('div');
      row.className = 'pf-field';
      row.dataset.pfSection = section;
      const caption = document.createElement('label');
      caption.textContent = label;
      const input = document.createElement(typeof kind === 'object' ? 'select' : 'input');
      input.id = 'pf-'+owner+'-'+key;
      input.title = label;
      caption.htmlFor = input.id;
      row.append(caption,input);
      let number;
      if (typeof kind === 'object') {
        for (const [v,text] of Object.entries(kind)) input.add(new Option(text,v));
      } else if (kind === 'check') {
        input.type = 'checkbox';
      } else {
        Object.assign(input,{type:'range',min:kind,max,step});
        number = document.createElement('input');
        Object.assign(number,{type:'number',min:kind,max,step:'any',title:label});
        number.setAttribute('aria-label',label+'数值');
        row.append(number);
        input.oninput = () => { number.value = input.value; };
      }
      async function commit(event) {
        if (busy || !current) return;
        const raw = event.target.value;
        const value = input.type === 'checkbox' ? input.checked : typeof kind === 'number'
          ? Math.max(kind,Math.min(max,step === 1 ? Math.round(+raw) : +raw)) : key === 'gridSize' ? Number(raw) : raw;
        if (raw === '' || value === read(owner,key) && !node(owner)?.bypass) return updateFields();
        try {
          busy = true;
          await actions.change(owner,key,value);
        } catch (error) { actions.error(error.message); }
        finally { busy = false; updateFields(); }
      }
      input.onchange = commit;
      if (number) number.onchange = commit;
      fields.append(row);
      if (key === 'shape') fields.append(pathTools);
      rows.push({ section,owner,key,row,input,number });
    }
  }
  for (const button of tabs) button.onclick = () => {
    activeTab = button.dataset.section;
    updateFields();
  };

  const dialog = document.createElement('dialog');
  dialog.className = 'pf-dialog';
  dialog.setAttribute('aria-labelledby','pf-title');
  dialog.innerHTML = `
    <header><div><h2 id="pf-title"></h2><p class="pf-description"></p></div>
      <button type="button" class="pf-close" aria-label="关闭">×</button></header>
    <div class="pf-examples" role="group" aria-label="选择发射器">
    ${['smoke','orb','mist','point'].map(id => `
      <button type="button" data-particle-preset="${id}">
        <img src="./particle-previews/${id}.webp" alt="">
        <strong>${FREE_PARTICLE_PRESETS[id].name}</strong>
        <span>${descriptions[id]}</span>
      </button>`).join('')}
    </div>
    <footer><p class="pf-note"></p>
      <button type="button" class="pf-cancel">取消</button>
      <button type="button" class="pf-apply"></button>
    </footer>`;
  document.body.append(dialog);
  const apply = dialog.querySelector('.pf-apply');
  const cards = [...dialog.querySelectorAll('[data-particle-preset]')];
  const note = dialog.querySelector('.pf-note');
  let selected = 'smoke', back = false;
  const choose = id => {
    selected = id;
    for (const card of cards) card.setAttribute('aria-pressed',String(card.dataset.particlePreset === id));
  };
  const open = (restore = false) => {
    if (busy || !actions.ready()) return actions.error('正在加载或导出，请稍后再试。');
    back = restore;
    dialog.querySelector('h2').textContent = back ? '返回上个场景？' : '新建纯粒子场景';
    dialog.querySelector('.pf-description').textContent = back
      ? '将结束当前纯粒子场景。未保存的修改会丢失。' : '无需模型。选择起点，再调发射形状、三维流场和光迹。';
    dialog.querySelector('.pf-examples').hidden = back;
    note.textContent = back ? '需要保留效果时，请先取消并另存工程。'
      : '将切换场景，不覆盖磁盘工程。仅临时保留上个场景，关闭软件后失效。';
    apply.textContent = back ? '返回上个场景' : '创建并播放';
    choose(current?.preset || 'smoke');
    dialog.showModal();
    (back ? dialog.querySelector('.pf-cancel') : cards.find(card => card.dataset.particlePreset === selected)).focus();
  };
  for (const card of cards) card.onclick = () => choose(card.dataset.particlePreset);
  dialog.querySelector('.pf-close').onclick = dialog.querySelector('.pf-cancel').onclick = () => dialog.close();
  dialog.oncancel = e => { if (busy) e.preventDefault(); };
  dialog.addEventListener('keydown', e => e.stopPropagation());
  apply.onclick = async () => {
    if (busy || !actions.ready()) return;
    busy = true;
    dialog.querySelectorAll('button').forEach(button => { button.disabled = true; });
    apply.textContent = '正在创建…';
    try {
      if (back) await actions.restore();
      else await actions.create(selected);
      dialog.close();
    } catch (error) {
      note.textContent = error.message;
      apply.textContent = '重试';
    } finally {
      busy = false;
      dialog.querySelectorAll('button').forEach(button => { button.disabled = false; });
      updateFields();
    }
  };
  launch.onclick = () => open();
  sourceActions.querySelector('[data-action="back"]').onclick = () => open(true);
  return {
    launch,outliner,open,
    refresh(source,nextGraph,canRestore) {
      if (source?.preset !== current?.preset) activeTab = source?.preset === 'smoke' ? 'smoke' : 'spawn';
      current = source;
      graph = nextGraph;
      if (activeTab==='smoke' && !node('particle-convection')) activeTab = 'spawn';
      editor.hidden = outliner.hidden = !source;
      subtitle.textContent = source ? '发射、流场和光迹与图谱同步' : originalSubtitle;
      visible.textContent = source ? '粒子显隐' : '模型显隐';
      visibilityGroup.textContent = source ? '时间轴显隐' : '模型转粒子';
      if (!source) {
        if (material.parentElement === page) materialAnchor.after(material);
        return;
      }
      editor.after(material);
      outliner.querySelector('strong').textContent = FREE_PARTICLE_PRESETS[source.preset].name;
      sourceActions.querySelector('[data-action="back"]').hidden = !canRestore;
      updateFields();
    },
    status(info) {
      if (!current) return;
      const grid = info?.fluidUnavailable ? '浮点混合不可用 · 流体已跳过' : info?.fluidGrid ? '流体 '+info.fluidGrid+'³' : '流体关闭';
      const start = read('particle-emitter','startTime');
      const status = info?.pendingTicks ? '重算中 · 还剩 '+info.pendingTicks+' 步'
        : info?.simulatedTime < start ? '黑场 · 点击播放，'+start+' 秒后开始发射'
        : (info?.particleCount ?? 0).toLocaleString('zh-CN')+' 粒子 · '+grid;
      if (stats.textContent !== status) stats.textContent = status;
    }
  };
}
