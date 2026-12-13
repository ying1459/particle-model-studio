// Launch the distributed CLI and MCP with read access restricted to the
// extracted delivery. The checkout's dependencies cannot mask missing files.
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { collection,shotArgs } from './forge-collection.js';

const root=path.resolve(process.argv[2]);
const tools=path.join(root,'AI镜头工具包');
const run=promisify(execFile);
const permission=['--permission','--allow-fs-read='+root];
const options={cwd:tools,windowsHide:true,timeout:30000,maxBuffer:3e6};
const exec=async(...args)=>{
  const {stdout}=await run(process.execPath,[...permission,'automation/director.js',...args],options);
  return JSON.parse(stdout);
};
const catalog=await exec('--catalog');
const schema=await exec('--schema');
assert.equal((await exec('--support','Lumen')).results[0].state,'N');
assert.equal((await exec('--support','WA03')).results[0].state,'P');
assert.equal(catalog.limit,96);
assert(schema.properties.components&&schema.properties.blank);
const samples=path.join(root,'示范工程');
for(const item of collection){
  const result=await exec(...shotArgs(item,samples,'examples/forge','no-write'),'--check');
  const original=JSON.parse(await readFile(path.join(samples,item.dir,'result.json'),'utf8'));
  assert(result.ok&&result.mode==='data-only');
  assert.equal(result.frames,original.frames);
  assert.deepEqual(result.build,original.build);
}
const sample=path.join(samples,collection[0].dir,'scene.pms');
const refs=await exec('--links',sample,'chute');
assert.equal(refs.usedBy.length,5);
const selected=await exec('--render',sample,'--frame','118','--frames','114,118,122','--check');
assert.deepEqual(selected.samples.map(s=>s.frame),[114,118,122]);
await assert.rejects(exec('--render',sample,'--frames','181','--check'));
const client=new Client({name:'isolated-toolkit-test',version:'1.0'});
let count;
try{
  await client.connect(new StdioClientTransport({command:process.execPath,args:[...permission,'automation/mcp-server.js'],
    cwd:tools,stderr:'inherit'}));
  const list=(await client.listTools()).tools;
  count=list.length;
  assert(list.some(t=>t.name==='studio_scene_catalog'&&t.inputSchema.properties.support));
  assert(list.some(t=>t.name==='studio_scene_apply'&&t.inputSchema.properties.blank));
  assert(list.some(t=>t.name==='studio_scene_preview'&&t.inputSchema.properties.audit));
}finally{await client.close();}
console.log(JSON.stringify({ok:true,cliProjects:collection.length,mcpTools:count,restrictedRead:true}));
