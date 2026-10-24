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
  instructions: 'Control the running local Particle Model Studio. Read studio_status first. Changes affect the selected model; use IDs returned by status. Save before opening a project. render_frame can return an image for visual feedback. Parameter and file operations are validated and serialized by the desktop app.'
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
      return { content: [
        { type: 'text', text: JSON.stringify({ width: result.width, height: result.height, mimeType: 'image/png' }) },
        { type: 'image', data: result.dataUrl.split(',')[1], mimeType: 'image/png' }
      ] };
    }
    return { content: [{ type: 'text', text: JSON.stringify(result) }] };
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: JSON.stringify({ code: error.code || 'MCP_TOOL_ERROR', message: error.message }) }] };
  }
});
server.onerror = (error) => console.error(error.message);
await server.connect(new StdioServerTransport());
