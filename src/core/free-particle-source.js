import * as THREE from 'three';

export const PARTICLE_SHAPES = Object.freeze({
  point: '点源', disk: '圆盘', ring: '圆环', shell: '球面', ball: '球体', box: '方盒',
  orb: '球壳射流', mist: '双涡雾团', smoke: '细烟源', strokes: '手绘线条'
});

export const FREE_PARTICLE_PRESETS = Object.freeze({
  smoke: { name: '一缕青烟', count: 500000, shape: 'smoke', radius: 0.024, width: 1, launch: 0.91, seed: 63 },
  point: { name: '基础发射器', count: 24000, shape: 'point', radius: 1.5, width: 1.78, launch: 2.04, seed: 17 },
  orb: { name: '流光球壳', count: 380000, shape: 'orb', radius: 2, width: 1.075, launch: 1, seed: 47 },
  mist: { name: '潮汐雾团', count: 183000, shape: 'mist', radius: 2.5, width: 0.92, launch: 0.69, seed: 149 }
});

function range(n, fallback, min, max) {
  return Number.isFinite(Number(n)) ? Math.min(max, Math.max(min, Number(n))) : fallback;
}

export function normalizeParticleSource(value = {}) {
  const preset = Object.hasOwn(FREE_PARTICLE_PRESETS, value.preset) ? value.preset : 'point';
  const defaults = FREE_PARTICLE_PRESETS[preset];
  const strokes = sanitizePaths(value.strokes);
  const mistPaths = sanitizePaths(value.mistPaths);
  return {
    version: 1, preset,
    shape: Object.hasOwn(PARTICLE_SHAPES, value.shape) ? value.shape : defaults.shape,
    seed: Math.round(range(value.seed, defaults.seed, 0, 999999)),
    radius: range(value.radius, defaults.radius, 0.01, 20),
    width: range(value.width, defaults.width, 0, 4),
    launch: range(value.launch, defaults.launch, 0, 8),
    evolution: range(value.evolution, 1, 0, 2),
    ...(strokes.length ? { strokes } : {}),
    ...(mistPaths.length === jets.length ? { mistPaths } : {}),
    rotation: range(value.rotation, preset === 'point' ? 44 : 0, -180, 180)
  };
}

export function sanitizePaths(paths) {
  if (!Array.isArray(paths)) return [];
  return paths.slice(0,16).filter(Array.isArray).map(path => path.slice(0,128)
    .filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .map(p => [+range(p[0],0,-2,2).toFixed(5), +range(p[1],0,-2,2).toFixed(5)])
    .filter((p,i,all) => !i || Math.hypot(p[0]-all[i-1][0],p[1]-all[i-1][1])>0.0001)
  ).filter(path => path.length>=2);
}

// Stable per-slot randomness: changing the pool size retains existing particles.
// No models, animation tracks, source images, triangulation or frame tables.
function randomStream(seed) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
const { PI, sin, cos, sqrt, exp } = Math;
const tau = 2 * PI;
const gaussian = (x,w) => exp(-x*x/(w*w));
const normal = r => (r()+r()+r()+r()-2)*1.72;
const clamp01 = v => Math.min(1, Math.max(0, v));

// Each distribution runs once, at birth. The last five components are initial
// velocity, radiance and palette coordinate. Only the solver moves particles.
function primitive(r, settings) {
  const a = tau*r(), z = 2*r()-1, lateral = sqrt(1-z*z);
  const dx = cos(a), dy = sin(a), w = settings.width;
  const level = 0.15 + 0.75 * r() ** 2;
  const spread = 0.035 * w;
  switch (settings.shape) {
    case 'smoke': {
      const q = z*w, halo = r()<0.29;
      const x = halo ? dx*0.85*w : 0.21*sin(4*q)+0.31*q+0.061*normal(r)*w;
      const depth = halo ? dy*w : q+0.019*normal(r)*w;
      return [x, 0.035*r(), depth, x*0.042, 1.1-0.21*Math.abs(q), depth*0.052,
        halo ? 0.64 : 0.62+0.34*cos(q*4)**2, Math.abs(z)];
    }
    case 'ring': {
      const radius = 1 + normal(r)*spread;
      return [radius*dx, radius*dy, normal(r)*spread, -dy,dx,0,level,r()];
    }
    case 'disk': {
      const radius = sqrt(r());
      return [radius*dx, radius*dy, normal(r)*spread, -dy*radius,dx*radius,0.25,level,radius];
    }
    case 'ball':
    case 'shell': {
      const radius = settings.shape === 'shell' ? 1 + normal(r)*spread : Math.cbrt(r());
      return [radius*dx*lateral, radius*dy*lateral, radius*z, -dy*lateral,dx*lateral,0,level,0.5+z*0.5];
    }
    case 'box':
      return [2*r()-1,2*r()-1,z*w, dx*0.12, 0.5,dy*0.12,level,r()];
    default: {
      const speed = 0.6 + 0.55*r(), jet = 0.28*w*sqrt(r());
      return [spread*normal(r),spread*normal(r),spread*normal(r),jet*dx,speed,jet*dy,level,r()];
    }
  }
}

