import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', hmr: false, watch: null }, logLevel: 'error' });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', event => {
    if (event.type() === 'error' || event.text().includes('GL_INVALID')) {
      errors.push(event.text()); console.error(event.text());
    }
  });
  await page.route('**/flock-check.html', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><link rel="icon" href="data:,">'
  }));
  await page.goto(server.resolvedUrls.local[0] + 'flock-check.html');
  const result = await page.evaluate(async () => {
    const THREE = await import('/node_modules/three/build/three.module.js');
    const { GpuParticleFeedbackManager } = await import('/src/core/gpu-particle-feedback.js');
    const renderer = new THREE.WebGLRenderer();
    const manager = new GpuParticleFeedbackManager();
    const run = (xs, options, time = 0.1) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(xs.flatMap(x => [x,0,0]), 3));
      const params = {
        drag: 0, damping: 0, turbulence: 0, curl: 0, forceX: 0, forceY: 0, forceZ: 0,
        attraction: 0, maxVelocity: 10, substeps: 1, ...options
      };
      const step = t => manager.step({ renderer, geometry, count: xs.length, time: t, params });
      step(0);
      const report = step(time);
      if (!report.enabled) throw new Error(report.error || report.reason);
      const state = [...manager.getRendererStates(renderer).values()][0];
      const read = variable => {
        const data = new Float32Array(report.texelCount * 4);
        renderer.readRenderTargetPixels(state.gpuCompute.getCurrentRenderTarget(variable), 0, 0, report.width, report.height, data);
        return xs.map((_,i) => data[i * 4]);
      };
      const sample = { x: read(state.positionVariable), vx: read(state.velocityVariable), grid: report.neighborGrid };
      geometry.dispose();
      return sample;
    };
    const directions = [-1, 1].map(d => ({ directionX: d, directionY: 0, speed: 1, spread: 0, offsetX: d * 0.2 }));
    const emitters = run([0,0,0,0,0], { emitters: directions });
    const mass = run([0,0], { forceX: 1, attributes: [{ target: 'mass', source: 'index', outputMin: 1, outputMax: 4 }] });
    const flock = { radius: 1, separation: 3, cohesion: 0, alignment: 0 };
    const separate = run([0.1,0.2], { flock });
    const attract = run([-0.3,0.3], { flock: { ...flock, separation: 0, cohesion: 2 } });
    const align = run([0.1,0.2], { emitters: directions, flock: { ...flock, separation: 0, alignment: 2 } });
    const free = run([0.1,0.2], { emitters: directions });
    const isolated = run([-1,1], { flock });
    const unborn = run([0,0.1], { flock, emitters: [{}, { startTime: 1 }] });
    const disabled = run([0.1,0.2], { flock: { ...flock, enabled: false } });
    manager.disposeRenderer(renderer);
    const targets = renderer.info.memory.textures;
    renderer.dispose();
    return { emitters, mass, separate, attract, align, free, isolated, unborn, disabled, targets };
  });
  console.log(JSON.stringify(result));
  assert.deepEqual(errors, []);
  assert.ok(result.emitters.x.every((x,i) => (i % 2 ? x : -x) > 0.25));
  assert.ok(Math.abs(result.mass.vx[0] / result.mass.vx[1] - 4) < 0.001);
  assert.equal(result.separate.grid, 64);
  assert.ok(result.separate.vx[0] < -0.01 && result.separate.vx[1] > 0.01);
  assert.ok(result.attract.vx[0] > 0.01 && result.attract.vx[1] < -0.01);
  assert.ok(result.align.vx[0] > result.free.vx[0] && result.align.vx[1] < result.free.vx[1]);
  assert.deepEqual(result.isolated.vx, [0,0]);
  assert.deepEqual(result.unborn.vx, [0,0]);
  assert.deepEqual(result.disabled.vx, [0,0]);
  assert.equal(result.disabled.grid, 0);
  assert.equal(result.targets, 0);
} finally {
  await browser?.close();
  await server.close();
}
