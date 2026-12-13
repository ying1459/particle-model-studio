import net from 'node:net';
import { mkdir, readFile, rm, writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { AutomationError, validateAutomationRequest } from '../src/core/studio-automation.js';
import { connectionFile } from './client.js';

export async function startAutomationServer(dispatch, options = {}) {
  const token = randomBytes(32).toString('hex');
  const suffix = `${process.pid}-${randomBytes(8).toString('hex')}`;
  const socketPath = process.platform === 'win32' ? `\\\\.\\pipe\\particle-studio-${suffix}` : path.join(tmpdir(), `particle-studio-${suffix}.sock`);
  const discovery = options.connectionFile || connectionFile();
  let pending = 0;
  let queue = Promise.resolve();
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.setTimeout(150000, () => socket.destroy());
    socket.setEncoding('utf8');
    let buffer = '', received = false;
    const send = (value) => { if (!socket.destroyed) socket.end(JSON.stringify(value) + '\n'); };
    socket.on('data', (chunk) => {
      if (received) return;
      buffer += chunk;
      if (buffer.length > 524288) { received = true; send({ error: { code: 'REQUEST_TOO_LARGE', message: 'Maximum request size is 512 KiB.' } }); return; }
      const end = buffer.indexOf('\n');
      if (end < 0) return;
      received = true;
      let request;
      try {
        request = JSON.parse(buffer.slice(0, end));
        if (!request || typeof request.id !== 'string' || request.id.length > 128) throw new AutomationError('BAD_REQUEST', 'A string request ID is required.');
        const candidate = Buffer.from(typeof request.token === 'string' ? request.token : '');
        if (candidate.length !== token.length || !timingSafeEqual(candidate, Buffer.from(token))) throw new AutomationError('UNAUTHORIZED', 'Invalid local session token.');
        validateAutomationRequest(request.method, request.params ?? {});
        if (pending >= 16) throw new AutomationError('BUSY', 'Automation queue is full; retry after current operations finish.');
      } catch (e) { send({ id: request?.id, error: { code: e.code || 'BAD_REQUEST', message: e.message } }); return; }
      pending += 1;
      // Serialize all reads and mutations so a screenshot cannot race a rebuild.
      const run = queue.then(async () => {
        try {
          if (!socket.destroyed) send({ id: request.id, result: await dispatch(request.method, request.params ?? {}) });
        }
        catch (e) { send({ id: request.id, error: { code: e.code || 'OPERATION_FAILED', message: e.message } }); }
        finally { pending -= 1; }
      });
      queue = run.catch(() => {});
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(socketPath, resolve); });
  if (process.platform !== 'win32') await chmod(socketPath, 0o600);
  try {
    await mkdir(path.dirname(discovery), { recursive: true, mode: 0o700 });
    await writeFile(discovery, JSON.stringify({ version: 1, pid: process.pid, socket: socketPath, token }), { mode: 0o600 });
  } catch (e) { server.close(); throw e; }
  return {
    connectionFile: discovery,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
      try {
        const current = JSON.parse(await readFile(discovery, 'utf8'));
        if (current.token === token) await rm(discovery, { force: true });
      } catch { /* A newer app instance may own discovery. */ }
    }
  };
}
