import * as THREE from 'three';

// A 64³ grid packed as 8×8 slices in a 512² atlas. One scatter and one
// gather per substep. No CPU readback or all-pairs particle loop.
const GRID = 64;
const ATLAS = 512;
const gridShader = `
  uniform vec3 uCenter;
  uniform float uCellSize;
  uniform sampler2D uPositions;
  uniform sampler2D uVelocities;
  ivec3 cellFor(vec3 p) { return ivec3(floor((p - uCenter) / uCellSize + 32.0)); }
  bool inside(ivec3 c) { return all(greaterThanEqual(c, ivec3(0))) && all(lessThan(c, ivec3(64))); }
  ivec2 address(ivec3 c) { return c.xy + 64 * ivec2(c.z % 8, c.z / 8); }
`;
const scatterVertex = gridShader + `
  out vec3 vPosition;
  out vec3 vVelocity;
  void main() {
    int w = textureSize(uPositions, 0).x;
    ivec2 ij = ivec2(gl_VertexID % w, gl_VertexID / w);
    vec4 p = texelFetch(uPositions, ij, 0);
    ivec3 cell = cellFor(p.xyz);
    vPosition = p.xyz;
    vVelocity = texelFetch(uVelocities, ij, 0).xyz;
    gl_PointSize = 1.0;
    gl_Position = p.a < 0.0 || !inside(cell) ? vec4(2.0, 2.0, 2.0, 1.0)
      : vec4((vec2(address(cell)) + 0.5) / 256.0 - 1.0, 0.0, 1.0);
  }
`;
const scatterFragment = `
  in vec3 vPosition;
  in vec3 vVelocity;
  layout(location = 0) out vec4 positionSum;
  layout(location = 1) out vec4 velocitySum;
  void main() {
    positionSum = vec4(vPosition, 1.0);
    velocitySum = vec4(vVelocity, 0.0);
  }
`;
const gatherFragment = gridShader + `
  uniform sampler2D uCenters;
  uniform sampler2D uMotion;
  uniform float uRadius;
  uniform vec4 uForces;
  void main() {
    ivec2 ij = ivec2(gl_FragCoord.xy);
    vec4 p = texelFetch(uPositions, ij, 0);
    ivec3 home = cellFor(p.xyz);
    gl_FragColor = vec4(0.0);
    if (p.a < 0.0 || !inside(home)) return;
    vec3 velocity = texelFetch(uVelocities, ij, 0).xyz;
    vec3 force = vec3(0.0);
    float weightSum = 0.0;
    for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      ivec3 cell = home + ivec3(x,y,z);
      if (!inside(cell)) continue;
      ivec2 at = address(cell);
      vec4 points = texelFetch(uCenters, at, 0);
      float self = all(equal(home, cell)) ? 1.0 : 0.0;
      float count = points.a - self;
      if (count < 0.5) continue;
      vec3 delta = (points.xyz - self * p.xyz) / count - p.xyz;
      float d2 = dot(delta, delta);
      if (d2 >= uRadius * uRadius) continue;
      float d = sqrt(d2);
      vec3 meanVelocity = (texelFetch(uMotion, at, 0).xyz - self * velocity) / count;
      float t = d / uRadius;
      float weight = (1.0 - t) * count;
      float radial = uForces.y * t - uForces.x * (1.0 - smoothstep(0.0, 0.55, t));
      force += weight * (radial * delta / max(d, 0.00001) + uForces.z * (meanVelocity - velocity));
      weightSum += weight;
    }
    force /= max(1.0, weightSum);
    force *= min(1.0, uForces.w / max(length(force), 0.00001));
    gl_FragColor = vec4(force, weightSum);
  }
`;

export function createNeighborGrid(renderer, compute, layout, geometry) {
  if (!renderer.extensions.has('EXT_float_blend') || !renderer.extensions.has('EXT_color_buffer_float')) return null;
  const options = {
    type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false
  };
  const field = new THREE.WebGLRenderTarget(ATLAS, ATLAS, { ...options, count: 2 });
  const forces = new THREE.WebGLRenderTarget(layout.width, layout.height, options);
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  const bounds = geometry.boundingSphere;
  const shared = {
    uCenter: { value: bounds.center.clone() }, uCellSize: { value: 1 },
    uPositions: { value: null }, uVelocities: { value: null }
  };
  const material = new THREE.ShaderMaterial({
    name: 'Flock scatter', glslVersion: THREE.GLSL3, vertexShader: scatterVertex,
    fragmentShader: scatterFragment, uniforms: shared, depthWrite: false, depthTest: false,
    transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, toneMapped: false
  });
  const points = new THREE.BufferGeometry();
  points.setDrawRange(0, layout.particleCount);
  const scatter = new THREE.Points(points, material);
  scatter.frustumCulled = false;
  const camera = new THREE.Camera();
  const gather = compute.createShaderMaterial(gatherFragment, {
    ...shared, uCenters: { value: field.textures[0] }, uMotion: { value: field.textures[1] },
    uRadius: { value: 0 }, uForces: { value: new THREE.Vector4() }
  });
  const clear = new THREE.Color();
  return {
    texture: forces.texture,
    bytes: (2 * ATLAS * ATLAS + layout.texelCount) * 16,
    step(position, velocity, settings) {
      shared.uPositions.value = position;
      shared.uVelocities.value = velocity;
      shared.uCellSize.value = Math.max(settings.radius, bounds.radius * 2 / (GRID - 8));
      gather.uniforms.uRadius.value = settings.radius;
      gather.uniforms.uForces.value.set(settings.separation, settings.cohesion, settings.alignment, settings.maxForce);
      const previous = renderer.getRenderTarget();
      const autoClear = renderer.autoClear;
      const alpha = renderer.getClearAlpha();
      renderer.getClearColor(clear);
      try {
        renderer.autoClear = false;
        renderer.setRenderTarget(field);
        renderer.setClearColor(0, 0);
        renderer.clear(true, false, false);
        renderer.render(scatter, camera);
        compute.doRenderTarget(gather, forces);
      } finally {
        renderer.setRenderTarget(previous);
        renderer.setClearColor(clear, alpha);
        renderer.autoClear = autoClear;
      }
    },
    dispose() {
      points.dispose();
      material.dispose();
      gather.dispose();
      field.dispose();
      forces.dispose();
    }
  };
}
