// All positions are in a stabilized 1280 x 720 reference plane, origin at top left.
// The score describes intervals rather than depending on wall time or previous frames.
export const WATER_CUES = [
  ['入笔',22.30], ['试点一',24.20], ['试点二',25.60], ['引流',26.60],
  ['绕圈',28.60], ['收笔',33.80], ['描浪',35.40], ['折返',39.80], ['回卷',41.40],
  ['抬手',43.80], ['展掌',44.60], ['合掌',46.17], ['聚拢',46.93], ['放流',47.90],
  ['手套',48.60], ['转掌',52.50], ['近景',58.60], ['移焦',65.80], ['空镜',68.60], ['尾帧',71.067]
];
const score = WATER_CUES.map(([, t]) => t);
const lerp = (a, b, f) => a + (b - a) * f;
const clamp = (v, n) => Math.min(n, Math.max(0, v));
const smooth = f => f * f * (3 - 2 * f);
function remap(t, from, to) {
  let b = 1;
  while (b < from.length - 1 && from[b] < t) b++;
  return lerp(to[b - 1], to[b], (t - from[b - 1]) / (from[b] - from[b - 1]));
}
export const waterScoreTime = (track, t) => remap(t, track.cues, score);
export const waterSourceTime = (track, t) => remap(t, score, track.cues);

function vector(v, size) {
  if (!Array.isArray(v) || v.length !== size || !v.every(n => Number.isFinite(n) && Math.abs(n) <= 32768))
    throw new Error('水流轨迹坐标无效。');
  return v.slice();
}
function rows(v, size, min, max = 14401) {
  if (!Array.isArray(v) || v.length < min || v.length > max) throw new Error('水流轨迹采样数量不正确。');
  return v.map(row => vector(row, size));
}
function increasing(values) {
  if (values.some((t, i) => i > 0 && t - values[i - 1] < .0001)) throw new Error('水流动作时间必须按顺序递增。');
}
export function normalizeWaterGesture(value) {
  const g = typeof value === 'string' ? JSON.parse(value) : value;
  if (!g || !Number.isFinite(g.fps) || g.fps < 1 || g.fps > 120) throw new Error('水流轨迹帧率应为 1–120。');
  const [tipStart, planeStart] = vector([g.tipStart ?? 0, g.planeStart ?? 0], 2);
  const tip = rows(g.tip, 2, 2);
  const plane = rows(g.plane ?? [[1, 0, 0, 0]], 4, 1);
  if (plane.some(([a,b]) => a*a + b*b < .00001)) throw new Error('水流跟踪平面不可逆。');
  const bounds = vector(g.bounds ?? [0, 0, 1280, 720], 4);
  if (bounds[0] >= bounds[2] || bounds[1] >= bounds[3]) throw new Error('水流画布边界无效。');
  const orbit = vector(g.orbit ?? [600, 337, 161, 177], 4);
  if (orbit[2] < 1 || orbit[3] < 1) throw new Error('绕圈半径必须为正数。');
  const cues = vector(g.cues ?? score, score.length);
  increasing(cues);
  const palm = rows(g.palm ?? [[cues[9], 650, 370]], 3, 1, 3601);
  increasing(palm.map(p => p[0]));
  const data = { fps: g.fps, tipStart, tip, planeStart, plane, bounds, cues, palm, orbit };
  // The old, unedited format is preserved verbatim. All added fields are numeric
  // observations, never external references or executable expressions.
  for (const key of ['tipKeys','palmKeys','gaps','hands','outlines']) {
    if (g[key] === undefined) continue;
    const items=rows(g[key], key==='outlines'?177:key==='hands'?43:key==='gaps'?2:3, 0, key==='outlines'?1801:key==='hands'?3601:7201);
    increasing(items.map(k=>k[0]));
    if (key==='gaps'&&items.some(([a,b])=>b<a)) throw Error('缺失区间格式不正确。');
    data[key]=items;
  }
  for(const k of ['tipManual','palmManual','practice'])if(g[k]===true)data[k]=true;
  if(g.pins!==undefined){
    if(!Array.isArray(g.pins)||g.pins.length>score.length||g.pins.some(i=>!Number.isInteger(i)||i<0||i>=score.length))
      throw Error('锁定的动作编号不正确。');
    data.pins=[...new Set(g.pins)].sort((a,b)=>a-b);
  }
  if(g.anchors!==undefined){
    data.anchors=vector(g.anchors,5);
    const [,x,y,u,v]=data.anchors;
    if(Math.hypot(x-u,y-v)<96)throw Error('请拉开两个锚点，至少相距画面宽度的 8%。');
  }
  if(g.patches!==undefined){
    if(!Array.isArray(g.patches)||g.patches.length>512)throw Error('最多保存 512 笔遮挡修补。');
    let remaining=50000;
    data.patches=g.patches.map(stroke=>{
      const [time,span,radius]=vector([stroke?.time,stroke?.span,stroke?.radius],3);
      if(!['cover','reveal'].includes(stroke.action)||span<0||span>2||radius<1||radius>160)
        throw Error('遮挡修补的笔触参数不正确。');
      const points=rows(stroke.points,2,1,Math.min(2048,remaining));
      remaining-=points.length;
      return {time,span,radius,points,action:stroke.action,follow:stroke.follow===true};
    });
  }
  if(g.correctionSpan!==undefined) data.correctionSpan=Math.max(.04,Math.min(10,vector([g.correctionSpan],1)[0]));
  if(g.stage!==undefined){data.stage=vector(g.stage,4);if(data.stage[0]<=.001||data.stage[1]<=.001)throw Error('画布缩放必须为正数。');}
  if(g.tipKeys?.length){
    const start=Math.round(g.tipKeys[0][0]*g.fps),end=Math.round(g.tipKeys.at(-1)[0]*g.fps);
    if(end-start>14400 || (!data.tipManual && Math.max(end,tipStart+tip.length-1)-Math.min(start,tipStart)>14400))
      throw Error('轨迹过长。');
  }
  return data;
}

