import * as THREE from 'three';
import { GPUComputationRenderer } from 'three/examples/jsm/misc/GPUComputationRenderer.js';

import {
  normalizeEmitterParams, normalizeAttributeParams, normalizeFlockParams, normalizeFluidParams,
  normalizeSphereParams, normalizeVortexParams, normalizeTrailParams, normalizeConvectionParams, PARTICLE_EMITTER_DEFAULTS
} from './particle-simulation-modifiers.js';
import { bakeParticleAttributes, packEmitters } from './particle-attributes.js';
import { createNeighborGrid } from './gpu-neighbor-grid.js';
import { createFluidGrid, FLUID_SAMPLING_GLSL } from './gpu-fluid-grid.js';
import { CONVECTION_GLSL } from './particle-convection.js';

export const GPU_PARTICLE_FEEDBACK_DEFAULTS = Object.freeze({
  enabled: true,
  resetVersion: 0,
  strength: 0.72,
  dissolveCoupling: 0.88,
  drag: 1.15,
  damping: 0.16,
  turbulence: 0.72,
  curl: 1.05,
  forceX: 0.02,
  forceY: 0.1,
  forceZ: -0.015,
  attraction: 0.48,
  maxVelocity: 0.72,
  life: 5.5,
  emitter: Object.freeze({ ...PARTICLE_EMITTER_DEFAULTS, nodeId: '' }),
  birthLife: Object.freeze({
    enabled: true,
    lifetimeMin: 3.96,
    lifetimeMax: 7.04,
    respawn: true,
    fadeIn: 0,
    fadeOut: 0.35,
    nodeId: ''
  }),
  substeps: 2,
  timeScale: 1,
  attractors: Object.freeze([]),
  collisionPlanes: Object.freeze([]),
  trail: Object.freeze({
    enabled: false,
    samples: 4,
    interval: 0.04,
    opacity: 0.38,
    fade: 1.6,
    size: 0.72,
    nodeId: ''
  })
});

const MAX_GPU_PARTICLE_ATTRACTORS = 4;
const MAX_GPU_PARTICLE_COLLISION_PLANES = 4;
const MAX_VORTICES = 4;

const COPY_POSITION_SHADER = `
  uniform sampler2D uSource;
  uniform int uStride;
  uniform int uHistoryWidth;
  uniform int uHistoryCount;

  void main() {
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    if (uStride == 1) {
      gl_FragColor = texelFetch(uSource, pixel, 0);
      return;
    }
    int width = textureSize(uSource, 0).x;
    uint slot = uint(pixel.y * uHistoryWidth + pixel.x);
    if (slot >= uint(uHistoryCount)) { gl_FragColor = vec4(0.0,0.0,0.0,-1.0); return; }
    uint stride = uint(uStride);
    // Same stratified sample as ribbonParticleIndex(). Avoid selecting only
    // even indices (one of a pair of parallel emitters) on an even stride.
    int id = int(slot * stride + ((slot * 2654435761u) >> 16u) % stride);
    gl_FragColor = texelFetch(uSource, ivec2(id % width, id / width), 0);
  }
`;