function sphereJet(r, settings) {
  const t = r(), w = settings.width;
  // Particles seeded in thin nested spherical bands, plus a dim interior.
  if (t < 0.18) {
    const a = tau*r(), k = Math.floor(7*r());
    const z = k === 6 ? 1.72*(r()-0.5) : (k+1)*0.018*cos(5*a+k) + 0.012*normal(r);
    const phase = k*2.4 + a*5;
    const radius = 0.998 - w*(0.004 + k*0.004 + 0.006*(1+sin(phase))
      + 0.004*cos(11*a + k) + 0.002*normal(r) + 0.004*k*r()**2);
    const rad = sqrt(Math.max(0, radius*radius-z*z));
    const rim = gaussian(a-0.57,0.43) + gaussian(a-0.57-tau,0.43) + 0.055*gaussian(a-1.26,0.84);
    const lum = (0.001 + 0.286*rim + 0.016*gaussian(a-3.5,0.47)) * (k===6 ? 0.025 : 1.1-k*0.17);
    return [rad*cos(a),rad*sin(a),z,-0.071*sin(a),0.071*cos(a),0.019*cos(phase),lum,0.38,-0.07];
  }
  if (t < 0.691) {
    // Two interleaved populations in one jet. Axial impulse and shear differ,
    // so the stream bifurcates without target poses or time-dependent paths.
    const lower = t < 0.487;
    const s = 1-(1-r())**1.26;
    const q = (2*r()-1)*w;
    const spread = 1 - 0.50*s + 0.12*sin(14*s+q) + 0.48*gaussian(s,0.17);
    const knot = gaussian(1-s,0.124);
    const phase = 9*s+3*q;
    const roll = sin(phase) + 0.53*sin(18*s+q*4) + 0.23*sin(31*s+q*6);
    const ridge = q*0.198 + w*(0.034*roll + 0.013*sin(q*13+14*s));
    let x = -0.962 + 1.029*s + spread*0.44*ridge + 0.015*sin(18*s+q);
    let y = 0.528-0.849*s-0.197*exp(-s*17)+spread*ridge + 0.036*sin(7*s);
    x += 0.003*normal(r)*w + knot*(0.048*sin(24*s+4*q)+0.017*cos(11*q));
    y += 0.003*normal(r)*w + knot*0.044*cos(31*s+q*6);
    x += w*0.009*sin(27*s+8*q)*sin(13*s+q);
    y += w*0.013*sin(36*s+4*q)*cos(17*s-q*2);
    const z = 0.18*sin(phase*0.6) + q*0.16 + 0.007*normal(r);
    const speed = s*s;
    const vx = (lower ? 0.39 : 1.03)*speed + 0.062*sin(7*s+q) + 0.034*q*(lower ? -s : s) + 0.094*s;
    const vy = (lower ? -0.684*speed*speed*speed + 0.032*sin(4*s) : 0.144*speed + 0.543*q*s)
      + 0.1*sin(PI*s) + 0.053*cos(8*s-q*2);
    const bright = 0.28 + 0.83*gaussian(q+0.18,0.18) + 0.26*gaussian(q-0.55,0.09)
      + 0.21*gaussian(q+0.72,0.05) + 0.13*cos(9*s+13*q);
    const lum = (lower ? 0.318 : 0.165) * bright * (1 + knot*0.78) * (1.18-0.25*s) * (0.38+0.62*sqrt(Math.max(0,sin(PI*(q/Math.max(w,0.001)*0.5+0.5)))));
    return [x,y,z,vx,vy,0.088*sin(10*s+q*2),lum,0.11+0.48*knot+0.14*r(),lower ? -0.126-0.11*knot : -0.14+0.088*q];
  }
  const u = r(), band = Math.floor(r()*11), q = normal(r)*w, phase = band*1.37 + q*0.13;
  if (t < 0.869) {
    // A fainter cross-current. Its right-hand wake fans out and rises.
    const x = -0.98 + 1.94*u + 0.096*sin(7*u+phase)*(1-u);
    const y = 0.089 - 0.508*(1-exp(-4.31*u)) + 0.085*sin(11*u+phase)*(1.17-u)
      + 0.031*sin(19*u+2*phase+q*0.28) + 0.070*cos(phase) + 0.006*q + 0.05*cos(8*u+phase);
    const lum = (0.008 + 0.020*(band%3===0 ? 1 : 0.59)) * (0.47+0.53*cos(12*u+phase)**2)*(0.73+0.17*u);
    return [x,y,0.18*sin(7*u+phase)+0.013*q,0.22*(1-u),0.12*u-0.016,0.07*cos(phase),lum,0.37,0.53*u+0.016];
  }
  if (t < 0.952) {
    // Outer return spiral and a small detached thread inside the sphere.
    const a = 2.94+u*1.34, radius = 0.974 - 0.007*sin(8*u+phase)
      - 0.11*gaussian(u-0.83,0.11) - 0.036*(1+cos(4*u+phase)) - 0.006*q;
    const ripple = 0.027*sin(22*u+phase*0.13+0.3*q)+0.008*sin(49*u+phase);
    let x = radius*cos(a)+ripple, y = radius*sin(a)+ripple;
    if (band<6) {
      x = -0.98 + 0.66*u + 0.074*cos(11*u+0.067*phase) - 0.037*sin(19*u+0.06*phase) + 0.003*q;
      y = -0.24 - 0.62*u + 0.07*sin(9*u+phase*0.048)+0.025*cos(21*u+q*0.2);
    }
    const L = (0.007+0.042*gaussian(u-0.61,0.11)+0.009*gaussian(u-0.88,0.1))*(1+0.76*cos(phase));
    return [x, y, 0.09*sin(6*u+phase)+0.006*q,0.12*u,0.045*cos(5*u),0.037*sin(phase),L,0.49,-0.03];
  }
  const a = tau*u, radius = sqrt(r())*0.98;
  return [cos(a)*radius,sin(a)*radius,0.19*q,-0.16*sin(a),0.16*cos(a),0.04*q,0.003,0.28];
}

