import { createCreatorOperatorGraph, normalizeOperatorGraph } from './operator-graph.js';
import { normalizeParticleSource, FREE_PARTICLE_PRESETS } from './free-particle-source.js';
import { CONVECTION_DEFAULTS, FLUID_DEFAULTS, SPHERE_DEFAULTS, VORTEX_DEFAULTS, PARTICLE_TRAIL_DEFAULTS } from './particle-simulation-modifiers.js';

// The same graph is opened in the editor and used by the headless exporter.
// Only birth conditions and forces are preset. No meshes, path animation or
// render-only overrides. The layout sliders edit these actual graph nodes.
export function createFreeParticleGraph(source) {
  const { preset, radius } = normalizeParticleSource(source);
  const orb = preset === 'orb', mist = preset === 'mist', jet = preset === 'point';
  const graph = createCreatorOperatorGraph();
  graph.metadata = { mode: 'graph', synchronized: false, recipe: 'free-' + preset };
  graph.nodes = graph.nodes.filter(node => node.id !== 'model-input');
  graph.edges = graph.edges.filter(edge => edge.from.node !== 'model-input');
  const get = id => graph.nodes.find(node => node.id === id);
  const patch = (id, fields) => Object.assign(get(id).params, fields);
  // No model input and no surface sampler, even on a fresh start.
  Object.assign(get('particle-sampler'), {
    id: 'particle-source', type: 'source.free-particles', label: 'Free Particles', params: {}
  });
  graph.edges.find(edge => edge.from.node === 'particle-sampler').from.node = 'particle-source';
  get('flow-dissolve').params = {};
  patch('particle-force', { forceX: mist ? -0.018 : 0, forceY: jet ? 0.23 : mist ? 0.048 : 0, forceZ: 0, turbulence: 0, curl: 0 });
  patch('particle-return', { strength: 0 });
  patch('particle-emitter', { mode: jet ? 'continuous' : 'all', spread: jet ? 0.62 : 0,
    rate: jet ? 3600 : 20000, speed: jet ? 0.56 : 0, offsetX: mist ? -0.077 : 0, offsetY: mist ? -0.092 : 0 });
  patch('particle-birth-life', { lifetimeMin: jet ? 1.4 : 7, lifetimeMax: jet ? 2.3 : 9, fadeIn: jet ? 0.07 : 0, fadeOut: 0.44 });
  patch('particle-feedback', {
    enabled: true, strength: 1, dissolveCoupling: 0, substeps: 1, timeSource: 'timeline',
    drag: jet ? 0.42 : orb ? 0.38 : 0.32, damping: 0, maxVelocity: 3.6
  });
  patch('particle-render', { blendMode: 'energy', energyGain: jet ? 0.81 : orb ? 0.397 : 0.907 });
  patch('viewport-output', { colorRetention: jet ? 0.93 : orb ? 0.52 : 0.79 });
  const modifiers = [];
  function add(id, kind, params) {
    modifiers.push({ id, type: 'simulation.' + kind, params });
  }
  if (preset === 'smoke') add('particle-convection', 'convection', {
    ...CONVECTION_DEFAULTS, rise: 0.93, roll: 0.69, breeze: 0.094, diffusion: 0.29, sway: 0.187,
    plumeWidth: 0.466, pulse: 0.173, transitionHeight: 0.856
  });
  add('particle-vortex', 'vortex', {
    ...VORTEX_DEFAULTS, radius: jet ? 2.58 : orb ? 1.65 : 1.64,
    centerX: jet ? 0.29 : orb ? 0.74 : -1.47,
    centerY: jet ? 1.14 : orb ? -0.29 : 0.24,
    spin: jet ? -5.3 : orb ? 0.06 : -0.19, pull: jet ? 2.51 : orb ? 0.032 : 0.106,
    axisZ: 1, axisY: jet ? 0.32 : 0
  });
  if (mist) add('return-vortex', 'vortex', {
    ...VORTEX_DEFAULTS, centerX: 0.72, centerY: -0.32, radius: 1.42, spin: 0.083, pull: -0.048
  });
  add('particle-fluid', 'fluid', {
    ...FLUID_DEFAULTS, gridSize: jet ? 48 : 64, coupling: jet ? 0.47 : orb ? 0.456 : 0.81,
    injection: jet ? 3 : 1.96, dissipation: 0.46, extent: jet ? 3.3 : 1.23,
    buoyancy: jet ? 0.04 : orb ? 0.031 : 0.055, vorticity: jet ? 6.7 : orb ? 4.4 : 5,
    stirring: jet ? 1.93 : orb ? 0.051 : 0.158, eddyScale: jet ? 2.4 : orb ? 3.7 : 3.25,
    microCurl: jet ? 0.086 : orb ? 0.007 : 0.017, densityGlow: orb ? 0.8 : 0.72
  });
  add('particle-sphere', 'sphere', { ...SPHERE_DEFAULTS, radius, enabled: orb, rimWidth: orb ? 0.105 : 0 });
  add('particle-trail', 'trail', {
    ...PARTICLE_TRAIL_DEFAULTS, style: 'ribbon', strands: jet ? 4800 : 36000, samples: jet ? 8 : 5,
    interval: jet ? 0.044 : 1/30, opacity: jet ? 0.78 : orb ? 0.49 : 0.42, size: jet ? 1.24 : 0.69
  });
  if (preset === 'smoke') {
    patch('particle-emitter', { mode: 'continuous', startTime: 0.8, rate: 62500 });
    patch('particle-birth-life', { lifetimeMin: 8, lifetimeMax: 8, fadeIn: 0.14, fadeOut: 3.7 });
    patch('particle-feedback', { drag: 0.07, maxVelocity: 2.3, substeps: 2 });
    patch('particle-render', { blendMode: 'vapor', energyGain: 0.0184 });
    patch('viewport-output', { colorRetention: 0.22 });
    for (const node of modifiers) {
      if (node.type === 'simulation.fluid') Object.assign(node.params, {
        gridSize: 64, pressureIterations: 12, extent: 3.4, gridOffsetY: 2.6, coupling: 0.98,
        injection: 9.5, dissipation: 0.77, buoyancy: 0.81, vorticity: 6.32,
        stirring: 0.2, eddyScale: 4.1, microCurl: 0.033, densityGlow: 0.16
      });
      else if (node.type !== 'simulation.convection') node.params.enabled = false;
    }
  }
  const link = graph.edges.find(edge => edge.to.node === 'particle-feedback');
  const start = get('particle-feedback').position.x;
  for (const node of graph.nodes) if (node.position.x >= start) node.position.x += 220*modifiers.length;
  modifiers.forEach((node,i) => {
    graph.nodes.push({ ...node, position: { x: start+i*220, y: 80 } });
    graph.edges.push({ id: 'feed-'+node.id, from: link.from, to: { node: node.id, port: 'points' } });
    link.from = { node: node.id, port: 'points' };
  });
  return normalizeOperatorGraph(graph);
}

