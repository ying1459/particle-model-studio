import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const out = path.resolve(process.argv[2] || 'verification/workspace-chrome');
await mkdir(out, { recursive: true });
const server = await createServer({ server: { host: '127.0.0.1', open: false, hmr: false }, logLevel: 'error' });
let browser;
const results = { errors: [], screenshots: [] };
try {
  await server.listen();
  browser = await chromium.launch({ channel: 'chrome' });
  results.chrome = browser.version();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', error => results.errors.push(error.message));
  const el = selector => page.locator(selector);
  const click = selector => el(selector).click();
  const mode = name => click(`[data-workspace-mode="${name}"]`);
  const prop = name => click(`[data-property-tab="${name}"]`);
  const menu = async (group, command) => {
    await click('#workspace-menu-' + group);
    await click(`[data-command="${command}"]`);
  };
  const snap = async name => {
    await page.mouse.move(6, 5);
    await page.screenshot({ path: path.join(out, name + '.png'), animations: 'disabled' });
    results.screenshots.push(name);
  };
  const verifyTimeline = async () => {
    const geometry = await page.evaluate(() => {
      const rect = s => document.querySelector(s).getBoundingClientRect();
      const controls = rect('.workspace-timeline-controls');
      const dock = rect('.workspace-timeline-dock');
      return {
        gap: controls.top - rect('#timeline').bottom,
        bottom: dock.bottom - Math.max(rect('#duration').bottom, rect('#clearKeyframes').bottom),
        hudGap: dock.top - rect('.hud').bottom
      };
    });
    assert.ok(Object.values(geometry).every(n => n >= 0), JSON.stringify(geometry));
    return geometry;
  };

  await page.goto(server.resolvedUrls.local[0], { timeout: 90000 });
  await page.waitForFunction(() => window.particleStudio?.isReady(), null, { timeout: 90000 });
  await snap('layout');
  for (const tab of await el('[data-property-tab]').evaluateAll(nodes => nodes.map(n => n.dataset.propertyTab))) {
    await prop(tab);
    await snap('panel-' + tab);
  }
  await prop('dissolve');
  const flow = () => page.evaluate(() => {
    const { dissolve, pointSize, speed, glowExposure } = window.particleStudio.getOptions();
    return { dissolve, pointSize, speed, glowExposure };
  });
  results.initial = await flow();
  await click('#previewFlow');
  results.preview = await flow();
  assert.equal(await el('#dissolveValue').inputValue(), '0.45');
  assert.equal(await el('#speedValue').inputValue(), '0.55');
  assert.match(await el('#flowPreviewHint').innerText(), /Ctrl\+Z/);
  await snap('preview');
  await click('#toggleFlowMotion');
  assert.equal((await flow()).speed, 0);
  await click('#toggleFlowMotion');
  assert.equal((await flow()).speed, results.preview.speed);
  await menu('edit', 'undo');
  await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('已撤销：'));
  results.undo = await flow();
  assert.equal(results.undo.speed, 0);
  await menu('help', 'guide');
  await snap('help');
  await page.keyboard.press('Escape');

  await mode('graph');
  await snap('graph');
  const search = el('#operatorGraphSearch');
  await search.fill('辉光');
  await snap('graph-search');
  await search.press('Enter');
  assert.equal(await el('.operator-node.selected').getAttribute('data-node-id'), 'multi-glow');
  await snap('graph-focus');

  await mode('composite');
  await snap('composite');
  await click('[data-action="demo"]');
  await page.waitForFunction(() => !particleStudio.getCompositeStats().exporting &&
    particleStudio.getLiveCompositeDocument().graph.nodes.some(node => node.id === 'fx-preview'));
  await click('[data-action="next-frame"]');
  assert.equal(await el('.lc-current-frame').inputValue(), '2');
  await page.waitForFunction(() => particleStudio.getCompositeStats().render?.time > 0);
  await snap('composite-demo');
  await el('.lc-preview-mode').selectOption('plate');
  await page.waitForFunction(() => particleStudio.getCompositeStats().render?.target === 'plate');
  await snap('composite-plate');
  await el('.lc-preview-mode').selectOption('output');
  await page.waitForFunction(() => particleStudio.getCompositeStats().render?.target === 'output');
  await click('[data-action="graph-only"]');
  await snap('composite-graph');
  await click('[data-action="graph-only"]');
  assert.ok(await el('[data-action="video"]').isDisabled());
  await menu('render', 'output-settings');
  await snap('composite-actions');
  await click('#workspace-menu-render');
  await snap('composite-render');
  assert.ok(await el('[data-command="video"]').isDisabled());
  const compositePng = page.waitForEvent('download');
  await click('[data-command="png"]');
  await (await compositePng).saveAs(path.join(out, 'composite-frame.png'));
  assert.ok(await el('[data-action="video"]').isDisabled(), 'PNG completion must not enable desktop-only video');

  await mode('animation');
  await snap('animation');
  await click('#workspaceAddCameraKey');
  await el('#workspaceCurrentFrame').fill('31');
  await el('#workspaceCurrentFrame').press('Tab');
  await click('#workspaceAddDissolveKey');
  await click('#workspaceTimeStart');
  await click('#workspaceNextKey');
  assert.equal(await el('#workspaceCurrentFrame').inputValue(), '31');
  await snap('animation-keys');

  await mode('output');
  await snap('output');
  await click('#workspacePreset1080x1920');
  await snap('output-portrait');
  await el('#exportFormat').selectOption('mp4-360');
  await snap('output-360');
  await el('#exportWidth').fill('2048');
  await el('#exportWidth').press('Tab');
  assert.equal(await el('#exportHeight').inputValue(), '1024');
  assert.ok(!await el('#exportHeight').isEditable());
  results.panorama = await el('#workspaceOutputSummary').textContent();
  assert.match(results.panorama, /2048 × 1024/);
  assert.match(await el('#cameraPreviewInfo').textContent(), /2048 x 1024/);
  // A resized cube used to leave correct labels but a completely black scene.
  results.panoramaPixels = await page.evaluate(async () => {
    const countLit = async src => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 256;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0, 512, 256);
      const { data } = ctx.getImageData(0, 0, 512, 256);
      let lit = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 45) lit++;
      return lit;
    };
    return {
      preview: await countLit(particleStudio.captureCameraPreview()),
      frame: await countLit(particleStudio.capturePng())
    };
  });
  await snap('panorama-manual');
  assert.ok(results.panoramaPixels.preview > 50 && results.panoramaPixels.frame > 50, JSON.stringify(results.panoramaPixels));
  await el('#exportFormat').selectOption('mp4');
  assert.ok(await el('#exportHeight').isEditable());
  await click('#workspacePreset1080x1080');
  const download = page.waitForEvent('download');
  await menu('render', 'png');
  const pngPath = path.join(out, 'frame.png');
  await (await download).saveAs(pngPath);
  const png = await readFile(pngPath);
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1080, 1080]);

  await page.setViewportSize({ width: 1000, height: 720 });
  for (const name of ['layout', 'animation', 'output', 'graph', 'composite']) {
    await mode(name);
    await snap('small-' + name);
    if (name !== 'graph' && name !== 'composite') results[name] = await verifyTimeline();
    if (name === 'graph') {
      results.statusWidth = (await el('#operatorGraphStatus').boundingBox()).width;
      assert.ok(results.statusWidth > 120);
      for (const selector of ['#operatorGraphSync', '#operatorGraphValidate']) {
        const box = await el(selector).boundingBox();
        await el(selector).click({ position: { x: box.width - 10, y: box.height / 2 }, timeout: 5000 });
      }
      assert.equal(await el('#panelToggle').getAttribute('aria-expanded'), 'true');
      assert.match(await el('#operatorGraphStatus').innerText(), /验证通过/);
    }
  }
  await mode('layout');
  await prop('dissolve');
  await snap('small-dissolve');
  assert.deepEqual(results.errors, []);
  console.log(JSON.stringify(results, null, 2));
} finally {
  await writeFile(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
  await browser?.close();
  await server.close();
}
