import net from 'node:net';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AutomationError, validateAutomationRequest } from '../src/core/studio-automation.js';

export function connectionFile() {
  return process.env.PARTICLE_STUDIO_CONNECTION || path.join(homedir(), '.particle-model-studio', 'automation.json');
}

export async function callStudio(method, params = {}, settings = {}) {
  validateAutomationRequest(method, params);
  let connection;
  try { connection = JSON.parse(await readFile(settings.connectionFile || connectionFile(), 'utf8')); }
  catch { throw new AutomationError('NOT_RUNNING', 'Start Particle Model Studio first, or set PARTICLE_STUDIO_CONNECTION to its connection file.'); }
  // Never turn a compromised discovery file into a TCP connection to a host.
  if (typeof connection.socket !== 'string' || typeof connection.token !== 'string' ||
    (process.platform === 'win32' ? !connection.socket.startsWith('\\\\.\\pipe\\') : !path.isAbsolute(connection.socket))) {
    throw new AutomationError('BAD_CONNECTION', 'Invalid local connection file. Restart the desktop app.');
  }
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(connection.socket);
    let buffer = '';
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true; clearTimeout(timer); socket.destroy();
      error ? reject(error) : resolve(result);
    };
    const timer = setTimeout(() => finish(new AutomationError('TIMEOUT', 'Desktop request timed out; check app state before retrying mutations.')), settings.timeout || 120000);
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(JSON.stringify({ id, token: connection.token, method, params }) + '\n'));
    socket.on('error', (e) => finish(new AutomationError('CONNECTION_FAILED', `${e.code || 'IPC'}: restart the desktop app if this connection is stale.`)));
    socket.on('end', () => finish(new AutomationError('CONNECTION_CLOSED', 'Desktop closed the connection without a response.')));
    socket.on('data', (chunk) => {
      buffer += chunk;
      if (buffer.length > 64 * 1024 * 1024) return finish(new AutomationError('RESPONSE_TOO_LARGE', 'Response exceeds 64 MiB.'));
      const end = buffer.indexOf('\n');
      if (end < 0) return;
      try {
        const response = JSON.parse(buffer.slice(0, end));
        if (response.id !== id) throw new Error('Mismatched response ID');
        finish(response.error ? new AutomationError(response.error.code, response.error.message) : null, response.result);
      } catch (e) { finish(new AutomationError('BAD_RESPONSE', e.message)); }
    });
  });
}
