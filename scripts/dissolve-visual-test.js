import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import { _electron as electron } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appRootIndex = process.argv.indexOf('--app-root');
const appRoot = appRootIndex < 0 ? root : path.resolve(process.argv[appRootIndex + 1]);
const label = process.argv.includes('--before') ? 'before' : 'after';
const output = path.join(root, 'verification', 'dissolve-v2', label);
const env = { ...process.env };
env.PARTICLE_STUDIO_AUTOMATION = '0';
delete env.ELECTRON_RUN_AS_NODE;
const errors = [];
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'profile-'));
const app = await electron.launch({
  executablePath: path.join(root, 'node_modules/electron/dist/electron.exe'),
  args: [appRoot, `--user-data-dir=${profile}`], cwd: root, env, timeout: 60000
});
try {
  await mkdir(output, { recursive: true });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // Reproducible surface sampling across builds; never changes the production RNG.
  await page.addInitScript(() => {
    let seed = 123456;
    Math.random = () => { seed = Math.imul(1664525, seed) + 1013904223 | 0; return (seed >>> 0) / 4294967296; };
  });
  await page.reload();
  await page.waitForFunction(() => window.particleStudio?.isReady(), null, { timeout: 90000 });
  await page.evaluate(async () => {
    const studio = window.particleStudio;
    studio.setQualityMode('high', { persist: false });
    studio.setCameraViewLocked(true);
    studio.setCameraSettings({ dofEnabled: false }, false);
    studio.setCameraSnapshot({ position: [0, 0.35, 6.2], target: [0, 0.35, 0] }, { pose: true });
    studio.setExportResolution(960, 540, 24);
    await studio.setOptions({
      particleCount: 100000, particleizeProgress: 1, growth: 1,
      pointSize: 0.85, edgeFeather: 0.75, sizeRandom: 0.22,
      glowRadius: 45, glowExposure: 0.45, flowCharacter: 0.28,
      flowDirectionPreset: 'right', dissolveDirectionX: 1, dissolveDirectionY: 0, dissolveDirectionZ: 0,
      spread: 0, speed: 0, autoRotate: false
    }, true);
    studio.setCameraSnapshot({ position: [0.7, -0.5, 8], target: [0.7, -0.5, 0] }, { pose: true });
  });
  const timings = [];
  for (const style of ['fluid-ribbon', 'weathered-dust', 'energy-burst']) {
    await page.evaluate((style) => {
      const select = document.querySelector('#flowStyle');
      select.value = style;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }, style);
    for (const progress of [0, 0.35, 0.6, 0.82, 1]) {
      const started = Date.now();
      const frame = await page.evaluate((progress) => window.particleStudio.renderFrame(1, progress, 1), progress);
      assert.match(frame, /^data:image\/png;base64,/);
      await writeFile(path.join(output, `${style}-${progress}.png`), Buffer.from(frame.split(',')[1], 'base64'));
      const pixels = await page.evaluate(async (src) => {
        const image = new Image(); image.src = src; await image.decode();
        const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
        const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
        let lit = 0;
        for (let i = 0; i < data.length; i += 4) if (Math.max(data[i], data[i + 1], data[i + 2]) > 5) lit++;
        return lit;
      }, frame);
      if (progress === 0) assert.ok(pixels > 500, `${style} must render the intact model`);
      if (progress === 1) assert.equal(pixels, 0, `${style} must fully disappear`);
      timings.push({ style, progress, milliseconds: Date.now() - started, litPixels: pixels });
    }
  }
  if (process.argv.includes('--video')) {
    const frameDir = path.join(output, 'frames');
    await mkdir(frameDir, { recursive: true });
    await page.evaluate(async () => {
      const select = document.querySelector('#flowStyle');
      select.value = 'fluid-ribbon'; select.dispatchEvent(new Event('change', { bubbles: true }));
      await window.particleStudio.setOptions({ speed: 0.55 }, true);
    });
    for (let frame = 0; frame < 96; frame++) {
      const data = await page.evaluate((frame) => window.particleStudio.renderFrame(frame / 24, frame / 95, frame / 24), frame);
      await writeFile(path.join(frameDir, `frame-${String(frame).padStart(3, '0')}.png`), Buffer.from(data.split(',')[1], 'base64'));
    }
    const encode = spawnSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-framerate', '24', '-i', path.join(frameDir, 'frame-%03d.png'), '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(output, 'dissolve.mp4')], { windowsHide: true, encoding: 'utf8' });
    assert.equal(encode.status, 0, encode.stderr);
  }
  assert.deepEqual(errors, []);
  const result = { ok: true, label, errors, timings, options: await page.evaluate(() => window.particleStudio.getOptions()) };
  await writeFile(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ ok: true, label, timings, output }, null, 2));
} finally {
  await app.close();
}
