import test from 'node:test';
import assert from 'node:assert/strict';
import { compositeTimeline, compositeFrameTime } from '../src/core/live-composite-timeline.js';

test('timeline frame count and end point match video export', () => {
  const state = compositeTimeline(5, 24, 5);
  assert.equal(state.frames, 120);assert.equal(state.frame, 119);
  assert.equal(state.lastTime, 119 / 24);
  assert.equal(compositeFrameTime(120, 5, 24), state.lastTime);
});
test('fractional frame rates round-trip every exported frame without drift', () => {
  for(const fps of [24, 25, 30, 30000/1001, 60000/1001]) {
    const state = compositeTimeline(5.005, fps);
    for(let frame = 0; frame < state.frames; frame++) {
      assert.equal(compositeTimeline(5.005, fps, compositeFrameTime(frame, 5.005, fps)).frame, frame);
    }
  }
});
test('invalid inputs and a one-frame clip remain finite and bounded', () => {
  const state = compositeTimeline(NaN, Infinity, -Infinity);
  assert.equal(state.frames, 120);assert.equal(state.frame, 0);
  assert.equal(compositeTimeline(.1, 1).lastTime, 0);
  assert.equal(compositeFrameTime(NaN, .1, 1), 0);
  assert.equal(compositeFrameTime(-10, 5, 24), 0);
});
