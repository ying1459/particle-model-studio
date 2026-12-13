// Use the exact same frame lattice as video export, including fractional FPS.
// Frame indexes are zero-based here; the UI presents one-based frame numbers.
export function compositeTimeline(duration, fps, time = 0) {
  const finite = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  duration = Math.max(.1, Math.min(120, finite(duration, 5)));
  fps = Math.max(1, Math.min(60, finite(fps, 24)));
  const frames = Math.max(1, Math.round(duration * fps));
  const frame = Math.max(0, Math.min(frames - 1, Math.floor(finite(time, 0) * fps + 1e-7)));
  return { duration, fps, frames, frame, lastTime: (frames - 1) / fps };
}

export function compositeFrameTime(frame, duration, fps) {
  const timeline = compositeTimeline(duration, fps);
  const index = Number.isFinite(Number(frame)) ? Math.round(Number(frame)) : 0;
  return Math.max(0, Math.min(timeline.frames - 1, index)) / timeline.fps;
}
