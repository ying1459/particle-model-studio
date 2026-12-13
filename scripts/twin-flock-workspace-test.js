import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { preview } from 'vite';

const out = 'verification/particle-p0';
await mkdir(out, { recursive: true });
const server = await preview({ preview: { host: '127.0.0.1', open: false }, logLevel: 'error' });
let browser;
const errors = [];
try {
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', event => {
    if (/GL_INVALID|Shader Error|runtime failed/.test(event.text())) errors.push(event.text());
  });
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.particleStudio?.isReady(), null, { timeout: 90000 });
  const click = selector => page.locator(selector).click();
  const graph = () => click('[data-workspace-mode="graph"]');
  const snap = name => page.screenshot({ path: out + '/' + name + '.png' });
  await graph();
  await snap('entry');
  await click('#operatorGraphFlock');
  await page.waitForFunction(() => particleStudio.getOperatorRuntimeStats().resources?.resources
    ?.some(r => r.metadata?.stage === 'particle-feedback' && r.metadata.computeSteps > 10));
  await snap('live');
  await graph();
  const stage = page.locator('[aria-label="群集调节"]');
  await stage.selectOption('twin-color');
  assert.equal(await page.locator('[data-param-key="colorLow"]').getAttribute('type'), 'color');
  await snap('color');
  await stage.selectOption('twin-flock');
  const radius = page.locator('[data-param-key="radius"]');
  await radius.fill('0.35');
  await radius.press('Tab');
  await snap('flock');
  const getGraph = () => page.evaluate(() => particleStudio.getOperatorGraph());
  assert.equal((await getGraph()).nodes.find(n => n.id === 'twin-flock').params.radius, 0.35);
  await click('#operatorGraphUndo');
  await click('#operatorGraphUndo');
  assert.equal((await getGraph()).metadata.mode, 'creator');
  await click('#operatorGraphRedo');
  assert.equal((await getGraph()).metadata.recipe, 'twin-flock');
  await page.setViewportSize({ width: 1000, height: 720 });
  await stage.selectOption('particle-feedback');
  await snap('compact');
  await click('[data-workspace-mode="layout"]');
  const result = await page.evaluate(async () => {
    const s = particleStudio;
    s.setExportResolution(960, 540, 24);
    const project = s.captureProject();
    s.resetOperatorGraph();
    await s.applyProject(project);
    const restored = s.getOperatorGraph();
    const render = () => {
      let frame;
      for (let i = 0; i <= 8; i++) frame = s.renderFrame(i / 10, undefined, 0);
      return frame;
    };
    const on = render();
    const stats = s.getOperatorRuntimeStats();
    const feedback = stats.resources.resources.find(r => r.producerNodeId === 'particle-feedback').metadata;
    const offGraph = structuredClone(restored);
    offGraph.nodes.find(n => n.id === 'twin-flock').bypass = true;
    s.setOperatorGraph(offGraph);
    const off = render();
    const pixels = async data => {
      const img = new Image();
      img.src = data;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width; canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(0, 0, img.width, img.height).data;
    };
    const a = await pixels(on), b = await pixels(off);
    let blue = 0, orange = 0, changed = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i + 2] - a[i] > 40) blue++;
      if (a[i] - a[i + 2] > 40) orange++;
      if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 2] - b[i + 2]) > 20) changed++;
    }
    return { on, off, feedback, blue, orange, changed, recipe: restored.metadata.recipe };
  });
  const { on, off, ...summary } = result;
  for (const [key, data] of Object.entries({ on, off })) {
    await writeFile(out + '/flock-' + key + '.png', Buffer.from(data.split(',')[1], 'base64'));
  }
  await writeFile(out + '/runtime.json', JSON.stringify({ ...summary, errors }, null, 2));
  assert.deepEqual(errors, []);
  assert.equal(summary.recipe, 'twin-flock');
  assert.equal(summary.feedback.emitterCount, 2);
  assert.equal(summary.feedback.neighborGrid, 64);
  assert.deepEqual(summary.feedback.particleAttributes, ['weight', 'width', 'stream']);
  assert.ok(summary.blue > 100 && summary.orange > 100 && summary.changed > 100, JSON.stringify(summary));
  console.log({ blue: summary.blue, orange: summary.orange, changed: summary.changed });
} finally {
  await browser?.close();
  server.httpServer.close();
}
