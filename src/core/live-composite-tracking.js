// Normalized, top-left-origin homographies. No code execution in imported JSON.
export const IDENTITY_TRACK = { fps: 30, frames: [[1,0,0,0,1,0,0,0,1]] };
export function normalizeTrack(value) {
  if (typeof value === 'string') { if (value.length > 1500000) throw new Error('跟踪数据过大。');value=JSON.parse(value); }
  if(!value || !Number.isFinite(value.fps) || value.fps<=0 || value.fps>240 || !Array.isArray(value.frames) || !value.frames.length || value.frames.length>7200)throw new Error('跟踪格式应为 { fps, frames: [9 个矩阵数值] }。');
  const frames=value.frames.map(h=>{if(!Array.isArray(h)||h.length!==9||h.some(x=>!Number.isFinite(x)||Math.abs(x)>1e5))throw new Error('跟踪矩阵无效。');
    const det=h[0]*(h[4]*h[8]-h[5]*h[7])-h[1]*(h[3]*h[8]-h[5]*h[6])+h[2]*(h[3]*h[7]-h[4]*h[6]);
    if(Math.abs(det)<1e-10)throw new Error('跟踪矩阵不可逆。');return [...h];});
  return {fps:value.fps,frames};
}
export function sampleTrack(track,time) {
  const frame=Math.max(0,Math.min(track.frames.length-1,time*track.fps)),i=Math.floor(frame),f=frame-i,a=track.frames[i],b=track.frames[Math.min(i+1,track.frames.length-1)];
  return a.map((v,j)=>v+(b[j]-v)*f);
}
export function normalizePolygon(value) {
  if(typeof value==='string')value=JSON.parse(value);
  if(!Array.isArray(value)||value.length<3||value.length>128||value.some(p=>!Array.isArray(p)||p.length!==2||p.some(x=>!Number.isFinite(x)||Math.abs(x)>10)))throw new Error('遮罩需要 3–128 个归一化坐标点，例如 [[0.2,0.2],[0.8,0.2],[0.5,0.8]]。');
  return value.map(p=>[...p]);
}
