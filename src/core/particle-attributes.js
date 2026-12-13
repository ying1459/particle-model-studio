// Each rule writes one named scalar. Later rules may read it or bind it to
// another built-in channel. Only the four bound channels go to the GPU.
export function bakeParticleAttributes(rules, positions, velocities, layout, emitterCount) {
  const channels = new Map();
  const referenced = new Set(rules.filter(rule => rule.source === 'attribute').map(rule => rule.sourceName));
  const missing = [];
  const lanes = { mass: 0, drag: 1, size: 2, color: 3 };
  const limits = [0.05, 0, 0.05, 0];
  const maxima = [100, 20, 8, 1];
  const data = new Float32Array(layout.texelCount * 4);
  data.fill(1);
  let colors = null;
  for (const rule of rules) {
    const input = channels.get(rule.sourceName);
    if (rule.source === 'attribute' && !input) {
      missing.push(rule.sourceName || '未指定');
      continue;
    }
    const lane = lanes[rule.target];
    const values = referenced.has(rule.name) ? new Float32Array(layout.particleCount) : null;
    const span = rule.inputMax - rule.inputMin;
    const axis = 'xyz'.indexOf(rule.source);
    for (let i = 0; i < layout.particleCount; i++) {
      const k = i * 4;
      const source = axis >= 0 ? positions[k + axis]
        : rule.source === 'index' ? i / Math.max(1, layout.particleCount - 1)
        : rule.source === 'emitter' ? (i % emitterCount) / Math.max(1, emitterCount - 1)
        : rule.source === 'attribute' ? input[i]
        : velocities[k + 3];
      const t = span === 0 ? Number(source >= rule.inputMin)
        : Math.min(1, Math.max(0, (source - rule.inputMin) / span));
      const value = rule.outputMin + (rule.outputMax - rule.outputMin) * t;
      if (values) values[i] = value;
      if (lane !== undefined) data[k + lane] = Math.max(limits[lane], Math.min(maxima[lane], value));
    }
    if (lane === 3) colors = [rule.colorLow, rule.colorHigh];
    channels.set(rule.name, values);
  }
  return { data, colors, missing, names: [...channels.keys()] };
}

// Rows are selected by particle ID modulo emitter count, so adaptive draw-order
// prefixes do not starve the second emitter. Padding never gets a live slot.
export function packEmitters(emitters) {
  const values = new Float32Array(emitters.length * 16);
  emitters.forEach((e, i) => {
    const mode = e.mode === 'burst' ? 2 : e.mode === 'continuous' ? 1 : 0;
    values.set([
      e.enabled ? mode : -1, e.rate, e.burstCount, e.seed,
      e.directionX, e.directionY, e.directionZ, e.speed,
      e.startTime, e.duration, e.loop ? e.loopInterval : 0, e.spread,
      e.offsetX, e.offsetY, e.offsetZ, e.positionSpread
    ], i * 16);
  });
  return values;
}
