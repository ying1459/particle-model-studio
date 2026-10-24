// Spatially coherent, seekable advection. No frame history or per-particle
// random direction: adjacent surface samples travel through the same field.
// Original Fourier curl implementation; no third-party shader source copied.
export const DISSOLVE_FLOW_GLSL = /* glsl */`
  vec3 dissolveCurlVelocity(vec3 p, float phase) {
    // Each coefficient is perpendicular to its wave vector (k dot c = 0).
    // Their sum is divergence-free. Do NOT normalize the resulting field.
    vec3 v = vec3(0.0, 0.8, -0.6) * sin(dot(p, vec3(0.0, 1.2, 1.6)) + phase);
    v += vec3(-0.8, 0.0, 0.6) * sin(dot(p, vec3(1.2, 0.0, 1.6)) - phase * 0.73 + 2.1);
    v += vec3(0.8, -0.6, 0.0) * sin(dot(p, vec3(1.2, 1.6, 0.0)) + phase * 0.61 + 4.2);
    v += vec3(0.36, 0.48, -0.6) * sin(dot(p, vec3(2.0, 1.0, 2.0)) - phase * 0.42 + 1.4);
    return v * 0.65;
  }

  vec3 dissolveVelocity(vec3 p, vec3 direction, float phase, float dust, float energy) {
    float frequency = mix(2.0, 3.2, uFlowCharacter) * clamp(2.2 / max(uNoiseScale, 0.15), 0.6, 2.0);
    vec3 curl = dissolveCurlVelocity(p * frequency, phase);
    if (uFlowQuality > 1.5) {
      curl += dissolveCurlVelocity(p * frequency * 2.03 + vec3(5.1, -1.7, 3.4), phase * 0.8) *
        (0.12 + uNoise * 0.1 + uFlowCharacter * 0.08);
    }
    vec3 velocity = direction * (0.7 + energy * 0.65);
    velocity += curl * (uDissolveCurl * 0.38 + uFilamentCurl * 0.12 + uDissolveTurbulence * 0.12);
    velocity += cross(direction, p) * uSwirl * 0.16;
    velocity.y += uDissolveLift * (0.3 + dust * 0.7);
    return velocity;
  }

  vec3 advectDissolve(vec3 source, vec3 direction, float travel, float phase, float dust, float energy) {
    if (travel <= 0.00001) return source;
    vec3 p = source;
    float steps = uFlowQuality < 1.5 ? 4.0 : (uFlowQuality > 2.5 ? 8.0 : 6.0);
    float dt = travel / steps;
    // Midpoint / RK2 integration gives curved streamlines rather than offset
    // sprites. A fixed budget also makes scrubbing and export reproducible.
    for (int i = 0; i < 8; i++) {
      if (float(i) >= steps) break;
      vec3 v = dissolveVelocity(p, direction, phase, dust, energy);
      p += dissolveVelocity(p + v * dt * 0.5, direction, phase, dust, energy) * dt;
    }
    return p;
  }
`;

export const MODERN_DISSOLVE_GLSL = /* glsl */`
  float effectScale = max(max(uEffectBoundsExtent.x, uEffectBoundsExtent.y), max(uEffectBoundsExtent.z, 0.001));
  vec3 source = (position - uEffectBoundsCenter) / effectScale;
  // Static spatial front. Time changes the wind, never which surface has eroded.
  float frontNoise = blobNoise(source * 3.1 + vec3(2.3, 0.8, -1.2));
  float projectedExtent = max(dot(abs(dissolveDirection), uEffectBoundsExtent), 0.001);
  float directionalFront = 0.5 - dot(position - uEffectBoundsCenter, dissolveDirection) / (2.0 * projectedExtent);
  float release = clamp(0.08 + directionalFront * 0.6 + frontNoise * (0.09 + uEdgeBreak * 0.1), 0.035, 0.76);
  float lifetime = min(0.98 - release, clamp(0.16 + uDissolveEdgeWidth * 0.9, 0.2, 0.65));
  dissolveLocal = max(0.0, (dissolveAmount - release) / lifetime);
  float age = min(dissolveLocal, 1.0);
  dissolve = smoothstep(0.0, 0.25, age);
  dissolveEdge = dissolve * (1.0 - smoothstep(0.55, 1.0, age));
  float phase = uTime * 0.23;
  // Seed distributes samples ALONG a streamline, not in unrelated directions.
  // This fills the wake instead of stretching the entire surface into one sheet.
  float travel = pow(age, 1.15) * (uDissolveSpread * 0.9 + uFilamentLength * 0.7) * mix(0.24, 1.0, aSeed);
  vec3 advected = advectDissolve(source, dissolveDirection, travel, phase, dustStyle, energyStyle);
  // Only detached material moves. Spread remains an explicit whole-model control.
  p += (advected - source) * effectScale;
  p += dissolveVelocity(source, dissolveDirection, phase, dustStyle, energyStyle) * uSpread * 0.18 * arrive;
  float breakup = smoothstep(0.22, 0.9, age) * (dustStyle * 0.11 + energyStyle * 0.025 + fluidStyle * 0.012);
  p += aOffset * breakup * uDissolveMist * effectScale;
  sheetDir = normalize(dissolveVelocity(advected, dissolveDirection, phase, dustStyle, energyStyle) + vec3(0.0001));
  sheetMask = dissolveEdge * (1.0 - dustStyle * 0.7);
  spraySeed = smoothstep(0.62, 0.98, aSeed);
  dissolveMistMask = dissolveEdge * uDissolveMist * spraySeed;
  vFlowDetached = dissolve * (1.0 - morphMode);
  vFlowFade = 1.0 - smoothstep(0.38 + aSeed * 0.16, 1.0, age);
  vec3 viewTangent = mat3(modelViewMatrix) * sheetDir;
  // UV y points down, and the fragment rotates UVs into the tangent frame;
  // these two inversions cancel with its column-major rotation matrix.
  vSpriteAngle = atan(viewTangent.y, viewTangent.x);
  vSpriteStretch = 1.0 + dissolveEdge *
    (fluidStyle * (1.4 + uFilamentLength * 0.75) + dustStyle * 0.35 + energyStyle * 2.0);
`;
