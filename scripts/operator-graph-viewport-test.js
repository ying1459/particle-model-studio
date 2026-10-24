import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fitGraphViewport, graphPointFromViewport, graphRectBounds,
  normalizeGraphViewport, zoomGraphViewportAt
} from '../src/core/operator-graph-viewport.js';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);

test('graph viewport normalizes invalid values and bounds zoom', () => {
  assert.deepEqual(normalizeGraphViewport({ x: Infinity, y: NaN, zoom: NaN }), { x: 0, y: 0, zoom: 1 });
  assert.equal(normalizeGraphViewport({ zoom: 100 }).zoom, 2);
  assert.equal(normalizeGraphViewport({ zoom: -1 }).zoom, 0.1);
});

test('zoom keeps the world point under the pointer fixed, including at limits', () => {
  const view = { x: -430, y: 91, zoom: 0.7 };
  const point = { x: 300, y: 145 };
  const anchor = graphPointFromViewport(point, view);
  for (const zoom of [0.01, 0.25, 1, 2, 99]) {
    const next = zoomGraphViewportAt(view, point, zoom);
    near(anchor.x * next.zoom + next.x, point.x);
    near(anchor.y * next.zoom + next.y, point.y);
  }
  assert.deepEqual(view, { x: -430, y: 91, zoom: 0.7 });
});

test('scaled drag and port coordinates share the inverse viewport transform', () => {
  const view = { x: -100, y: 250, zoom: 0.5 };
  const start = graphPointFromViewport({ x: 150, y: 300 }, view);
  const end = graphPointFromViewport({ x: 200, y: 325 }, view);
  assert.deepEqual(start, { x: 500, y: 100 });
  assert.deepEqual({ x: end.x - start.x, y: end.y - start.y }, { x: 100, y: 50 });
});

test('bounds include node width and height, negative positions, and empty graphs', () => {
  assert.equal(graphRectBounds([]), null);
  assert.deepEqual(graphRectBounds([
    { x: -20, y: 50, width: 100, height: 80 },
    { x: 200, y: -40, width: 196, height: 130 }
  ]), { x: -20, y: -40, width: 416, height: 170 });
});

test('fit centers bounds inside padded view without enlarging small nodes', () => {
  const bounds = { x: 70, y: 90, width: 2900, height: 380 };
  const view = fitGraphViewport(bounds, { width: 960, height: 540 });
  near(bounds.x * view.zoom + view.x, 40);
  near((bounds.x + bounds.width) * view.zoom + view.x, 920);
  near((bounds.y + bounds.height / 2) * view.zoom + view.y, 270);
  assert.equal(fitGraphViewport({ x: 0, y: 0, width: 100, height: 100 }, { width: 960, height: 540 }).zoom, 1);
});

test('empty and collapsed viewports always produce finite transforms', () => {
  assert.deepEqual(fitGraphViewport(null, { width: 0, height: 0 }), { x: 0, y: 0, zoom: 1 });
  const fitted = fitGraphViewport({ x: 0, y: 0, width: 0, height: 0 }, { width: 0, height: 0 });
  assert.ok(Object.values(fitted).every(Number.isFinite));
});
