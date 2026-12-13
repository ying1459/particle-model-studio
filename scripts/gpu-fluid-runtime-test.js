import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({
  server: { host: '127.0.0.1', hmr: false, watch: null },
  optimizeDeps: { entries: ['src/core/gpu-particle-feedback.js'] }, logLevel: 'error'
});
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
  await page.route('**/fluid.html', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><link rel="icon" href="data:,">'
  }));
  await page.goto(server.resolvedUrls.local[0] + 'fluid.html');
  const result = await page.evaluate(async () => {
    const THREE = await import('/node_modules/three/build/three.module.js');
    const { GpuParticleFeedbackManager } = await import('/src/core/gpu-particle-feedback.js');
    const renderer = new THREE.WebGLRenderer();
    const manager = new GpuParticleFeedbackManager();
    const make = (xyz, opts = {}) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
      geometry.userData.freeParticles = true;
      const params = {
        timeSource: 'timeline', drag: 0, damping: 0, turbulence: 0, curl: 0, forceX: 0,
        forceY: 0, forceZ: 0, attraction: 0, maxVelocity: 10, substeps: 1, ...opts
      };
      const render = frame => {
        const report = manager.step({ renderer, geometry, count: xyz.length / 3, time: frame / 30, params });
        if (!report.enabled) throw new Error(report.error || report.reason);
        const state = [...manager.getRendererStates(renderer).values()][0];
        const read = target => {
          const array = new Float32Array(target.width * target.height * 4);
          renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, array);
          if (!array.every(Number.isFinite)) throw new Error('Nonfinite GPU output.');
          return array;
        };
        const position = read(state.gpuCompute.getCurrentRenderTarget(state.positionVariable));
        const velocity = read(state.gpuCompute.getCurrentRenderTarget(state.velocityVariable));
        return { state, report, position, velocity, read };
      };
      return { render, params, geometry };
    };
    const run = (p, opts, frame) => {
      const model = make(p, opts);
      const out = model.render(frame);
      model.geometry.dispose();
      return out;
    };
    const jets = [];
    for (let i = 0; i < 845; i++) jets.push(Math.sin(i*0.63)*0.25,Math.cos(i*0.5)*0.24,Math.sin(i*0.73)*0.3);
    const params = { emitter: { speed: 1.8, spread: 0 }, fluid: {
      pressureIterations: 18, coupling: 6, injection: 12, stirring: 0, buoyancy: 0.2, vorticity: 7
    }};
    const { render, geometry } = make(jets, params);
    geometry.setAttribute('aLaunchVelocity', new THREE.Float32BufferAttribute(jets, 3));
    const { state, report, position, read } = render(3);
    const grid = state.fluid;
    if (!grid) throw new Error('Float blend is required to test the fluid solver.');
    const n = grid.size;
    const field = read(grid.field);
    // Verify the finite-volume flux after projection, not just a change in color.
    const div = new Float32Array(n ** 3);
    const gl = renderer.getContext();
    renderer.setRenderTarget(grid.div);
    gl.readPixels(0, 0, grid.div.width, grid.div.height, gl.RED, gl.FLOAT, div);
    renderer.setRenderTarget(null);
    const at = (x,y,z) => ((y + n * Math.floor(z/8)) * 8*n + x + n * (z%8));
    let before = 0, after = 0, dye = 0, maxDye = 0, motion = 0;
    for (let z=0; z<n; z++) for (let y=0; y<n; y++) for (let x=0; x<n; x++) {
      const i = at(x,y,z), k = i*4;
      const flux = field[k] + field[k+1] + field[k+2]
        - (x ? field[4*at(x-1,y,z)] : 0) - (y ? field[4*at(x,y-1,z)+1] : 0)
        - (z ? field[4*at(x,y,z-1)+2] : 0);
      before += div[i] ** 2;
      after += flux ** 2;
      dye += field[k+3];
      maxDye = Math.max(maxDye, field[k+3]);
      motion += Math.hypot(field[k],field[k+1],field[k+2]);
    }
    const seeking = render(12).report.pendingTicks;
    render(0);
    render(1);
    const repeat = render(3);
    const replayError = repeat.position.reduce((e,v,i) => Math.max(e, Math.abs(v-position[i])),0);
    const coupled = repeat.velocity.slice();
    const disabledVortex = run(jets, { ...params, fluid: { ...params.fluid, vorticity: 0 } }, 3);
    const enhanced = run(jets, params, 3);
    const diff = (a,b) => a.reduce((s,v,i) => s+Math.abs(v-b[i]),0);
    const vortexDelta = diff(enhanced.velocity,disabledVortex.velocity);
    const free = run(jets, { ...params, fluid: null },3);
    const delta = diff(enhanced.velocity, free.velocity);
    const launch = diff(enhanced.velocity,coupled);
    const dead = run(jets, { ...params, emitter: { startTime: 2 } }, 1);
    const deadDye = read(dead.state.fluid.field).reduce((sum,v,i) => i%4===3 ? sum+v : sum,0);
    const grids = [48,64].map(gridSize =>
      run([0,0,0], { fluid: { gridSize, pressureIterations: 3 } },1).report.fluidGrid);
    const inside = run([0.99,0,0], { sphere: { radius: 1, restitution: 0.8 },
      emitter: { directionX:1, directionY:0, speed:2, spread:0 } },1);
    const outside = run([0,0,0], { sphere: { radius: 1, side:'outside' } },0);
    const spin = run([0.5,0,0], { vortices: [{ spin: 1, radius: 1 }] },1);
    const extension = renderer.extensions.has;
    renderer.extensions.has = name => name !== 'EXT_float_blend' && extension.call(renderer.extensions, name);
    const fallback = run([0,0,0], params, 1).report;
    renderer.extensions.has = extension;
    geometry.dispose();
    manager.disposeRenderer(renderer);
    const targets = renderer.info.memory.textures;
    renderer.dispose();
    return {
      n, grids, frames:report.fluidFrames, divergence: [Math.sqrt(before),Math.sqrt(after)],
      dye, maxDye, motion, deadDye, delta, vortexDelta, replayError, seeking, launch,
      inside:[inside.position[0],inside.velocity[0]], outside:outside.position[1], spin:spin.velocity[1],
      unavailable:fallback.fluidUnavailable && fallback.enabled, targets
    };
  });
  console.log(JSON.stringify(result));
  assert.deepEqual(errors, []);
  assert.equal(result.n,32);
  assert.deepEqual(result.grids,[48,64]);
  assert.equal(result.frames,4);
  assert.ok(result.divergence[0] > 0 && result.divergence[1] < 0.6*result.divergence[0]);
  assert.ok(result.motion > 0.5 && result.dye > 0.5 && result.maxDye <= 1);
  assert.equal(result.deadDye,0);
  assert.ok(result.delta > 0.1 && result.vortexDelta > 0.01 && result.launch > 0.1);
  assert.ok(result.replayError < 1e-5);
  assert.equal(result.seeking, 5);
  assert.ok(result.inside[0] <= 1 && result.inside[1] < 0);
  assert.equal(result.outside,1);
  assert.ok(result.spin > 0);
  assert.equal(result.unavailable,true);
  assert.equal(result.targets,0);
} finally {
  await browser?.close();
  await server.close();
}
