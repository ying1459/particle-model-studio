import { BUILTIN_OPERATOR_DEFINITIONS } from '../core/operator-graph.js';
import {
  GRAPH_MIN_ZOOM, GRAPH_MAX_ZOOM, fitGraphViewport, graphPointFromViewport,
  graphRectBounds, normalizeGraphViewport, zoomGraphViewportAt
} from '../core/operator-graph-viewport.js';
import { createOperatorGraphSearchBox } from './operator-graph-search-box.js';
import {
  OperatorGraphHistory,
  createTwinFlockGraph,
  addOperatorNode,
  connectOperatorPorts,
  disconnectOperatorEdge,
  duplicateOperatorNode,
  removeOperatorNode,
  updateOperatorNodeParams
} from '../core/operator-graph-edit.js';
import {
  operatorCategoryLabel,
  operatorNodeLabel,
  operatorParamLabel,
  operatorParamOptions,
  operatorPortLabel,
  operatorPortTypeLabel
} from './operator-graph-localization.js';

const GROUPS = { input: '来源', simulation: '动力', output: '渲染' };
const COMPACT_LABELS = {
  'core.feedback':'回路', 'asset.model-input':'模型', 'source.free-particles':'粒子源',
  'geometry.particle-sampler':'采样', 'simulation.dissolve':'消散', 'simulation.force-field':'力场',
  'simulation.return-force':'回归', 'simulation.emitter':'发射', 'simulation.attribute':'属性',
  'simulation.flock':'群集', 'simulation.fluid':'流体', 'simulation.convection':'对流',
  'simulation.vortex':'涡旋','simulation.sphere':'球面','simulation.birth-life':'寿命',
  'simulation.collision-plane':'碰撞','simulation.trail':'拖尾','simulation.feedback-particles':'反馈',
  'render.particles':'渲染','post.glow':'辉光','post.depth-of-field':'景深','output.viewport':'输出'
};
function groupKey(node) {
  const category = BUILTIN_OPERATOR_DEFINITIONS[node.type]?.category;
  return ['Source','Asset','Geometry'].includes(category) ? 'input' :
    ['Scene','Render','Post','Output'].includes(category) ? 'output' : 'simulation';
}

const NODE_WIDTH = 196;
const NODE_HEADER_HEIGHT = 50;
const PORT_ROW_HEIGHT = 24;
const CANVAS_PADDING = 70;
const PROTECTED_NODE_IDS = ['viewport-output'];
const FLOCK_STAGES = Object.freeze({
  'particle-emitter': '发射器 A', 'twin-right': '发射器 B', 'twin-mass': '质量分布',
  'twin-size': '粒径分布', 'twin-color': '双色映射', 'twin-flock': '邻域群集', 'particle-feedback': '粒子反馈'
});
const PARTICLE_STAGES = Object.freeze({
  'particle-source': '纯粒子源', 'particle-emitter': '粒子发射器', 'particle-birth-life': '生命周期',
  'particle-vortex': '涡旋力场', 'return-vortex': '右侧涡旋', 'particle-convection': '烟雾对流', 'particle-fluid': '三维流体',
  'particle-sphere': '球面约束', 'particle-trail': '粒子拖尾', 'particle-feedback': '粒子反馈',
  'particle-render': '粒子渲染'
});
function recipeStages(graph) {
  if (graph.metadata?.recipe === 'twin-flock') return FLOCK_STAGES;
  return graph.nodes.some(n => n.type === 'source.free-particles') ? PARTICLE_STAGES : null;
}
const RUNTIME_REASON_LABELS = Object.freeze({
  bypass: '节点旁路',
  disabled: '节点已禁用',
  'bypassed-or-disabled': '景深旁路或未启用',
  'missing-perspective-depth': '缺少透视深度数据',
  created: '首次创建',
  'reset-version': '手动重置',
  'geometry-changed': '几何体已变化',
  'profile-changed': '发射器或属性已修改',
  'layout-changed': '粒子状态布局已变化',
  'timeline-seek': '时间轴跳转',
  running: '运行中',
  'missing-renderer-or-geometry': '缺少渲染器或几何体',
  'webgl2-vertex-textures-required': '需要 WebGL 2 顶点纹理支持',
  'float-feedback-unavailable': '显卡不支持浮点反馈'
});

function element(tagName, className, text) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function graphModeLabel(graph) {
  return graph.metadata?.mode === 'creator' ? '创作模式同步图' : '自定义节点图';
}

function nodeHeight(node) {
  const definition = BUILTIN_OPERATOR_DEFINITIONS[node.type];
  return NODE_HEADER_HEIGHT + Math.max(
    definition?.inputs?.length || 0,
    definition?.outputs?.length || 0,
    1
  ) * PORT_ROW_HEIGHT + 16;
}

function portAnchor(graph, endpoint, direction) {
  const node = graph.nodes.find((item) => item.id === endpoint.node);
  const definition = BUILTIN_OPERATOR_DEFINITIONS[node?.type];
  const ports = direction === 'output' ? definition?.outputs || [] : definition?.inputs || [];
  const index = Math.max(0, ports.findIndex((item) => item.id === endpoint.port));
  return {
    x: CANVAS_PADDING + Number(node?.position?.x || 0) + (direction === 'output' ? NODE_WIDTH : 0),
    y: CANVAS_PADDING + Number(node?.position?.y || 0) + NODE_HEADER_HEIGHT + index * PORT_ROW_HEIGHT + PORT_ROW_HEIGHT * 0.5
  };
}

function edgePath(from, to) {
  const distance = Math.max(48, Math.abs(to.x - from.x) * 0.46);
  return `M ${from.x} ${from.y} C ${from.x + distance} ${from.y}, ${to.x - distance} ${to.y}, ${to.x} ${to.y}`;
}

