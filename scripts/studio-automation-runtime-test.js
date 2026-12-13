import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { AUTOMATION_METHODS } from '../src/core/studio-automation.js';
import { callStudio } from '../automation/client.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'verification', 'automation');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'profile-'));
const connectionFile = path.join(profile, 'connection.json');
const env = { ...process.env, PARTICLE_STUDIO_CONNECTION: connectionFile, PARTICLE_STUDIO_AUTOMATION: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const call = (method, params) => callStudio(method, params, { connectionFile });
const packaged = process.argv.includes('--packaged');
const packagedExecutable = process.env.PARTICLE_STUDIO_TEST_EXE || path.join(root, 'release/win-unpacked/Particle Model Studio.exe');
const expectedVersion = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
const app = await electron.launch({
  executablePath: packaged ? packagedExecutable : path.join(root, 'node_modules/electron/dist/electron.exe'),
  args: [...(packaged ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root, env
});
const errors = [], checks = [];
let mcp;
try {
  assert.equal(await app.evaluate(({ app }) => app.getVersion()), expectedVersion, 'application version matches the source release');
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.waitForFunction(() => window.particleStudio?.isReady(), null, { timeout: 90000 });
  await page.evaluate(() => {
    window.particleStudio.setQualityMode('high', { persist: false });
    window.particleStudio.setCameraSettings({ dofEnabled: false }, false);
  });
  const initial = await call('status');
  assert.equal(initial.ready, true);
  assert.ok(initial.selectedModelId);
  assert.ok(JSON.stringify(initial).length < 50000, 'status must not include embedded model data');

  // Exercise the real controls, not just their API equivalents.
  await page.locator('[data-property-tab="dissolve"]').click();
  assert.equal(await page.locator('#previewFlow').isVisible(), true);
  assert.equal(await page.locator('#filamentLength').evaluate((el) => el.closest('[data-property-page]')?.dataset.propertyPage), 'dissolve');
  await page.locator('#previewFlow').click();
  let state = await call('status');
  assert.equal(state.options.particleizeProgress, 1);
  assert.equal(state.options.dissolve, 0.45);
  await call('undo');
  assert.equal((await call('status')).options.dissolve, initial.options.dissolve);
  assert.equal((await call('status')).options.particleizeProgress, initial.options.particleizeProgress);
  await page.locator('#previewFlow').click();
  await page.locator('#toggleFlowMotion').click();
  assert.equal((await call('status')).options.speed, 0);
  await page.locator('#toggleFlowMotion').click();
  assert.equal((await call('status')).options.speed, 0.55);
  await page.locator('#restoreFlowShape').click();
  assert.equal((await call('status')).options.dissolve, 0);
  checks.push('quick preview, single undo, pause/resume, restore, parameter routing');

  await call('apply_style', { style: 'fluid-ribbon', preview: true });
  await call('set_options', { options: { speed: 0, autoRotate: false, particleCount: 40000, flowDirectionPreset: 'left' } });
  state = await call('status');
  assert.equal(state.options.dissolveDirectionX, -1);
  assert.equal(state.options.flowStyle, 'fluid-ribbon');
  await assert.rejects(call('set_options', { options: { dissolve: 5 } }), (e) => e.code === 'INVALID_PARAMS');
  assert.equal((await call('status')).options.dissolve, 0.45);
  const first = await call('render_frame', { time: 1, dissolve: 0.6, width: 320, height: 180 });
  const second = await call('render_frame', { time: 1, dissolve: 0.6, width: 320, height: 180 });
  await writeFile(path.join(output, 'repeat-first.png'), Buffer.from(first.dataUrl.split(',')[1], 'base64'));
  await writeFile(path.join(output, 'repeat-second.png'), Buffer.from(second.dataUrl.split(',')[1], 'base64'));
  await writeFile(path.join(output, 'repeat-state.json'), JSON.stringify(await call('status'), null, 2));
  const difference = await page.evaluate(async ([a, b]) => {
    const pixels = async (src) => {
      const image = new Image(); image.src = src; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const [x, y] = await Promise.all([pixels(a), pixels(b)]);
    let delta = 0;
    for (let i = 0; i < x.length; i += 4) delta += Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]);
    return delta / (x.length / 4 * 3);
  }, [first.dataUrl, second.dataUrl]);
  // Half-float blending can differ by a least-significant bit at a few pixels.
  assert.ok(difference < 0.05, `frozen-frame mean pixel delta ${difference}`);
  assert.equal((await call('status')).options.dissolve, 0.45);
  checks.push('validated partial updates, preset direction, deterministic non-mutating PNG export');

  const pngPath = path.join(profile, 'frame.png');
  await call('render_frame', { outputPath: pngPath, width: 320, height: 180 });
  assert.equal((await readFile(pngPath)).subarray(1, 4).toString(), 'PNG');
  await assert.rejects(call('render_frame', { outputPath: pngPath, width: 320, height: 180 }), (e) => e.code === 'FILE_EXISTS');
  const project = path.join(profile, 'roundtrip.pms');
  await call('save_project', { path: project });
  await call('set_options', { options: { dissolve: 0.1 } });
  await call('open_project', { path: project, confirm: true });
  assert.equal((await call('status')).options.dissolve, 0.45);
  checks.push('PNG/project file output, explicit overwrite, project roundtrip');

  // A second geometry catches shape/bounds assumptions in the dissolve shader.
  const torus = [], rings = 48, sides = 20;
  for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) {
    const a = i / rings * Math.PI * 2, b = j / sides * Math.PI * 2;
    torus.push(`v ${(1 + 0.32 * Math.cos(b)) * Math.cos(a)} ${(1 + 0.32 * Math.cos(b)) * Math.sin(a)} ${0.32 * Math.sin(b)}`);
  }
  const vertex = (i, j) => (i % rings) * sides + (j % sides) + 1;
  for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) {
    const a = vertex(i, j), b = vertex(i + 1, j), c = vertex(i + 1, j + 1), d = vertex(i, j + 1);
    torus.push(`f ${a} ${b} ${c}`, `f ${a} ${c} ${d}`);
  }
  const modelPath = path.join(profile, 'torus.obj');
  await writeFile(modelPath, torus.join('\n'));
  const oldCount = (await call('status')).models.length;
  await call('set_options', { options: { modelVisibility: 0 } });
  await call('import_model', { path: modelPath });
  state = await call('status');
  assert.equal(state.models.length, oldCount + 1);
  assert.notEqual(state.selectedModelId, initial.selectedModelId);
  await call('apply_style', { style: 'fluid-ribbon', preview: true });
  await call('set_options', { options: { modelVisibility: 1, particleCount: 140000, speed: 0, useTexture: false, colorA: '#64dce8', colorB: '#eed8ac', flowDirectionPreset: 'right' } });
  const center = state.models.find((model) => model.selected).transform.position;
  await call('set_camera', { position: [center[0] + 0.8, center[1], center[2] + 9], target: [center[0] + 0.8, center[1], center[2]] });
  await call('render_frame', { outputPath: path.join(output, 'torus-flow.png'), overwrite: true, dissolve: 0.55, width: 1280, height: 720 });
  checks.push('append model preserves existing models, set camera, second-geometry render');

  const cli = await promisify(execFile)(process.execPath, [path.join(root, 'automation/cli.js'), 'status'], { cwd: root, env, windowsHide: true });
  assert.equal(JSON.parse(cli.stdout).result.ready, true);
  mcp = new Client({ name: 'particle-studio-integration-test', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'automation/mcp-server.js')], env, stderr: 'pipe' });
  await mcp.connect(transport);
  assert.equal(mcp.getServerVersion().version, expectedVersion, 'MCP advertises the application release version');
  const listing = await mcp.listTools();
  assert.deepEqual(listing.tools.map(t=>t.name).sort(), Object.keys(AUTOMATION_METHODS).map(n=>'studio_'+n).sort());
  const result = await mcp.callTool({ name: 'studio_status', arguments: {} });
  assert.equal(JSON.parse(result.content[0].text).ready, true);
  const image = await mcp.callTool({ name: 'studio_render_frame', arguments: { width: 320, height: 180 } });
  assert.equal(image.content[1].type, 'image');
  const invalid = await mcp.callTool({ name: 'studio_set_options', arguments: { options: { speed: -1 } } });
  assert.equal(invalid.isError, true);
  checks.push('CLI process, official MCP client initialize/list/call, image response and tool errors');
  assert.deepEqual(errors, []);
  const summary = { ok: true, version: expectedVersion, packaged, executable: packaged ? packagedExecutable : 'electron', checks, errors };
  await writeFile(path.join(output, 'result.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
} finally {
  await mcp?.close().catch(() => {});
  await app.close();
}
