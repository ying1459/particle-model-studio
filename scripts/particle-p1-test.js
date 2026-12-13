import test from 'node:test';
import assert from 'node:assert/strict';
import { createFreeParticleGeometry, emitterPaths, FREE_PARTICLE_PRESETS, normalizeParticleSource, PARTICLE_SHAPES, sanitizePaths } from '../src/core/free-particle-source.js';
import { freeParticleScene } from '../src/core/free-particle-recipes.js';
import { createCreatorOperatorGraph, validateOperatorGraph } from '../src/core/operator-graph.js';
import { getGpuParticleLifecycleSample, normalizeGpuParticleFeedbackParams } from '../src/core/gpu-particle-feedback.js';
import { resolveParticleSimulationModifiers } from '../src/core/particle-simulation-modifiers.js';
import { ribbonParticleIndex } from '../src/core/gpu-particle-ribbons.js';

test('free scenes have no asset or mesh dependencies and serialize to a small graph', () => {
  for (const preset of Object.keys(FREE_PARTICLE_PRESETS)) {
    const document = freeParticleScene(preset);
    assert.ok(JSON.stringify(document).length<25000);
    const { scene, operatorGraph:g } = JSON.parse(JSON.stringify(document));
    assert.equal(scene.model,undefined);
    assert.equal(scene.sceneModels,undefined);
    assert.equal(scene.videoPlanes,undefined);
    assert.ok(!JSON.stringify(scene).includes('modelAnimProgress'));
    assert.equal(g.nodes[0].type,'source.free-particles');
    assert.ok(!g.nodes.some(n => n.type==='asset.model-input' || n.type==='geometry.particle-sampler'));
    assert.equal(validateOperatorGraph(g).valid,true);
    assert.equal(g.nodes.find(n=>n.id==='particle-feedback').params.timeSource,'timeline');
    assert.ok(g.nodes.some(n=>n.type==='simulation.fluid' && n.params.enabled));
    assert.equal(scene.particleSource.preset,preset);
  }
  assert.equal(createCreatorOperatorGraph().nodes[0].type,'asset.model-input');
});

test('all initial distributions are finite and deterministic including degenerate widths', () => {
  for (const shape of Object.keys(PARTICLE_SHAPES)) {
    const a = createFreeParticleGeometry({shape,seed:9},1400);
    const b = createFreeParticleGeometry({shape,seed:9},2400);
    const c = createFreeParticleGeometry({shape,seed:10,width:0},1400);
    assert.equal(a.index,null);
    assert.equal(a.attributes.position.count,1400);
    for (const key of Object.keys(a.attributes)) {
      const buf = a.attributes[key].array;
      assert.ok(buf.every(Number.isFinite) && c.attributes[key].array.every(Number.isFinite),shape+':'+key);
      assert.deepEqual(buf,b.attributes[key].array.subarray(0,buf.length));
    }
    assert.notDeepEqual(a.attributes.position.array,c.attributes.position.array);
    assert.ok(a.userData.freeParticles);
    a.dispose();b.dispose();c.dispose();
  }
  assert.deepEqual(normalizeParticleSource({preset:'__proto__',rotation:Infinity}),normalizeParticleSource({}));
});

test('drawn strokes and editable jets are bounded, persistent and independent of the defaults', () => {
  assert.deepEqual(sanitizePaths([null,[null,[0,0],[0,0],[1,2],[Infinity,0]],[[-4,0],[0,8]]]),
    [[[0,0],[1,2]],[[-2,0],[0,2]]]);
  const strokes = [[[0,0],[0.5,0.2],[1,-0.2]]];
  const source = normalizeParticleSource({shape:'strokes',strokes});
  const copy = JSON.parse(JSON.stringify(source));
  const geometry = createFreeParticleGeometry(copy,32);
  assert.ok(geometry.attributes.aLaunchVelocity.array.some(x=>Math.abs(x)>0.1));
  assert.deepEqual(emitterPaths(copy),strokes);
  const mist = emitterPaths({},true);
  mist[0][0][0] += 0.1;
  assert.notDeepEqual(emitterPaths({},true),mist);
  assert.deepEqual(emitterPaths({mistPaths:mist},true),sanitizePaths(mist));
  geometry.dispose();
});

test('smoke has a black lead-in and a continuous balanced emitter', () => {
  const { scene,operatorGraph } = freeParticleScene('smoke');
  const params = id => operatorGraph.nodes.find(node => node.id===id).params;
  const profile = {emitter:params('particle-emitter'),birthLife:params('particle-birth-life')};
  assert.equal(profile.emitter.startTime,0.8);
  assert.equal(profile.emitter.rate*profile.birthLife.lifetimeMin,scene.options.particleCount);
  assert.equal(params('particle-render').blendMode,'vapor');
  assert.equal(params('particle-convection').enabled,true);
  const at = time => Array.from({length:256},(_,i)=>getGpuParticleLifecycleSample(i,scene.options.particleCount,time,profile).active);
  assert.equal(at(0.79).some(Boolean),false);
  assert.ok(at(3).filter(Boolean).length>30);
  assert.ok(at(10).every(Boolean));
  assert.equal(scene.exportSettings.fps*scene.cameraAnimation.duration,360);
});

test('disabled fluid, sphere and convection do not affect old feedback graphs', () => {
  const old = normalizeGpuParticleFeedbackParams({});
  assert.equal(old.fluid,null);
  assert.equal(old.sphere,null);
  assert.equal(old.convection,null);
  const {params} = resolveParticleSimulationModifiers({},[
    {kind:'fluid',params:{gridSize:48,pressureIterations:-7}},
    {kind:'fluid',params:{enabled:false,gridSize:64}},
    {kind:'convection',params:{diffusion:Infinity,plumeWidth:0}},
    {kind:'sphere',params:{rimWidth:10,radius:0,side:'outside'}},
    {kind:'trail',params:{style:'ribbon',strands:1e7}},
    ...Array.from({length:6},()=>({kind:'vortex',params:{axisX:0,axisY:0,axisZ:0}}))
  ]);
  const p=normalizeGpuParticleFeedbackParams(params);
  assert.equal(p.fluid.gridSize,48);assert.equal(p.fluid.pressureIterations,1);
  assert.equal(p.convection.plumeWidth,0.1);
  assert.equal(p.sphere.rimWidth,1); assert.equal(p.sphere.side,'outside');
  assert.equal(p.vortices.length,4); assert.equal(p.vortices[0].axisZ,1);
  assert.equal(p.trail.strands,120000);
});

test('compact ribbon history does not alias parallel emission channels', () => {
  for (const stride of [1,2,3,4,8,13,64]) {
    const ids = Array.from({length:1000},(_,i)=>ribbonParticleIndex(i,stride));
    assert.ok(ids.every((id,i)=>id>=i*stride && id<(i+1)*stride));
    assert.equal(new Set(ids).size,ids.length);
    assert.equal(new Set(ids.map(id=>id%4)).size,4);
  }
});
