import * as THREE from 'three';

// 8 slices per row. Integer addressing keeps filtering off neighboring Z slices.
// xyz = local velocity, w = dye; all grid/particle transfers are GPU passes.
export const FLUID_SAMPLING_GLSL = `
  uniform int uFluidSize;
  uniform vec3 uFluidCenter;
  uniform float uCell;
  ivec2 fluidAddress(ivec3 c) {
    c = clamp(c, ivec3(0), ivec3(uFluidSize - 1));
    return c.xy + uFluidSize * ivec2(c.z % 8, c.z / 8);
  }
  vec3 fluidCoord(vec3 p) {
    return (p - uFluidCenter) / uCell + vec3(0.5 * float(uFluidSize) - 0.5);
  }
  bool inFluid(vec3 xyz) {
    return all(greaterThanEqual(xyz, vec3(-0.5))) && all(lessThan(xyz, vec3(float(uFluidSize) - 0.5)));
  }
  vec4 readVoxel(sampler2D grid, ivec3 c) {
    return texelFetch(grid, fluidAddress(c), 0);
  }
  vec4 readFluid(sampler2D grid, vec3 coord) {
    ivec3 c = ivec3(floor(coord));
    vec3 f = fract(coord);
    vec4 a = mix(readVoxel(grid, c), readVoxel(grid, c + ivec3(1,0,0)), f.x);
    vec4 b = mix(readVoxel(grid, c + ivec3(0,1,0)), readVoxel(grid, c + ivec3(1,1,0)), f.x);
    vec4 d = mix(readVoxel(grid, c + ivec3(0,0,1)), readVoxel(grid, c + ivec3(1,0,1)), f.x);
    vec4 e = mix(readVoxel(grid, c + ivec3(0,1,1)), readVoxel(grid, c + ivec3(1,1,1)), f.x);
    return mix(mix(a,b,f.y), mix(d,e,f.y), f.z);
  }
`;

const scatterVertex = FLUID_SAMPLING_GLSL + `
  uniform sampler2D uPositions;
  uniform sampler2D uVelocities;
  varying vec3 vMomentum;
  void main() {
    int w = textureSize(uPositions, 0).x;
    ivec2 ij = ivec2(gl_VertexID % w, gl_VertexID / w);
    vec4 p = texelFetch(uPositions, ij, 0);
    vMomentum = texelFetch(uVelocities, ij, 0).xyz;
    vec3 c = fluidCoord(p.xyz);
    vec2 size = vec2(uFluidSize * 8, uFluidSize * uFluidSize / 8);
    gl_PointSize = 1.0;
    gl_Position = p.a < 0.0 || !inFluid(c) ? vec4(2.0, 2.0, 2.0, 1.0)
      : vec4((vec2(fluidAddress(ivec3(floor(c + 0.5)))) + 0.5) * 2.0 / size - 1.0, 0.0, 1.0);
  }
`;
const scatterFragment = `
  varying vec3 vMomentum;
  void main() { gl_FragColor = vec4(vMomentum, 1.0); }
`;

const grid = FLUID_SAMPLING_GLSL + `
  const ivec3 X = ivec3(1,0,0), Y = ivec3(0,1,0), Z = ivec3(0,0,1);
  uniform sampler2D uField;
  uniform float uDt;
  ivec3 voxel() {
    ivec2 ij = ivec2(gl_FragCoord.xy);
    ivec2 tile = ij / uFluidSize;
    return ivec3(ij % uFluidSize, tile.x + tile.y * 8);
  }
  vec3 velocity(ivec3 c) { return readVoxel(uField, c).xyz; }
  vec3 closeWalls(ivec3 c, vec3 v) {
    return v * (vec3(1.0) - step(vec3(float(uFluidSize - 1)), vec3(c)));
  }
`;