const SIMULATION_SHADER_COMMON = `
  ${FLUID_SAMPLING_GLSL}
  ${CONVECTION_GLSL}
  uniform sampler2D uFluidField;
  uniform float uCoupling;
  uniform float uMicroCurl;
  uniform sampler2D uLaunch;
  uniform vec4 uSphere;
  uniform vec3 uSphereResponse;
  uniform float uRimWidth;
  uniform int uVortexCount;
  uniform vec4 uVortices[${MAX_VORTICES}];
  uniform vec3 uAxes[${MAX_VORTICES}];
  uniform vec3 uVortexForce[${MAX_VORTICES}];
  uniform float uDeltaTime;
  uniform float uTime;
  uniform float uDrag;
  uniform float uDamping;
  uniform float uTurbulence;
  uniform float uCurl;
  uniform vec3 uForce;
  uniform float uAttraction;
  uniform float uMaxVelocity;
  uniform float uParticleCount;
  uniform sampler2D uEmitters;
  uniform sampler2D uTraits;
  uniform sampler2D uNeighborForces;
  uniform bool uUseTraits;
  uniform bool uUseNeighbors;
  float uEmitterMode, uEmitterRate, uEmitterBurstCount, uEmitterSeed;
  float uEmitterStartTime, uEmitterDuration, uEmitterLoopInterval, uEmitterSpread;
  float uEmitterSpeed, uEmitterPositionSpread, emitterCapacity;
  vec3 uEmitterDirection, emitterOffset;

  void selectEmitter(float particleIndex) {
    int count = textureSize(uEmitters, 0).y;
    int slot = int(particleIndex) % count;
    emitterCapacity = floor((uParticleCount + float(count - 1 - slot)) / float(count));
    vec4 schedule = texelFetch(uEmitters, ivec2(0, slot), 0);
    vec4 motion = texelFetch(uEmitters, ivec2(1, slot), 0);
    vec4 timing = texelFetch(uEmitters, ivec2(2, slot), 0);
    vec4 origin = texelFetch(uEmitters, ivec2(3, slot), 0);
    uEmitterMode = schedule.x;
    uEmitterRate = schedule.y;
    uEmitterBurstCount = schedule.z;
    uEmitterSeed = schedule.w;
    uEmitterDirection = motion.xyz;
    uEmitterSpeed = motion.w;
    uEmitterStartTime = timing.x;
    uEmitterDuration = timing.y;
    uEmitterLoopInterval = timing.z;
    uEmitterSpread = timing.w;
    emitterOffset = origin.xyz;
    uEmitterPositionSpread = origin.w;
  }
  uniform float uLifetimeMin;
  uniform float uLifetimeMax;
  uniform float uRespawn;
  uniform float uLifecycleEnabled;
  uniform sampler2D uBasePosition;
  uniform float uAttractorCount;
  uniform vec4 uAttractors[${MAX_GPU_PARTICLE_ATTRACTORS}];
  uniform vec2 uAttractorShape[${MAX_GPU_PARTICLE_ATTRACTORS}];
  uniform float uCollisionPlaneCount;
  uniform vec4 uCollisionPlanes[${MAX_GPU_PARTICLE_COLLISION_PLANES}];
  uniform vec2 uCollisionResponse[${MAX_GPU_PARTICLE_COLLISION_PLANES}];

  float feedbackHash(float value) {
    return fract(sin(value * 12.9898 + 78.233) * 43758.5453);
  }

  float emitterSeed(float seed) {
    return fract(seed + fract(uEmitterSeed * 0.61803398875 + 0.12345));
  }

  float particleLifetime(float seed) {
    return max(mix(uLifetimeMin, uLifetimeMax, seed), 0.05);
  }

  float scheduledParticleAge(float particleIndex, float seed, float time) {
    selectEmitter(particleIndex);
    if (uEmitterMode < 0.0 || uLifecycleEnabled < 0.5 || particleIndex >= uParticleCount) return -1.0;
    float rankedSeed = emitterSeed(seed);
    float life = particleLifetime(seed);
    float firstBirth = uEmitterStartTime;
    if (uEmitterMode > 1.5) {
      if (rankedSeed * emitterCapacity >= uEmitterBurstCount || time < uEmitterStartTime) return -1.0;
      float burstBirth = uEmitterStartTime;
      if (uEmitterLoopInterval > 0.0) {
        float eventIndex = floor((time - uEmitterStartTime) / max(uEmitterLoopInterval, 0.0041667));
        burstBirth += eventIndex * max(uEmitterLoopInterval, 0.0041667);
      }
      if (uEmitterDuration > 0.0 && burstBirth > uEmitterStartTime + uEmitterDuration + 0.00001) return -1.0;
      float burstAge = time - burstBirth;
      return burstAge >= 0.0 && burstAge < life ? burstAge : -1.0;
    }
    if (uEmitterMode > 0.5) {
      firstBirth += rankedSeed * emitterCapacity / max(uEmitterRate, 0.001);
    }
    if (uEmitterDuration > 0.0 && firstBirth > uEmitterStartTime + uEmitterDuration + 0.00001) return -1.0;
    float elapsed = time - firstBirth;
    if (elapsed < 0.0) return -1.0;
    if (uRespawn < 0.5) return elapsed < life ? elapsed : -1.0;
    float cycle = floor(elapsed / life);
    float cycleBirth = firstBirth + cycle * life;
    if (uEmitterDuration > 0.0 && cycleBirth > uEmitterStartTime + uEmitterDuration + 0.00001) return -1.0;
    return elapsed - cycle * life;
  }

  vec3 seededDirection(float seed) {
    vec3 randomDirection = normalize(vec3(
      feedbackHash(seed * 19.17 + 0.13) * 2.0 - 1.0,
      feedbackHash(seed * 31.73 + 0.37) * 2.0 - 1.0,
      feedbackHash(seed * 47.11 + 0.71) * 2.0 - 1.0
    ) + vec3(0.0001));
    return normalize(mix(normalize(uEmitterDirection), randomDirection, uEmitterSpread));
  }

  vec3 spawnPosition(vec3 basePosition, float seed) {
    return basePosition + emitterOffset + seededDirection(seed + 0.417) *
      uEmitterPositionSpread * feedbackHash(seed * 83.91 + 0.27);
  }

  vec3 spawnVelocity(float seed) {
    vec3 launch = texelFetch(uLaunch, ivec2(gl_FragCoord.xy), 0).xyz;
    return launch + seededDirection(seed) * uEmitterSpeed * mix(0.72, 1.28, feedbackHash(seed * 71.31 + 0.61));
  }

  vec3 feedbackCurl(vec3 p, float time, float seed) {
    vec3 a = p * (0.72 + uCurl * 0.28) + vec3(
      time * 0.23 + seed * 3.1,
      -time * 0.19 + seed * 1.7,
      time * 0.17 - seed * 2.3
    );
    vec3 first = vec3(
      -sin(a.y) - cos(a.z),
      -sin(a.z) - cos(a.x),
      -sin(a.x) - cos(a.y)
    );
    vec3 b = p * (1.31 + uCurl * 0.41) + vec3(1.9, -1.1, 0.6) + vec3(
      -time * 0.13,
      time * 0.16,
      time * 0.11
    );
    vec3 second = vec3(
      -sin(b.y) - cos(b.z),
      -sin(b.z) - cos(b.x),
      -sin(b.x) - cos(b.y)
    );
    return normalize(first + second * 0.43 + vec3(0.001, 0.002, 0.003));
  }

  vec3 attractorAcceleration(vec3 position) {
    vec3 acceleration = vec3(0.0);
    for (int i = 0; i < ${MAX_GPU_PARTICLE_ATTRACTORS}; i++) {
      float enabled = step(float(i) + 0.5, uAttractorCount);
      vec3 delta = uAttractors[i].xyz - position;
      float distanceToCenter = length(delta);
      float radius = max(uAttractorShape[i].x, 0.001);
      float falloff = max(uAttractorShape[i].y, 0.05);
      float influence = pow(clamp(1.0 - distanceToCenter / radius, 0.0, 1.0), falloff) * enabled;
      acceleration += delta / max(distanceToCenter, 0.0001) * uAttractors[i].w * influence;
    }
    return acceleration;
  }

  vec3 nextVelocity(vec3 position, vec3 basePosition, vec3 velocity, float seed, float age) {
    vec3 fieldPosition = position + vec3(seed * 0.73, seed * 1.17, seed * 1.91);
    vec3 acceleration = uForce;
    if (uMicroCurl > 0.0) {
      // Sub-cell eddies are shared by nearby particles, unlike seeded
      // turbulence. Each component is independent of its own axis.
      vec3 q = (position-uFluidCenter) * (0.91/uCell) + vec3(0.63,-0.48,0.36)*uTime;
      acceleration += uMicroCurl * (sin(q.yzx+cos(q.zxy)) - cos(q.zxy*1.61)
        + 0.37*sin(2.51*q.yzx - q.zxy));
    }
    acceleration += feedbackCurl(fieldPosition, uTime, seed) * uTurbulence * (0.32 + uCurl * 0.56);
    acceleration -= (position - basePosition) * uAttraction;
    acceleration += attractorAcceleration(position);
    for (int i = 0; i < uVortexCount; i++) {
      vec3 axis = uAxes[i];
      vec3 r = (position - uVortices[i].xyz) / uVortices[i].w;
      vec3 radial = r - axis * dot(axis, r);
      vec3 force = uVortexForce[i];
      float weight = 1.0 - smoothstep(0.0, 1.0, dot(r,r));
      acceleration += weight * (2.0 * (cross(axis, radial) * force.x - radial * force.y) + axis * force.z);
    }
    ivec2 ij = ivec2(gl_FragCoord.xy);
    if (uUseNeighbors) acceleration += texelFetch(uNeighborForces, ij, 0).xyz;
    vec2 traits = uUseTraits ? texelFetch(uTraits, ij, 0).xy : vec2(1.0);
    velocity += acceleration * uDeltaTime / max(traits.x, 0.05);
    if (uDraft.x > 0.0) {
      vec3 air = convectionVelocity(position-emitterOffset,basePosition,uTime,age);
      velocity = mix(velocity,air,1.0-exp(-5.1*uDeltaTime/max(0.05,traits.x)));
    }
    if (uCoupling > 0.0) {
      vec3 c = fluidCoord(position);
      if (inFluid(c)) {
        vec3 transport = readFluid(uFluidField, c).xyz;
        velocity = mix(velocity, transport, 1.0 - exp(-uCoupling * uDeltaTime / max(traits.x, 0.05)));
      }
    }
    velocity *= exp(-max(uDrag * traits.y + uDamping * 2.6, 0.0) * uDeltaTime);
    float speed = length(velocity);
    if (speed > uMaxVelocity) {
      velocity *= uMaxVelocity / max(speed, 0.00001);
    }
    return velocity;
  }

  void resolveCollisions(inout vec3 position, inout vec3 velocity, vec3 basePosition) {
    if (uSphere.w > 0.0) {
      vec3 d = position - uSphere.xyz;
      float distanceToCenter = length(d);
      float side = uSphereResponse.x;
      float sdf = (distanceToCenter - uSphere.w) * side;
      vec3 n = (distanceToCenter > 1e-6 ? d / distanceToCenter : vec3(0.0,1.0,0.0)) * side;
      if (sdf < 0.0) {
        position -= n * sdf;
        float vn = dot(velocity,n);
        velocity = (velocity - n * vn) * (1.0 - uSphereResponse.z)
                 + n * (vn < 0.0 ? -uSphereResponse.y * vn : vn);
      }
      if (uRimWidth > 0.0) {
        // Tangential flow for particles born within the optional boundary
        // layer. Smoothly blend back to free motion away from the wall.
        float initial = (length(basePosition - uSphere.xyz) - uSphere.w) * side;
        float width = uRimWidth * uSphere.w;
        float lock = 1.0 - smoothstep(0.55*width, width, abs(initial));
        position += lock * n * (max(0.0,initial) - max(0.0,sdf));
        velocity -= lock * n * dot(velocity,n);
      }
    }
    for (int i = 0; i < ${MAX_GPU_PARTICLE_COLLISION_PLANES}; i++) {
      float enabled = step(float(i) + 0.5, uCollisionPlaneCount);
      vec3 normal = normalize(uCollisionPlanes[i].xyz);
      float signedDistance = dot(position, normal) - uCollisionPlanes[i].w;
      if (enabled > 0.5 && signedDistance < 0.0) {
        position -= normal * signedDistance;
        float normalSpeed = dot(velocity, normal);
        if (normalSpeed < 0.0) {
          velocity -= normal * normalSpeed * (1.0 + uCollisionResponse[i].x);
        }
        vec3 normalVelocity = normal * dot(velocity, normal);
        vec3 tangentVelocity = velocity - normalVelocity;
        velocity = normalVelocity + tangentVelocity * (1.0 - uCollisionResponse[i].y);
      }
    }
  }
`;

