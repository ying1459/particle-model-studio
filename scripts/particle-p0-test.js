import assert from 'node:assert/strict';
import test from 'node:test';
import { createCreatorOperatorGraph, compileOperatorGraph } from '../src/core/operator-graph.js';
import { createTwinFlockGraph, OperatorGraphHistory } from '../src/core/operator-graph-edit.js';
import { bakeParticleAttributes, packEmitters } from '../src/core/particle-attributes.js';
import { resolveParticleSimulationModifiers, normalizeAttributeParams, normalizeFlockParams } from '../src/core/particle-simulation-modifiers.js';
import { getGpuParticleLifecycleSample, normalizeGpuParticleFeedbackParams } from '../src/core/gpu-particle-feedback.js';

const sources = [
  { kind: 'emitter', nodeId: 'left', params: { offsetX: -0.5, startTime: 0, speed: 0.2 } },
  { kind: 'emitter', nodeId: 'off', params: { enabled: false } },
  { kind: 'emitter', nodeId: 'right', params: { offsetX: 0.5, startTime: 1, mode: 'burst', burstCount: 2 } }
];

test('unmarked graphs retain last-emitter semantics; parallel mode divides one reservoir', () => {
  const before = structuredClone(sources);
  const legacy = resolveParticleSimulationModifiers({}, sources).params;
  assert.equal(normalizeGpuParticleFeedbackParams(legacy).emitters.length, 1);
  assert.equal(getGpuParticleLifecycleSample(0, 5, 0, legacy).emitterNodeId, 'right');
  const params = resolveParticleSimulationModifiers({ emitterPolicy: 'parallel' }, sources).params;
  const samples = time => Array.from({ length: 5 }, (_, i) => getGpuParticleLifecycleSample(i, 5, time, params));
  assert.deepEqual(samples(0).map(p => p.capacity), [3,2,3,2,3]);
  assert.deepEqual(samples(0).map(p => p.active), [true,false,true,false,true]);
  assert.ok(samples(1.1).every(p => p.active));
  assert.equal(getGpuParticleLifecycleSample(5, 5, 1.1, params).active, false);
  const table = packEmitters(params.emitters);
  assert.equal(table.length, 32);
  assert.equal(table[12], -0.5);
  assert.equal(table[28], 0.5);
  assert.deepEqual(sources, before);
});

test('named upstream attributes can drive mass, size and two-color interpolation independently', () => {
  const rules = [
    { name: '分组', source: 'emitter', outputMin: 0, outputMax: 1, target: 'custom' },
    { name: 'mass', source: 'attribute', sourceName: '分组', outputMin: 4, outputMax: 1, target: 'mass' },
    { name: 'radius', source: 'x', inputMin: -1, inputMax: 1, outputMin: 0.5, outputMax: 1.5, target: 'size' },
    { name: 'tint', source: 'attribute', sourceName: '分组', outputMin: 0, outputMax: 1, target: 'color' },
    { name: 'bad', source: 'attribute', sourceName: 'missing', target: 'drag' }
  ].map(normalizeAttributeParams);
  const packed = bakeParticleAttributes(rules, [-1,0,0,0,1,0,0,0], new Float32Array(8), { particleCount: 2, texelCount: 2 }, 2);
  assert.deepEqual([...packed.data], [4,1,0.5,0,1,1,1.5,1]);
  assert.deepEqual(packed.missing, ['missing']);
  assert.equal(packed.names.length, 4);
  assert.deepEqual(packed.colors, ['#39d1ff', '#ff7548']);
});

test('attribute values are finite and flock bypass keeps the grid off', () => {
  const params = resolveParticleSimulationModifiers({}, [
    { kind: 'flock', params: { enabled: false } },
    { kind: 'attribute', params: { name: 'm', inputMin: 0, inputMax: 0, outputMax: -5, target: 'mass' } }
  ]).params;
  assert.equal(normalizeGpuParticleFeedbackParams(params).flock, null);
  const packed = bakeParticleAttributes(params.attributes, [0,0,0,0], [0,0,0,0], { particleCount: 1, texelCount: 1 }, 1);
  assert.ok(packed.data[0] > 0 && [...packed.data].every(Number.isFinite));
  assert.equal(normalizeFlockParams({ radius: 0 }).radius, 0.001);
  assert.equal(normalizeFlockParams({ alignment: Infinity }).alignment, 1.2);
});

test('starter is connected, round-trips as JSON, is undoable and never overwrites a custom graph', () => {
  const source = createCreatorOperatorGraph();
  const history = new OperatorGraphHistory(source);
  const graph = createTwinFlockGraph(source);
  const restored = JSON.parse(JSON.stringify(graph));
  const { order } = compileOperatorGraph(restored, { targetNodeIds: ['viewport-output'] });
  const expected = ['particle-emitter','twin-right','twin-mass','twin-size','twin-color','twin-flock','particle-feedback','particle-render'];
  assert.deepEqual(order.filter(id => expected.includes(id)), expected);
  assert.equal(source.nodes.length, 13);
  assert.equal(restored.nodes.find(n => n.id === 'particle-feedback').params.enabled, true);
  history.commit(graph);
  assert.deepEqual(history.undo(), source);
  assert.deepEqual(history.redo(), graph);
  assert.throws(() => createTwinFlockGraph(restored), /未覆盖/);
});
