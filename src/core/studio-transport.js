import { compositeTimeline, compositeFrameTime } from './live-composite-timeline.js';

// Scene UI uses 1-based display numbers. Sample zero is t=0, not t=duration/N.
// Fractional authored times remain untouched until the user moves or records a key.
export function sceneTimeline(duration, rate) {
  const fps = Math.min(60, Math.max(1, Math.round(Number(rate) || 30)));
  const { frames, lastTime } = compositeTimeline(duration, fps);
  const frameAt = time => Math.min(frames, Math.max(1, Math.round((Number(time) || 0) * fps + 1e-8) + 1));
  const timeAt = frame => compositeFrameTime(Number(frame) - 1, duration, fps);
  const snap = time => timeAt(frameAt(time));
  return { fps, frames, lastTime, frameAt, timeAt, snap, same: (a,b) => frameAt(a) === frameAt(b) };
}

export function transportCommand(event) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey ||
      event.isComposing || event.keyCode === 229) return null;
  switch (event.key.toLowerCase()) {
    case ' ': return event.repeat ? null : { type: 'toggle' };
    case 'j': return { type: 'play', direction: -1 };
    case 'l': return { type: 'play', direction: 1 };
    case 'k': return { type: 'pause' };
    case ',':
    case 'arrowleft': return { type: 'step', amount: event.shiftKey ? -10 : -1 };
    case '.':
    case 'arrowright': return { type: 'step', amount: event.shiftKey ? 10 : 1 };
    case 'home': return { type: 'start' };
    case 'end': return { type: 'end' };
    default: return null;
  }
}

export function isEditingField(target) {
  return Boolean(target?.isContentEditable || target?.closest?.(
    'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="spinbutton"], [role="combobox"], [role="slider"]'
  ));
}

// Dropping keys of different properties onto a frame is valid. Dropping two
// values for the same track there would silently break interpolation.
export function keyframeCollision(type, keys, movingIds, time, grid) {
  const track = key => type === 'camera' ? 'camera' : type === 'video' ? key.videoPlaneId + ':' + key.track : key.field;
  const tracks = new Set(keys.filter(k => movingIds.has(k.id)).map(track));
  return keys.some(k => !movingIds.has(k.id) && tracks.has(track(k)) && grid.same(k.time, time));
}
