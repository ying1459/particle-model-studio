import * as THREE from 'three';

const MAX_HISTORY = 8;

export function ribbonParticleIndex(slot, stride) {
  return slot * stride + (Math.imul(slot, 2654435761) >>> 16) % stride;
}

const vertexShader = `
  attribute vec4 aPigment;
  attribute vec4 aParticle;
  uniform vec2 uViewport;
  uniform float uStrength;
  uniform float uGain;
  uniform float uWidth;
  uniform float uFade;
  uniform float uOpacity;
  uniform float uTextureMix;
  uniform vec4 uLife;
  uniform vec3 uColorA, uColorB, uTintLow, uTintHigh;
  uniform bool uFree, uTraitsEnabled, uTintEnabled;
  uniform int uSamples;
  uniform sampler2D uHead, uOrigin, uTraits, uMotion;
  uniform sampler2D uHistory[${MAX_HISTORY}];
  uniform float uDelays[${MAX_HISTORY}];
  varying vec3 vColor;
  varying float vOpacity;
  varying float vAcross;
  varying float vValid;

  // WebGL2 only accepts constant sampler array indices.
  vec4 history(int i, ivec2 p) {
    ${Array.from({length: MAX_HISTORY}, (_,i) =>
      'if (i == '+(i+1)+') return texelFetch(uHistory['+i+'], p, 0);').join('\n    ')}
    return vec4(0.0,0.0,0.0,-1.0);
  }

  vec4 sampleClip(int i, ivec2 slot, vec3 origin, vec4 head, out float valid) {
    vec4 value = i < 1 ? head : history(i,slot);
    // Do not bridge a respawn, including the case where two lifetimes elapse
    // between samples. Using just the age ordering fails for that case.
    float elapsed = i < 1 ? 0.0 : uDelays[i-1];
    vec3 p = mix(origin, value.xyz, uStrength);
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(p,1.0);
    valid = clip.w > 0.0001 && value.w >= 0.0 &&
            abs(value.w + elapsed - head.w) < 0.002 ? 1.0 : 0.0;
    return clip;
  }

  vec2 screen(vec4 clip) { return clip.xy * uViewport / max(clip.w,0.0001); }

  void main() {
    int width = textureSize(uHead,0).x;
    int hWidth = textureSize(uHistory[0],0).x;
    int id = int(aParticle.x);
    ivec2 uv = ivec2(id % width, id / width);
    ivec2 slot = ivec2(gl_InstanceID % hWidth, gl_InstanceID / hWidth);
    vec4 head = texelFetch(uHead,uv,0);
    int i = int(position.x);
    vec3 origin = texelFetch(uOrigin,uv,0).xyz;
    float valid, prevValid, nextValid;
    vec4 clip = sampleClip(i,slot,origin,head,valid);
    vec4 prev = sampleClip(max(0,i-1),slot,origin,head,prevValid);
    vec4 next = sampleClip(min(i+1,uSamples),slot,origin,head,nextValid);
    vec2 tangent = screen(nextValid>0.5 ? next : clip) - screen(prevValid>0.5 ? prev : clip);
    float lengthPx = length(tangent);
    vec2 normal = vec2(-tangent.y,tangent.x) / max(lengthPx,0.0001);
    vec4 traits = uTraitsEnabled ? texelFetch(uTraits,uv,0) : vec4(1.0);
    float t = float(i)/float(uSamples);
    float widthPx = uWidth * mix(0.68,1.18,aParticle.z) * clamp(traits.b,0.1,4.0) * (1.0-0.76*t);
    clip.xy += normal * position.y * max(widthPx,1.12) * clip.w / uViewport;
    gl_Position = clip;
    vValid = valid;
    vAcross = position.y;
    float seed = texelFetch(uMotion,uv,0).w;
    float lifetime = mix(uLife.x,uLife.y,seed);
    float fadeIn = uLife.z>0.0001 ? smoothstep(0.0,uLife.z,head.w) : 1.0;
    float fadeOut = uLife.w>0.0001 ? 1.0-smoothstep(max(lifetime-uLife.w,0.0),lifetime,head.w) : 1.0;
    vOpacity = uOpacity * fadeIn * fadeOut * pow(1.0-t,uFade)
             * smoothstep(0.01,0.55,lengthPx) * min(1.0,widthPx/1.12);
    vec3 tint = mix(uColorA, uColorB, aPigment.a);
    if (uTintEnabled) tint = mix(uTintLow,uTintHigh,traits.a);
    vColor = uGain * (uFree ? tint * aPigment.rgb
      : mix(tint, aPigment.rgb, uTintEnabled ? 0.0 : uTextureMix*aParticle.y));
    if (uFree) vColor *= exp(clamp(aParticle.w * max(head.w,0.0),-10.0,1.6));
  }
`;

const fragmentShader = `
  varying vec3 vColor;
  varying float vOpacity;
  varying float vAcross;
  varying float vValid;
  void main() {
    if (vValid < 0.9999 || vOpacity < 0.00001) discard;
    float profile = exp(-3.6 * vAcross * vAcross) * (1.0 - smoothstep(0.77,1.0,abs(vAcross)));
    gl_FragColor = vec4(vColor,clamp(vOpacity*profile,0.0,1.0));
  }
`;

