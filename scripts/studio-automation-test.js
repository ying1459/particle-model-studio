import assert from 'node:assert/strict';
import test from 'node:test';
import net from 'node:net';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { AUTOMATION_METHODS, validateAutomationRequest } from '../src/core/studio-automation.js';
import { startAutomationServer } from '../automation/server.js';
import { callStudio } from '../automation/client.js';
import { writeAutomationArtifact } from '../automation/files.js';

test('automation validates unknown methods, fields, types, ranges and confirmations', () => {
  for (const [method, params] of [
    ['eval', {}], ['set_options', { options: { dissolve: 2 } }],
    ['set_options', { options: { speed: '1' } }], ['set_options', { options: { particleCount: 1e8 } }],
    ['set_options', { options: {} }], ['set_options', JSON.parse('{"options":{"__proto__":{}}}')],
    ['set_camera', { position: [0, 0, 0], target: [0, 0, 0] }],
    ['set_camera', { position: [0, NaN, 0], target: [1, 0, 0] }],
    ['open_project', { path: 'a.pms' }], ['open_project', { path: 'a.pms', confirm: false }],
    ['render_frame', { width: 8192 }]
  ]) assert.throws(() => validateAutomationRequest(method, params));
  assert.doesNotThrow(() => validateAutomationRequest('set_options', { options: { dissolve: 0.5, speed: 0 } }));
  assert.deepEqual(Object.keys(AUTOMATION_METHODS).sort(),[
    'status','set_options','apply_style','select_model','set_camera','undo','redo','get_graph',
    'render_frame','save_project','open_project','import_model','scene_catalog','scene_read','scene_apply',
    'scene_import','scene_preview','scene_export','scene_job','scene_cancel'
  ].sort());
});

test('local bridge authenticates, serializes operations and reports structured errors', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'particle-automation-unit-'));
  const connectionFile = path.join(dir, 'connection.json');
  let running = 0, maximum = 0;
  const bridge = await startAutomationServer(async (method) => {
    running++; maximum = Math.max(maximum, running);
    await new Promise((resolve) => setTimeout(resolve, 20));
    running--;
    if (method === 'undo') throw new Error('nothing to undo');
    return { ready: true };
  }, { connectionFile });
  try {
    const results = await Promise.all(Array.from({ length: 4 }, () => callStudio('status', {}, { connectionFile })));
    assert.equal(results.length, 4); assert.equal(maximum, 1);
    await assert.rejects(callStudio('undo', {}, { connectionFile }), /nothing to undo/);
    const discovery = JSON.parse(await readFile(connectionFile, 'utf8'));
    const wrong = path.join(dir, 'wrong.json');
    await writeFile(wrong, JSON.stringify({ ...discovery, token: 'invalid' }));
    await assert.rejects(callStudio('status', {}, { connectionFile: wrong }), (error) => error.code === 'UNAUTHORIZED');
    const malformed = await new Promise((resolve) => {
      const socket = net.createConnection(discovery.socket, () => socket.write('{broken}\n'));
      let result = ''; socket.on('data', (chunk) => { result += chunk; }); socket.on('end', () => resolve(JSON.parse(result)));
    });
    assert.equal(malformed.error.code, 'BAD_REQUEST');
  } finally { await bridge.close(); await rm(dir, { recursive: true, force: true }); }
});

test('artifact writing refuses implicit overwrite and preserves an existing output on failure', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'particle-file-unit-'));
  const destination = path.join(dir, 'frame.png');
  try {
    await writeFile(destination, 'original');
    await assert.rejects(writeAutomationArtifact(destination, false, (temp) => writeFile(temp, 'new')), (e) => e.code === 'FILE_EXISTS');
    assert.equal(await readFile(destination, 'utf8'), 'original');
    await assert.rejects(writeAutomationArtifact(destination, true, async (temp) => { await writeFile(temp, 'partial'); throw new Error('failed'); }));
    assert.equal(await readFile(destination, 'utf8'), 'original');
    await writeAutomationArtifact(destination, true, (temp) => writeFile(temp, 'new'));
    assert.equal(await readFile(destination, 'utf8'), 'new');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
