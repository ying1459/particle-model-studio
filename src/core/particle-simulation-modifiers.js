export const PARTICLE_SIMULATION_MODIFIER_SCHEMA_VERSION = 1;

export const PARTICLE_SIMULATION_MODIFIER_KINDS = Object.freeze([
  'force-field',
  'return-force',
  'emitter',
  'attribute',
  'flock',
  'fluid',
  'convection',
  'vortex',
  'sphere',
  'birth-life',
  'attractor',
  'collision-plane',
  'trail'
]);

const MODIFIER_KIND_SET = new Set(PARTICLE_SIMULATION_MODIFIER_KINDS);

export const PARTICLE_FORCE_FIELD_DEFAULTS = Object.freeze({
  enabled: true,
  strength: 1,
  forceX: 0.02,
  forceY: 0.1,
  forceZ: -0.015,
  turbulence: 0.72,
  curl: 1.05
});

export const PARTICLE_RETURN_FORCE_DEFAULTS = Object.freeze({
  enabled: true,
  strength: 0.48
});

export const PARTICLE_EMITTER_DEFAULTS = Object.freeze({
  enabled: true,
  mode: 'all',
  rate: 5000,
  burstCount: 20000,
  startTime: 0,
  duration: 0,
  loop: false,
  loopInterval: 1,
  directionX: 0,
  directionY: 1,
  directionZ: 0,
  speed: 0,
  spread: 0.18,
  offsetX: 0,
  offsetY: 0,
  offsetZ: 0,
  positionSpread: 0,
  seed: 1
});

export const PARTICLE_BIRTH_LIFE_DEFAULTS = Object.freeze({
  enabled: true,
  lifetimeMin: 3.96,
  lifetimeMax: 7.04,
  respawn: true,
  fadeIn: 0,
  fadeOut: 0.35
});

export const PARTICLE_ATTRACTOR_DEFAULTS = Object.freeze({
  enabled: true,
  centerX: 0,
  centerY: 0,
  centerZ: 0,
  strength: 1,
  radius: 4,
  falloff: 2
});

export const PARTICLE_COLLISION_PLANE_DEFAULTS = Object.freeze({
  enabled: true,
  normalX: 0,
  normalY: 1,
  normalZ: 0,
  offset: -1,
  restitution: 0.45,
  friction: 0.12
});

export const PARTICLE_TRAIL_DEFAULTS = Object.freeze({
  enabled: true,
  style: 'points',
  strands: 24000,
  samples: 4,
  interval: 0.04,
  opacity: 0.38,
  fade: 1.6,
  size: 0.72
});

function finiteNumber(value, fallback = 0) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function clampNumber(value, fallback, min, max) {
  return Math.min(max, Math.max(min, finiteNumber(value, fallback)));
}

function normalizeForceFieldParams(params = {}) {
  return {
    enabled: params.enabled === undefined ? PARTICLE_FORCE_FIELD_DEFAULTS.enabled : Boolean(params.enabled),
    strength: clampNumber(params.strength, PARTICLE_FORCE_FIELD_DEFAULTS.strength, 0, 8),
    forceX: clampNumber(params.forceX, PARTICLE_FORCE_FIELD_DEFAULTS.forceX, -20, 20),
    forceY: clampNumber(params.forceY, PARTICLE_FORCE_FIELD_DEFAULTS.forceY, -20, 20),
    forceZ: clampNumber(params.forceZ, PARTICLE_FORCE_FIELD_DEFAULTS.forceZ, -20, 20),
    turbulence: clampNumber(params.turbulence, PARTICLE_FORCE_FIELD_DEFAULTS.turbulence, 0, 12),
    curl: clampNumber(params.curl, PARTICLE_FORCE_FIELD_DEFAULTS.curl, 0, 8)
  };
}

function normalizeReturnForceParams(params = {}) {
  return {
    enabled: params.enabled === undefined ? PARTICLE_RETURN_FORCE_DEFAULTS.enabled : Boolean(params.enabled),
    strength: clampNumber(params.strength, PARTICLE_RETURN_FORCE_DEFAULTS.strength, -20, 20)
  };
}