// Curved emitter axes in normalized source space. Each jet has its own
// thickness, luminous core and launch impulse. There is no geometry to sample.
const jets = [
  [[-0.80,0.26],[-0.75,0.13],[-0.67,0.17],[-0.59,0.19],[-0.45,0.21],[-0.39,0.30],[-0.39,0.438]],
  [[-0.8,0.29],[-0.74,0.06],[-0.64,-0.046],[-0.55,0.06],[-0.52,0.19],[-0.42,0.146],[-0.36,0.14],[-0.28,0.4]],
  [[-1.07,0.02],[-0.84,-0.094],[-0.889,-0.156],[-0.755,-0.199],[-0.64,-0.232],[-0.54,-0.132],[-0.45,0.007],[-0.34,0.116]],
  [[-1.21,0.04],[-1.04,0.10],[-0.86,0.062],[-0.78,-0.064],[-0.59,-0.01],[-0.55,0.12],[-0.72,0.23],[-0.74,0.411],[-0.58,0.533]],
  [[-0.034,-0.501],[-0.046,-0.329],[0.106,-0.18],[0.176,-0.07],[0.29,0.024],[0.251,0.19],[0.38,0.38]],
  [[0.16,-0.53],[0.065,-0.38],[-0.13,-0.316],[-0.08,-0.17],[-0.177,0.032],[-0.065,0.021],[0.1,-0.19],[0.21,-0.156]],
  [[-0.05,0.19],[0.09,0.14],[0.19,0.13],[0.32,0.22],[0.38,0.48],[0.57,0.4],[0.614,0.19],[0.55,-0.028],[0.51,-0.18],[0.27,-0.24]]
];

export function jetPoint(points,u) {
  const x = u*(points.length-1), i = Math.min(Math.floor(x),points.length-2), f = x-i;
  const a = points[i-1] || points[0], b = points[i], c = points[i+1], d = points[i+2] || c;
  const component = j => b[j]+0.5*f*(c[j]-a[j]+f*(2*a[j]-5*b[j]+4*c[j]-d[j]+f*(3*(b[j]-c[j])+d[j]-a[j])));
  return [component(0),component(1)];
}

