import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, writeFile, readdir, rm, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CompositeVideoExport } from '../electron/live-composite-export.js';

const root = fileURLToPath(new URL('../verification/composite-export-unit/', import.meta.url));
const png = Buffer.alloc(33);
Buffer.from('89504e470d0a1a0a', 'hex').copy(png);
png.writeUInt32BE(16, 16); png.writeUInt32BE(16, 20);
const dataUrl = `data:image/png;base64,${png.toString('base64')}`;

async function fixture(t, { backpressure = false, settings = {} } = {}) {
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(path.join(root, 'run-'));
  const child = new EventEmitter();
  child.stdin = new EventEmitter(); child.stderr = new EventEmitter();
  child.stdin.write = () => !backpressure;
  child.endCalls=0;child.stdin.end = () => { child.endCalls++; };
  child.kill = () => { child.emit('close', null); return true; };
  const encoder = new CompositeVideoExport('test-encoder', { spawnProcess: (_cmd,args) => {child.args=args;return child;} });
  const destination = path.join(directory, 'movie.mp4');
  await writeFile(destination, 'original-video');
  const { id } = encoder.begin('editor', { width: 16, height: 16, fps: 24, frames: 1, format: 'mp4', path: destination,...settings });
  const job = encoder.get('editor', id);
  await writeFile(job.temporary, 'encoded-video');
  t.after(async () => {
    await encoder.cancelOwner('editor');
    for (const name of await readdir(directory)) await rm(path.join(directory, name));
    await rmdir(directory);
  });
  return { encoder, child, job, id, directory, destination };
}

test('high-detail MP4 keeps one quality mode per codec and never changes an alpha composite',async t=>{
  for(const nvenc of [true,false]){
    const settings={opaque:true,raw:true,nvenc,videoDetail:true};
    const {child:{args}}=await fixture(t,{settings});
    const option=name=>args[args.indexOf(name)+1];
    assert.equal(option('-c:v'),nvenc?'h264_nvenc':'libx264');
    assert.equal(option('-qp'),'14');assert.equal(option('-bf'),'0');
    assert(!args.includes('-crf'));assert(!args.includes('-cq'));
    const standard=await fixture(t,{settings:{...settings,videoDetail:false}});
    assert(standard.child.args.includes(nvenc?'-cq':'-crf'));
    assert(!standard.child.args.includes('-qp'));
    const alpha=await fixture(t,{settings:{...settings,opaque:false}});
    assert(!alpha.child.args.includes('-qp'));assert(alpha.child.args.some(a=>a.includes('premultiply')));
  }
});

test('cancelling after encoder exit but before commit preserves the original video', async t => {
  const { encoder, child, id, directory, destination } = await fixture(t);
  await encoder.write('editor', { id, index: 0, dataUrl });
  const finishing = encoder.finish('editor', { id });
  const rejected = assert.rejects(finishing, /取消/);
  // Both IPC callbacks can run before the async finish continuation resumes.
  child.emit('close', 0);
  const cancelling = encoder.cancel('editor', { id });
  await rejected; await cancelling;
  assert.equal(await readFile(destination, 'utf8'), 'original-video');
  assert.deepEqual(await readdir(directory), ['movie.mp4']);
});

test('backpressure is released when the encoder closes without a drain event', async t => {
  const { encoder, child, id } = await fixture(t, { backpressure: true });
  const writing = encoder.write('editor', { id, index: 0, dataUrl });
  const result = writing.then(() => 'fulfilled', () => 'rejected');
  child.emit('close', 1);
  let timer;
  const outcome = await Promise.race([result, new Promise(resolve => { timer = setTimeout(() => resolve('hung'), 150); })]);
  clearTimeout(timer);
  assert.equal(outcome, 'rejected');
  assert.equal(child.stdin.listenerCount('drain'), 0);
});

test('normal finish commits once and repeated finish shares the result', async t => {
  const { encoder, child, id, destination } = await fixture(t);
  await encoder.write('editor', { id, index: 0, dataUrl });
  const first = encoder.finish('editor', { id }), second = encoder.finish('editor', { id });
  child.emit('close', 0);
  const [a, b] = await Promise.all([first, second]);
  assert.equal(child.endCalls, 1);
  assert.deepEqual(a, b); assert.equal(a.path, destination);
  assert.equal(await readFile(destination, 'utf8'), 'encoded-video');
  assert.equal(encoder.jobs.size, 0);
});

test('encoder errors never replace the existing destination', async t => {
  const { encoder, child, id, destination } = await fixture(t);
  await encoder.write('editor', { id, index: 0, dataUrl });
  const finishing = encoder.finish('editor', { id });
  const rejected = assert.rejects(finishing, /encoder failed/);
  child.stderr.emit('data', Buffer.from('encoder failed'));
  child.emit('close', 1);
  await rejected;
  assert.equal(await readFile(destination, 'utf8'), 'original-video');
  assert.equal(encoder.jobs.size, 0);
});

test('cancel is idempotent while an owner is being closed', async t => {
  const { encoder, id, destination } = await fixture(t);
  const a = encoder.cancel('editor', { id }), b = encoder.cancel('editor', { id });
  assert.deepEqual(await a, await b);
  assert.equal(await readFile(destination, 'utf8'), 'original-video');
  assert.equal(encoder.jobs.size, 0);
});
