function action(label, id, run) {
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'small-button';
  button.textContent = label; button.id = id;
  button.addEventListener('click', run);
  return button;
}

export function createWorkspaceTaskPanel({ getState, seek, seekFrame, getKeyTimes, addCameraKey, addDissolveKey, setResolution }) {
  const root = document.createElement('section');
  root.className = 'workspace-task-panel'; root.hidden = true;
  const animation = document.createElement('div');
  animation.innerHTML = '<p>相机 K 帧记录镜头；参数旁的圆点单独记录参数。</p>';
  const transport = document.createElement('div'); transport.className = 'workspace-action-grid';
  const jump = (direction) => {
    const { time, lastTime } = getState();
    const times = getKeyTimes();
    seek(direction < 0 ? times.findLast((t) => t < time - 0.0001) ?? 0 : times.find((t) => t > time + 0.0001) ?? lastTime);
    refresh();
  };
  transport.append(
    action('回到开头', 'workspaceTimeStart', () => { seek(0); refresh(); }),
    action('上一关键帧', 'workspacePreviousKey', () => jump(-1)),
    action('下一关键帧', 'workspaceNextKey', () => jump(1)),
    action('到末尾', 'workspaceTimeEnd', () => { seek(getState().lastTime); refresh(); }),
    action('＋ 相机 K 帧', 'workspaceAddCameraKey', () => { addCameraKey(); refresh(); }),
    action('＋ 消散 K 帧', 'workspaceAddDissolveKey', () => { addDissolveKey(); refresh(); })
  );
  const label = document.createElement('label'); label.className = 'workspace-frame-entry'; label.textContent = '当前帧';
  const frame = document.createElement('input');
  frame.id = 'workspaceCurrentFrame'; frame.type = 'number'; frame.min = '1'; frame.step = '1';
  frame.addEventListener('change', () => {
    seekFrame(frame.value);
    frame.value = getState().frame;
    refresh();
  });
  label.append(frame);
  const tracks = document.createElement('output'); tracks.id = 'workspaceTrackSummary';
  animation.append(transport, label, tracks);
  const output = document.createElement('div');
  output.innerHTML = '<p class="studio-render-source">输出源 · 三维场景 / 渲染相机</p><p>视频从首帧开始。单帧用「渲染 → 导出当前帧 PNG」。</p>';
  const presets = document.createElement('div'); presets.className = 'workspace-action-grid';
  for (const [name, width, height] of [['1080p 横屏', 1920, 1080], ['1080p 竖屏', 1080, 1920], ['方形', 1080, 1080], ['4K 横屏', 3840, 2160]]) {
    const button = action(name, `workspacePreset${width}x${height}`, () => { setResolution(width, height); refresh(); });
    button.dataset.outputPreset = `${width}x${height}`; presets.append(button);
  }
  const summary = document.createElement('output'); summary.id = 'workspaceOutputSummary';
  const panoramaNote = document.createElement('p');
  panoramaNote.textContent = '360° 全景固定为 2:1。输入宽度后自动计算高度，宽度向下对齐到 4 的倍数。';
  output.append(presets, panoramaNote, summary);
  root.append(animation, output);
  const animationControls = animation.querySelectorAll('button,input');
  const presetButtons = presets.querySelectorAll('button');
  function refresh() {
    if (root.hidden) return;
    const state = getState();
    if (!animation.hidden) {
      if (document.activeElement !== frame && frame.valueAsNumber !== state.frame) frame.value = state.frame;
      if (Number(frame.max) !== state.totalFrames) frame.max = state.totalFrames;
      const text = `相机 ${state.cameraKeys} · 参数 ${state.parameterKeys} · 视频 ${state.videoKeys} 个 K 帧`;
      if (tracks.textContent !== text) tracks.textContent = text;
      for (const control of animationControls) if (control.disabled !== state.busy) control.disabled = state.busy;
      return;
    }
    const text = `${state.width} × ${state.height} · ${state.fps} FPS · ${state.duration}s · ${state.totalFrames} 帧${state.panoramic ? ' · 360° 全景 2:1' : ''}`;
    if (summary.textContent !== text) summary.textContent = text;
    presets.hidden = state.panoramic;
    panoramaNote.hidden = !state.panoramic;
    presetButtons.forEach((button) => {
      button.disabled = state.busy || state.panoramic;
      button.classList.toggle('active', button.dataset.outputPreset === `${state.width}x${state.height}`);
    });
  }
  const timer = window.setInterval(() => { if (!document.hidden) refresh(); }, 250);
  return { root, refresh, setMode(mode) {
    root.hidden = !['animation', 'output'].includes(mode);
    animation.hidden = mode !== 'animation'; output.hidden = mode !== 'output'; refresh();
  }, dispose() { window.clearInterval(timer); root.remove(); } };
}