const POSITION_SHADER = `${SIMULATION_SHADER_COMMON}

  void main() {
    vec2 uv = gl_FragCoord.xy / resolution.xy;
    vec4 positionState = texture2D(texturePosition, uv);
    vec4 velocityState = texture2D(textureVelocity, uv);
    vec3 basePosition = texture2D(uBasePosition, uv).xyz;
    float seed = velocityState.a;
    float particleIndex = floor(gl_FragCoord.y) * resolution.x + floor(gl_FragCoord.x);
    float scheduledAge = scheduledParticleAge(particleIndex, seed, uTime);
    if (scheduledAge < 0.0) {
      gl_FragColor = vec4(basePosition, -1.0);
      return;
    }
    bool spawned = positionState.a < 0.0 || scheduledAge + max(uDeltaTime, 0.00001) * 0.5 < positionState.a;
    if (spawned) {
      vec3 born = spawnPosition(basePosition, emitterSeed(seed));
      vec3 initial = spawnVelocity(emitterSeed(seed));
      if (uDraft.x > 0.0) born += initial * min(scheduledAge, uDeltaTime);
      if (uSphere.w > 0.0) resolveCollisions(born, initial, basePosition);
      gl_FragColor = vec4(born, scheduledAge);
      return;
    }
    vec3 velocity = nextVelocity(positionState.xyz, basePosition, velocityState.xyz, seed, scheduledAge);
    vec3 nextPosition = positionState.xyz + velocity * uDeltaTime;
    resolveCollisions(nextPosition, velocity, basePosition);
    gl_FragColor = vec4(nextPosition, scheduledAge);
  }
`;

const VELOCITY_SHADER = `${SIMULATION_SHADER_COMMON}
  void main() {
    vec2 uv = gl_FragCoord.xy / resolution.xy;
    vec4 positionState = texture2D(texturePosition, uv);
    vec4 velocityState = texture2D(textureVelocity, uv);
    vec3 basePosition = texture2D(uBasePosition, uv).xyz;
    float seed = velocityState.a;
    float particleIndex = floor(gl_FragCoord.y) * resolution.x + floor(gl_FragCoord.x);
    float scheduledAge = scheduledParticleAge(particleIndex, seed, uTime);
    if (scheduledAge < 0.0) {
      gl_FragColor = vec4(0.0, 0.0, 0.0, seed);
      return;
    }
    bool spawned = positionState.a < 0.0 || scheduledAge + max(uDeltaTime, 0.00001) * 0.5 < positionState.a;
    if (spawned) {
      vec3 born = spawnPosition(basePosition, emitterSeed(seed));
      vec3 initial = spawnVelocity(emitterSeed(seed));
      if (uSphere.w > 0.0) resolveCollisions(born, initial, basePosition);
      gl_FragColor = vec4(initial, seed);
      return;
    }
    vec3 velocity = nextVelocity(positionState.xyz, basePosition, velocityState.xyz, seed, scheduledAge);
    vec3 nextPosition = positionState.xyz + velocity * uDeltaTime;
    resolveCollisions(nextPosition, velocity, basePosition);
    gl_FragColor = vec4(velocity, seed);
  }
`;

function finiteNumber(value, fallback) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function clampNumber(value, fallback, min, max) {
  return THREE.MathUtils.clamp(finiteNumber(value, fallback), min, max);
}

function normalizeAttractors(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_GPU_PARTICLE_ATTRACTORS).map((item = {}) => ({
    centerX: clampNumber(item.centerX, 0, -1000, 1000),
    centerY: clampNumber(item.centerY, 0, -1000, 1000),
    centerZ: clampNumber(item.centerZ, 0, -1000, 1000),
    strength: clampNumber(item.strength, 1, -50, 50),
    radius: clampNumber(item.radius, 4, 0.001, 1000),
    falloff: clampNumber(item.falloff, 2, 0.05, 8),
    nodeId: String(item.nodeId || '')
  }));
}

function normalizeCollisionPlanes(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_GPU_PARTICLE_COLLISION_PLANES).map((item = {}) => {
    let normalX = finiteNumber(item.normalX, 0);
    let normalY = finiteNumber(item.normalY, 1);
    let normalZ = finiteNumber(item.normalZ, 0);
    const length = Math.hypot(normalX, normalY, normalZ);
    if (length < 0.000001) {
      normalX = 0;
      normalY = 1;
      normalZ = 0;
    } else {
      normalX /= length;
      normalY /= length;
      normalZ /= length;
    }
    return {
      normalX,
      normalY,
      normalZ,
      offset: clampNumber(item.offset, -1, -1000, 1000),
      restitution: clampNumber(item.restitution, 0.45, 0, 2),
      friction: clampNumber(item.friction, 0.12, 0, 1),
      nodeId: String(item.nodeId || '')
    };
  });
}

function normalizeTrail(value) {
  const source = value && typeof value === 'object' ? value : {};
  return {
    ...normalizeTrailParams({ ...GPU_PARTICLE_FEEDBACK_DEFAULTS.trail, ...source }),
    nodeId: String(source.nodeId || '')
  };
}

function normalizeEmitter(value) {
  return { ...normalizeEmitterParams(value || {}), nodeId: String(value?.nodeId || '') };
}

function normalizeBirthLife(value, legacyLife) {
  const source = value && typeof value === 'object' ? value : {};
  const defaults = GPU_PARTICLE_FEEDBACK_DEFAULTS.birthLife;
  const safeLegacyLife = clampNumber(legacyLife, GPU_PARTICLE_FEEDBACK_DEFAULTS.life, 0.05, 120);
  const fallbackMin = value ? defaults.lifetimeMin : safeLegacyLife * 0.72;
  const fallbackMax = value ? defaults.lifetimeMax : safeLegacyLife * 1.28;
  const lifetimeMin = clampNumber(source.lifetimeMin, fallbackMin, 0.05, 120);
  return {
    enabled: source.enabled === undefined ? defaults.enabled : Boolean(source.enabled),
    lifetimeMin,
    lifetimeMax: clampNumber(source.lifetimeMax, fallbackMax, lifetimeMin, 120),
    respawn: source.respawn === undefined ? defaults.respawn : Boolean(source.respawn),
    fadeIn: clampNumber(source.fadeIn, defaults.fadeIn, 0, 30),
    fadeOut: clampNumber(source.fadeOut, defaults.fadeOut, 0, 30),
    nodeId: String(source.nodeId || '')
  };
}