export function normalizeEmitterParams(params = {}) {
  const mode = ['all', 'continuous', 'burst'].includes(params.mode)
    ? params.mode
    : PARTICLE_EMITTER_DEFAULTS.mode;
  let directionX = finiteNumber(params.directionX, PARTICLE_EMITTER_DEFAULTS.directionX);
  let directionY = finiteNumber(params.directionY, PARTICLE_EMITTER_DEFAULTS.directionY);
  let directionZ = finiteNumber(params.directionZ, PARTICLE_EMITTER_DEFAULTS.directionZ);
  const directionLength = Math.hypot(directionX, directionY, directionZ);
  if (directionLength < 0.000001) {
    directionX = PARTICLE_EMITTER_DEFAULTS.directionX;
    directionY = PARTICLE_EMITTER_DEFAULTS.directionY;
    directionZ = PARTICLE_EMITTER_DEFAULTS.directionZ;
  } else {
    directionX /= directionLength;
    directionY /= directionLength;
    directionZ /= directionLength;
  }
  return {
    enabled: params.enabled === undefined ? PARTICLE_EMITTER_DEFAULTS.enabled : Boolean(params.enabled),
    mode,
    rate: clampNumber(params.rate, PARTICLE_EMITTER_DEFAULTS.rate, 0.001, 1_000_000),
    burstCount: Math.round(clampNumber(params.burstCount, PARTICLE_EMITTER_DEFAULTS.burstCount, 1, 10_000_000)),
    startTime: clampNumber(params.startTime, PARTICLE_EMITTER_DEFAULTS.startTime, -3600, 3600),
    duration: clampNumber(params.duration, PARTICLE_EMITTER_DEFAULTS.duration, 0, 3600),
    loop: params.loop === undefined ? PARTICLE_EMITTER_DEFAULTS.loop : Boolean(params.loop),
    loopInterval: clampNumber(params.loopInterval, PARTICLE_EMITTER_DEFAULTS.loopInterval, 1 / 240, 3600),
    directionX,
    directionY,
    directionZ,
    speed: clampNumber(params.speed, PARTICLE_EMITTER_DEFAULTS.speed, 0, 50),
    offsetX: clampNumber(params.offsetX, 0, -1000, 1000),
    offsetY: clampNumber(params.offsetY, 0, -1000, 1000),
    offsetZ: clampNumber(params.offsetZ, 0, -1000, 1000),
    spread: clampNumber(params.spread, PARTICLE_EMITTER_DEFAULTS.spread, 0, 1),
    positionSpread: clampNumber(params.positionSpread, PARTICLE_EMITTER_DEFAULTS.positionSpread, 0, 100),
    seed: Math.round(clampNumber(params.seed, PARTICLE_EMITTER_DEFAULTS.seed, 0, 1_000_000))
  };
}

export const ATTRIBUTE_DEFAULTS = Object.freeze({
  enabled: true, name: 'weight', source: 'seed', sourceName: '',
  inputMin: 0, inputMax: 1, outputMin: 0.5, outputMax: 1.5,
  target: 'mass', colorLow: '#39d1ff', colorHigh: '#ff7548'
});
export const FLOCK_DEFAULTS = Object.freeze({
  enabled: true, radius: 0.18, separation: 1.8, cohesion: 0.75, alignment: 1.2, maxForce: 3
});
export const FLUID_DEFAULTS = Object.freeze({
  enabled: true, gridSize: 32, pressureIterations: 10, extent: 1.35,
  gridOffsetY: 0,
  coupling: 3.5, injection: 3, dissipation: 0.55, buoyancy: 0.28,
  vorticity: 4, stirring: 0.42, eddyScale: 1.6, microCurl: 0, densityGlow: 0.6
});
export const CONVECTION_DEFAULTS = Object.freeze({
  enabled: true, rise: 0.96, breeze: 0.06, sway: 0.25, roll: 0.72, transitionHeight: 0.86,
  plumeWidth: 0.5, pulse: 0.24, diffusion: 0.37
});
export const VORTEX_DEFAULTS = Object.freeze({
  enabled: true, centerX: 0, centerY: 0, centerZ: 0, axisX: 0, axisY: 0, axisZ: 1,
  radius: 2.5, spin: 1.5, pull: 0.25, lift: 0
});
export const SPHERE_DEFAULTS = Object.freeze({
  enabled: true, centerX: 0, centerY: 0, centerZ: 0, radius: 2,
  side: 'inside', rimWidth: 0, restitution: 0.1, friction: 0.04
});
export const ATTRIBUTE_SOURCES = Object.freeze(['seed', 'index', 'emitter', 'x', 'y', 'z', 'attribute']);
export const ATTRIBUTE_TARGETS = Object.freeze(['custom', 'mass', 'drag', 'size', 'color']);