export function freeParticleScene(preset) {
  const source = normalizeParticleSource({ preset });
  const orb = source.preset === 'orb', mist = source.preset === 'mist', jet = source.preset === 'point';
  const settings = FREE_PARTICLE_PRESETS[source.preset];
  const smoke = source.preset === 'smoke';
  const duration = smoke ? 12 : jet ? 6 : orb ? 5.2 : 154/30;
  const focalLength = smoke ? 90 : jet ? 82 : orb ? 106.5 : 172.8;
  const y = smoke ? 2.765 : jet ? 1.34 : orb ? -0.27 : 0;
  const options = {
    effectMode: 'particles', particleCount: settings.count, pointSize: jet ? 2.14 : orb ? 4.13 : 4.17,
    edgeFeather: 0.92, sizeRandom: jet ? 0.63 : orb ? 0.72 : 0.8, glowRadius: jet ? 123 : orb ? 180 : 133,
    glowExposure: jet ? 1.19 : orb ? 1.58 : 1.51, autoRotate: false, growth: 1, particleizeProgress: 1,
    modelVisibility: 1, spread: 0, dissolve: 0, speed: 0, useTexture: false, sampleCleanup: 0,
    noise: 0, swirl: 0, worldEnabled: false, worldVisible: false,
    colorA: jet ? '#ff4316' : orb ? '#514aff' : '#131bff',
    colorB: jet ? '#ffe59f' : orb ? '#8997ff' : '#00c5ff'
  };
  if (smoke) Object.assign(options, {
    pointSize: 4.37, sizeRandom: 0.7, glowRadius: 0, glowExposure: 0, colorA: '#e6ebf3', colorB: '#a8becf'
  });
  const intensity = orb ? [[0,1],[1.5,0.92],[3.95,0.61],[duration,0.57]]
    : mist ? [[0,1],[1.2,1],[2.3,0.76],[3.84,0.236],[duration,0.125]] : [];
  return {
    scene: {
      particleSource: source,
      options,
      cameraSettings: { type: 'perspective', sensorWidth: 36, focalLength, dofEnabled: false },
      cameraSnapshot: { position: [0,y,24], target: [0,y,0], cameraType: 'perspective',
        focalLength, filmGauge: 36, zoom: 1, dofEnabled: false },
      cameraAnimation: { duration, time: 0 },
      parameterKeyframes: intensity.map(([time,value],i) => ({
        id: 'intensity-'+i, time, value, field: 'modelVisibility'
      })),
      exportSettings: { width: smoke ? 1920 : jet ? 1280 : orb ? 1040 : 960, height: smoke ? 1080 : mist ? 664 : 720, fps: 30, format: 'mp4' }
    },
    operatorGraph: createFreeParticleGraph(source)
  };
}