export function normalizeGpuParticleFeedbackParams(params = {}) {
  const emitters = Array.isArray(params.emitters) ? params.emitters.filter(Boolean).map(normalizeEmitter).filter(e => e.enabled) : [];
  if (!emitters.length) emitters.push(normalizeEmitter(params.emitter));
  const life = clampNumber(params.life, GPU_PARTICLE_FEEDBACK_DEFAULTS.life, 0.05, 120);
  return {
    enabled: params.enabled === undefined ? GPU_PARTICLE_FEEDBACK_DEFAULTS.enabled : Boolean(params.enabled),
    resetVersion: Math.max(0, Math.floor(finiteNumber(params.resetVersion, GPU_PARTICLE_FEEDBACK_DEFAULTS.resetVersion))),
    strength: clampNumber(params.strength, GPU_PARTICLE_FEEDBACK_DEFAULTS.strength, 0, 8),
    dissolveCoupling: clampNumber(
      params.dissolveCoupling,
      GPU_PARTICLE_FEEDBACK_DEFAULTS.dissolveCoupling,
      0,
      1
    ),
    drag: clampNumber(params.drag, GPU_PARTICLE_FEEDBACK_DEFAULTS.drag, 0, 20),
    damping: clampNumber(params.damping, GPU_PARTICLE_FEEDBACK_DEFAULTS.damping, 0, 1),
    turbulence: clampNumber(params.turbulence, GPU_PARTICLE_FEEDBACK_DEFAULTS.turbulence, 0, 12),
    curl: clampNumber(params.curl, GPU_PARTICLE_FEEDBACK_DEFAULTS.curl, 0, 8),
    forceX: clampNumber(params.forceX, GPU_PARTICLE_FEEDBACK_DEFAULTS.forceX, -20, 20),
    forceY: clampNumber(params.forceY, GPU_PARTICLE_FEEDBACK_DEFAULTS.forceY, -20, 20),
    forceZ: clampNumber(params.forceZ, GPU_PARTICLE_FEEDBACK_DEFAULTS.forceZ, -20, 20),
    attraction: clampNumber(params.attraction, GPU_PARTICLE_FEEDBACK_DEFAULTS.attraction, -20, 20),
    maxVelocity: clampNumber(params.maxVelocity, GPU_PARTICLE_FEEDBACK_DEFAULTS.maxVelocity, 0.001, 50),
    life,
    substeps: Math.round(clampNumber(params.substeps, GPU_PARTICLE_FEEDBACK_DEFAULTS.substeps, 1, 8)),
    timeScale: clampNumber(params.timeScale, GPU_PARTICLE_FEEDBACK_DEFAULTS.timeScale, 0, 8),
    attractors: normalizeAttractors(params.attractors),
    collisionPlanes: normalizeCollisionPlanes(params.collisionPlanes),
    trail: normalizeTrail(params.trail),
    emitter: emitters.at(-1),
    emitters,
    attributes: Array.isArray(params.attributes)
      ? params.attributes.filter(Boolean).map(normalizeAttributeParams).filter(a => a.enabled) : [],
    flock: params.flock?.enabled === false || !params.flock ? null : normalizeFlockParams(params.flock),
    fluid: params.fluid && params.fluid.enabled !== false ? normalizeFluidParams(params.fluid) : null,
    convection: params.convection && params.convection.enabled !== false ? normalizeConvectionParams(params.convection) : null,
    sphere: params.sphere && params.sphere.enabled !== false ? normalizeSphereParams(params.sphere) : null,
    vortices: Array.isArray(params.vortices)
      ? params.vortices.filter(item => item && item.enabled !== false).slice(0, MAX_VORTICES).map(normalizeVortexParams) : [],
    birthLife: normalizeBirthLife(params.birthLife, life)
  };
}

function fract(value) {
  return value - Math.floor(value);
}

function getEmitterRankSeed(seed, emitterSeed) {
  return fract(seed + fract(emitterSeed * 0.61803398875 + 0.12345));
}

export function getGpuParticleLifecycleSample(index, count, time, params = {}) {
  const normalized = normalizeGpuParticleFeedbackParams(params);
  const safeIndex = Math.max(0, Math.floor(finiteNumber(index, 0)));
  const safeCount = Math.max(1, Math.floor(finiteNumber(count, 1)));
  const numericTime = finiteNumber(time, 0);
  const seed = deterministicSeed(safeIndex);
  const emitterIndex = safeIndex % normalized.emitters.length;
  const emitter = normalized.emitters[emitterIndex];
  const capacity = Math.ceil((safeCount - emitterIndex) / normalized.emitters.length);
  const birthLife = normalized.birthLife;
  const rankSeed = getEmitterRankSeed(seed, emitter.seed);
  const lifetime = Math.max(
    birthLife.lifetimeMin + (birthLife.lifetimeMax - birthLife.lifetimeMin) * seed,
    0.05
  );
  let age = -1;
  let cycle = -1;
  let birthTime = Number.NaN;

  if (safeIndex < safeCount && emitter.enabled && birthLife.enabled) {
    if (emitter.mode === 'burst') {
      const eligible = rankSeed * capacity < emitter.burstCount;
      if (eligible && numericTime >= emitter.startTime) {
        const event = emitter.loop
          ? Math.floor((numericTime - emitter.startTime) / emitter.loopInterval)
          : 0;
        birthTime = emitter.startTime + event * emitter.loopInterval;
        const insideDuration = emitter.duration <= 0 || birthTime <= emitter.startTime + emitter.duration + 0.00001;
        const eventAge = numericTime - birthTime;
        if (insideDuration && eventAge >= 0 && eventAge < lifetime) {
          age = eventAge;
          cycle = event;
        }
      }
    } else {
      birthTime = emitter.startTime;
      if (emitter.mode === 'continuous') {
        birthTime += rankSeed * capacity / Math.max(emitter.rate, 0.001);
      }
      const firstBirthInsideDuration = emitter.duration <= 0 ||
        birthTime <= emitter.startTime + emitter.duration + 0.00001;
      const elapsed = numericTime - birthTime;
      if (firstBirthInsideDuration && elapsed >= 0) {
        if (birthLife.respawn) {
          cycle = Math.floor(elapsed / lifetime);
          const cycleBirth = birthTime + cycle * lifetime;
          const cycleInsideDuration = emitter.duration <= 0 ||
            cycleBirth <= emitter.startTime + emitter.duration + 0.00001;
          if (cycleInsideDuration) {
            birthTime = cycleBirth;
            age = elapsed - cycle * lifetime;
          }
        } else if (elapsed < lifetime) {
          age = elapsed;
          cycle = 0;
        }
      }
    }
  }

  const active = age >= 0;
  const fadeIn = birthLife.fadeIn <= 0 ? 1 : Math.min(1, age / birthLife.fadeIn);
  const fadeOut = birthLife.fadeOut <= 0 ? 1 : Math.min(1, (lifetime - age) / birthLife.fadeOut);
  return {
    active,
    age: active ? age : -1,
    lifetime,
    normalizedAge: active ? age / lifetime : -1,
    opacity: active ? Math.max(0, Math.min(fadeIn, fadeOut)) : 0,
    cycle,
    birthTime: active ? birthTime : null,
    emitterIndex, emitterNodeId: emitter.nodeId, capacity,
    seed,
    rankSeed
  };
}

