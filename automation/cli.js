#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { callStudio } from './client.js';
import { AUTOMATION_METHODS } from '../src/core/studio-automation.js';

const [command = 'help', ...args] = process.argv.slice(2);
if (command === 'help' || command === '--help') {
  console.log(`Particle Model Studio CLI\n\nStart the desktop app first. All results and errors are JSON.\n\n  node automation/cli.js status\n  node automation/cli.js schema\n  node automation/cli.js scene-catalog\n  node automation/cli.js scene-read\n  node automation/cli.js scene-apply @shot.json\n  node automation/cli.js scene-preview @preview.json\n  node automation/cli.js scene-export @output.json\n  node automation/cli.js scene-job @id.json\n  node automation/cli.js set-options '{"options":{"dissolve":0.45,"speed":0}}'\n  node automation/cli.js apply-style '{"style":"fluid-ribbon","preview":true}'\n  node automation/cli.js render-frame @render.json\n\nCommands: ${Object.keys(AUTOMATION_METHODS).map((name) => name.replaceAll('_', '-')).join(', ')}\n\nParams: one JSON object or @path/to/params.json.\nFor a complete shot + project + proof sheet use: node automation/director.js --help.\nConnection override: PARTICLE_STUDIO_CONNECTION. No shell/eval command is exposed.`);
} else if (command === 'schema') {
  console.log(JSON.stringify(AUTOMATION_METHODS, null, 2));
} else {
  try {
    if (args.length > 1) throw new Error('Expected one JSON object or @params.json.');
    const source = args[0] || '{}';
    const params = JSON.parse(source.startsWith('@') ? (await readFile(source.slice(1), 'utf8')).replace(/^\uFEFF/, '') : source);
    const result = await callStudio(command.replaceAll('-', '_'), params);
    console.log(JSON.stringify({ ok: true, result }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: { code: error.code || 'CLI_ERROR', message: error.message } }));
    process.exitCode = 1;
  }
}