export function normalizeAttributeParams(params = {}) {
  const d = ATTRIBUTE_DEFAULTS;
  const hex = (s, fallback) => /^#[\da-f]{6}$/i.test(s) ? s : fallback;
  return {
    enabled: params.enabled !== false,
    name: String(params.name || '').trim().slice(0, 64) || d.name,
    source: ATTRIBUTE_SOURCES.includes(params.source) ? params.source : d.source,
    sourceName: String(params.sourceName || '').trim().slice(0, 64),
    target: ATTRIBUTE_TARGETS.includes(params.target) ? params.target : d.target,
    inputMin: clampNumber(params.inputMin, d.inputMin, -1e6, 1e6),
    inputMax: clampNumber(params.inputMax, d.inputMax, -1e6, 1e6),
    outputMin: clampNumber(params.outputMin, d.outputMin, -1e6, 1e6),
    outputMax: clampNumber(params.outputMax, d.outputMax, -1e6, 1e6),
    colorLow: hex(params.colorLow, d.colorLow),
    colorHigh: hex(params.colorHigh, d.colorHigh)
  };
}

export function normalizeFlockParams(params = {}) {
  return {
    enabled: params.enabled !== false,
    radius: clampNumber(params.radius, FLOCK_DEFAULTS.radius, 0.001, 100),
    separation: clampNumber(params.separation, FLOCK_DEFAULTS.separation, 0, 50),
    cohesion: clampNumber(params.cohesion, FLOCK_DEFAULTS.cohesion, 0, 50),
    alignment: clampNumber(params.alignment, FLOCK_DEFAULTS.alignment, 0, 50),
    maxForce: clampNumber(params.maxForce, FLOCK_DEFAULTS.maxForce, 0, 100)
  };
}

export function normalizeFluidParams(params = {}) {
  const d = FLUID_DEFAULTS;
  return {
    enabled: params.enabled !== false,
    gridSize: [32, 48, 64].includes(Number(params.gridSize)) ? Number(params.gridSize) : d.gridSize,
    pressureIterations: Math.round(clampNumber(params.pressureIterations, d.pressureIterations, 1, 40)),
    extent: clampNumber(params.extent, d.extent, 0.25, 8),
    gridOffsetY: clampNumber(params.gridOffsetY, 0, -1000, 1000),
    coupling: clampNumber(params.coupling, d.coupling, 0, 30),
    injection: clampNumber(params.injection, d.injection, 0, 30),
    dissipation: clampNumber(params.dissipation, d.dissipation, 0, 20),
    buoyancy: clampNumber(params.buoyancy, d.buoyancy, -20, 20),
    vorticity: clampNumber(params.vorticity, d.vorticity, 0, 30),
    stirring: clampNumber(params.stirring, d.stirring, 0, 20),
    eddyScale: clampNumber(params.eddyScale, d.eddyScale, 0.1, 12),
    microCurl: clampNumber(params.microCurl, d.microCurl, 0, 4),
    densityGlow: clampNumber(params.densityGlow, d.densityGlow, 0, 6),
    nodeId: String(params.nodeId || '')
  };
}