export function getGpuParticleTrailHistoryIndices(cursor, count, capacity) {
  const safeCapacity = Math.max(0, Math.floor(finiteNumber(capacity, 0)));
  const safeCount = Math.min(safeCapacity, Math.max(0, Math.floor(finiteNumber(count, 0))));
  if (!safeCapacity || safeCount === 0) return [];
  const safeCursor = ((Math.floor(finiteNumber(cursor, 0)) % safeCapacity) + safeCapacity) % safeCapacity;
  return Array.from({ length: safeCount }, (_, index) => (
    (safeCursor - index + safeCapacity) % safeCapacity
  ));
}

export function getGpuParticleFeedbackLayout(count, maxTextureSize = 4096) {
  const safeCount = Math.max(1, Math.floor(finiteNumber(count, 1)));
  const safeMax = Math.max(1, Math.floor(finiteNumber(maxTextureSize, 4096)));
  if (safeCount > safeMax * safeMax) {
    throw new Error(`Particle feedback requires ${safeCount} texels, above the GPU limit ${safeMax}x${safeMax}.`);
  }
  const width = Math.min(safeMax, Math.ceil(Math.sqrt(safeCount)));
  const height = Math.ceil(safeCount / width);
  return {
    width,
    height,
    texelCount: width * height,
    particleCount: safeCount
  };
}

export function ensureGpuParticleFeedbackUv(geometry, layout) {
  if (!geometry?.setAttribute) {
    throw new Error('Particle feedback requires a BufferGeometry.');
  }
  const positionCount = Math.max(0, Number(geometry.getAttribute?.('position')?.count || 0));
  const count = Math.min(positionCount, Math.max(0, Number(layout?.particleCount) || 0));
  const signature = `${layout.width}x${layout.height}:${count}`;
  const existing = geometry.getAttribute?.('aSimulationUv');
  if (existing?.count === positionCount && geometry.userData?.gpuParticleFeedbackUv === signature) {
    return existing;
  }
  const values = new Float32Array(positionCount * 2);
  for (let index = 0; index < positionCount; index += 1) {
    const clampedIndex = Math.min(index, Math.max(0, layout.texelCount - 1));
    values[index * 2] = ((clampedIndex % layout.width) + 0.5) / layout.width;
    values[index * 2 + 1] = (Math.floor(clampedIndex / layout.width) + 0.5) / layout.height;
  }
  const attribute = new THREE.BufferAttribute(values, 2);
  geometry.setAttribute('aSimulationUv', attribute);
  geometry.userData.gpuParticleFeedbackUv = signature;
  return attribute;
}