export function showWorkspaceHelp(topic = 'guide') {
  let help = document.getElementById('workspaceHelp');
  if (!help) {
    help = document.createElement('dialog'); help.id = 'workspaceHelp'; help.className = 'workspace-help-dialog';
    help.setAttribute('aria-labelledby', 'workspaceHelpTitle');
    help.innerHTML = `<form method="dialog"><header><h2 id="workspaceHelpTitle">工作台使用指南</h2><button class="small-button" value="close" autofocus>关闭</button></header>
      <section><h3>不依赖模型的创作</h3><p>Ctrl+N 选择纯粒子、手势合成、参数化建模或镜头配方。纯粒子可直接画发射线；手势合成先导入底片，再标记动作、调光、试片。点击合成输出不会跳到三维场景。</p></section>
      <section><h3>建模 · 角色与镜头</h3><ol><li>Ctrl+N → 从镜头配方创建，选一个样例或导入 JSON。先检查再应用，可一次撤销。</li><li>部件：添加形体或拖入自带 GLB。双击独显，F 定位，/ 退出独显。</li><li>运动：设起点、终点、弯曲与时长；有骨骼动画的 GLB 可选片段。单件检查可对照脚步与关节。</li><li>镜头：选主体，点自动取景生成机位；自由取景可手动记录。六帧检查中点画面可跳转。</li><li>Ctrl+S 保存独立建模工程。输出 MP4 / PNG 或当前帧静态 GLB；「复制为粒子」不会删除建模场景。</li></ol></section>
      <section><h3>从模型到成片</h3><ol><li>文件 → 导入素材，或将文件拖入画面。</li><li>在粒子 / 消散属性中调节效果，点击参数旁圆点添加 K 帧。</li><li>动画工作区：设置时长、镜头与关键帧，Space 播放 / 暂停。</li><li>输出工作区：选画幅、格式和 FPS，导出视频或当前 PNG。</li></ol></section>
      <section><h3>GPU 双流群集</h3><p>在创作模式下进入图谱，点「双流群集」预览当前模型。回到图谱，用左上角下拉框分别调节发射器、质量、粒径、颜色和邻域作用。图谱内 Ctrl+Z 可撤销。自定义图谱中，将逐粒子属性和邻域群集接在已启用的粒子反馈之前。</p></section>
      <section><h3>快捷键</h3><p>Ctrl+O 打开 · Ctrl+S 保存 · Ctrl+Shift+S 另存为<br>Ctrl+K 搜索命令与参数 · 右键参数名固定<br>Ctrl+Z 撤销 · Ctrl+Shift+Z / Ctrl+Y 重做<br>G / W 移动 · R / E 旋转 · S 缩放 · Esc 取消<br>视图：空格播放 / 暂停 · J / K / L 倒放 / 暂停 / 正放<br>← → 逐帧 · 按住 Shift 跳 10 帧 · Home / End 首尾帧<br>手势标记工具激活时，Shift + 方向键微调标记<br>图谱画布空格平移 · / 查找 · F 定位 · Home 全图<br>输入数值后按 Enter 或 Esc 回到视图</p></section>
      <section><h3>AI 控制 · CLI / MCP</h3><p>在项目或工具包目录，直接生成独立镜头，输出到新目录：</p><pre>node automation/director.js @examples/shots/studio-push.json --out 新镜头 --video</pre><p>控制当前桌面工程前，先查看状态与建模目录：</p><pre>node automation/cli.js status\nnode automation/cli.js scene-catalog\nnode automation/cli.js scene-read</pre><p>MCP 使用 stdio。可让 AI 调用 scene_apply 预检，使用 scene_preview 看实渲图，再保存工程。详见 docs/AI_AUTOMATION.md。</p></section>
      <footer>Particle Model Studio · 1.2<br>建模、独立合成与三维工程切换保存时，会重新确认文件位置。</footer></form>`;
    help.addEventListener('keydown', (event) => event.stopPropagation());
    document.body.append(help);
  }
  help.showModal();
  if (topic === 'ai') help.querySelector('pre').scrollIntoView({ block: 'center' });
}
