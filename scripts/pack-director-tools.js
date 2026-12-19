// Copy the minimal runtime plus a bundled MCP stdio server. No installation,
// web service, application source checkout or authenticated profile is copied.
import { rolldown } from 'rolldown';
import { mkdir, readFile, readdir, copyFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const dest=path.resolve(process.argv[2]||'release/AI镜头工具包');
const input=name=>path.join(root,name),out=name=>path.join(dest,name);
const {version,license,author}=JSON.parse(await readFile(input('package.json'),'utf8'));
await mkdir(path.dirname(dest),{recursive:true});
await mkdir(dest); // explicit new destination only
const entries=[
  'LICENSE','docs/MOTION.md','docs/releases/v1.13.0.md','docs/releases/v1.9.0-local.md','docs/DAYLIGHT.md','docs/LANDFORMS.md','docs/MODELING.md','docs/PRODUCTION.md','docs/TOUCH_AND_OPTICS.md','docs/FORM_FORGE.md','THIRD_PARTY_NOTICES.md','docs/AI_AUTOMATION.md','docs/STUDIO_WORKFLOW.md',
  '.agents/skills/particle-studio-director/SKILL.md','.agents/skills/particle-studio-director/agents/openai.yaml',
  'automation/reel.js','automation/look.js','automation/blend-scene.js','automation/blend-light.js','electron/blend-static.py','electron/blend-light.py','automation/cli.js','automation/client.js','automation/director.js','automation/shot-runner.js',
  'automation/parts.js','src/core/scene-parts.js',
  'automation/files.js','automation/motion.js','automation/motion-source.js','src/core/mmd-format.js','src/core/motion-package.js',
  'src/core/day-fit.js','src/core/light-study.js','src/core/frame-survey.js','src/core/field-noise.js','src/core/weathering.js','src/core/cladding.js','src/core/landform.js','src/core/elevation.js','src/core/placement.js','src/core/legacy-scenes.js','src/core/world-layers.js','src/core/draft-tools.js',
  'src/core/reel.js','src/core/studio-session.js','src/core/shot-moments.js',
  'src/core/effect-transfer.js','src/core/free-look-fields.js','src/core/operator-graph.js','src/core/particle-simulation-modifiers.js',
  'src/core/gesture-authoring.js','src/core/live-composite-graph.js','src/core/live-composite-tracking.js','src/core/water-gesture.js',
  'src/core/studio-automation.js','src/core/modeling-recipe.js','src/core/pose-keys.js','src/core/rig-motion.js','src/core/scene-motion.js',
  'src/core/form-tools.js','src/core/scene-look.js','src/core/surface-response.js','src/core/grain-history.js','src/core/shot-curves.js','src/core/light-cache.js','src/core/graphic.js','src/core/assembly-kit.js','src/core/profile-path.js','src/core/vector-import.js',
  'src/core/studio-capabilities.js','src/core/scene-links.js','src/core/shot-director.js','src/core/shot-composition.js','src/core/studio-transport.js','src/core/live-composite-timeline.js',
  ...(process.argv.includes('--no-examples')?[]:(await readdir(input('examples/forge'))).filter(name=>/^[\w-]+\.(json|pmskit|svg)$/.test(name)).map(name=>'examples/forge/'+name)),
  ...(process.argv.includes('--no-examples')?[]:(await readdir(input('examples/shots'))).filter(name=>name.endsWith('.json')).map(name=>'examples/shots/'+name))
];
for (const name of entries) {
  await mkdir(path.dirname(out(name)),{recursive:true});
  await copyFile(input(name),out(name));
}
await writeFile(out('package.json'),JSON.stringify({
  name:'particle-studio-director-tools',type:'module',private:true,version,license,author,
  scripts:{motion:'node automation/motion.js',parts:'node automation/parts.js',look:'node automation/look.js',reel:'node automation/reel.js',blend:'node automation/blend-scene.js','blend:light':'node automation/blend-light.js',shot:'node automation/director.js',cli:'node automation/cli.js',mcp:'node automation/mcp-server.js'}
},null,2)+'\n');
const bundle=await rolldown({
  input:input('automation/mcp-server.js'),platform:'node',
  external:['../src/core/studio-automation.js','./client.js']
});
let files;
try{
  const built=await bundle.write({
    format:'esm',file:out('automation/mcp-server.js'),
    // Retain loading of node: built-ins for CommonJS dependencies in ESM.
    banner:'import { createRequire as _require_ } from "node:module";const require=_require_(import.meta.url);',
    minify:true,codeSplitting:false
  });
  files=built.output.filter(o=>o.type==='chunk').flatMap(o=>Object.keys(o.modules));
}finally{await bundle.close();}
// Include only the matrix/colour arithmetic needed by the data-only
// expansion command. Share core validators with the other CLI entry points.
await mkdir(out('src/modeling'),{recursive:true});
const unpack=await rolldown({
  input:input('src/modeling/unpack.js'),platform:'node',
  external:id=>id.startsWith('../core/')
});
try{
  const built=await unpack.write({format:'esm',file:out('src/modeling/unpack.js'),minify:true,codeSplitting:false});
  files.push(...built.output.filter(o=>o.type==='chunk').flatMap(o=>Object.keys(o.modules)));
}finally{await unpack.close();}
const dependencies=new Set();
for(const module of files) {
  const filename=module.replaceAll('\\','/');
  const packages=filename.split('/node_modules/');
  if (packages.length<2)continue;
  const tail=packages.pop();
  const pkg=tail.split('/').slice(0,tail.startsWith('@')?2:1).join('/');
  dependencies.add(packages.join('/node_modules/')+'/node_modules/'+pkg);
}
let notices='Particle Studio Director · CLI and MCP dependencies\n';
for(const dir of Array.from(dependencies).sort()){
  const metadata=JSON.parse(await readFile(path.join(dir,'package.json'),'utf8'));
  notices+='\n'+metadata.name+' '+metadata.version+' · '+metadata.license+'\n';
  const names=(await readdir(dir)).filter(n=>/^(license|licence|copyright|notice)(\.(md|txt))?$/i.test(n));
  if (!names.length)throw Error('Missing third-party license for '+metadata.name);
  for(const name of names)notices+='\n'+(await readFile(path.join(dir,name),'utf8')).trim()+'\n';
}
await writeFile(out('THIRD_PARTY_NOTICES.txt'),notices);
console.log(JSON.stringify({version,dest,copied:entries.length,licenses:dependencies.size}));