export function normalizeConvectionParams(params = {}) {
  const d = CONVECTION_DEFAULTS;
  return {
    enabled: params.enabled !== false,
    rise: clampNumber(params.rise,d.rise,0.01,8),
    breeze: clampNumber(params.breeze,d.breeze,-4,4),
    sway: clampNumber(params.sway,d.sway,0,4),
    roll: clampNumber(params.roll,d.roll,0,4),
    transitionHeight: clampNumber(params.transitionHeight,d.transitionHeight,0,10),
    plumeWidth: clampNumber(params.plumeWidth,d.plumeWidth,0.1,3),
    diffusion: clampNumber(params.diffusion,d.diffusion,0,3),
    pulse: clampNumber(params.pulse,d.pulse,0,1)
  };
}

function centerAndRadius(params, defaults) {
  return {
    enabled: params.enabled !== false,
    centerX: clampNumber(params.centerX, 0, -1000, 1000),
    centerY: clampNumber(params.centerY, 0, -1000, 1000),
    centerZ: clampNumber(params.centerZ, 0, -1000, 1000),
    radius: clampNumber(params.radius, defaults.radius, 0.001, 1000)
  };
}

export function normalizeVortexParams(params = {}) {
  const d = VORTEX_DEFAULTS;
  const x = finiteNumber(params.axisX, 0);
  const y = finiteNumber(params.axisY, 0);
  const z = finiteNumber(params.axisZ, 1);
  const norm = Math.hypot(x, y, z);
  return {
    ...centerAndRadius(params, d),
    axisX: norm > 1e-6 ? x / norm : 0, axisY: norm > 1e-6 ? y / norm : 0, axisZ: norm > 1e-6 ? z / norm : 1,
    spin: clampNumber(params.spin, d.spin, -50, 50),
    pull: clampNumber(params.pull, d.pull, -50, 50),
    lift: clampNumber(params.lift, d.lift, -50, 50)
  };
}

export function normalizeSphereParams(params = {}) {
  const d = SPHERE_DEFAULTS;
  return {
    ...centerAndRadius(params, d),
    side: params.side === 'outside' ? 'outside' : 'inside',
    rimWidth: clampNumber(params.rimWidth, 0, 0, 1),
    restitution: clampNumber(params.restitution, d.restitution, 0, 1),
    friction: clampNumber(params.friction, d.friction, 0, 1)
  };
}

function normalizeBirthLifeParams(params = {}) {
  const lifetimeMin = clampNumber(
    params.lifetimeMin,
    PARTICLE_BIRTH_LIFE_DEFAULTS.lifetimeMin,
    0.05,
    120
  );
  const lifetimeMax = clampNumber(
    params.lifetimeMax,
    PARTICLE_BIRTH_LIFE_DEFAULTS.lifetimeMax,
    lifetimeMin,
    120
  );
  return {
    enabled: params.enabled === undefined ? PARTICLE_BIRTH_LIFE_DEFAULTS.enabled : Boolean(params.enabled),
    lifetimeMin,
    lifetimeMax,
    respawn: params.respawn === undefined ? PARTICLE_BIRTH_LIFE_DEFAULTS.respawn : Boolean(params.respawn),
    fadeIn: clampNumber(params.fadeIn, PARTICLE_BIRTH_LIFE_DEFAULTS.fadeIn, 0, 30),
    fadeOut: clampNumber(params.fadeOut, PARTICLE_BIRTH_LIFE_DEFAULTS.fadeOut, 0, 30)
  };
}

function normalizeAttractorParams(params = {}) {
  return {
    enabled: params.enabled === undefined ? PARTICLE_ATTRACTOR_DEFAULTS.enabled : Boolean(params.enabled),
    centerX: clampNumber(params.centerX, PARTICLE_ATTRACTOR_DEFAULTS.centerX, -1000, 1000),
    centerY: clampNumber(params.centerY, PARTICLE_ATTRACTOR_DEFAULTS.centerY, -1000, 1000),
    centerZ: clampNumber(params.centerZ, PARTICLE_ATTRACTOR_DEFAULTS.centerZ, -1000, 1000),
    strength: clampNumber(params.strength, PARTICLE_ATTRACTOR_DEFAULTS.strength, -50, 50),
    radius: clampNumber(params.radius, PARTICLE_ATTRACTOR_DEFAULTS.radius, 0.001, 1000),
    falloff: clampNumber(params.falloff, PARTICLE_ATTRACTOR_DEFAULTS.falloff, 0.05, 8)
  };
}