// The node is useful in an empty project too. This short gesture contains no
// footage or external model; importing JSON replaces it with measured samples.
function exampleGesture() {
  const cues = score.map(t => (t - score[0]) / 5);
  const tip = Array.from({ length: 136 }, (_, i) => {
    const t = i / 30 * 5 + score[0];
    const a = smooth(clamp((t - 26.6) / 7, 1)) * Math.PI * 3.2 - 1.6;
    const k = smooth(clamp((t - 25.6) / 2, 1)), w = smooth(clamp((t - 33.5) / 1.5, 1));
    const x = lerp(600 + 16 * Math.sin(t * 2), 600 + 161 * Math.cos(a), k);
    const y = lerp(350 + 26 * Math.cos((t - 24.2) * 4.49), 337 + 177 * Math.sin(a), k);
    const u = Math.sin((t - 35) * .36);
    return [lerp(x, 620 + 228 * u, w), lerp(y, 365 + 100 * u * u, w)];
  });
  return normalizeWaterGesture({fps:30, tip, cues});
}
export const EXAMPLE_WATER_GESTURE = exampleGesture();

export function waterSample(track, key, time) {
  const points = track[key], f = clamp(time * track.fps - track[key + 'Start'], points.length - 1);
  const i = Math.floor(f), next = points[Math.min(points.length - 1, i + 1)];
  return points[i].map((v, j) => lerp(v, next[j], f - i));
}
export function palmSample(track, time) {
  const p = track.palm;
  let i = 0;
  while (i < p.length && p[i][0] < time) i++;
  if (!i || i === p.length) return p[i ? i - 1 : 0].slice(1);
  const a = p[i - 1], b = p[i], f = (time - a[0]) / (b[0] - a[0]);
  return [lerp(a[1], b[1], f), lerp(a[2], b[2], f)];
}

// Equal lengths, not equal frame counts, receive equal numbers of particles.
// Keep the measured birth time on each sample. A stationary fingertip may
// linger without accumulating an opaque spike or breaking fast curved strokes.
export function waterStroke(track, size = 2048, free = false) {
  const tip = track.tip;
  const times = tip.map((_, i) => free ? (i + track.tipStart) / track.fps : waterScoreTime(track, (i + track.tipStart) / track.fps));
  const blocked=new Uint8Array(tip.length);
  // Smooth inside each uninterrupted observation only. A jump from one take
  // to another must not drag the last visible point across the empty interval.
  if(track.gaps?.length){
    let j=0;
    for(let i=1;i<tip.length&&j<track.gaps.length;i++){
      const t=(i+track.tipStart)/track.fps;
      while(j<track.gaps.length&&track.gaps[j][1]<(i-1+track.tipStart)/track.fps)j++;
      if(j<track.gaps.length&&track.gaps[j][0]<=t)blocked[i]=1;
    }
  }
  const path = tip.map((p, i) => p.map((v, k) => {
    const prev = blocked[i]?v:tip[Math.max(0, i - 1)][k], next = blocked[i+1]?v:tip[Math.min(tip.length - 1, i + 1)][k];
    return .25 * (prev + 2 * v + next);
  }));
  const arc = [0];
  for (let i = 1; i < path.length; i++) arc.push(arc[i-1] + Math.max(.01,
    Math.hypot(path[i][0] - path[i-1][0], path[i][1] - path[i-1][1])));
  const length = arc.at(-1), data = new Float32Array(size * 4);
  let j = 1;
  for (let i = 0; i < size; i++) {
    const d = length * i / (size - 1);
    while (j < arc.length - 1 && d > arc[j]) j++;
    const k = (d - arc[j-1]) / (arc[j] - arc[j-1]);
    data.set([lerp(path[j-1][0], path[j][0], k), lerp(path[j-1][1], path[j][1], k),
      lerp(times[j-1], times[j], k), blocked[j]?0:1], i * 4);
  }
  const at = time => {
    const f = clamp(time * track.fps - track.tipStart, arc.length - 1), i = Math.floor(f);
    return lerp(arc[i], arc[Math.min(i + 1, arc.length - 1)], f - i);
  };
  return { data, length, at };
}