function formatParamValue(value) {
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : Number(value.toFixed(4)).toString();
  if (typeof value === 'boolean') return value ? '开启' : '关闭';
  if (value === undefined || value === null || value === '') return '—';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function errorMessage(error) {
  return error?.message || String(error || '未知图谱错误');
}

function runtimeReasonLabel(reason, fallback = '未知原因') {
  return RUNTIME_REASON_LABELS[reason] || fallback;
}

function resourceFormatLabel(format) {
  return ({
    'points-f32': '32 位浮点粒子',
    rgba16f: '16 位浮点颜色',
    rgba32f: '32 位浮点颜色',
    depth24: '24 位深度',
    depth32f: '32 位浮点深度'
  })[format] || '图形资源';
}

function groupDefinitions() {
  const groups = new Map();
  Object.values(BUILTIN_OPERATOR_DEFINITIONS).forEach((definition) => {
    if (!groups.has(definition.category)) groups.set(definition.category, []);
    groups.get(definition.category).push(definition);
  });
  return groups;
}

export function createOperatorGraphWorkspace(actions) {
  const root = element('section', 'operator-graph-workspace');
  root.id = 'operatorGraphWorkspace';
  root.hidden = true;
  root.setAttribute('aria-label', '节点图工作区');

  const toolbar = element('header', 'operator-graph-toolbar');
  const titleBlock = element('div', 'operator-graph-title');
  titleBlock.append(
    element('strong', '', '实时节点图'),
    element('small', '', '滚轮缩放 · 中键 / 空格拖拽 · 端口连线')
  );
  const status = element('div', 'operator-graph-status', '准备图谱…');
  status.id = 'operatorGraphStatus';

  const nodeTypeSelect = element('select', 'operator-graph-node-select');
  nodeTypeSelect.id = 'operatorGraphNodeType';
  nodeTypeSelect.setAttribute('aria-label', '节点类型');
  for (const [category, definitions] of groupDefinitions()) {
    const group = document.createElement('optgroup');
    group.label = operatorCategoryLabel(category);
    definitions.forEach((definition) => {
      const option = document.createElement('option');
      option.value = definition.type;
      option.textContent = operatorNodeLabel(definition.type, definition.label);
      group.append(option);
    });
    nodeTypeSelect.append(group);
  }
  nodeTypeSelect.value = 'post.glow';

  const addButton = element('button', 'operator-graph-button primary', '添加节点');
  addButton.type = 'button';
  addButton.id = 'operatorGraphAddNode';
  const undoButton = element('button', 'operator-graph-button compact', '撤销');
  undoButton.type = 'button';
  undoButton.id = 'operatorGraphUndo';
  const redoButton = element('button', 'operator-graph-button compact', '重做');
  redoButton.type = 'button';
  redoButton.id = 'operatorGraphRedo';
  const syncButton = element('button', 'operator-graph-button', '从创作重建');
  syncButton.title = '用当前创作参数重建节点图 · Ctrl+Z 撤销';
  syncButton.type = 'button';
  syncButton.id = 'operatorGraphSync';
  const validateButton = element('button', 'operator-graph-button', '验证图谱');
  validateButton.type = 'button';
  validateButton.id = 'operatorGraphValidate';
  toolbar.append(
    titleBlock,
    status,
    nodeTypeSelect,
    addButton,
    undoButton,
    redoButton,
    syncButton,
    validateButton
  );

  const viewport = element('div', 'operator-graph-viewport');
  viewport.tabIndex = 0;
  viewport.setAttribute('aria-label', '图谱画布');
  const canvas = element('div', 'operator-graph-canvas');
  const edgeSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  edgeSvg.classList.add('operator-graph-edges');
  edgeSvg.setAttribute('aria-label', '节点连线');
  const nodeLayer = element('div', 'operator-graph-nodes');
  canvas.append(edgeSvg, nodeLayer);
  const navigation = element('nav', 'operator-graph-navigation');
  navigation.setAttribute('aria-label', '图谱视图控制');
  function navigationButton(text, label, action) {
    const button = element('button', 'operator-graph-button compact', text);
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.addEventListener('click', action);
    navigation.append(button);
    return button;
  }
  const zoomOutButton = navigationButton('−', '缩小图谱', () => zoomAtCenter(view.zoom / 1.2));
  const zoomResetButton = navigationButton('100%', '图谱原始大小（1）', () => zoomAtCenter(1));
  zoomResetButton.id = 'operatorGraphZoom';
  const zoomInButton = navigationButton('+', '放大图谱', () => zoomAtCenter(view.zoom * 1.2));
  navigationButton('适配全图', '适配全图（Home）', () => fitView());
  const focusButton = navigationButton('定位选中', '定位选中节点（F）', () => focusNode(selectedNodeId));
  viewport.append(canvas, navigation);
  const searchBox = createOperatorGraphSearchBox({
    getGraph: () => graph,
    onChoose: (match) => {
      if (match.kind === 'node') {
        selectNode(match.id);
        focusNode(match.id);
      } else addSelectedNode(match.type);
      viewport.focus({ preventScroll: true });
    },
    onClose: () => viewport.focus({ preventScroll: true })
  });

  const sections = element('nav', 'studio-graph-groups');
  sections.setAttribute('aria-label', '按阶段取景');
  const stageButtons = Object.entries(GROUPS).map(([key, name]) => {
    const item = element('button', 'operator-graph-button', name);
    item.type = 'button';
    item.dataset.graphGroup = key;
    item.title = '聚焦' + name + '节点';
    item.onclick = () => {
      fitView(graph.nodes.filter(node => groupKey(node) === key));
      viewport.focus({ preventScroll: true });
    };
    sections.append(item);
    return item;
  });
  searchBox.root.append(sections);
  const inspector = element('aside', 'operator-graph-inspector');
  const inspectorEmpty = element('div', 'operator-graph-empty');
  inspectorEmpty.innerHTML = '<strong>节点目录</strong><span>点击定位 · 双击节点放大 · Home 全图</span>';
  const indexList = element('div', 'studio-node-index');
  inspectorEmpty.append(indexList);
  const inspectorContent = element('div', 'operator-graph-inspector-content');
  inspectorContent.hidden = true;
  inspector.append(inspectorEmpty, inspectorContent);
  root.append(toolbar, searchBox.root, viewport, inspector);
  const flockButton = element('button', 'operator-graph-button primary', '双流群集');
  flockButton.id = 'operatorGraphFlock';
  flockButton.title = '在当前模型上启用双发射器、逐粒子属性和邻域群集，图谱内可撤销';
  const showScene = element('button', 'operator-graph-button compact', '查看画面');
  showScene.addEventListener('click', () => actions.showScene());
  const flockStage = element('select', 'operator-graph-node-select');
  flockStage.setAttribute('aria-label', '群集调节');
  flockStage.addEventListener('change', () => {
    if (!flockStage.value) return;
    selectNode(flockStage.value);
    focusNode(flockStage.value);
  });
  searchBox.root.prepend(flockButton, flockStage, showScene);
  flockButton.addEventListener('click', () => {
    if (!actions.canSimulate()) return setTransientMessage('请先切换到粒子或转换模式。', true);
    try {
      const next = createTwinFlockGraph(graph);
      if (commitGraph(next, { selectNodeId: 'twin-flock', selectEdgeId: '', message: '双流群集已启用' })) {
        focusNode('twin-flock');
        actions.showScene('已启用双流群集 · 回到图谱调节发射器、颜色和群集力，或用 Ctrl+Z 撤销。');
      }
    } catch (error) { setTransientMessage(errorMessage(error), true); }
  });

  let graph = null;
  let plan = null;
  let history = null;
  const revisions = new WeakMap();
  const versionKey = () => history.entries[history.index];
  function checkpoint() {
    const previous = versionKey();
    history.commit(graph);
    if (previous !== versionKey()) revisions.set(versionKey(), actions.onEdit?.());
  }
  let selectedNodeId = '';
  let selectedEdgeId = '';
  let highlightedNodeIds = new Set();
  let dragState = null;
  let panState = null;
  let connectionState = null;
  let transientMessage = '';
  let view = { x: 0, y: 0, zoom: 1 };
  let spacePressed = false;
  let suppressCanvasClick = false;

  function viewportPoint(event) {
    const rect = viewport.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function canvasPoint(event) {
    return graphPointFromViewport(viewportPoint(event), view);
  }

  function setView(next) {
    view = normalizeGraphViewport(next);
    canvas.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
    viewport.style.backgroundPosition = `${view.x}px ${view.y}px`;
    viewport.style.backgroundSize = `${20 * view.zoom}px ${20 * view.zoom}px, ${100 * view.zoom}px ${100 * view.zoom}px, ${100 * view.zoom}px ${100 * view.zoom}px`;
    viewport.classList.toggle('is-overview', view.zoom < .68);
    viewport.style.setProperty('--graph-label-size', Math.min(46,12 / view.zoom) + 'px');
    viewport.style.setProperty('--graph-dot-size', Math.min(22, 7.5 / view.zoom) + 'px');
    zoomResetButton.textContent = `${Math.round(view.zoom * 100)}%`;
    zoomOutButton.disabled = view.zoom <= GRAPH_MIN_ZOOM;
    zoomInButton.disabled = view.zoom >= GRAPH_MAX_ZOOM;
  }

  function zoomAtCenter(zoom) {
    if (dragState || connectionState || panState) return;
    setView(zoomGraphViewportAt(view, { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 }, zoom));
  }

  function fitView(nodes = graph?.nodes || []) {
    if (dragState || connectionState || panState || !viewport.clientWidth || !viewport.clientHeight) return;
    const bounds = graphRectBounds(nodes.map((node) => ({
      x: CANVAS_PADDING + Number(node.position.x), y: CANVAS_PADDING + Number(node.position.y),
      width: NODE_WIDTH, height: nodeHeight(node)
    })));
    setView(fitGraphViewport(bounds, { width: viewport.clientWidth, height: viewport.clientHeight }, { padding: 44 }));
  }

  function focusNode(nodeId) {
    const node = graph?.nodes.find((item) => item.id === nodeId);
    if (node) fitView([node]);
  }

  function resizeCanvas() {
    if (!graph) return;
    const width = Math.max(
      1500,
      ...graph.nodes.map((node) => CANVAS_PADDING * 2 + Number(node.position.x) + NODE_WIDTH)
    );
    const height = Math.max(
      620,
      ...graph.nodes.map((node) => CANVAS_PADDING * 2 + Number(node.position.y) + nodeHeight(node))
    );
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    edgeSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  }

  function updateHistoryButtons() {
    undoButton.disabled = !history?.canUndo();
    redoButton.disabled = !history?.canRedo();
    focusButton.disabled = !selectedNodeId;
  }

  function renderStatus(validation = actions.validateGraph(graph), message = transientMessage) {
    const stageCount = plan?.stages?.length || 0;
    const runtimeStats = actions.getRuntimeStats?.();
    const runtimeLabel = runtimeStats?.frame
      ? ` · 运行 ${Number(runtimeStats.totalMs || 0).toFixed(2)} 毫秒`
      : '';
    const poolStats = runtimeStats?.resources?.pools?.[0];
    const poolLabel = poolStats
      ? ` · 资源池 ${poolStats.reuses} 次复用 / ${poolStats.allocations} 次新分配 / 峰值 ${poolStats.peakActiveLeases}`
      : '';
    const lifetimeStats = runtimeStats?.resources?.lifetime;
    const lifetimeLabel = lifetimeStats
      ? ` · 存活资源峰值 ${lifetimeStats.peakActiveResources} / 已释放 ${lifetimeStats.releases}`
      : '';
    const warningLabel = validation.warnings?.length ? ` · ${validation.warnings.length} 警告` : '';
    status.textContent = message || `${graphModeLabel(graph)} · ${graph.nodes.length} 节点 · ${graph.edges.length} 连线 · ${stageCount} 阶段 · ${validation.valid ? '有效' : `${validation.errors.length} 错误`}${warningLabel}${runtimeLabel}${poolLabel}${lifetimeLabel}`;
    status.title = status.textContent;
    status.classList.toggle('invalid', !validation.valid || Boolean(message?.startsWith('失败')));
    updateHistoryButtons();
  }

  function setTransientMessage(message, invalid = false) {
    transientMessage = message;
    renderStatus(actions.validateGraph(graph), message);
    status.classList.toggle('invalid', invalid);
  }

  function renderEdges() {
    edgeSvg.replaceChildren();
    if (!graph) return;
    for (const edge of graph.edges.filter((item) => item.enabled !== false)) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', edgePath(portAnchor(graph, edge.from, 'output'), portAnchor(graph, edge.to, 'input')));
      path.classList.add('operator-graph-edge');
      path.dataset.edgeId = edge.id;
      if (edge.feedback) path.classList.add('feedback');
      if (edge.id === selectedEdgeId) path.classList.add('selected');
      if (highlightedNodeIds.has(edge.from.node) && highlightedNodeIds.has(edge.to.node)) path.classList.add('active');
      path.addEventListener('click', (event) => {
        event.stopPropagation();
        selectedEdgeId = edge.id;
        selectedNodeId = '';
        renderEdges();
        renderNodes();
        renderInspector();
      });
      path.addEventListener('dblclick', (event) => {
        event.stopPropagation();
        deleteSelection();
      });
      edgeSvg.append(path);
    }
    if (connectionState) {
      const preview = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      const from = portAnchor(graph, connectionState.from, 'output');
      preview.setAttribute('d', edgePath(from, connectionState.point || from));
      preview.classList.add('operator-graph-edge', 'connecting');
      edgeSvg.append(preview);
    }
  }

  function updateNodeSelectionClasses() {
    nodeLayer.querySelectorAll('.operator-node').forEach((card) => {
      card.classList.toggle('selected', card.dataset.nodeId === selectedNodeId);
    });
  }

  function selectNode(nodeId, options = {}) {
    selectedNodeId = nodeId;
    selectedEdgeId = '';
    if (options.preserveNodeElements) updateNodeSelectionClasses();
    else renderNodes();
    renderEdges();
    renderInspector();
    updateHistoryButtons();
  }

  function selectEdge(edgeId) {
    selectedEdgeId = edgeId;
    selectedNodeId = '';
    renderNodes();
    renderEdges();
    renderInspector();
  }

  function commitGraph(nextGraph, options = {}) {
    try {
      const customGraph = structuredClone(nextGraph);
      customGraph.metadata = { ...customGraph.metadata, mode: 'graph', synchronized: false };
      const result = actions.setGraph(customGraph, { dirtyNodeIds: options.dirtyNodeIds });
      graph = result.graph;
      plan = result.plan;
      if (options.history !== false && history) checkpoint();
      if (options.selectNodeId !== undefined) selectedNodeId = options.selectNodeId;
      if (options.selectEdgeId !== undefined) selectedEdgeId = options.selectEdgeId;
      highlightedNodeIds = new Set(result.plan.executionNodeIds);
      transientMessage = options.message || '';
      resizeCanvas();
      renderNodes();
      renderEdges();
      renderInspector();
      renderStatus(result.validation, transientMessage);
      return true;
    } catch (error) {
      setTransientMessage(`失败：${errorMessage(error)}`, true);
      return false;
    }
  }

  function beginDrag(event, node) {
    if (event.button !== 0 || event.target.closest('.operator-port-dot')) return;
    const card = event.currentTarget.closest('.operator-node') || event.currentTarget;
    event.preventDefault();
    event.stopPropagation();
    viewport.focus({ preventScroll: true });
    suppressCanvasClick = false;
    dragState = {
      node,
      card,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: Number(node.position.x) || 0,
      originY: Number(node.position.y) || 0,
      moved: false
    };
    card.classList.add('dragging');
    selectNode(node.id, { preserveNodeElements: true });
    window.addEventListener('pointermove', moveDrag);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
  }

  function moveDrag(event) {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    const deltaX = (event.clientX - dragState.startX) / view.zoom;
    const deltaY = (event.clientY - dragState.startY) / view.zoom;
    dragState.moved ||= Math.hypot(event.clientX - dragState.startX, event.clientY - dragState.startY) > 2;
    if (!dragState.moved) return;
    dragState.node.position.x = Math.round(dragState.originX + deltaX);
    dragState.node.position.y = Math.round(dragState.originY + deltaY);
    dragState.card.style.left = `${CANVAS_PADDING + dragState.node.position.x}px`;
    dragState.card.style.top = `${CANVAS_PADDING + dragState.node.position.y}px`;
    resizeCanvas();
    renderEdges();
  }

  function endDrag(event) {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    if (event.type === 'pointercancel') { cancelDrag(); return; }
    const moved = dragState.moved;
    dragState.card.classList.remove('dragging');
    dragState = null;
    window.removeEventListener('pointermove', moveDrag);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', endDrag);
    if (moved) commitGraph(graph, { message: '节点位置已更新' });
  }

  function cancelDrag() {
    if (!dragState) return;
    dragState.node.position = { x: dragState.originX, y: dragState.originY };
    dragState = null;
    window.removeEventListener('pointermove', moveDrag);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', endDrag);
    resizeCanvas();
    renderNodes();
    renderEdges();
  }

  function beginPan(event) {
    if (event.target.closest('.operator-graph-navigation')) return;
    if (event.button !== 1 && !(event.button === 0 && spacePressed)) return;
    event.preventDefault();
    event.stopPropagation();
    viewport.focus({ preventScroll: true });
    suppressCanvasClick = false;
    panState = {
      button: event.button,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: view.x,
      y: view.y
    };
    viewport.classList.add('panning');
    window.addEventListener('pointermove', movePan);
    window.addEventListener('pointerup', endPan);
    window.addEventListener('pointercancel', endPan);
  }

  function movePan(event) {
    if (!panState || event.pointerId !== panState.pointerId) return;
    event.preventDefault();
    const dx = event.clientX - panState.startX;
    const dy = event.clientY - panState.startY;
    suppressCanvasClick ||= panState.button === 0 && Math.hypot(dx, dy) > 2;
    setView({ ...view, x: panState.x + dx, y: panState.y + dy });
  }

  function endPan(event) {
    if (!panState || event.pointerId !== panState.pointerId) return;
    cancelPan();
    // Only swallow the click generated by this pointerup, not a later toolbar
    // action or programmatic node selection.
    setTimeout(() => { suppressCanvasClick = false; }, 0);
  }

  function cancelPan() {
    panState = null;
    viewport.classList.remove('panning');
    window.removeEventListener('pointermove', movePan);
    window.removeEventListener('pointerup', endPan);
    window.removeEventListener('pointercancel', endPan);
  }

  function cancelConnection(message = '') {
    connectionState = null;
    window.removeEventListener('pointermove', moveConnection);
    window.removeEventListener('pointerup', finishConnection);
    window.removeEventListener('pointercancel', cancelConnectionPointer);
    renderEdges();
    if (message) setTransientMessage(message);
  }

  function beginConnection(event, node, operatorPort) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    selectNode(node.id);
    connectionState = {
      pointerId: event.pointerId,
      from: { node: node.id, port: operatorPort.id },
      point: canvasPoint(event),
      startX: event.clientX,
      startY: event.clientY,
      moved: false
    };
    window.addEventListener('pointermove', moveConnection);
    window.addEventListener('pointerup', finishConnection);
    window.addEventListener('pointercancel', cancelConnectionPointer);
    setTransientMessage(
      `连接 ${operatorNodeLabel(node.type, node.label || node.id)}：${operatorPortLabel(operatorPort.id)} → 请选择输入端口`
    );
    renderEdges();
  }

  function moveConnection(event) {
    if (!connectionState || event.pointerId !== connectionState.pointerId) return;
    connectionState.point = canvasPoint(event);
    connectionState.moved ||= Math.hypot(
      event.clientX - connectionState.startX,
      event.clientY - connectionState.startY
    ) > 3;
    renderEdges();
  }

  function completeConnection(targetNodeId, targetPortId) {
    if (!connectionState) return;
    const from = { ...connectionState.from };
    cancelConnection();
    try {
      const result = connectOperatorPorts(graph, {
        from,
        to: { node: targetNodeId, port: targetPortId }
      });
      commitGraph(result.graph, {
        dirtyNodeIds: [targetNodeId],
        selectEdgeId: result.edgeId,
        selectNodeId: '',
        message: result.replacedEdgeIds.length
          ? `已改线，并替换 ${result.replacedEdgeIds.length} 条输入连接`
          : '连接已创建'
      });
    } catch (error) {
      setTransientMessage(`失败：${errorMessage(error)}`, true);
    }
  }

  function finishConnection(event) {
    if (!connectionState || event.pointerId !== connectionState.pointerId) return;
    window.removeEventListener('pointermove', moveConnection);
    window.removeEventListener('pointerup', finishConnection);
    window.removeEventListener('pointercancel', cancelConnectionPointer);
    const inputDot = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('.operator-port-dot.input');
    if (inputDot) {
      completeConnection(inputDot.dataset.nodeId, inputDot.dataset.portId);
      return;
    }
    if (connectionState.moved) {
      cancelConnection('连接已取消');
      return;
    }
    connectionState.point = portAnchor(graph, connectionState.from, 'output');
    renderEdges();
  }

  function cancelConnectionPointer(event) {
    if (event.pointerId === connectionState?.pointerId) cancelConnection('连接已取消');
  }

  function createPortRow(node, operatorPort, direction) {
    const row = element('div', `operator-port-row ${direction}`);
    const dot = element('button', `operator-port-dot ${direction} type-${operatorPort.type}`);
    dot.type = 'button';
    dot.dataset.nodeId = node.id;
    dot.dataset.portId = operatorPort.id;
    dot.dataset.portType = operatorPort.type;
    const portLabel = operatorPortLabel(operatorPort.id);
    const portTypeLabel = operatorPortTypeLabel(operatorPort.type);
    dot.setAttribute('aria-label', `${direction === 'output' ? '输出' : '输入'}：${portLabel}（${portTypeLabel}）`);
    const label = element('span', 'operator-port-label', portLabel);
    const type = element('span', 'operator-port-type', portTypeLabel);
    if (direction === 'input') {
      dot.addEventListener('pointerup', (event) => {
        if (!connectionState) return;
        event.preventDefault();
        event.stopPropagation();
        completeConnection(node.id, operatorPort.id);
      });
      dot.addEventListener('click', (event) => {
        if (!connectionState) return;
        event.preventDefault();
        event.stopPropagation();
        completeConnection(node.id, operatorPort.id);
      });
      row.append(dot, label, type);
    } else {
      dot.addEventListener('pointerdown', (event) => beginConnection(event, node, operatorPort));
      row.append(type, label, dot);
    }
    return row;
  }

  function renderNodes() {
    nodeLayer.replaceChildren();
    indexList.replaceChildren();
    if (!graph) return;
    for (const item of stageButtons) {
      const key = item.dataset.graphGroup;
      const count = graph.nodes.filter(node => groupKey(node) === key).length;
      item.disabled = count === 0;
      item.textContent = GROUPS[key] + ' ' + count;
    }
    for (const node of graph.nodes) {
      const definition = BUILTIN_OPERATOR_DEFINITIONS[node.type];
      const card = element('article', 'operator-node');
      card.dataset.nodeId = node.id;
      card.dataset.nodeType = node.type;
      card.classList.toggle('selected', node.id === selectedNodeId);
      card.classList.toggle('executing', highlightedNodeIds.has(node.id));
      card.classList.toggle('disabled', node.enabled === false);
      card.classList.toggle('bypassed', node.bypass);
      card.style.left = `${CANVAS_PADDING + Number(node.position.x || 0)}px`;
      card.style.top = `${CANVAS_PADDING + Number(node.position.y || 0)}px`;
      card.style.height = `${nodeHeight(node)}px`;

      const header = element('header', 'operator-node-header');
      const category = element('span', 'operator-node-category', operatorCategoryLabel(definition?.category));
      const stage = recipeStages(graph)?.[node.id];
      const label = element('strong', '', stage || operatorNodeLabel(node.type, node.label || definition?.label));
      const code = groupKey(node);
      card.dataset.graphGroup = code;
      const short = element('b', 'studio-node-short', COMPACT_LABELS[node.type] || label.textContent.slice(0, 3));
      header.title = label.textContent + ' · 双击放大';
      header.append(category, label, short);
      const jump = element('button', '', label.textContent);
      jump.dataset.graphGroup = code;
      jump.type = 'button';
      jump.title = node.label || node.id;
      jump.append(element('small', '', GROUPS[code]));
      jump.onclick = () => { selectNode(node.id); focusNode(node.id); viewport.focus({preventScroll:true}); };
      indexList.append(jump);
      card.addEventListener('dblclick', event => {
        if (!event.target.closest('.operator-port-dot')) { selectNode(node.id); focusNode(node.id); }
      });

      const ports = element('div', 'operator-node-ports');
      const inputs = element('div', 'operator-node-inputs');
      const outputs = element('div', 'operator-node-outputs');
      (definition?.inputs || []).forEach((item) => inputs.append(createPortRow(node, item, 'input')));
      (definition?.outputs || []).forEach((item) => outputs.append(createPortRow(node, item, 'output')));
      ports.append(inputs, outputs);
      card.append(header, ports);
      card.addEventListener('pointerdown', (event) => beginDrag(event, node));
      card.addEventListener('click', (event) => {
        if (suppressCanvasClick && event.detail > 0) return;
        if (!event.target.closest('.operator-port-dot')) selectNode(node.id);
      });
      nodeLayer.append(card);
    }
  }

  function createParamEditor(node, key, value) {
    const row = element('label', 'operator-param-editor');
    const localizedLabel = node.type === 'simulation.attribute' && key === 'name' ? '属性名' : operatorParamLabel(key);
    const label = element('span', '', localizedLabel);
    label.title = `内部参数：${key}`;
    row.append(label);
    let input;
    const choices = operatorParamOptions(node.type, key);
    if (choices) {
      input = document.createElement('select');
      const normalizedValue = String(value ?? '');
      if (!choices.some((choice) => choice.value === normalizedValue)) {
        const currentOption = document.createElement('option');
        currentOption.value = normalizedValue;
        currentOption.textContent = `当前值：${normalizedValue || '空'}`;
        input.append(currentOption);
      }
      choices.forEach((choice) => {
        const option = document.createElement('option');
        option.value = choice.value;
        option.textContent = choice.label;
        input.append(option);
      });
      input.value = normalizedValue;
    } else if (node.type === 'simulation.attribute' && ['colorLow', 'colorHigh'].includes(key)) {
      input = document.createElement('input');
      input.type = 'color';
      input.value = value;
    } else if (typeof value === 'boolean') {
      input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = value;
    } else if (typeof value === 'number') {
      input = document.createElement('input');
      input.type = 'number';
      input.step = 'any';
      input.value = String(value);
    } else if (value && typeof value === 'object') {
      input = document.createElement('textarea');
      input.rows = 2;
      input.value = JSON.stringify(value);
    } else {
      input = document.createElement('input');
      input.type = 'text';
      input.value = value ?? '';
    }
    input.dataset.paramKey = key;
    input.addEventListener('change', () => {
      let nextValue;
      try {
        if (choices) nextValue = key === 'gridSize' ? Number(input.value) : input.value;
        else if (typeof value === 'boolean') nextValue = input.checked;
        else if (typeof value === 'number') {
          nextValue = Number(input.value);
          if (!Number.isFinite(nextValue)) throw new Error('请输入有效数字');
        } else if (value && typeof value === 'object') nextValue = JSON.parse(input.value);
        else nextValue = input.value;
      } catch (error) {
        setTransientMessage(`失败：参数“${localizedLabel}”${errorMessage(error)}`, true);
        return;
      }
      commitGraph(updateOperatorNodeParams(graph, node.id, { [key]: nextValue }), {
        dirtyNodeIds: [node.id],
        selectNodeId: node.id,
        message: `“${localizedLabel}”已更新`
      });
    });
    row.append(input);
    return row;
  }

  function renderInspector() {
    flockButton.hidden = graph.metadata?.mode !== 'creator';
    const stages = recipeStages(graph);
    flockStage.hidden = !stages;
    showScene.hidden = graph.metadata?.mode === 'creator';
    if (!flockStage.hidden) {
      const title = stages === FLOCK_STAGES ? '群集调节' : '粒子调节';
      flockStage.setAttribute('aria-label', title);
      flockStage.replaceChildren(new Option(title+'…', ''));
      for (const [id, label] of Object.entries(stages)) {
        if (graph.nodes.some(n => n.id === id)) flockStage.add(new Option(label, id));
      }
      flockStage.value = stages[selectedNodeId] ? selectedNodeId : '';
    }
    focusButton.disabled = !selectedNodeId;
    const node = graph?.nodes.find((item) => item.id === selectedNodeId);
    const edge = graph?.edges.find((item) => item.id === selectedEdgeId);
    inspectorEmpty.hidden = Boolean(node || edge);
    inspectorContent.hidden = !(node || edge);
    if (!node && !edge) {
      inspectorContent.replaceChildren();
      return;
    }
    if (edge) {
      const fromNode = graph.nodes.find((item) => item.id === edge.from.node);
      const toNode = graph.nodes.find((item) => item.id === edge.to.node);
      const fromLabel = operatorNodeLabel(fromNode?.type, fromNode?.label || '起点节点');
      const toLabel = operatorNodeLabel(toNode?.type, toNode?.label || '终点节点');
      const head = element('div', 'operator-inspector-head');
      head.append(
        element('small', '', edge.feedback ? '反馈连线' : '普通连线'),
        element('strong', '', `${fromLabel} → ${toLabel}`),
        element('code', '', `${operatorPortLabel(edge.from.port)} → ${operatorPortLabel(edge.to.port)}`)
      );
      const deleteButton = element('button', 'operator-graph-button danger', '断开连线');
      deleteButton.type = 'button';
      deleteButton.id = 'operatorGraphDisconnectEdge';
      deleteButton.addEventListener('click', deleteSelection);
      inspectorContent.replaceChildren(head, deleteButton);
      return;
    }

    const definition = BUILTIN_OPERATOR_DEFINITIONS[node.type];
    const runtimeStats = actions.getRuntimeStats?.();
    const nodeTiming = runtimeStats?.timings?.find((item) => item.nodeId === node.id);
    const gpuPass = runtimeStats?.resources?.passes?.find((item) => item.nodeId === node.id);
    const gpuResources = (runtimeStats?.resources?.resources || []).filter((item) => item.producerNodeId === node.id);
    const formatResource = (item) => item.kind === 'points' || item.kind === 'geometry'
      ? `${Number(item.count || 0).toLocaleString()} 个点 · ${(Number(item.byteLength || 0) / 1048576).toFixed(2)} MB · ${resourceFormatLabel(item.format)}`
      : `${item.width}×${item.height} · ${resourceFormatLabel(item.format)}`;
    const runtimeScopeLabel = runtimeStats?.scope === 'viewport' ? '视口' : runtimeStats?.scope || '当前视图';
    const head = element('div', 'operator-inspector-head');
    head.append(
      element('small', '', operatorCategoryLabel(definition?.category)),
      element('strong', '', operatorNodeLabel(node.type, node.label || definition?.label)),
      element(
        'span',
        'operator-node-runtime',
        nodeTiming
          ? `最近执行 ${nodeTiming.durationMs.toFixed(3)} 毫秒 · ${runtimeScopeLabel}`
          : runtimeStats?.cacheHitNodeIds?.includes(node.id)
            ? '最近一帧命中缓存'
            : '等待运行时采样'
      ),
      element(
        'span',
        'operator-node-runtime operator-node-resource',
        gpuPass
          ? gpuPass.skipped
            ? `GPU 处理已跳过 · ${runtimeReasonLabel(gpuPass.reason, '节点旁路')}`
            : gpuResources.length
              ? `资源：${gpuResources.map(formatResource).join(' + ')}`
              : '资源输出处理'
          : '尚未采样资源处理'
      )
    );

    const runButton = element('button', 'operator-graph-button primary', '预演下游执行');
    const notes = {
      'source.free-particles': '只生成粒子的初始位置和速度。无需模型，在「布局 → 粒子 → 发射」设置形状、方向和种子。',
      'simulation.fluid': '把粒子速度注入三维网格，计算平流、旋涡和压力，再带动粒子。精度越高，显存和计算开销越大。',
      'simulation.convection': '控制热烟上升、横向飘移和翻卷。在发射器之后接入，并在粒子渲染中选择「柔雾累积」。',
      'simulation.vortex': '正负旋转力控制方向，轴向力推动粒子沿转轴流动。最多支持 4 个涡旋。',
      'simulation.sphere': '解析球面碰撞，不需要球形模型。可把粒子限制在球内，或从球内推到球外。',
      'simulation.trail': '连续光丝连接同一粒子的历史位置，重生时断开。采样段数受质量档位限制。'
    };
    if (notes[node.type]) head.append(element('span','operator-node-runtime',notes[node.type]));
    if (node.type === 'simulation.attribute' || node.type === 'simulation.flock') {
      const guide = node.type === 'simulation.flock'
        ? '邻近粒子相互排斥、聚集并对齐速度。作用半径使用模型局部单位。'
        : '将输入范围映射到输出范围。选择「仅存储属性」后，下游可按名称读取。';
      head.append(element('span', 'operator-node-runtime', guide + ' 接到已启用的粒子反馈之前。'));
    }
    if (node.type === 'simulation.feedback-particles') {
      const feedbackResource = gpuResources.find((item) => item.metadata?.stage === 'particle-feedback');
      const info = feedbackResource?.metadata;
      if (info) {
        const grid = info.neighborUnavailable ? '显卡缺少浮点混合，群集未运行' :
          info.neighborGrid ? '邻域网格 64³' : '群集未启用';
        head.append(element('span', 'operator-node-runtime', `${info.emitterCount} 个发射器 · ${grid}`));
        if (info.fluidUnavailable) head.append(element('span', 'operator-node-runtime', '显卡缺少浮点混合，三维流体已跳过'));
        if (info.fluidGrid) head.append(element('span', 'operator-node-runtime',
          `流体网格 ${info.fluidGrid}³ · 压力迭代 ${info.pressureIterations} · ${info.vortexCount} 个涡旋`));
        if (info.trailEnabled && info.trailStyle === 'ribbon') head.append(element('span', 'operator-node-runtime',
          `${info.trailStrands} 根光丝 · ${info.trailHistorySamples} 段历史`));
        if (info.particleAttributes?.length) head.append(element('span', 'operator-node-runtime', '属性：' + info.particleAttributes.join(' / ')));
        if (info.missingAttributes?.length) head.append(element('span', 'operator-node-runtime', '未找到上游属性：' + info.missingAttributes.join(' / ')));
      }
      head.append(element(
        'span',
        'operator-node-runtime operator-node-resource',
        feedbackResource
          ? `状态 ${feedbackResource.metadata.stateTextureWidth}×${feedbackResource.metadata.stateTextureHeight} · ` +
            `累计 ${feedbackResource.metadata.computeSteps || 0} 个计算步 · ` +
            `${feedbackResource.metadata.reset ? `已重置：${runtimeReasonLabel(feedbackResource.metadata.resetReason)}` : '运行中'}`
          : gpuPass?.skipped
            ? `状态未推进 · ${runtimeReasonLabel(gpuPass.reason, '节点旁路')}`
            : '等待 GPU 粒子反馈状态'
      ));
    }
    runButton.type = 'button';
    runButton.id = 'operatorGraphPreviewExecution';
    runButton.addEventListener('click', () => {
      const dirtyPlan = actions.getPlan({ dirtyNodeIds: [node.id] });
      highlightedNodeIds = new Set(dirtyPlan.executionNodeIds);
      renderNodes();
      renderEdges();
      setTransientMessage(`从“${operatorNodeLabel(node.type, node.label || node.id)}”开始：本帧执行 ${dirtyPlan.executionNodeIds.length} 个节点 / ${dirtyPlan.executionStages.length} 个阶段`);
    });

    const bypassable = node.type === 'simulation.force-field' ||
      node.type === 'simulation.attribute' ||
      node.type === 'simulation.flock' ||
      node.type === 'simulation.fluid' ||
      node.type === 'simulation.convection' ||
      node.type === 'simulation.vortex' ||
      node.type === 'simulation.sphere' ||
      node.type === 'simulation.return-force' ||
      node.type === 'simulation.emitter' ||
      node.type === 'simulation.birth-life' ||
      node.type === 'simulation.attractor' ||
      node.type === 'simulation.collision-plane' ||
      node.type === 'simulation.trail' ||
      node.type === 'simulation.feedback-particles' ||
      node.type === 'post.glow' ||
      node.type === 'post.depth-of-field';
    const bypassButton = element(
      'button',
      `operator-graph-button operator-bypass-button${node.bypass ? ' active' : ''}`,
      node.bypass ? '取消旁路' : '旁路节点'
    );
    bypassButton.type = 'button';
    bypassButton.id = 'operatorGraphToggleBypass';
    bypassButton.hidden = !bypassable;
    bypassButton.addEventListener('click', () => {
      const next = structuredClone(graph);
      next.nodes.find((item) => item.id === node.id).bypass = !node.bypass;
      commitGraph(next, {
        dirtyNodeIds: [node.id],
        selectNodeId: node.id,
        message: node.bypass ? '已取消旁路' : '节点已旁路'
      });
    });

    const resetFeedbackButton = element('button', 'operator-graph-button', '重置状态');
    resetFeedbackButton.type = 'button';
    resetFeedbackButton.id = 'operatorGraphResetFeedback';
    resetFeedbackButton.hidden = node.type !== 'simulation.feedback-particles';
    resetFeedbackButton.addEventListener('click', () => {
      const resetVersion = Math.max(0, Math.floor(Number(node.params?.resetVersion) || 0)) + 1;
      commitGraph(updateOperatorNodeParams(graph, node.id, { resetVersion }), {
        dirtyNodeIds: [node.id],
        selectNodeId: node.id,
        message: `粒子反馈已重置 · 第 ${resetVersion} 次`
      });
    });

    const duplicateButton = element('button', 'operator-graph-button', '复制');
    duplicateButton.type = 'button';
    duplicateButton.id = 'operatorGraphDuplicateNode';
    duplicateButton.addEventListener('click', () => {
      try {
        const result = duplicateOperatorNode(graph, node.id);
        commitGraph(result.graph, { selectNodeId: result.nodeId, message: '节点已复制' });
      } catch (error) {
        setTransientMessage(`失败：${errorMessage(error)}`, true);
      }
    });
    const deleteButton = element('button', 'operator-graph-button danger', '删除');
    deleteButton.type = 'button';
    deleteButton.id = 'operatorGraphDeleteNode';
    deleteButton.disabled = PROTECTED_NODE_IDS.includes(node.id);
    deleteButton.title = deleteButton.disabled ? '视口输出是当前工作区的受保护输出节点' : '删除节点及其连线';
    deleteButton.addEventListener('click', deleteSelection);
    const actionsRow = element('div', 'operator-inspector-actions expanded');
    actionsRow.append(runButton, bypassButton, resetFeedbackButton, duplicateButton, deleteButton);

    const paramsTitle = element('div', 'operator-inspector-section-title',
      stages === PARTICLE_STAGES ? '节点参数（与纯粒子面板联动）' : '节点参数（独立于创作面板）');
    const params = element('div', 'operator-param-editors');
    const defaults = node.type === 'simulation.feedback-particles' ? { emitterPolicy: 'last', timeSource: 'flow' }
      : ['simulation.emitter', 'simulation.attribute', 'simulation.flock', 'simulation.fluid', 'simulation.vortex',
        'simulation.sphere', 'simulation.convection', 'simulation.trail', 'render.particles'].includes(node.type) ? definition.defaultParams : {};
    const entries = Object.entries({ ...defaults, ...node.params }).filter(([key]) => {
      if (node.type === 'render.particles' && key === 'energyGain') return ['energy','vapor'].includes(node.params.blendMode);
      if (node.type === 'simulation.trail' && key === 'strands') return node.params.style === 'ribbon';
      if (node.type !== 'simulation.attribute') return true;
      if (key === 'sourceName') return node.params.source === 'attribute';
      if (key === 'colorLow' || key === 'colorHigh') return node.params.target === 'color';
      return true;
    });
    if (!entries.length) params.append(element('div', 'operator-param-empty', '该节点没有公开参数'));
    else entries.forEach(([key, value]) => params.append(createParamEditor(node, key, value)));

    const portsTitle = element('div', 'operator-inspector-section-title', '端口');
    const portsSummary = element('p', 'operator-port-summary');
    portsSummary.textContent = `输入 ${definition?.inputs?.length || 0} · 输出 ${definition?.outputs?.length || 0} · ${node.enabled === false ? '已禁用' : node.bypass ? '旁路' : '启用'}`;
    inspectorContent.replaceChildren(head, actionsRow, paramsTitle, params, portsTitle, portsSummary);
  }

  function addSelectedNode(type = nodeTypeSelect.value) {
    if (type === 'source.free-particles') {
      return setTransientMessage('使用右上角「＋ 纯粒子」新建无模型场景。每个场景只有一个纯粒子源。', true);
    }
    try {
      const existing = graph.nodes.find((node) => node.type === type);
      const center = graphPointFromViewport({ x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 }, view);
      const position = {
        x: Math.round(center.x - CANVAS_PADDING - NODE_WIDTH * 0.5),
        y: Math.round(center.y - CANVAS_PADDING - 60)
      };
      const result = addOperatorNode(graph, type, {
        position,
        params: existing?.params
      });
      const committed = commitGraph(result.graph, {
        selectNodeId: result.nodeId,
        message: `“${operatorNodeLabel(type, BUILTIN_OPERATOR_DEFINITIONS[type].label)}”已添加`
      });
      if (committed) focusNode(result.nodeId);
    } catch (error) {
      setTransientMessage(`失败：${errorMessage(error)}`, true);
    }
  }

  function deleteSelection() {
    try {
      if (selectedEdgeId) {
        const next = disconnectOperatorEdge(graph, selectedEdgeId);
        commitGraph(next, { selectEdgeId: '', message: '连线已断开' });
        return;
      }
      if (!selectedNodeId) return;
      const next = removeOperatorNode(graph, selectedNodeId, { protectedNodeIds: PROTECTED_NODE_IDS });
      commitGraph(next, { selectNodeId: '', message: '节点及关联连线已删除' });
    } catch (error) {
      setTransientMessage(`失败：${errorMessage(error)}`, true);
    }
  }

  function applyHistory(direction) {
    if (!history) return;
    const canMove = direction === 'undo' ? history.canUndo() : history.canRedo();
    if (!canMove) return;
    const next = direction === 'undo' ? history.undo() : history.redo();
    const result = actions.setGraph(next);
    actions.onEdit?.(revisions.get(versionKey()));
    graph = result.graph;
    plan = result.plan;
    selectedNodeId = graph.nodes.some((node) => node.id === selectedNodeId) ? selectedNodeId : '';
    selectedEdgeId = graph.edges.some((edge) => edge.id === selectedEdgeId) ? selectedEdgeId : '';
    highlightedNodeIds = new Set(result.plan.executionNodeIds);
    transientMessage = direction === 'undo' ? '图谱已撤销' : '图谱已重做';
    resizeCanvas();
    renderNodes();
    renderEdges();
    renderInspector();
    renderStatus(result.validation, transientMessage);
  }

  function refresh(options = {}) {
    graph = actions.getGraph();
    plan = actions.getPlan();
    highlightedNodeIds = new Set();
    selectedNodeId = graph.nodes.some((node) => node.id === selectedNodeId) ? selectedNodeId : '';
    selectedEdgeId = graph.edges.some((edge) => edge.id === selectedEdgeId) ? selectedEdgeId : '';
    // Switching tabs preserves history; an externally replaced graph starts a new session.
    const changed = !history || JSON.stringify(history.current()) !== JSON.stringify(graph);
    if (changed || options.resetHistory === true) {
      history = new OperatorGraphHistory(graph);
      revisions.set(versionKey(), actions.getRevision?.());
    }
    transientMessage = '';
    resizeCanvas();
    renderNodes();
    renderEdges();
    renderInspector();
    renderStatus();
    if (changed || options.center === true) fitView();
  }

  addButton.addEventListener('click', () => addSelectedNode());
  undoButton.addEventListener('click', () => applyHistory('undo'));
  redoButton.addEventListener('click', () => applyHistory('redo'));
  syncButton.addEventListener('click', () => {
    const result = actions.resetGraph();
    graph = result.graph;
    plan = result.plan;
    checkpoint();
    selectedNodeId = '';
    selectedEdgeId = '';
    refresh({ center: true });
    setTransientMessage('已从创作面板重建 · Ctrl+Z 可撤销');
  });
  validateButton.addEventListener('click', () => {
    const validation = actions.validateGraph(graph);
    if (validation.valid) {
      setTransientMessage(`验证通过 · ${validation.stats.nodes} 节点 · ${validation.stats.enabledEdges} 有效连线 · ${validation.warnings.length} 警告`);
    } else {
      setTransientMessage(`失败：${validation.errors[0]?.message || '图谱无效'}`, true);
    }
  });
  viewport.addEventListener('pointerdown', beginPan, true);
  viewport.addEventListener('wheel', (event) => {
    event.preventDefault();
    if (dragState || connectionState || panState) return;
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1);
    setView(zoomGraphViewportAt(view, viewportPoint(event), view.zoom * Math.exp(-Math.max(-500, Math.min(500, delta)) * 0.002)));
  }, { passive: false });
  viewport.addEventListener('auxclick', (event) => {
    if (event.button === 1) event.preventDefault();
  });
  canvas.addEventListener('click', (event) => {
    if (suppressCanvasClick) { suppressCanvasClick = false; return; }
    if (event.target === canvas || event.target === edgeSvg || event.target === nodeLayer) {
      selectedNodeId = '';
      selectedEdgeId = '';
      renderNodes();
      renderEdges();
      renderInspector();
      updateHistoryButtons();
    }
  });
  viewport.addEventListener('pointerdown', (event) => {
    if (!panState) suppressCanvasClick = false;
    if (!event.target.closest('button')) viewport.focus({ preventScroll: true });
  });
  window.addEventListener('keydown', (event) => {
    if (root.hidden || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        event.target.closest?.('dialog,[role=menu]') || document.querySelector('dialog[open]')) return;
    const editing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || event.target?.isContentEditable;
    if (editing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelDrag();
      cancelPan();
      cancelConnection('连接已取消');
      return;
    }
    if (dragState || panState || connectionState) return;
    if (event.key === '/' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f')) {
      event.preventDefault();
      searchBox.open();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      applyHistory(event.shiftKey ? 'redo' : 'undo');
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      applyHistory('redo');
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'Space' && !event.target.closest?.('button')) {
      event.preventDefault();
      spacePressed = true;
      viewport.classList.add('pan-ready');
    } else if (event.key === 'Home') {
      event.preventDefault();
      fitView();
    } else if (event.key.toLowerCase() === 'f') {
      event.preventDefault();
      focusNode(selectedNodeId);
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      zoomAtCenter(view.zoom * 1.2);
    } else if (event.key === '-') {
      event.preventDefault();
      zoomAtCenter(view.zoom / 1.2);
    } else if (event.key === '1') {
      event.preventDefault();
      zoomAtCenter(1);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      deleteSelection();
    }
  });
  function releaseSpace() {
    spacePressed = false;
    viewport.classList.remove('pan-ready');
  }
  window.addEventListener('keyup', (event) => { if (event.code === 'Space') releaseSpace(); });
  window.addEventListener('blur', () => { releaseSpace(); cancelDrag(); cancelPan(); cancelConnection(); });

  return {
    root,
    activate() {
      root.hidden = false;
      document.body.classList.add('operator-graph-mode');
      refresh();
    },
    deactivate() {
      cancelConnection();
      cancelPan();
      cancelDrag();
      releaseSpace();
      searchBox.close();
      root.hidden = true;
      document.body.classList.remove('operator-graph-mode');
    },
    refresh
  };
}
