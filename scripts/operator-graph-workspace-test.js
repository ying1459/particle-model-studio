import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';

// Exercise the real desktop renderer with an isolated profile, not the user's project.
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = path.join(rootDir, 'verification', 'graph-workspace');
const captureScreenshots = process.argv.includes('--screenshots');
await mkdir(outputDir, { recursive: true });
const profile = await mkdtemp(path.join(outputDir, 'profile-'));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const errors = [];
const checks = [];
let app;

try {
  app = await electron.launch({
    executablePath: path.join(rootDir, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: ['.', `--user-data-dir=${profile}`], cwd: rootDir, env, timeout: 60000
  });
  const page = await app.firstWindow({ timeout: 60000 });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForFunction(() => window.particleStudio?.isReady(), null, { timeout: 90000 });
  // Auto quality intentionally changes Creator graph parameters over time.
  // Pin quality here so equality assertions isolate editor/view-only behavior.
  await page.evaluate(() => window.particleStudio.setQualityMode('medium', { persist: false }));
  await page.getByRole('tab', { name: '图谱', exact: true }).click();
  const workspace = page.locator('#operatorGraphWorkspace');
  const viewport = workspace.locator('.operator-graph-viewport');
  const search = page.getByRole('combobox', { name: '搜索或添加节点' });
  const getGraph = () => page.evaluate(() => window.particleStudio.getOperatorGraph());
  const getView = () => page.locator('.operator-graph-canvas').evaluate((element) => {
    const matrix = new DOMMatrix(getComputedStyle(element).transform);
    return { x: matrix.e, y: matrix.f, zoom: matrix.a };
  });
  const original = await getGraph();
  assert.equal(await workspace.locator('.operator-node').count(), original.nodes.length);
  assert.equal(await page.locator('#operatorGraphUndo').isEnabled(), false);

  await search.fill('辉光');
  assert.equal(await page.locator('#operatorGraphSearchResults').getByRole('option').count(), 2);
  await search.press('Enter');
  assert.equal(await workspace.locator('.operator-node.selected').getAttribute('data-node-id'), 'multi-glow');
  assert.ok(Math.abs((await getView()).zoom - 1) < 0.001);
  checks.push('Chinese search and keyboard focus');

  const box = await viewport.boundingBox();
  const anchor = { x: box.width * 0.43, y: box.height * 0.4 };
  const beforeZoom = await getView();
  await page.mouse.move(box.x + anchor.x, box.y + anchor.y);
  await page.mouse.wheel(0, 160);
  await page.waitForFunction((before) => {
    const canvas = document.querySelector('.operator-graph-canvas');
    return new DOMMatrix(getComputedStyle(canvas).transform).a < before;
  }, beforeZoom.zoom);
  const afterZoom = await getView();
  const near = (a, b, tolerance = 1.5) => assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`);
  near((anchor.x - beforeZoom.x) / beforeZoom.zoom, (anchor.x - afterZoom.x) / afterZoom.zoom);
  near((anchor.y - beforeZoom.y) / beforeZoom.zoom, (anchor.y - afterZoom.y) / afterZoom.zoom);
  assert.deepEqual(await getGraph(), original);
  assert.equal(await page.locator('#operatorGraphUndo').isEnabled(), false);
  checks.push('cursor-anchored zoom does not edit graph or history');

  const header = workspace.locator('[data-node-id="multi-glow"] .operator-node-header');
  const headerBox = await header.boundingBox();
  const beforeDrag = original.nodes.find((node) => node.id === 'multi-glow').position;
  await page.mouse.move(headerBox.x + headerBox.width / 2, headerBox.y + headerBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(headerBox.x + headerBox.width / 2 + 45, headerBox.y + headerBox.height / 2 + 24, { steps: 5 });
  await page.mouse.up();
  const afterDrag = (await getGraph()).nodes.find((node) => node.id === 'multi-glow').position;
  near(afterDrag.x - beforeDrag.x, 45 / afterZoom.zoom);
  near(afterDrag.y - beforeDrag.y, 24 / afterZoom.zoom);
  await viewport.press('Control+z');
  assert.deepEqual(await getGraph(), original);
  checks.push('zoom-correct node dragging and single-step undo');

  await search.fill('attractor');
  assert.equal(await page.locator('#operatorGraphSearchResults').getByRole('option').count(), 1);
  await search.press('Enter');
  const withAttractor = await getGraph();
  assert.equal(withAttractor.nodes.length, original.nodes.length + 1);
  const added = withAttractor.nodes.find((node) => !original.nodes.some((item) => item.id === node.id));
  assert.equal(added.type, 'simulation.attractor');
  const viewBeforeSwitch = await getView();
  await page.getByRole('tab', { name: '布局', exact: true }).click();
  await page.getByRole('tab', { name: '图谱', exact: true }).click();
  assert.deepEqual(await getView(), viewBeforeSwitch);
  assert.equal(await page.locator('#operatorGraphUndo').isEnabled(), true);
  await viewport.press('Control+z');
  assert.deepEqual(await getGraph(), original);
  await viewport.press('Control+Shift+z');
  assert.deepEqual(await getGraph(), withAttractor);
  checks.push('add, tab switch, undo and redo preserve history and view');

  await search.fill('no-such-node-xyz');
  assert.equal(await page.locator('#operatorGraphSearchResults').getByRole('option').count(), 0);
  await search.press('Enter');
  assert.deepEqual(await getGraph(), withAttractor);
  await search.press('Control+z');
  assert.deepEqual(await getGraph(), withAttractor);
  await search.press('Escape');
  assert.equal(await search.getAttribute('aria-expanded'), 'false');
  checks.push('empty search and text undo never edit the graph');

  await search.fill(added.id);
  await search.press('Enter');
  const addedHeader = await workspace.locator(`[data-node-id="${added.id}"] .operator-node-header`).boundingBox();
  const start = { x: addedHeader.x + addedHeader.width / 2, y: addedHeader.y + addedHeader.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 80, start.y + 40, { steps: 4 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual(await getGraph(), withAttractor);
  const restored = await workspace.locator(`.operator-node[data-node-id="${added.id}"]`).evaluate((element) => ({ x: parseFloat(element.style.left), y: parseFloat(element.style.top) }));
  assert.deepEqual(restored, { x: added.position.x + 70, y: added.position.y + 70 });
  checks.push('Escape rolls back an in-progress drag');

  const beforePan = await getView();
  await page.mouse.move(start.x, start.y);
  await page.keyboard.down('Space');
  await page.mouse.down();
  await page.mouse.move(start.x + 65, start.y + 35, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  const afterPan = await getView();
  near(afterPan.x - beforePan.x, 65);
  near(afterPan.y - beforePan.y, 35);
  assert.deepEqual(await getGraph(), withAttractor);
  checks.push('Space-drag pans from a node without moving it');

  await viewport.press('Home');
  const output = workspace.locator('.operator-port-dot.output[data-node-id="particle-render"][data-port-id="color"]');
  const input = workspace.locator('.operator-port-dot.input[data-node-id="viewport-output"][data-port-id="color"]');
  const outputBox = await output.boundingBox();
  const inputBox = await input.boundingBox();
  await page.mouse.move(outputBox.x + outputBox.width / 2, outputBox.y + outputBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(inputBox.x + inputBox.width / 2, inputBox.y + inputBox.height / 2, { steps: 10 });
  await page.mouse.up();
  const connected = await getGraph();
  assert.ok(connected.edges.some((edge) => edge.from.node === 'particle-render' && edge.to.node === 'viewport-output'));
  assert.equal(connected.edges.some((edge) => edge.id === 'dof-to-viewport'), false);
  await viewport.press('Control+z');
  assert.deepEqual(await getGraph(), withAttractor);
  checks.push('port dragging and input replacement work at fitted zoom');

  // A project/API replacement invalidates old undo, rather than resurrecting another graph.
  await page.getByRole('tab', { name: '布局', exact: true }).click();
  await page.evaluate(() => window.particleStudio.resetOperatorGraph());
  await page.getByRole('tab', { name: '图谱', exact: true }).click();
  assert.equal(await page.locator('#operatorGraphUndo').isEnabled(), false);
  assert.equal((await getGraph()).nodes.length, original.nodes.length);
  checks.push('external graph replacement starts a clean history');

  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    await page.getByRole('button', { name: '适配全图（Home）' }).click();
    const layout = await workspace.evaluate((element) => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }));
    assert.ok(layout.scrollWidth <= layout.width + 1, JSON.stringify(layout));
    await search.fill('glow');
    await search.press('Enter');
    if (captureScreenshots) {
      await page.screenshot({ path: path.join(outputDir, `graph-${width}.png`) });
    }
  }
  checks.push('desktop and compact layouts remain within workspace');
  assert.deepEqual(errors, []);
  const result = { passed: checks.length, checks, errors, screenshotsCaptured: captureScreenshots };
  await writeFile(path.join(outputDir, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  await app?.close();
}