function mistJets(r, settings) {
  const t = r(), u = r();
  const k = t<0.166 ? 0 : t<0.349 ? 1 : t<0.506 ? 2 : t<0.681 ? 3 : t<0.794 ? 4 : t<0.88 ? 5 : 6;
  const left = k<4;
  const q = (r()*2-1), w = settings.width;
  const gate = sin(PI*u);
  let [x,y] = jetPoint((settings.mistPaths || jets)[k],u);
  // A thin core with rolled edges plus a sparse population of outlying droplets.
  const width = [0.078,0.112,0.043,0.102,0.048,0.082,0.080][k] * w;
  const a = u*15 + k*1.77 + q*2.2 + 0.48*sin(u*22+q);
  const roll = a + 0.48*sin(2*a-1.4*q);
  const v = width*(0.82+0.21*sin(15*u+0.94*k)+0.14*cos(9*q+19*u));
  const spray = r()**5;
  const grain = (0.001 + spray*0.056)*(k===2 ? 0.56 : 1)*w;
  x += v*(0.9*q + 0.69*sin(roll) + 0.21*cos(35*u+3*q)+0.11*sin(40*u+12*q))+grain*normal(r);
  y += v*(0.85*q + 0.48*cos(a-1.7*q)+0.26*sin(33*u+3*q)+0.11*cos(60*u-9*q))+grain*normal(r);
  const z = 0.104*sin(roll) + q*0.08 + 0.015*normal(r);
  const ridge = 0.045 + 0.76*gaussian(q,0.43) + 0.27*gaussian(q-0.67,0.10) + 0.17*gaussian(q+0.79,0.08);
  const core = k===0 ? 0.14+1.06*gaussian(u-0.56,0.28)
    : k===1 ? 0.22+0.79*gaussian(u-0.57,0.25)
      : k===2 ? 0.24+0.49*gaussian(u-0.36,0.21)
        : k===3 ? 0.16+0.32*gaussian(u-0.53,0.24)
          : k===4 ? 0.23+0.42*gaussian(u-0.33,0.22)
            : k===5 ? 0.18 : 0.047+0.176*gaussian(u-0.18,0.087)+0.083*gaussian(u-0.59,0.08);
  const light = core * ridge * (0.42+0.58*cos(q*6.4+16*u)**2) * (0.3+gate*0.7) * (1-0.6*spray);
  const vx = (left ? -0.028 + 0.245*sin(5*x+1.61*y) : 0.143+0.38*clamp01(x+0.1))
    + 0.102*sin(12*y+z*4+1.2*q) + 0.068*cos(19*x-0.75*k);
  const vy = (left ? 0.047 + 0.195*sin(8.4*x-1.35) + 0.24*sin(7.9*y+1.78*x) : -0.096+0.21*cos(8*x-6*y))
    + 0.061*sin(12*x-z*7+0.71*k)+0.050*sin(23*u+6*q);
  return [x,y,z,vx,vy,0.19*sin(a+q),light,left ? clamp01(0.063+0.761*core+0.14*r()) : 0.174+0.496*core,
    [-0.09,0.016,-0.193,0.046,-0.102,-0.064,-0.188][k]];
}

const defaultStrokes = [
  [[-0.91,-0.24],[-0.55,0.23],[-0.22,0.29],[0.16,-0.14],[0.55,-0.25],[0.83,0.21]]
];

export function emitterPaths(source, mist = false) {
  const settings = normalizeParticleSource(source);
  return structuredClone(mist ? settings.mistPaths || jets : settings.strokes || defaultStrokes);
}

