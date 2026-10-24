function action(label, id, run) {
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'small-button';
  button.textContent = label; button.id = id;
  button.addEventListener('click', run);
  return button;
}

export function createWorkspaceTaskPanel({ getState, seek, addCameraKey, addDissolveKey, setResolution }) {
  const root = document.createElement('section');
  root.className = 'workspace-task-panel'; root.hidden = true;
  const animation = document.createElement('div');
  animation.innerHTML = '<h3>动画工作台</h3><p>相机 K 帧记录镜头；参数旁的圆点单独记录参数。</p>';
  const transport = document.createElement('div'); transport.className = 'workspace-action-grid';
  const jump = (direction) => {
    const { times, time, duration } = getState();
    seek(direction < 0 ? times.filter((t) => t < time - 0.0001).at(-1) ?? 0 : times.find((t) => t > time + 0.0001) ?? duration);
    refresh();
  };
  transport.append(
    action('回到开头', 'workspaceTimeStart', () => { seek(0); refresh(); }),
    action('上一关键帧', 'workspacePreviousKey', () => jump(-1)),
    action('下一关键帧', 'workspaceNextKey', () => jump(1)),
    action('到末尾', 'workspaceTimeEnd', () => { seek(getState().duration); refresh(); }),
    action('＋ 相机 K 帧', 'workspaceAddCameraKey', () => { addCameraKey(); refresh(); }),
    action('＋ 消散 K 帧', 'workspaceAddDissolveKey', () => { addDissolveKey(); refresh(); })
  );
  const label = document.createElement('label'); label.className = 'workspace-frame-entry'; label.textContent = '当前帧';
  const frame = document.createElement('input');
  frame.id = 'workspaceCurrentFrame'; frame.type = 'number'; frame.min = '1'; frame.step = '1';
  frame.addEventListener('change', () => {
    const state = getState();
    const value = Math.max(1, Math.min(state.totalFrames, Math.round(Number(frame.value) || 1)));
    seek(state.totalFrames <= 1 ? 0 : ((value - 1) / (state.totalFrames - 1)) * state.duration); refresh();
  });
  label.append(frame);
  const tracks = document.createElement('output'); tracks.id = 'workspaceTrackSummary';
  animation.append(transport, label, tracks);
  const output = document.createElement('div');
  output.innerHTML = '<h3>输出工作台</h3><p>视频从首帧导出整段动画；PNG 保存当前帧。先检查相机画幅，再设置格式和分辨率。</p>';
  const presets = document.createElement('div'); presets.className = 'workspace-action-grid';
  for (const [name, width, height] of [['1080p 横屏', 1920, 1080], ['1080p 竖屏', 1080, 1920], ['方形', 1080, 1080], ['4K 横屏', 3840, 2160]]) {
    const button = action(name, `workspacePreset${width}x${height}`, () => { setResolution(width, height); refresh(); });
    button.dataset.outputPreset = `${width}x${height}`; presets.append(button);
  }
  const summary = document.createElement('output'); summary.id = 'workspaceOutputSummary';
  output.append(presets, summary);
  root.append(animation, output);
  let mode = 'layout';
  function refresh() {
    if (root.hidden) return;
    const state = getState();
    if (document.activeElement !== frame) frame.value = state.frame;
    frame.max = state.totalFrames;
    tracks.textContent = `相机 ${state.cameraKeys} · 参数 ${state.parameterKeys} · 视频 ${state.videoKeys} 个 K 帧`;
    summary.textContent = `${state.width} × ${state.height} · ${state.fps} FPS · ${state.duration}s · ${state.totalFrames} 帧${state.panoramic ? ' · 360° 全景 2:1' : ''}`;
    animation.querySelectorAll('button,input').forEach((button) => { button.disabled = state.busy; });
    presets.querySelectorAll('button').forEach((button) => {
      button.disabled = state.busy || state.panoramic;
      button.classList.toggle('active', button.dataset.outputPreset === `${state.width}x${state.height}`);
      button.title = state.panoramic ? '360° 输出保持 2:1，请在下方设置尺寸' : '应用输出尺寸';
    });
  }
  const timer = window.setInterval(() => { if (!document.hidden) refresh(); }, 250);
  return { root, refresh, setMode(value) {
    mode = value; root.hidden = !['animation', 'output'].includes(mode);
    animation.hidden = mode !== 'animation'; output.hidden = mode !== 'output'; refresh();
  }, dispose() { window.clearInterval(timer); root.remove(); } };
}

export function showWorkspaceHelp(topic = 'guide') {
  let help = document.getElementById('workspaceHelp');
  if (!help) {
    help = document.createElement('dialog'); help.id = 'workspaceHelp'; help.className = 'workspace-help-dialog';
    help.setAttribute('aria-labelledby', 'workspaceHelpTitle');
    help.innerHTML = `<form method="dialog"><header><h2 id="workspaceHelpTitle">工作台使用指南</h2><button class="small-button" value="close" autofocus>关闭</button></header>
      <section><h3>从模型到成片</h3><ol><li>文件 → 导入素材，或将文件拖入画面。</li><li>在粒子 / 消散属性中调节效果，点击参数旁圆点添加 K 帧。</li><li>动画工作区：设置时长、镜头与关键帧，Space 播放 / 暂停。</li><li>输出工作区：选画幅、格式和 FPS，导出视频或当前 PNG。</li></ol></section>
      <section><h3>快捷键</h3><p>Ctrl+O 打开 · Ctrl+S 保存 · Ctrl+Shift+S 另存为<br>Ctrl+Z 撤销 · 图谱内 Ctrl+Shift+Z 重做<br>G / W 移动 · R / E 旋转 · S 缩放 · Esc 取消<br>动画工作区：Space 播放 · Home / End 首尾帧</p></section>
      <section><h3>AI 控制 · CLI / MCP</h3><p>桌面应用运行时，可从项目目录执行：</p><pre>node automation/cli.js status\nnode automation/cli.js schema\nnode automation/mcp-server.js</pre><p>MCP 使用 stdio。完整配置见项目 docs/AI_AUTOMATION.md；会话凭据不会在界面显示。</p></section>
      <footer>Particle Model Studio · 开发版<br>建模算子仍在规划中；切换工作区只调整界面，不改写模型或节点图。</footer></form>`;
    help.addEventListener('keydown', (event) => event.stopPropagation());
    document.body.append(help);
  }
  help.showModal();
  if (topic === 'ai') help.querySelector('pre').scrollIntoView({ block: 'center' });
}