function deterministicSeed(index) {
  const value = Math.sin((index + 1) * 12.9898 + 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function assignComputeUniforms(material, uniforms) {
  Object.entries(uniforms).forEach(([name, uniform]) => {
    material.uniforms[name] = uniform;
  });
}

export function writeGpuParticleBasePositions(texture, geometry, layout) {
  const attribute = geometry?.getAttribute?.('position');
  if (!attribute) {
    throw new Error('Particle feedback requires a position attribute.');
  }
  const data = texture.image.data;
  data.fill(0);
  const count = Math.min(attribute.count, layout.particleCount, layout.texelCount);
  const array = attribute.array;
  const itemSize = Math.max(1, Number(attribute.itemSize) || 3);
  const direct = array && !attribute.isInterleavedBufferAttribute;
  for (let index = 0; index < count; index += 1) {
    const target = index * 4;
    if (direct) {
      const source = index * itemSize;
      data[target] = finiteNumber(array[source], 0);
      data[target + 1] = finiteNumber(array[source + 1], 0);
      data[target + 2] = finiteNumber(array[source + 2], 0);
    } else {
      data[target] = finiteNumber(attribute.getX?.(index), 0);
      data[target + 1] = finiteNumber(attribute.getY?.(index), 0);
      data[target + 2] = finiteNumber(attribute.getZ?.(index), 0);
    }
  }
  texture.needsUpdate = true;
  return {
    attribute,
    version: Number(attribute.version) || 0,
    array: attribute.array
  };
}

function createSimulation(renderer, layout, params, geometry, resetCount = 0, initialTime = 0) {
  const gpuCompute = new GPUComputationRenderer(layout.width, layout.height, renderer);
  const positionTexture = gpuCompute.createTexture();
  const velocityTexture = gpuCompute.createTexture();
  const positionSource = writeGpuParticleBasePositions(positionTexture, geometry, layout);
  const positionData = positionTexture.image.data;
  const velocityData = velocityTexture.image.data;
  const launch = geometry.getAttribute('aLaunchVelocity');
  for (let index = 0; index < layout.texelCount; index += 1) {
    // Mark every slot unborn so the first zero-delta GPU step uses exactly the
    // same spawn position and velocity path as later lifecycle cycles.
    positionData[index * 4 + 3] = -1;
    if (launch && index < launch.count) {
      velocityData[index * 4] = launch.getX(index);
      velocityData[index * 4 + 1] = launch.getY(index);
      velocityData[index * 4 + 2] = launch.getZ(index);
    }
    velocityData[index * 4 + 3] = deterministicSeed(index);
  }
  positionTexture.needsUpdate = true;
  velocityTexture.needsUpdate = true;

  const positionVariable = gpuCompute.addVariable('texturePosition', POSITION_SHADER, positionTexture);
  const velocityVariable = gpuCompute.addVariable('textureVelocity', VELOCITY_SHADER, velocityTexture);
  gpuCompute.setVariableDependencies(positionVariable, [positionVariable, velocityVariable]);
  gpuCompute.setVariableDependencies(velocityVariable, [positionVariable, velocityVariable]);

  const emitterTexture = new THREE.DataTexture(packEmitters(params.emitters), 4, params.emitters.length, THREE.RGBAFormat, THREE.FloatType);
  emitterTexture.needsUpdate = true;
  const bindings = params.attributes.length
    ? bakeParticleAttributes(params.attributes, positionData, velocityData, layout, params.emitters.length)
    : null;
  const traits = bindings ? new THREE.DataTexture(bindings.data, layout.width, layout.height, THREE.RGBAFormat, THREE.FloatType) : null;
  if (traits) traits.needsUpdate = true;
  const sharedUniforms = {
    uLaunch: { value: velocityTexture },
    uFluidField: { value: null }, uFluidSize: { value: 0 },
    uCell: { value: 1 }, uFluidCenter: { value: new THREE.Vector3() },
    uCoupling: { value: 0 },
    uMicroCurl: { value: 0 },
    uDraft: { value: new THREE.Vector4(0,0,0,0) },
    uPlume: { value: new THREE.Vector3() },
    uDiffusion: { value: 0 },
    uSphere: { value: new THREE.Vector4(0,0,0,0) },
    uSphereResponse: { value: new THREE.Vector3() },
    uRimWidth: { value: 0 },
    uVortexCount: { value: 0 },
    uVortices: { value: Array.from({ length: MAX_VORTICES }, () => new THREE.Vector4()) },
    uAxes: { value: Array.from({ length: MAX_VORTICES }, () => new THREE.Vector3()) },
    uVortexForce: { value: Array.from({ length: MAX_VORTICES }, () => new THREE.Vector3()) },
    uDeltaTime: { value: 0 },
    uTime: { value: 0 },
    uDrag: { value: params.drag },
    uDamping: { value: params.damping },
    uTurbulence: { value: params.turbulence },
    uCurl: { value: params.curl },
    uForce: { value: new THREE.Vector3(params.forceX, params.forceY, params.forceZ) },
    uAttraction: { value: params.attraction },
    uMaxVelocity: { value: params.maxVelocity },
    uParticleCount: { value: layout.particleCount },
    uEmitters: { value: emitterTexture },
    uUseTraits: { value: !!traits },
    uTraits: { value: traits },
    uUseNeighbors: { value: false },
    uNeighborForces: { value: null },
    uLifetimeMin: { value: params.birthLife.lifetimeMin },
    uLifetimeMax: { value: params.birthLife.lifetimeMax },
    uRespawn: { value: params.birthLife.respawn ? 1 : 0 },
    uLifecycleEnabled: { value: params.birthLife.enabled ? 1 : 0 },
    uBasePosition: { value: positionTexture },
    uAttractorCount: { value: 0 },
    uAttractors: {
      value: Array.from({ length: MAX_GPU_PARTICLE_ATTRACTORS }, () => new THREE.Vector4())
    },
    uAttractorShape: {
      value: Array.from({ length: MAX_GPU_PARTICLE_ATTRACTORS }, () => new THREE.Vector2(1, 1))
    },
    uCollisionPlaneCount: { value: 0 },
    uCollisionPlanes: {
      value: Array.from({ length: MAX_GPU_PARTICLE_COLLISION_PLANES }, () => new THREE.Vector4(0, 1, 0, -1))
    },
    uCollisionResponse: {
      value: Array.from({ length: MAX_GPU_PARTICLE_COLLISION_PLANES }, () => new THREE.Vector2())
    }
  };
  assignComputeUniforms(positionVariable.material, sharedUniforms);
  assignComputeUniforms(velocityVariable.material, sharedUniforms);
  const error = gpuCompute.init();
  if (error) {
    gpuCompute.dispose();
    emitterTexture.dispose();
    traits?.dispose();
    throw new Error(error);
  }
  sharedUniforms.uDeltaTime.value = 0;
  sharedUniforms.uTime.value = initialTime;
  const sphere = params.sphere;
  if (sphere) {
    sharedUniforms.uRimWidth.value = sphere.rimWidth;
    sharedUniforms.uSphere.value.set(sphere.centerX, sphere.centerY, sphere.centerZ, sphere.radius);
    sharedUniforms.uSphereResponse.value.set(sphere.side === 'inside' ? -1 : 1, sphere.restitution, sphere.friction);
  }
  gpuCompute.compute();
  const fluid = params.fluid ? createFluidGrid(renderer, gpuCompute, layout, geometry, params.fluid) : null;
  if (fluid) {
    sharedUniforms.uFluidField.value = fluid.field.texture;
    sharedUniforms.uFluidSize.value = fluid.size;
    sharedUniforms.uCell.value = fluid.cell;
    sharedUniforms.uFluidCenter.value.copy(fluid.center);
    fluid.step(gpuCompute.getCurrentRenderTarget(positionVariable).texture,
      gpuCompute.getCurrentRenderTarget(velocityVariable).texture, params.fluid, 0, initialTime);
  }
  return {
    supported: true,
    gpuCompute,
    positionVariable,
    velocityVariable,
    uniforms: sharedUniforms,
    basePositionTexture: positionTexture,
    emitterTexture, traits, bindings,
    colors: bindings?.colors?.map(hex => new THREE.Color(hex)) || null,
    grid: params.flock ? createNeighborGrid(renderer, gpuCompute, layout, geometry) : null,
    fluid,
    positionAttribute: positionSource.attribute,
    positionAttributeVersion: positionSource.version,
    positionArray: positionSource.array,
    historyTargets: [],
    historyCopyMaterial: null,
    historyCursor: -1,
    historyCaptureCount: 0,
    lastHistoryTime: Number.NaN,
    layout,
    resetCount,
    computeFrames: 0,
    computeSteps: 0,
    initializationSteps: 1,
    lastDelta: 0,
    lastTime: Number.NaN,
    resetVersion: params.resetVersion,
    geometry: null,
    error: ''
  };
}

function createHistoryTarget(layout) {
  const target = new THREE.WebGLRenderTarget(layout.width, layout.height, {
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    format: THREE.RGBAFormat,
    type: THREE.FloatType,
    depthBuffer: false,
    stencilBuffer: false
  });
  target.texture.generateMipmaps = false;
  target.texture.name = 'particle-feedback-history';
  return target;
}

function disposeHistoryTargets(state) {
  (state?.historyTargets || []).forEach((target) => target.dispose());
  if (state) {
    state.historyTargets = [];
    state.historyCursor = -1;
    state.historyCaptureCount = 0;
    state.historyTimes = [];
    state.lastHistoryTime = Number.NaN;
  }
}

function ensureHistoryTargets(state, trail, numericTime) {
  const capacity = trail.enabled && trail.opacity > 0 ? trail.samples : 0;
  const stride = trail.style === 'ribbon' ? Math.ceil(state.layout.particleCount / trail.strands) : 1;
  if (state.historyTargets.length === capacity && stride === state.historyStride) return;
  disposeHistoryTargets(state);
  state.historyStride = stride;
  state.historyLayout = stride > 1
    ? getGpuParticleFeedbackLayout(Math.floor(state.layout.particleCount / stride)) : state.layout;
  if (!capacity) return;
  if (!state.historyCopyMaterial) {
    state.historyCopyMaterial = state.gpuCompute.createShaderMaterial(COPY_POSITION_SHADER, {
      uSource: { value: null }, uStride: { value: stride },
      uHistoryWidth: { value: 0 }, uHistoryCount: { value: 0 }
    });
  }
  state.historyCopyMaterial.uniforms.uStride.value = stride;
  state.historyCopyMaterial.uniforms.uHistoryWidth.value = state.historyLayout.width;
  state.historyCopyMaterial.uniforms.uHistoryCount.value = state.historyLayout.particleCount;
  state.historyTargets = Array.from({ length: capacity }, () => createHistoryTarget(state.historyLayout));
  state.lastHistoryTime = numericTime;
}

function captureHistoryPosition(state, captureTime) {
  const capacity = state.historyTargets.length;
  if (!capacity) return false;
  state.historyCursor = (state.historyCursor + 1) % capacity;
  state.historyCopyMaterial.uniforms.uSource.value = state.gpuCompute
    .getCurrentRenderTarget(state.positionVariable)
    .texture;
  state.gpuCompute.doRenderTarget(state.historyCopyMaterial, state.historyTargets[state.historyCursor]);
  state.historyCaptureCount = Math.min(capacity, state.historyCaptureCount + 1);
  state.historyTimes[state.historyCursor] = captureTime;
  state.lastHistoryTime = captureTime;
  return true;
}

function disposeSimulation(state) {
  disposeHistoryTargets(state);
  state?.historyCopyMaterial?.dispose?.();
  state?.traits?.dispose();
  state?.emitterTexture?.dispose();
  state?.grid?.dispose();
  state?.fluid?.dispose();
  state?.positionVariable?.material?.dispose();
  state?.velocityVariable?.material?.dispose();
  if (state?.gpuCompute) {
    state.gpuCompute.dispose();
  }
}

function stateKey(scope, nodeId) {
  return `${scope || 'viewport'}\u0000${nodeId || 'particle-feedback'}`;
}

export class GpuParticleFeedbackManager {
  constructor() {
    this.rendererStates = new WeakMap();
  }

  getRendererStates(renderer) {
    let states = this.rendererStates.get(renderer);
    if (!states) {
      states = new Map();
      this.rendererStates.set(renderer, states);
    }
    return states;
  }

  release(renderer, scope, nodeId) {
    const states = this.rendererStates.get(renderer);
    const key = stateKey(scope, nodeId);
    const state = states?.get(key);
    if (!state) return false;
    disposeSimulation(state);
    states.delete(key);
    return true;
  }

  prune(renderer, scope, activeNodeIds = []) {
    const states = this.rendererStates.get(renderer);
    if (!states) return 0;
    const prefix = `${scope || 'viewport'}\u0000`;
    const active = new Set(activeNodeIds.map((id) => stateKey(scope, id)));
    let released = 0;
    [...states.entries()].forEach(([key, state]) => {
      if (key.startsWith(prefix) && !active.has(key)) {
        disposeSimulation(state);
        states.delete(key);
        released += 1;
      }
    });
    return released;
  }

  disposeRenderer(renderer) {
    const states = this.rendererStates.get(renderer);
    if (!states) return 0;
    states.forEach((state) => disposeSimulation(state));
    const count = states.size;
    states.clear();
    this.rendererStates.delete(renderer);
    return count;
  }

  step({ renderer, scope = 'viewport', nodeId = 'particle-feedback', geometry, count, time = 0, params = {} }) {
    const normalized = normalizeGpuParticleFeedbackParams(params);
    if (!normalized.enabled) {
      this.release(renderer, scope, nodeId);
      return { supported: true, enabled: false, reason: 'disabled', params: normalized };
    }
    if (!renderer || !geometry) {
      return { supported: false, enabled: false, reason: 'missing-renderer-or-geometry', params: normalized };
    }
    if (!renderer.capabilities?.isWebGL2 || renderer.capabilities.maxVertexTextures <= 0) {
      this.release(renderer, scope, nodeId);
      return { supported: false, enabled: false, reason: 'webgl2-vertex-textures-required', params: normalized };
    }

    const layout = getGpuParticleFeedbackLayout(count, renderer.capabilities.maxTextureSize);
    ensureGpuParticleFeedbackUv(geometry, layout);
    const states = this.getRendererStates(renderer);
    const key = stateKey(scope, nodeId);
    let state = states.get(key);
    // Timeline mode advances on a fixed simulation clock. The viewport catches
    // up in small batches when scrubbing; the sequential exporter never skips
    // integration steps. Existing free-running graphs retain the original clock.
    const fixed = params.timeSource === 'timeline';
    const hz = clampNumber(params.timelineFps, 30, 24, 120);
    const targetTick = Math.round(Math.max(0, finiteNumber(time, 0)) * normalized.timeScale * hz);
    const numericTime = fixed ? targetTick / hz : finiteNumber(time, 0);
    let resetReason = '';
    // Re-bake static birth attributes and spawn parameters only on edits.
    const signature = JSON.stringify([
      normalized.emitters, normalized.birthLife, normalized.attributes, !!normalized.flock,
      normalized.fluid?.gridSize, normalized.fluid?.extent, normalized.fluid?.gridOffsetY, normalized.sphere,
      fixed && [hz, normalized.substeps, normalized.drag, normalized.damping, normalized.turbulence,
        normalized.curl, normalized.forceX, normalized.forceY, normalized.forceZ, normalized.attraction,
        normalized.maxVelocity, normalized.attractors, normalized.vortices, normalized.collisionPlanes,
        normalized.trail.enabled && normalized.trail.opacity > 0 &&
          [normalized.trail.style,normalized.trail.samples,normalized.trail.strands,normalized.trail.interval],
        normalized.flock, normalized.convection, normalized.fluid && { ...normalized.fluid, densityGlow: undefined }]
    ]);
    const resetNeeded = !state ||
      state.signature !== signature ||
      state.layout?.particleCount !== layout.particleCount ||
      state.layout?.width !== layout.width ||
      state.layout?.height !== layout.height ||
      state.geometry !== geometry ||
      state.resetVersion !== normalized.resetVersion ||
      (Number.isFinite(state.lastTime) && (numericTime < state.lastTime - 0.0001 || (!fixed && numericTime - state.lastTime > 0.75)));

    if (resetNeeded) {
      if (!state) resetReason = 'created';
      else if (state.resetVersion !== normalized.resetVersion) resetReason = 'reset-version';
      else if (state.geometry !== geometry) resetReason = 'geometry-changed';
      else if (state.layout?.particleCount !== layout.particleCount || state.layout?.width !== layout.width || state.layout?.height !== layout.height) resetReason = 'layout-changed';
      else if (state.signature !== signature) resetReason = 'profile-changed';
      else resetReason = 'timeline-seek';
      const resetCount = (state?.resetCount || 0) + (state ? 1 : 0);
      disposeSimulation(state);
      try {
        state = createSimulation(renderer, layout, normalized, geometry, resetCount, fixed ? 0 : numericTime);
        state.tick = 0;
        state.geometry = geometry;
      } catch (error) {
        state = {
          supported: false,
          layout,
          geometry,
          resetVersion: normalized.resetVersion,
          resetCount,
          lastTime: numericTime,
          error: error?.message || String(error)
        };
      }
      state.signature = signature;
      states.set(key, state);
    }

    if (!state.supported) {
      return {
        supported: false,
        enabled: false,
        reason: 'float-feedback-unavailable',
        error: state.error,
        width: layout.width,
        height: layout.height,
        particleCount: layout.particleCount,
        params: normalized
      };
    }

    const positionAttribute = geometry.getAttribute?.('position');
    const positionVersion = Number(positionAttribute?.version) || 0;
    if (
      positionAttribute &&
      (
        state.positionAttribute !== positionAttribute ||
        state.positionAttributeVersion !== positionVersion ||
        state.positionArray !== positionAttribute.array
      )
    ) {
      const positionSource = writeGpuParticleBasePositions(state.basePositionTexture, geometry, layout);
      state.positionAttribute = positionSource.attribute;
      state.positionAttributeVersion = positionSource.version;
      state.positionArray = positionSource.array;
    }

    const rawDelta = Number.isFinite(state.lastTime) ? Math.max(0, numericTime - state.lastTime) : 0;
    // Offline frames can be requested non-sequentially. Never return an
    // incomplete frame from the exporter, even for a seek past ten seconds.
    const ticks = fixed ? Math.min(targetTick - state.tick, scope === 'export-frame' ? Infinity : 4) : 0;
    const scaledDelta = fixed ? ticks / hz : Math.min(rawDelta * normalized.timeScale, 0.2);
    const stepCount = fixed ? ticks * normalized.substeps : scaledDelta > 0.000001 ? normalized.substeps : 0;
    const stepDelta = fixed ? 1 / (hz * normalized.substeps) : stepCount ? scaledDelta / stepCount : 0;
    const startTime = fixed ? state.tick / hz : numericTime - scaledDelta;
    ensureHistoryTargets(state, normalized.trail, startTime);
    state.uniforms.uDrag.value = normalized.drag;
    state.uniforms.uDamping.value = normalized.damping;
    state.uniforms.uTurbulence.value = normalized.turbulence;
    state.uniforms.uCurl.value = normalized.curl;
    state.uniforms.uForce.value.set(normalized.forceX, normalized.forceY, normalized.forceZ);
    state.uniforms.uAttraction.value = normalized.attraction;
    state.uniforms.uCoupling.value = state.fluid ? normalized.fluid.coupling : 0;
    state.uniforms.uMicroCurl.value = state.fluid ? normalized.fluid.microCurl : 0;
    const convection = normalized.convection;
    if (convection) {
      state.uniforms.uDraft.value.set(convection.rise, convection.breeze, convection.sway, convection.roll);
      state.uniforms.uPlume.value.set(convection.transitionHeight, convection.plumeWidth, convection.pulse);
      state.uniforms.uDiffusion.value = convection.diffusion;
    } else state.uniforms.uDraft.value.x = 0;
    state.uniforms.uVortexCount.value = normalized.vortices.length;
    normalized.vortices.forEach((v,i) => {
      state.uniforms.uVortices.value[i].set(v.centerX, v.centerY, v.centerZ, v.radius);
      state.uniforms.uAxes.value[i].set(v.axisX, v.axisY, v.axisZ);
      state.uniforms.uVortexForce.value[i].set(v.spin, v.pull, v.lift);
    });
    state.uniforms.uMaxVelocity.value = normalized.maxVelocity;
    state.uniforms.uParticleCount.value = layout.particleCount;
    state.uniforms.uLifetimeMin.value = normalized.birthLife.lifetimeMin;
    state.uniforms.uLifetimeMax.value = normalized.birthLife.lifetimeMax;
    state.uniforms.uRespawn.value = normalized.birthLife.respawn ? 1 : 0;
    state.uniforms.uLifecycleEnabled.value = normalized.birthLife.enabled ? 1 : 0;
    state.uniforms.uAttractorCount.value = normalized.attractors.length;
    state.uniforms.uAttractors.value.forEach((uniformValue, index) => {
      const attractor = normalized.attractors[index];
      uniformValue.set(
        attractor?.centerX || 0,
        attractor?.centerY || 0,
        attractor?.centerZ || 0,
        attractor?.strength || 0
      );
      state.uniforms.uAttractorShape.value[index].set(
        attractor?.radius || 1,
        attractor?.falloff || 1
      );
    });
    state.uniforms.uCollisionPlaneCount.value = normalized.collisionPlanes.length;
    state.uniforms.uCollisionPlanes.value.forEach((uniformValue, index) => {
      const plane = normalized.collisionPlanes[index];
      uniformValue.set(
        plane?.normalX || 0,
        plane?.normalY ?? 1,
        plane?.normalZ || 0,
        plane?.offset ?? -1
      );
      state.uniforms.uCollisionResponse.value[index].set(
        plane?.restitution || 0,
        plane?.friction || 0
      );
    });
    state.uniforms.uDeltaTime.value = stepDelta;
    for (let index = 0; index < stepCount; index += 1) {
      const substepStartTime = fixed
        ? (state.tick * normalized.substeps + index) * stepDelta
        : startTime + stepDelta * index;
      if (
        state.historyTargets.length &&
        (
          state.historyCaptureCount === 0 ||
          substepStartTime - state.lastHistoryTime >= normalized.trail.interval - 0.000001
        )
      ) {
        captureHistoryPosition(state, substepStartTime);
      }
      if (state.fluid && index % normalized.substeps === 0) {
        state.fluid.step(
          state.gpuCompute.getCurrentRenderTarget(state.positionVariable).texture,
          state.gpuCompute.getCurrentRenderTarget(state.velocityVariable).texture,
          normalized.fluid, stepDelta * normalized.substeps, substepStartTime
        );
      }
      if (state.grid) {
        state.grid.step(
          state.gpuCompute.getCurrentRenderTarget(state.positionVariable).texture,
          state.gpuCompute.getCurrentRenderTarget(state.velocityVariable).texture,
          normalized.flock
        );
        state.uniforms.uNeighborForces.value = state.grid.texture;
        state.uniforms.uUseNeighbors.value = true;
      }
      state.uniforms.uTime.value = substepStartTime + stepDelta;
      state.gpuCompute.compute();
    }
    if (stepCount) state.computeFrames += fixed ? ticks : 1;
    if (fixed) state.tick += ticks;
    state.computeSteps += stepCount;
    state.lastDelta = rawDelta;
    state.lastTime = fixed ? state.tick / hz : numericTime;
    state.resetVersion = normalized.resetVersion;

    const bytesPerTexel = 4 * 4;
    const pingPongByteLength = layout.texelCount * bytesPerTexel * 4;
    const basePositionByteLength = layout.texelCount * bytesPerTexel;
    const trailByteLength = state.historyTargets.length * state.historyLayout.texelCount * bytesPerTexel;
    const fieldBytes = (state.grid?.bytes || 0) + (state.fluid?.bytes || 0) + (state.bindings?.data.byteLength || 0)
      + state.emitterTexture.image.data.byteLength + layout.texelCount * bytesPerTexel; // launch velocity + seed
    const stateByteLength = pingPongByteLength + basePositionByteLength + trailByteLength + fieldBytes;
    const historyIndices = getGpuParticleTrailHistoryIndices(
      state.historyCursor,
      state.historyCaptureCount,
      state.historyTargets.length
    );
    const historyTextures = historyIndices.map((index) => state.historyTargets[index].texture);
    return {
      supported: true,
      enabled: true,
      reason: resetReason || 'running',
      reset: Boolean(resetReason),
      resetCount: state.resetCount,
      width: layout.width,
      height: layout.height,
      texelCount: layout.texelCount,
      particleCount: layout.particleCount,
      pingPongByteLength,
      basePositionByteLength,
      trailByteLength,
      stateByteLength,
      stateSpace: 'model-local-position',
      attributeNames: state.bindings?.names || [],
      missingAttributes: state.bindings?.missing || [],
      traitTexture: state.traits,
      colors: state.colors,
      neighborGrid: state.grid ? 64 : 0,
      neighborUnavailable: !!normalized.flock && !state.grid,
      fluidGrid: state.fluid?.size || 0,
      fluidFrames: state.fluid?.frames || 0,
      fluidByteLength: state.fluid?.bytes || 0,
      fluidUnavailable: !!normalized.fluid && !state.fluid,
      fluidTexture: state.fluid?.field.texture,
      fluidCenter: state.fluid?.center,
      fluidCell: state.fluid?.cell,
      baseTexture: state.basePositionTexture,
      simulatedTime: state.lastTime,
      pendingTicks: fixed ? targetTick - state.tick : 0,
      lifecycleTimeModel: 'absolute-cycle-v1',
      lifecycleSeekDeterministic: true,
      motionSeekDeterministic: fixed && state.tick === targetTick && !!geometry.userData.freeParticles,
      positionTexture: state.gpuCompute.getCurrentRenderTarget(state.positionVariable).texture,
      velocityTexture: state.gpuCompute.getCurrentRenderTarget(state.velocityVariable).texture,
      historyTextures,
      historyDelays: historyIndices.map((index) => state.lastTime - state.historyTimes[index]),
      historyLayout: state.historyLayout,
      historyStride: state.historyStride,
      historySampleCount: historyTextures.length,
      historyCapacity: state.historyTargets.length,
      computeFrames: state.computeFrames,
      computeSteps: state.computeSteps,
      initializationSteps: state.initializationSteps,
      frameSteps: stepCount,
      delta: rawDelta,
      params: normalized
    };
  }
}