// Reparameterize drawn strokes by arc length once to make emission density
// independent of pointer speed. The tangents provide launch directions.
function createStrokeSampler(settings) {
  const segments = [];
  let total = 0;
  for (const path of emitterPaths(settings)) {
    const begin = total, firstSegment = segments.length;
    const n = path.length * 12;
    let [x,y] = path[0];
    for (let i=1; i<=n; i++) {
      const [x1,y1] = jetPoint(path,i/n);
      const length = Math.hypot(x1-x,y1-y);
      if (length > 0.000001) {
        segments.push({ x,y,dx:(x1-x)/length,dy:(y1-y)/length,start:total });
        total += length;
      }
      x=x1; y=y1;
    }
    for (let i=firstSegment; i<segments.length; i++) {
      segments[i].begin = begin;
      segments[i].length = total-begin;
    }
  }
  return r => {
    const s = r()*total;
    let lo=0, hi=segments.length;
    while (lo+1<hi) {
      const mid=(lo+hi)>>1;
      if (segments[mid].start > s) hi=mid;
      else lo=mid;
    }
    const {x,y,dx,dy,start,begin,length} = segments[lo];
    const t = s-start;
    const envelope = sqrt(Math.max(0,sin(PI*(s-begin)/length)));
    const lane = (r()*2-1), q = lane * settings.width;
    const angle = 8*s + 3.6*lane;
    const offset = envelope*(q*0.055 + settings.width*(0.018*sin(angle)+0.006*sin(19*s+6*lane)+0.0018*normal(r)));
    const speed = (0.31+0.11*cos(7*s+q)+0.13*q)*envelope;
    const lift = 0.137*sin(4*s+2*q)*envelope;
    return [
      0.72*(x+dx*t)-dy*offset, 0.72*(y+dy*t)+dx*offset, 0.061*q*cos(angle),
      dx*speed-dy*lift,dy*speed+dx*lift,0.072*cos(7*s),
      envelope*(0.013+0.165*gaussian(lane,0.32)+0.07*gaussian(lane+0.63,0.16)), 0.5+0.47*cos(2.7*s+q)
    ];
  };
}

export function createFreeParticleGeometry(value, requestedCount) {
  const settings = normalizeParticleSource(value);
  const count = Math.round(range(requestedCount, FREE_PARTICLE_PRESETS[settings.preset].count, 1, 1000000));
  const r = randomStream(settings.seed);
  const sampler = settings.shape === 'orb' ? sphereJet : settings.shape === 'mist' ? mistJets
    : settings.shape === 'strokes' ? createStrokeSampler(settings) : primitive;
  const g = new THREE.BufferGeometry();
  const attribute = (name, size=1) => {
    const data = new Float32Array(count*size);
    g.setAttribute(name, new THREE.BufferAttribute(data, size));
    return data;
  };
  const positions = attribute('position',3);
  const velocity = attribute('aLaunchVelocity',3);
  const colors = attribute('aParticleColor',3);
  const normals = attribute('aNormal',3);
  const seeds = attribute('aSeed');
  const mixes = attribute('aMix');
  const orders = attribute('aGrowthOrder');
  const weights = attribute('aTextureWeight');
  const rates = attribute('aDyeRate');
  const cs = cos(settings.rotation*PI/180), sn = sin(settings.rotation*PI/180);
  for (let i=0; i<count; i++) {
    const [x,y,z,vx,vy,vz,light,mix,rate=0] = sampler(r,settings);
    const k = i*3;
    positions[k] = settings.radius*(cs*x-sn*y);
    positions[k+1] = settings.radius*(sn*x+cs*y);
    positions[k+2] = settings.radius*z;
    velocity[k] = settings.launch*(cs*vx-sn*vy);
    velocity[k+1] = settings.launch*(sn*vx+cs*vy);
    velocity[k+2] = settings.launch*vz;
    colors[k] = colors[k+1] = colors[k+2] = light;
    seeds[i] = r();
    mixes[i] = mix;
    rates[i] = settings.evolution*rate;
    orders[i] = clamp01(0.5+0.5*y);
    normals[k+2] = 1;
    weights[i] = 0;
  }
  // Alias unused model-only attributes rather than allocating a morph buffer.
  g.setAttribute('aFlowStart', g.attributes.position);
  g.setAttribute('aOffset', g.attributes.aLaunchVelocity);
  g.setAttribute('aFilament', g.attributes.aTextureWeight);
  g.setAttribute('aMorphTarget', g.attributes.position);
  g.setAttribute('aMorphColor', g.attributes.aParticleColor);
  // The point shader already uses all 16 attribute slots on WebGL2.
  // Free emitters have no morph texture; reuse its scalar for dye evolution.
  g.setAttribute('aMorphTextureWeight', g.attributes.aDyeRate);
  Object.assign(g.userData, {
    freeParticles: true, authoredCount: count, capacity: count, adaptiveCapacity: count,
    baseDensityRatio: 1, hasMorphTarget: false
  });
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}
