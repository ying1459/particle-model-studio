import assert from 'node:assert/strict';
import test from 'node:test';
import { exportResolution, normalizeExportFormat } from '../src/core/export-resolution.js';

test('360 output derives height from width, even with stale project dimensions', () => {
  assert.deepEqual(exportResolution('mp4-360', '2048', '960'), { width: 2048, height: 1024 });
  assert.deepEqual(exportResolution('mp4-360', 1080, 1920), { width: 1080, height: 540 });
  for (const input of [128, 255, 256, 1919, 1922, 2049, 7679, 7680, 9999]) {
    const { width, height } = exportResolution('mp4-360', input, 720);
    assert.ok(width >= 256 && width <= 7680);
    assert.equal(width, height * 2);
    assert.equal(height % 2, 0);
  }
});

test('regular H.264 needs even axes; MOV retains authored pixel sizes', () => {
  assert.deepEqual(exportResolution('mp4', 1919, 1079), { width: 1918, height: 1078 });
  assert.deepEqual(exportResolution('mov', 1919, 1079), { width: 1919, height: 1079 });
  assert.deepEqual(exportResolution('mov', undefined, ''), { width: 1920, height: 1080 });
  assert.deepEqual(exportResolution('mp4', -1, 8000), { width: 128, height: 4320 });
  assert.equal(normalizeExportFormat('unknown'), 'mov');
  assert.equal(normalizeExportFormat('mp4-360'), 'mp4-360');
});
