#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { AUTOMATION_METHODS } from '../src/core/studio-automation.js';
import { callStudio } from './client.js';
import { readFile } from 'node:fs/promises';

const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const server = new Server({ name: 'particle-model-studio', version }, {
  capabilities: { tools: {} },
  instructions: 'Control the running local Particle Model Studio. Read studio_status first. For 3D shots use studio_scene_catalog then studio_scene_read. Use studio_scene_apply with dryRun and revision before a real edit, studio_scene_preview to see the real frames, studio_scene_export then studio_scene_job to check delivery. Keep a .pms copy before opening a project. For particle effects, edit the selected model using IDs from status and use studio_render_frame. Parameter and file operations are validated and serialized by the desktop app.'
});
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: Object.entries(AUTOMATION_METHODS).map(([method, definition]) => ({
    name: `studio_${method}`, description: definition.description, inputSchema: definition.schema,
    annotations: { readOnlyHint: Boolean(definition.readOnly), destructiveHint: Boolean(definition.destructive), openWorldHint: false }
  }))
}));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    if (!request.params.name.startsWith('studio_')) throw new Error('Unknown studio tool.');
    const result = await callStudio(request.params.name.slice(7), request.params.arguments || {});
    if (result?.dataUrl?.startsWith('data:image/png;base64,')) {
      const {dataUrl,...details}=result;
      return { content: [
        { type: 'text', text: JSON.stringify({ ...details, mimeType: 'image/png' }) },
        { type: 'image', data: dataUrl.split(',')[1], mimeType: 'image/png' }
      ] };
    }
    return { content: [{ type: 'text', text: JSON.stringify(result) }] };
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: JSON.stringify({ code: error.code || 'MCP_TOOL_ERROR', message: error.message }) }] };
  }
});
server.onerror = (error) => console.error(error.message);
await server.connect(new StdioServerTransport());