function normalizeCollisionPlaneParams(params = {}) {
  let normalX = finiteNumber(params.normalX, PARTICLE_COLLISION_PLANE_DEFAULTS.normalX);
  let normalY = finiteNumber(params.normalY, PARTICLE_COLLISION_PLANE_DEFAULTS.normalY);
  let normalZ = finiteNumber(params.normalZ, PARTICLE_COLLISION_PLANE_DEFAULTS.normalZ);
  const length = Math.hypot(normalX, normalY, normalZ);
  if (length < 0.000001) {
    normalX = PARTICLE_COLLISION_PLANE_DEFAULTS.normalX;
    normalY = PARTICLE_COLLISION_PLANE_DEFAULTS.normalY;
    normalZ = PARTICLE_COLLISION_PLANE_DEFAULTS.normalZ;
  } else {
    normalX /= length;
    normalY /= length;
    normalZ /= length;
  }
  return {
    enabled: params.enabled === undefined ? PARTICLE_COLLISION_PLANE_DEFAULTS.enabled : Boolean(params.enabled),
    normalX,
    normalY,
    normalZ,
    offset: clampNumber(params.offset, PARTICLE_COLLISION_PLANE_DEFAULTS.offset, -1000, 1000),
    restitution: clampNumber(params.restitution, PARTICLE_COLLISION_PLANE_DEFAULTS.restitution, 0, 2),
    friction: clampNumber(params.friction, PARTICLE_COLLISION_PLANE_DEFAULTS.friction, 0, 1)
  };
}

export function normalizeTrailParams(params = {}) {
  return {
    enabled: params.enabled === undefined ? PARTICLE_TRAIL_DEFAULTS.enabled : Boolean(params.enabled),
    ...(params.style === 'ribbon' ? {
      style: 'ribbon', strands: Math.round(clampNumber(params.strands, PARTICLE_TRAIL_DEFAULTS.strands, 1, 120000))
    } : {}),
    samples: Math.round(clampNumber(params.samples, PARTICLE_TRAIL_DEFAULTS.samples, 1, 8)),
    interval: clampNumber(params.interval, PARTICLE_TRAIL_DEFAULTS.interval, 1 / 240, 2),
    opacity: clampNumber(params.opacity, PARTICLE_TRAIL_DEFAULTS.opacity, 0, 1),
    fade: clampNumber(params.fade, PARTICLE_TRAIL_DEFAULTS.fade, 0.1, 8),
    size: clampNumber(params.size, PARTICLE_TRAIL_DEFAULTS.size, 0.1, 2)
  };
}

function normalizeModifierParams(kind, params) {
  if (kind === 'force-field') return normalizeForceFieldParams(params);
  if (kind === 'return-force') return normalizeReturnForceParams(params);
  if (kind === 'emitter') return normalizeEmitterParams(params);
  if (kind === 'attribute') return normalizeAttributeParams(params);
  if (kind === 'flock') return normalizeFlockParams(params);
  if (kind === 'fluid') return normalizeFluidParams(params);
  if (kind === 'convection') return normalizeConvectionParams(params);
  if (kind === 'vortex') return normalizeVortexParams(params);
  if (kind === 'sphere') return normalizeSphereParams(params);
  if (kind === 'birth-life') return normalizeBirthLifeParams(params);
  if (kind === 'attractor') return normalizeAttractorParams(params);
  if (kind === 'collision-plane') return normalizeCollisionPlaneParams(params);
  return normalizeTrailParams(params);
}

export function normalizeParticleSimulationModifier(modifier = {}) {
  const kind = String(modifier.kind || '');
  if (!MODIFIER_KIND_SET.has(kind)) {
    throw new Error(`Unsupported particle simulation modifier: ${kind || '(missing)'}.`);
  }
  return {
    schemaVersion: PARTICLE_SIMULATION_MODIFIER_SCHEMA_VERSION,
    kind,
    nodeId: String(modifier.nodeId || ''),
    params: normalizeModifierParams(kind, modifier.params)
  };
}