function createStrip(source, stride, count) {
  const g = new THREE.InstancedBufferGeometry();
  const strip = [], indices = [];
  for (let i=0; i<=MAX_HISTORY; i++) {
    strip.push(i,-1,0, i,1,0);
    const j = 2*i;
    if (i>0) indices.push(j-2,j-1,j, j,j-1,j+1);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(strip,3));
  g.setIndex(indices);
  const pigment = new Float32Array(count*4), particle = new Float32Array(count*4);
  const { aParticleColor, aMix, aTextureWeight, aSeed, aDyeRate } = source.attributes;
  for (let i=0; i<count; i++) {
    const id = ribbonParticleIndex(i,stride);
    const k = 4*i;
    pigment[k] = aParticleColor?.getX(id) ?? 1;
    pigment[k+1] = aParticleColor?.getY(id) ?? 1;
    pigment[k+2] = aParticleColor?.getZ(id) ?? 1;
    pigment[k+3] = aMix?.getX(id) ?? 0;
    particle[k] = id;
    particle[k+1] = aTextureWeight?.getX(id) ?? 0;
    particle[k+2] = aSeed?.getX(id) ?? 0.5;
    particle[k+3] = aDyeRate?.getX(id) ?? 0;
  }
  g.setAttribute('aPigment',new THREE.InstancedBufferAttribute(pigment,4));
  g.setAttribute('aParticle',new THREE.InstancedBufferAttribute(particle,4));
  g.instanceCount = count;
  return g;
}

// One instanced draw per pass. Only colors and a stratified index are copied on
// setup; all positions, joins, tapering and lifetime cuts stay on the GPU.
export function createParticleRibbonRenderer() {
  const u = {
    uViewport:{value:new THREE.Vector2()}, uStrength:{value:1}, uGain:{value:1},
    uWidth:{value:1}, uFade:{value:1}, uOpacity:{value:1}, uTextureMix:{value:0},
    uLife:{value:new THREE.Vector4()}, uColorA:{value:null}, uColorB:{value:null},
    uTintLow:{value:null}, uTintHigh:{value:null}, uFree:{value:false},
    uTraitsEnabled:{value:false}, uTintEnabled:{value:false},
    uSamples:{value:0}, uHead:{value:null}, uOrigin:{value:null}, uMotion:{value:null}, uTraits:{value:null},
    uHistory:{value:Array(MAX_HISTORY).fill(null)}, uDelays:{value:new Float32Array(MAX_HISTORY)}
  };
  const material = new THREE.ShaderMaterial({
    name:'Particle filaments', vertexShader, fragmentShader, uniforms:u,
    transparent:true, blending:THREE.CustomBlending, blendSrc:THREE.SrcAlphaFactor,
    blendDst:THREE.OneFactor, blendSrcAlpha:THREE.OneFactor, blendDstAlpha:THREE.OneMinusSrcAlphaFactor,
    side:THREE.DoubleSide, depthWrite:false, toneMapped:false, forceSinglePass:true
  });
  const viewport = new THREE.Vector4();
  const scene = new THREE.Scene();
  let strip, source, stride;
  const release = () => {
    source?.removeEventListener('dispose', release);
    strip?.geometry.dispose();
    scene.clear();
    strip = source = null;
    for (const key of ['uHead','uOrigin','uMotion','uTraits']) u[key].value = null;
    u.uHistory.value.fill(null);
  };
  return (renderer, camera, points, feedback, glowPass) => {
    const config = feedback.params;
    const { trail, birthLife } = config;
    const samples = feedback.historyTextures.length;
    if (!samples || !config.strength) return 0;
    if (source !== points.geometry || stride !== feedback.historyStride) {
      release();
      source = points.geometry;
      source.addEventListener('dispose',release);
      stride = feedback.historyStride;
      strip = new THREE.Mesh(createStrip(source,stride,feedback.historyLayout.particleCount),material);
      strip.frustumCulled = false;
      strip.matrixAutoUpdate = false;
      scene.add(strip);
    }
    strip.geometry.setDrawRange(0,samples*6);
    strip.matrix.copy(points.matrixWorld);
    strip.matrixWorldNeedsUpdate = true;
    const src = points.material.uniforms;
    renderer.getCurrentViewport(viewport);
    u.uViewport.value.set(viewport.z,viewport.w);
    u.uFree.value = !!source.userData.freeParticles;
    u.uSamples.value = samples;
    u.uStrength.value = config.strength;
    u.uGain.value = glowPass ? 0.32 : src.uEnergyGain.value >= 0 ? src.uEnergyGain.value : 1;
    u.uOpacity.value = trail.opacity * src.uModelVisibility.value * src.uParticleizeProgress.value *
      src.uGrowth.value * (1-src.uDissolve.value) * (1-config.dissolveCoupling*(1-src.uDissolve.value));
    u.uWidth.value = trail.size * src.uPixelRatio.value * Math.max(src.uPointSize.value*0.64,1.45) * (glowPass ? 1.5 : 1);
    u.uFade.value = trail.fade;
    u.uLife.value.set(birthLife.lifetimeMin,birthLife.lifetimeMax,birthLife.fadeIn,birthLife.fadeOut);
    u.uHead.value = feedback.positionTexture;
    u.uOrigin.value = feedback.baseTexture;
    u.uMotion.value = feedback.velocityTexture;
    u.uTraits.value = feedback.traitTexture;
    u.uTraitsEnabled.value = !!feedback.traitTexture;
    u.uTintEnabled.value = !!feedback.colors;
    u.uTextureMix.value = src.uUseTexture.value;
    for (const key of ['uColorA','uColorB','uTintLow','uTintHigh']) u[key].value = src[key].value;
    u.uDelays.value.set(feedback.historyDelays);
    for (let i=0; i<MAX_HISTORY; i++) u.uHistory.value[i] = feedback.historyTextures[i] || null;
    material.depthTest = !glowPass;
    const previous = renderer.autoClear;
    try {
      renderer.autoClear = false;
      renderer.render(scene,camera);
    } finally {
      renderer.autoClear = previous;
    }
    return 1;
  };
}
