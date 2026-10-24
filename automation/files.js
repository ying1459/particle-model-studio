import path from 'node:path';
import { constants } from 'node:fs';
import { mkdir, copyFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { AutomationError } from '../src/core/studio-automation.js';

export function absoluteArtifactPath(value, extensions) {
  if (!path.isAbsolute(value) || value.includes('\0') || !extensions.includes(path.extname(value).toLowerCase())) {
    throw new AutomationError('INVALID_PATH', `Use an absolute path ending in ${extensions.join(', ')}.`);
  }
  return path.normalize(value);
}

export async function writeAutomationArtifact(destination, overwrite, writeTemporary) {
  await mkdir(path.dirname(destination), { recursive: true });
  const temporary = path.join(path.dirname(destination), `.particle-${randomUUID()}.tmp`);
  try {
    const bytes = await writeTemporary(temporary);
    if (overwrite) await rename(temporary, destination);
    else await copyFile(temporary, destination, constants.COPYFILE_EXCL);
    return { path: destination, bytes };
  } catch (e) {
    if (e.code === 'EEXIST') throw new AutomationError('FILE_EXISTS', 'Output already exists. Use another path or explicitly set overwrite=true.');
    throw e;
  } finally { await rm(temporary, { force: true }); }
}