// Semi-Lagrangian backtrace. Only deposited momentum is averaged, not velocity
// of the surrounding air. The dye response is bounded, even for a point source.
const advection = grid + `
  uniform sampler2D uDeposit;
  uniform float uTime;
  uniform float uDyeScale;
  uniform float uInjection;
  uniform float uDissipation;
  uniform float uBuoyancy;
  uniform float uStirring;
  uniform float uEddyScale;
  void main() {
    ivec3 c = voxel();
    vec3 back = vec3(c) - velocity(c) * (uDt / uCell);
    vec4 advected = readFluid(uField, back) * exp(-uDissipation * uDt);
    vec4 src = 0.5 * readVoxel(uDeposit,c) + (1.0/12.0) * (
      readVoxel(uDeposit,c+X) + readVoxel(uDeposit,c-X) +
      readVoxel(uDeposit,c+Y) + readVoxel(uDeposit,c-Y) +
      readVoxel(uDeposit,c+Z) + readVoxel(uDeposit,c-Z));
    float concentration = 1.0 - exp(-src.a * uDyeScale);
    float density = mix(advected.a, concentration, uDt == 0.0 ? 1.0 : 1.0 - exp(-6.0 * uDt));
    vec3 v = mix(advected.xyz, src.xyz / max(src.a, 0.0001),
                 1.0 - exp(-uInjection * uDt * concentration));
    vec3 p = (vec3(c) - 0.5 * float(uFluidSize - 1)) * (uCell * uEddyScale);
    vec3 phase = p + uTime * vec3(-0.48, 0.35, -0.28);
    vec3 spin = sin(phase.yzx) + cos(phase.zxy)
              + 0.47 * (sin(phase.zxy * 2.61) - cos(phase.yzx * 2.13));
    v += uDt * (uStirring * spin + vec3(0.0, uBuoyancy * density, 0.0));
    gl_FragColor = vec4(closeWalls(c, v), density);
  }
`;

const curl = grid + `
  void main() {
    ivec3 c = voxel();
    vec3 dx = velocity(c+X) - velocity(c-X);
    vec3 dy = velocity(c+Y) - velocity(c-Y);
    vec3 dz = velocity(c+Z) - velocity(c-Z);
    vec3 omega = vec3(dy.z-dz.y, dz.x-dx.z, dx.y-dy.x) / (2.0 * uCell);
    gl_FragColor = vec4(omega, length(omega));
  }
`;

const confinement = grid + `
  uniform sampler2D uCurlField;
  uniform float uVorticity;
  float magnitude(ivec3 c) { return readVoxel(uCurlField,c).w; }
  void main() {
    ivec3 c = voxel();
    vec4 v = readVoxel(uField,c);
    vec3 grad = vec3(magnitude(c+X)-magnitude(c-X), magnitude(c+Y)-magnitude(c-Y),
                     magnitude(c+Z)-magnitude(c-Z));
    vec3 omega = readVoxel(uCurlField,c).xyz;
    vec3 dv = cross(grad / max(length(grad), 1e-5), omega) * uCell * min(0.5, uDt * uVorticity);
    vec3 next = v.xyz + dv;
    next *= min(1.0, 32.0 / max(length(next), 0.001));
    gl_FragColor = vec4(closeWalls(c,next),v.w);
  }
`;

// Backward flux difference paired with forward pressure gradient. Solving for
// pressure scaled by dt/h cancels the cell-size factors. Homogeneous Neumann
// pressure boundary + zero exterior flux on each of the six walls.
const divergence = grid + `
  void main() {
    ivec3 c = voxel();
    vec3 incoming = vec3(velocity(c-X).x, velocity(c-Y).y, velocity(c-Z).z) * step(vec3(1.0), vec3(c));
    gl_FragColor = vec4(dot(velocity(c) - incoming, vec3(1.0)),0.0,0.0,1.0);
  }
`;

const pressure = grid + `
  uniform sampler2D uPressure;
  float P(ivec3 c) { return readVoxel(uPressure,c).r; }
`;
const relax = pressure + `
  uniform sampler2D uDivergence;
  void main() {
    ivec3 c = voxel();
    float sum = P(c+X) + P(c-X) + P(c+Y) + P(c-Y) + P(c+Z) + P(c-Z);
    float rhs = readVoxel(uDivergence,c).x;
    gl_FragColor = vec4((sum-rhs) / 6.0, 0.0, 0.0, 1.0);
  }
`;
const project = pressure + `
  void main() {
    ivec3 c = voxel();
    vec4 v = readVoxel(uField,c);
    vec3 grad = vec3(P(c+X), P(c+Y), P(c+Z)) - P(c);
    gl_FragColor = vec4(closeWalls(c,v.xyz - grad), v.w);
  }
`;