export function createParticleSimulationModifier(kind, params = {}, nodeId = '') {
  return normalizeParticleSimulationModifier({ kind, params, nodeId });
}

export function getParticleSimulationModifiers(value) {
  const source = Array.isArray(value)
    ? value
    : Array.isArray(value?.simulationModifiers)
      ? value.simulationModifiers
      : [];
  return source.map(normalizeParticleSimulationModifier);
}

export function appendParticleSimulationModifier(value, modifier) {
  return [
    ...getParticleSimulationModifiers(value),
    normalizeParticleSimulationModifier(modifier)
  ];
}

function addFinite(base, key, amount) {
  base[key] = finiteNumber(base[key], 0) + finiteNumber(amount, 0);
}

export function resolveParticleSimulationModifiers(baseParams = {}, value = []) {
  const params = {
    ...(baseParams || {}),
    emitters: [],
    attributes: [],
    vortices: Array.isArray(baseParams?.vortices) ? [...baseParams.vortices] : [],
    attractors: Array.isArray(baseParams?.attractors) ? [...baseParams.attractors] : [],
    collisionPlanes: Array.isArray(baseParams?.collisionPlanes) ? [...baseParams.collisionPlanes] : [],
    trail: baseParams?.trail && typeof baseParams.trail === 'object' ? { ...baseParams.trail } : null,
    emitter: baseParams?.emitter && typeof baseParams.emitter === 'object' ? { ...baseParams.emitter } : null,
    birthLife: baseParams?.birthLife && typeof baseParams.birthLife === 'object' ? { ...baseParams.birthLife } : null
  };
  const modifiers = getParticleSimulationModifiers(value);
  const activeModifiers = [];

  modifiers.forEach((modifier) => {
    if (!modifier.params.enabled) return;
    activeModifiers.push(modifier);
    if (modifier.kind === 'force-field') {
      const strength = modifier.params.strength;
      addFinite(params, 'forceX', modifier.params.forceX * strength);
      addFinite(params, 'forceY', modifier.params.forceY * strength);
      addFinite(params, 'forceZ', modifier.params.forceZ * strength);
      addFinite(params, 'turbulence', modifier.params.turbulence * strength);
      addFinite(params, 'curl', modifier.params.curl * strength);
      return;
    }
    if (modifier.kind === 'return-force') {
      addFinite(params, 'attraction', modifier.params.strength);
      return;
    }
    if (modifier.kind === 'emitter') {
      params.emitter = { ...modifier.params, nodeId: modifier.nodeId };
      if (baseParams?.emitterPolicy === 'parallel') params.emitters.push(params.emitter);
      return;
    }
    if (modifier.kind === 'attribute') {
      params.attributes.push({ ...modifier.params, nodeId: modifier.nodeId });
      return;
    }
    if (['flock', 'fluid', 'convection', 'sphere'].includes(modifier.kind)) {
      params[modifier.kind] = { ...modifier.params, nodeId: modifier.nodeId };
      return;
    }
    if (modifier.kind === 'vortex' && params.vortices.length < 4) {
      params.vortices.push({ ...modifier.params, nodeId: modifier.nodeId });
      return;
    }
    if (modifier.kind === 'birth-life') {
      params.birthLife = { ...modifier.params, nodeId: modifier.nodeId };
      return;
    }
    if (modifier.kind === 'attractor' && params.attractors.length < 4) {
      params.attractors.push({ ...modifier.params, nodeId: modifier.nodeId });
      return;
    }
    if (modifier.kind === 'collision-plane' && params.collisionPlanes.length < 4) {
      params.collisionPlanes.push({ ...modifier.params, nodeId: modifier.nodeId });
      return;
    }
    if (modifier.kind === 'trail') {
      params.trail = { ...modifier.params, nodeId: modifier.nodeId };
    }
  });

  return {
    params,
    modifiers,
    activeModifiers,
    activeCount: activeModifiers.length
  };
}
