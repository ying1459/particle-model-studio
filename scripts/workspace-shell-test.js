import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'verification', 'workspace-shell');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'profile-'));
const env = { ...process.env, PARTICLE_STUDIO_AUTOMATION: '0' };
delete env.ELECTRON_RUN_AS_NODE;
const packaged = process.argv.includes('--packaged');
const packagedExecutable = process.env.PARTICLE_STUDIO_TEST_EXE || path.join(root, 'release/win-unpacked/Particle Model Studio.exe');
const expectedVersion = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
const app = await electron.launch({
  executablePath: packaged ? packagedExecutable : path.join(root, 'node_modules/electron/dist/electron.exe'),
  args: [...(packaged ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root, env, timeout: 60000
});
const errors = [], checks = [], coverage = [], exportTimings = [];
try {
  assert.equal(await app.evaluate(({ app }) => app.getVersion()), expectedVersion, 'application version matches the source release');
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForFunction(() => window.particleStudio?.isReady(), null, { timeout: 90000 });
  const snapshot = async (name) => {
    // Windows can stall native capture while the desktop is occluded. Keep
    // interaction regressions independent; request screenshots explicitly.
    if (!process.argv.includes('--screenshots')) return;
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const data = await Promise.race([
      app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64')),
      new Promise((resolve) => setTimeout(() => resolve(null), 5000))
    ]);
    if (!data) { console.log(`Screenshot timed out: ${name}`); return; }
    await writeFile(path.join(output, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const menu = async (group, command) => {
    await page.locator(`#workspace-menu-${group}`).click();
    await page.locator(`[data-command="${command}"]`).click();
  };
  const mode = async (value) => page.locator(`[data-workspace-mode="${value}"]`).click();
  // Menu navigation, dismissal, disabled state, and focus restoration.
  await page.locator('#workspace-menu-file').focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.command), 'open');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#workspace-menu-edit').getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'workspace-menu-edit');
  await page.locator('#workspace-menu-render').click();
  await snapshot('render-menu');
  await page.locator('.workspace-app-mark').click();
  assert.equal(await page.locator('#workspace-menu-render-popup').isVisible(), false);
  checks.push('keyboard menus, Escape/focus, outside dismissal');

  const initial = await page.evaluate(() => ({ options: window.particleStudio.getOptions(), camera: window.particleStudio.captureViewCamera(), height: document.querySelector('#app').style.getPropertyValue('--workspace-timeline-height') }));
  await mode('animation');
  assert.equal(await page.locator('[data-property-tab="camera"]').getAttribute('aria-selected'), 'true');
  await page.locator('#workspaceAddCameraKey').click();
  await page.locator('#workspaceCurrentFrame').fill('31');
  await page.locator('#workspaceCurrentFrame').press('Tab');
  await page.locator('#workspaceAddDissolveKey').click();
  await page.locator('#workspaceTimeStart').click();
  await page.locator('#workspaceNextKey').click();
  assert.equal(await page.locator('#workspaceCurrentFrame').inputValue(), '31');
  await snapshot('animation');
  assert.equal(await page.evaluate(() => window.particleStudio.getCameraKeyframes().length), 1);
  assert.equal(await page.evaluate(() => window.particleStudio.getParameterKeyframes().length), 1);
  await page.locator('#workspacePreviousKey').click();
  assert.equal(await page.locator('#workspaceCurrentFrame').inputValue(), '1');
  await page.locator('.workspace-app-mark').click();
  await page.keyboard.press('End');
  await page.waitForFunction(() => Math.abs(Number(document.querySelector('#timeline').value) - 149 / 30) < 1e-6 &&
    document.querySelector('#timelineValue').value.endsWith('F150'));
  await page.keyboard.press('Home');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.querySelector('#playTimeline span').textContent === '暂停');
  await page.keyboard.press('Space');
  checks.push('animation camera/parameter keyframes, frame seek, previous/next, keyboard transport');

  await mode('output');
  assert.equal(await page.locator('[data-property-tab="export"]').getAttribute('aria-selected'), 'true');
  assert.ok(await page.locator('#exportMov').isVisible());
  await page.locator('#workspacePreset1080x1920').click();
  assert.equal(await page.locator('#exportWidth').inputValue(), '1080');
  assert.equal(await page.locator('#exportHeight').inputValue(), '1920');
  await menu('edit', 'undo');
  await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('已撤销：'));
  await page.waitForFunction(() => document.querySelector('#exportWidth').value === '1920');
  await page.locator('#exportFormat').selectOption('mp4-360');
  await page.waitForFunction(() => document.querySelector('#workspacePreset1080x1920').disabled);
  await page.locator('#exportWidth').fill('2048');
  await page.locator('#exportWidth').press('Tab');
  assert.equal(await page.locator('#exportHeight').inputValue(), '1024');
  assert.equal(await page.locator('#exportHeight').isEditable(), false);
  assert.match(await page.locator('#workspaceOutputSummary').textContent(), /2048 × 1024/);
  assert.match(await page.locator('#cameraPreviewInfo').textContent(), /2048 x 1024/);
  await page.locator('#exportFormat').selectOption('mp4');
  assert.equal(await page.locator('#exportHeight').isEditable(), true);
  assert.equal(await page.locator('#exportFormat').inputValue(), 'mp4');
  await page.locator('#workspacePreset1920x1080').click();
  await snapshot('output');
  await mode('layout');
  assert.equal(await page.evaluate(() => document.querySelector('#app').style.getPropertyValue('--workspace-timeline-height')), initial.height);
  checks.push('output presets/undo, 360 aspect guard, layout restoration');
  await mode('graph');
  await page.locator('#workspace-menu-edit').click();
  assert.equal(await page.locator('[data-command="undo"]').isDisabled(), await page.locator('#operatorGraphUndo').isDisabled());
  await page.keyboard.press('Escape');
  await mode('layout');
  await menu('window', 'preview');
  assert.equal(await page.evaluate(() => window.particleStudio.getCameraPreviewVisible()), false);
  await menu('window', 'preview');
  await menu('help', 'ai');
  assert.equal(await page.locator('#workspaceHelp').isVisible(), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#workspaceHelp').isVisible(), false);
  checks.push('window toggles and help dialog');

  // Check the supported minimum window size as well as the default desktop.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 720));
  for (const workspace of ['animation', 'output', 'layout', 'graph', 'layout']) {
    await mode(workspace);
    // Hidden Windows surfaces may stop rAF entirely. Reading the bounds below
    // forces layout synchronously; the same overflow assertions still apply.
    const bounds = await page.evaluate(() => {
      const topbar = document.querySelector('.workspace-topbar');
      const timeline = document.querySelector('.workspace-timeline-dock');
      const cameraActions = document.querySelector('.workspace-timeline-controls .camera-actions');
      const properties = document.querySelector('.workspace-property-page:not([hidden])');
      return {
        topbarOverflow: topbar.scrollWidth - topbar.clientWidth,
        propertyOverflow: properties.scrollWidth - properties.clientWidth,
        timelineOverflow: timeline.scrollWidth - timeline.clientWidth,
        controlsGap: cameraActions.getBoundingClientRect().top - document.querySelector('#timeline').getBoundingClientRect().bottom,
        verticalOverflow: timeline.scrollHeight - timeline.clientHeight,
        statusGap: timeline.getBoundingClientRect().top - document.querySelector('.hud').getBoundingClientRect().bottom
      };
    });
    assert.ok(bounds.topbarOverflow < 3, `${workspace}: topbar clipped ${JSON.stringify(bounds)}`);
    assert.ok(bounds.propertyOverflow < 3, `${workspace}: property controls clipped ${JSON.stringify(bounds)}`);
    assert.ok(bounds.timelineOverflow < 3, `${workspace}: timeline clipped ${JSON.stringify(bounds)}`);
    assert.ok(bounds.verticalOverflow < 3 && bounds.controlsGap >= 0, `${workspace}: timeline controls overlap ${JSON.stringify(bounds)}`);
    if (workspace !== 'graph') assert.ok(bounds.statusGap >= 0, `${workspace}: feedback covered by timeline`);
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 920));
  const modelCount = () => page.evaluate(() => window.particleStudio.getSceneModels().models.length);
  const beforeDuplicate = await modelCount();
  await menu('edit', 'duplicate-model');
  await page.waitForFunction((n) => window.particleStudio.getSceneModels().models.length === n + 1, beforeDuplicate);
  await menu('edit', 'undo');
  // Model count changes before asynchronous geometry restoration finishes.
  // Wait for the command, not just its intermediate list state, before editing.
  await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('已撤销：'));
  await page.waitForFunction((n) => window.particleStudio.getSceneModels().models.length === n, beforeDuplicate);
  checks.push('minimum-size workspace controls and duplicate/undo');

  // Real file-picker import: a single-sided XY quad, no back mesh or cap.
  const obj = path.join(profile, 'single-sided-plane.obj');
  await writeFile(obj, 'v -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nf 1 2 3\nf 1 3 4\n');
  await page.evaluate(async () => {
    document.querySelector('#clearKeyframes').click();
    await window.particleStudio.setOptions({ modelVisibility: 0 }, true);
  });
  const chooser = page.waitForEvent('filechooser');
  await menu('file', 'import');
  await (await chooser).setFiles(obj);
  await page.waitForFunction(() => window.particleStudio.getSceneModels().models.some((item) => item.name === 'single-sided-plane.obj'), null, { timeout: 60000 });
  await page.waitForFunction(() => document.querySelector('#modelName').textContent.includes('single-sided-plane.obj'), null, { timeout: 60000 });
  await page.evaluate(async () => {
    const studio = window.particleStudio;
    studio.setQualityMode('high', { persist: false });
    studio.setCameraViewLocked(true); studio.setCameraSettings({ dofEnabled: false }, false);
    await studio.setOptions({ modelVisibility: 1, particleCount: 9000, particleizeProgress: 0, dissolve: 0, spread: 0, speed: 0, autoRotate: false, useTexture: false }, true);
    studio.setExportResolution(640, 480, 30);
  });
  const frame = async (name, z, progress) => {
    const result = await page.evaluate(async ({ z, progress }) => {
      const studio = window.particleStudio;
      await studio.setOptions({ particleizeProgress: progress }, true);
      const status = await studio.automation('status', {});
      const center = status.models.find((item) => item.selected).transform.position;
      studio.setCameraSnapshot({ position: [center[0], center[1], center[2] + z], target: center }, { pose: true });
      const src = studio.renderFrame(0, 0, 0);
      const image = new Image(); image.src = src; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, image.width, image.height).data;
      let lit = 0; for (let i = 0; i < pixels.length; i += 4) if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 12) lit++;
      return { src, lit, options: studio.getOptions(), status, camera: studio.captureViewCamera(), keys: studio.getCameraKeyframes() };
    }, { z, progress });
    await writeFile(path.join(output, `${name}.png`), Buffer.from(result.src.split(',')[1], 'base64'));
    coverage.push({ name, lit: result.lit });
    await writeFile(path.join(output, `${name}-state.json`), JSON.stringify({ ...result, src: undefined }, null, 2));
    assert.ok(result.lit > 5000, `${name}: backfaces must render, lit=${result.lit}`);
  };
  await frame('solid-front', 7, 0);
  await frame('solid-back', -7, 0);
  assert.ok(coverage[1].lit / coverage[0].lit > 0.9, 'front/back coverage parity');
  await frame('partial-back', -7, 0.35);
  // Selecting another model exercises the inactive display-material clone path.
  await page.evaluate(async () => {
    window.__planeId = (await window.particleStudio.automation('status', {})).selectedModelId;
    await window.particleStudio.setOptions({ particleizeProgress: 0 }, true);
    const other = (await window.particleStudio.automation('status', {})).models.find((item) => item.id !== window.__planeId);
    await window.particleStudio.selectSceneModel(other.id);
  });
  const inactive = await page.evaluate(() => window.particleStudio.renderFrame(0, 0, 0));
  await writeFile(path.join(output, 'inactive-back.png'), Buffer.from(inactive.split(',')[1], 'base64'));
  const inactiveLit = await page.evaluate(async (src) => {
    const image = new Image(); image.src = src; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let lit = 0; for (let i = 0; i < pixels.length; i += 4) if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 12) lit++;
    return lit;
  }, inactive);
  assert.ok(inactiveLit > 5000, 'unselected solid backs must remain visible');
  coverage.push({ name: 'inactive-back', lit: inactiveLit });
  checks.push('single-sided mesh front/back and partial particleization; inactive snapshot render');

  // Exercise actual menu file actions, with dialogs redirected only in this isolated test.
  const projectPath = path.join(profile, 'workspace-menu.pms');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, projectPath);
  await menu('file', 'save-as');
  await page.waitForFunction(() => document.querySelector('#projectName').textContent.includes('workspace-menu.pms'), null, { timeout: 60000 });
  assert.ok((await readFile(projectPath)).length > 1000);
  await page.evaluate(() => window.particleStudio.setExportResolution(800, 600, 30));
  await menu('file', 'open');
  await page.waitForFunction(() => document.querySelector('#exportWidth').value === '640', null, { timeout: 60000 });
  const pngPath = path.join(profile, 'menu-frame.png');
  await app.evaluate(({ BrowserWindow }, filePath) => {
    BrowserWindow.getAllWindows()[0].webContents.session.once('will-download', (_event, item) => {
      item.setSavePath(filePath);
      item.once('done', (_event, state) => { globalThis.__testDownloadState = state; });
    });
  }, pngPath);
  await menu('render', 'png');
  for (let i = 0; i < 40 && !(await app.evaluate(() => globalThis.__testDownloadState)); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(await app.evaluate(() => globalThis.__testDownloadState), 'completed');
  assert.equal((await readFile(pngPath)).subarray(1, 4).toString(), 'PNG');
  checks.push('real Save As/Open round-trip and PNG download via menu');
  await app.evaluate(({ app, shell }, directory) => {
    app.setPath('videos', directory);
    shell.showItemInFolder = () => {};
  }, profile);
  await page.evaluate(async () => {
    window.__exportProgress = [];
    window.electronAPI.onExportProgress((item) => window.__exportProgress.push({ ...item, elapsedMs: performance.now() - window.__exportStartedAt }));
    document.querySelector('#duration').value = '0.5';
    document.querySelector('#duration').dispatchEvent(new Event('change', { bubbles: true }));
    window.particleStudio.setExportResolution(320, 240, 4);
    await window.particleStudio.selectSceneModel(window.__planeId);
    window.particleStudio.setCameraTime(0);
    await window.particleStudio.setOptions({ modelVisibility: 1, particleizeProgress: 0, dissolve: 0 }, true);
    document.querySelector('#addKeyframe').click();
    document.querySelector('#modelVisibility').closest('label').querySelector('button').click();
    window.particleStudio.setCameraTime(0.5);
    await window.particleStudio.setOptions({ modelVisibility: 0 }, true);
    document.querySelector('#addKeyframe').click();
    document.querySelector('#modelVisibility').closest('label').querySelector('button').click();
  });
  await mode('output');
  for (const format of ['mp4', 'mov']) {
    await page.locator('#exportFormat').selectOption(format);
    await page.evaluate(() => { window.__exportStartedAt = performance.now(); });
    await menu('render', 'video');
    await page.waitForFunction(() => !document.querySelector('#exportMov').disabled, null, { timeout: 120000 });
    const destination = await page.locator('#exportStatus').textContent();
    assert.ok(destination.endsWith(`.${format}`), `video export failed: ${destination}`);
    assert.ok((await readFile(destination)).length > 1000, `${format}: output must contain encoded frames`);
    const decode = spawnSync(ffmpegPath, ['-v', 'error', '-i', destination, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'], { windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
    assert.equal(decode.status, 0, decode.stderr?.toString());
    const firstFrameLit = await page.evaluate(async (src) => {
      const image = new Image(); image.src = src; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, image.width, image.height).data;
      let lit = 0; for (let i = 0; i < pixels.length; i += 4) if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 12) lit++;
      return lit;
    }, `data:image/png;base64,${decode.stdout.toString('base64')}`);
    assert.ok(firstFrameLit > 500, `${format}: video must start at timeline zero even with the playhead on the invisible final frame`);
    const progress = await page.evaluate(() => window.__exportProgress.splice(0));
    exportTimings.push({ format, width: 320, height: 240, frames: 2, stages: progress });
    assert.ok(progress.some((item) => item.phase === 'preparing'));
    assert.ok(progress.some((item) => item.phase === 'rendering' && item.completed === 2));
    assert.ok(progress.some((item) => item.phase === 'encoding'));
  }
  checks.push('actual MP4/MOV encoding, decoded first frame starts at zero (not final playhead), per-frame progress');
  await page.evaluate(async () => {
    document.querySelector('#clearKeyframes').click();
    window.particleStudio.resetOperatorGraph();
    await window.particleStudio.setOptions({ particleizeProgress: 1, modelVisibility: 1, dissolve: 0, speed: 0 }, true);
    const graph = window.particleStudio.getOperatorGraph();
    graph.metadata.mode = 'graph';
    graph.nodes.find((node) => node.type === 'simulation.dissolve').params.dissolve = 1;
    window.particleStudio.setOperatorGraph(graph);
  });
  assert.equal(await page.evaluate(() => window.particleStudio.getOptions().dissolve), 0, 'Creator stays intact while graph authors full dissolve');
  const graphScene = await page.evaluate(() => {
    const scene = window.particleStudio.getSceneModels();
    return { activeId: scene.activeId, models: scene.models.map(({ id, name, hidden, options, transform }) => ({ id, name, hidden, options, transform })), graph: window.particleStudio.getOperatorGraph() };
  });
  await writeFile(path.join(output, 'graph-export-state.json'), JSON.stringify(graphScene, null, 2));
  await page.locator('#exportFormat').selectOption('mp4');
  await menu('render', 'video');
  await page.waitForFunction(() => !document.querySelector('#exportMov').disabled, null, { timeout: 120000 });
  const graphVideo = await page.locator('#exportStatus').textContent();
  assert.ok(graphVideo.endsWith('.mp4'), graphVideo);
  const graphDecode = spawnSync(ffmpegPath, ['-v', 'error', '-i', graphVideo, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  assert.equal(graphDecode.status, 0, graphDecode.stderr?.toString());
  assert.equal(graphDecode.stdout.length, 320 * 240 * 3);
  assert.ok(graphDecode.stdout.every((value) => value <= 12), 'custom graph full dissolve must survive video export instead of falling back to Creator');
  checks.push('custom graph authoring survives actual video export');
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, 'result.json'), JSON.stringify({ ok: true, version: expectedVersion, executable: packaged ? packagedExecutable : 'electron', packaged, checks, coverage, exportTimings, errors }, null, 2));
  console.log(JSON.stringify({ ok: true, packaged, checks, coverage, exportTimings, output }, null, 2));
} catch (error) {
  await writeFile(path.join(output, 'failure.json'), JSON.stringify({ message: error.message, errors, checks, coverage }, null, 2));
  throw error;
} finally { await app.close(); }