export function createFluidGrid(renderer, compute, layout, geometry, params) {
  if (!renderer.extensions.has('EXT_float_blend') || !renderer.extensions.has('EXT_color_buffer_float')) return null;
  const size = params.gridSize;
  const width = size * 8, height = size * size / 8;
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  const center = geometry.boundingSphere.center.clone();
  center.y += params.gridOffsetY;
  const cell = 2 * Math.max(geometry.boundingSphere.radius, 1) * params.extent / size;
  const targets = [];
  function target(name, scalar = false) {
    const buffer = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.FloatType, format: scalar ? THREE.RedFormat : THREE.RGBAFormat,
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, stencilBuffer: false
    });
    buffer.texture.name = 'fluid-' + name;
    targets.push(buffer);
    return buffer;
  }
  const field = target('projected');
  const scratch = target('advected');
  const deposit = target('deposit'); // Reused for the confined velocity after advection.
  const rotation = target('curl');
  const div = target('divergence', true);
  const pressures = [target('pressure-a', true), target('pressure-b', true)];
  const shared = {
    uFluidSize: { value: size }, uFluidCenter: { value: center }, uCell: { value: cell },
    uDt: { value: 0 }, uField: { value: field.texture }, uPressure: { value: pressures[0].texture }
  };
  const scatter = new THREE.ShaderMaterial({
    name: 'Fluid deposition', vertexShader: scatterVertex, fragmentShader: scatterFragment,
    uniforms: { ...shared, uPositions: { value: null }, uVelocities: { value: null } },
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, toneMapped: false
  });
  const slots = new THREE.BufferGeometry();
  slots.setDrawRange(0, layout.particleCount);
  const points = new THREE.Points(slots, scatter);
  points.frustumCulled = false;
  const camera = new THREE.Camera();
  const passes = [];
  function pass(name, shader, uniforms = {}) {
    const material = compute.createShaderMaterial(shader, { ...shared, ...uniforms });
    material.name = 'Fluid ' + name;
    material.depthWrite = false;
    material.depthTest = false;
    passes.push(material);
    return material;
  }
  const advect = pass('advection', advection, {
    uDeposit: { value: deposit.texture }, uTime: { value: 0 },
    uDyeScale: { value: Math.min(1.5, size ** 3 / (layout.particleCount * 3)) },
    uInjection: { value: 0 }, uDissipation: { value: 0 }, uBuoyancy: { value: 0 },
    uStirring: { value: 0 }, uEddyScale: { value: 0 }
  });
  const curlPass = pass('curl', curl);
  const confine = pass('confinement', confinement, {
    uCurlField: { value: rotation.texture }, uVorticity: { value: 0 }
  });
  const flux = pass('divergence', divergence);
  const jacobi = pass('Jacobi', relax, { uDivergence: { value: div.texture } });
  const projection = pass('projection', project);
  const clear = new THREE.Color();
  let pressureIndex = 0;
  let initialized = false;
  let frames = 0;
  const clearTarget = t => { renderer.setRenderTarget(t); renderer.clear(true, false, false); };
  return {
    size, center, cell, field, div,
    get frames() { return frames; },
    get bytes() { return size ** 3 * (4 * 16 + 3 * 4); },
    step(position, velocity, settings, dt, time) {
      const previous = renderer.getRenderTarget();
      const autoClear = renderer.autoClear;
      const alpha = renderer.getClearAlpha();
      renderer.getClearColor(clear);
      try {
        renderer.autoClear = false;
        renderer.setClearColor(0, 0);
        if (!initialized) {
          clearTarget(field);
          clearTarget(pressures[0]);
          initialized = true;
        }
        scatter.uniforms.uPositions.value = position;
        scatter.uniforms.uVelocities.value = velocity;
        clearTarget(deposit);
        renderer.render(points, camera);
        shared.uDt.value = dt;
        shared.uField.value = field.texture;
        advect.uniforms.uTime.value = time;
        advect.uniforms.uInjection.value = settings.injection;
        advect.uniforms.uDissipation.value = settings.dissipation;
        advect.uniforms.uBuoyancy.value = settings.buoyancy;
        advect.uniforms.uStirring.value = settings.stirring;
        advect.uniforms.uEddyScale.value = settings.eddyScale;
        compute.doRenderTarget(advect, scratch);
        shared.uField.value = scratch.texture;
        if (settings.vorticity > 0 && dt > 0) {
          confine.uniforms.uVorticity.value = settings.vorticity;
          compute.doRenderTarget(curlPass, rotation);
          compute.doRenderTarget(confine, deposit);
          shared.uField.value = deposit.texture;
        }
        compute.doRenderTarget(flux, div);
        for (let i = 0; dt > 0 && i < settings.pressureIterations; i++) {
          pressureIndex = 1 - pressureIndex;
          compute.doRenderTarget(jacobi, pressures[pressureIndex]);
          shared.uPressure.value = pressures[pressureIndex].texture;
        }
        compute.doRenderTarget(projection, field);
        frames++;
      } finally {
        renderer.setRenderTarget(previous);
        renderer.setClearColor(clear, alpha);
        renderer.autoClear = autoClear;
      }
    },
    dispose() {
      slots.dispose();
      scatter.dispose();
      passes.forEach(material => material.dispose());
      targets.forEach(t => t.dispose());
    }
  };
}
