import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import ffmpeg from 'ffmpeg-static';
import validator from 'gltf-validator';
import { inspectGlb } from '../src/modeling/glb-actor.js';
import { normalizeModelingRecipe } from '../src/core/modeling-recipe.js';
import { applyShotPlan,splitShotSource } from '../src/core/shot-director.js';
import { sampleShot } from '../src/core/shot-curves.js';
import { objectLinks } from '../src/core/scene-links.js';
import { validateAutomationRequest } from '../src/core/studio-automation.js';
import { collection } from './forge-collection.js';

const run=promisify(execFile);
async function movie(filename,expected) {
  const {stdout,stderr}=await run(ffmpeg,['-v','error','-xerror','-i',filename,
    '-map','0:v:0','-f','framemd5','-'],{windowsHide:true,timeout:180000});
  assert.equal(stderr,'');
  const decoded=stdout.split(/\r?\n/).filter(line=>/^0,/.test(line));
  const unique=new Set(decoded.map(line=>line.split(',').at(-1).trim()));
  assert.equal(decoded.length,expected.frames,'truncated '+filename);
  assert(unique.size>expected.frames*.95,'repeated images in '+filename);
  assert(stdout.includes(expected.size.join('x')),'wrong frame dimensions');
  const step=stdout.match(/#tb 0: (\d+)\/(\d+)/);
  assert(step&&Number(step[2])/Number(step[1])===expected.fps,'wrong frame rate');
  return {frames:decoded.length,unique:unique.size,fps:expected.fps};
}
async function mesh(filename){
  const b=await readFile(filename);
  const json=inspectGlb(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
  const offset=b.readUInt32LE(12)+28;
  assert.equal(b.toString('ascii',offset-4,offset-1),'BIN');
  const types={5121:1,5123:2,5125:4,5126:4};
  const counts={SCALAR:1,VEC2:2,VEC3:3,VEC4:4};
  for(const a of json.accessors){
    const v=json.bufferViews[a.bufferView],bytes=types[a.componentType],width=counts[a.type];
    const stride=v.byteStride||bytes*width;
    const start=offset+(v.byteOffset||0)+(a.byteOffset||0);
    assert(Number.isInteger(bytes*width)&&bytes*width<=stride&&a.count>0);
    assert((a.byteOffset||0)+(a.count-1)*stride+width*bytes<=v.byteLength&&offset+(v.byteOffset||0)+v.byteLength<=b.length,'invalid view');
    if(a.componentType===5126)for(let i=0;i<a.count;i++)for(let j=0;j<width;j++)
      assert(Number.isFinite(b.readFloatLE(start+i*stride+j*4)),'non-finite attribute');
  }
  for(const item of json.meshes)for(const p of item.primitives){
    const vertices=json.accessors[p.attributes.POSITION].count;
    for(const n of Object.values(p.attributes))assert.equal(json.accessors[n].count,vertices);
    if(p.indices!=null){
      const a=json.accessors[p.indices],v=json.bufferViews[a.bufferView];
      const start=offset+(v.byteOffset||0)+(a.byteOffset||0),width=types[a.componentType];
      for(let i=0;i<a.count;i++)assert(b.readUIntLE(start+i*(v.byteStride||width),width)<vertices,'invalid mesh index');
      assert.equal(a.count%3,0);
    }else assert.equal(vertices%3,0);
    const material=json.materials[p.material].pbrMetallicRoughness;
    for(const t of [material?.baseColorTexture,material?.metallicRoughnessTexture])if(t){
      assert(!('channel' in t),'non-standard UV selector');
      assert(p.attributes['TEXCOORD_'+(t.texCoord??0)]!=null,'embedded map without UV');
    }
  }
  for(const image of json.images||[]){
    const v=json.bufferViews[image.bufferView],start=offset+(v.byteOffset||0);
    assert(v.byteLength>24&&start+v.byteLength<=b.length);
    if(image.mimeType==='image/png')assert.equal(b.toString('ascii',start+1,start+4),'PNG');
  }
  // Catch interoperability defects that our own permissive importer may
  // accept (e.g. a library-specific 'channel' in a TextureInfo). Unbound
  // UV sets are deliberately kept so artists can texture the mesh later.
  const report=await validator.validateBytes(new Uint8Array(b.buffer,b.byteOffset,b.byteLength),
    {uri:'model.glb',maxIssues:5000});
  const {numErrors:errors,numWarnings:warnings,numInfos:infos,numHints:hints,messages}=report.issues;
  assert.equal(errors+warnings,0,JSON.stringify(messages.filter(m=>m.severity<=1).slice(0,6)));
  return {bytes:b.length,standards:{validator:validator.version(),errors,warnings,infos,hints},meshes:json.meshes.length,nodes:json.nodes.length,
    instances:json.nodes.filter(n=>n.mesh!=null).length,images:json.images?.length||0};
}

export async function checkCollection(release) {
  const results=[],models=[];
  for(const item of collection){
    const here=name=>path.join(release,'示范工程',item.dir,name);
    const read=async name=>JSON.parse(await readFile(here(name),'utf8'));
    const result=await read('result.json');
    assert(result.ok&&(result.template==null||result.template==='studio'),'sample must be free of a scenic template');
    assert.deepEqual(result.warnings,[]);
    assert.equal(result.proofFrames.length,6);
    assert(result.tone.every(v=>v.contrast>.045&&v.mean>.06&&v.mean<.94));
    assert.equal(result.visibility.length,6);
    assert(result.visibility.every(v=>v.ratio>=.10));
    for(const file of Object.values(result.artifacts))assert((await stat(here(file))).size>20);
    const frame=await readFile(here('frame.png'));
    assert.deepEqual([frame.readUInt32BE(16),frame.readUInt32BE(20)],result.size);
    const doc=(await read('scene.pms')).modeling;
    assert(doc.standalone&&!doc.assets);
    const m=normalizeModelingRecipe(doc);
    assert.equal(m.objects.length,result.objects);
    const {plan,components}=splitShotSource(m);
    const recipe={...plan,...(components.length?{components}:{})};
    validateAutomationRequest('scene_apply',recipe);
    const reconstructed=applyShotPlan(null,recipe);
    assert.deepEqual(reconstructed,m,'split/reload '+item.dir);
    models.push(m);
    const video=item.video?await movie(here('shot.mp4'),result):null;
    const glb=item.glb?await mesh(here('model.glb')):null;
    const dynamics=result.artifacts.dynamics?await read('dynamics.json'):null;
    if(item.recipe==='gallery'){
      assert.equal(objectLinks(m,'chute').usedBy.length,5);
      assert.equal(m.objects.find(o=>o.id==='stand').along.align,'span');
      assert(glb.images>20&&glb.instances>2000);
      const ball=dynamics.at(-1).released.find(o=>o.id==='float');
      assert(ball.release>0&&ball.release<ball.impact&&ball.impact<m.duration);
      assert(dynamics.every(row=>row.water[0].impacts===(row.tick/row.hz<ball.impact?0:1)));
      assert.equal((await read('looks.json')).length,6);
    }
    if(item.recipe==='ornament'){
      assert(m.fixtures.some(l=>l.gobo&&m.objects.some(o=>o.id===l.gobo&&o.graphic)));
      const shared=models[0].components.filter(c=>m.components.some(other=>other.id===c.id));
      assert(shared.length>=2);
      for(const c of shared)assert.deepEqual(m.components.find(o=>o.id===c.id),c);
    }
    if(item.recipe==='pull'||item.recipe==='drape'){
      const last=dynamics.at(-1).bodies[0];
      assert(last.solver==='nedo+xpbd'&&last.accepted>0&&last.contacts>0);
      if(item.recipe==='pull')assert(last.pinned>0&&dynamics.at(-1).bodies.length===2);
    }
    if(item.recipe==='ink-vessel'){
      const t=m.objects.find(o=>o.id==='vessel')?.touch;
      assert(t?.enabled&&t.motion==='dust'&&t.track.length>=2);
      const a=sampleShot(m,96/m.fps),b=sampleShot(m,130/m.fps);
      assert(Math.abs(a.contact-3.6)<1e-10&&Math.abs(b.contact-a.contact)<1e-10,'contact must hold during the camera move');
      assert(b.ambient>a.ambient&&b.model.washClouds!==a.model.washClouds);
      assert(sampleShot(m,6).contact>b.contact);
    }
    if(item.base!=null){
      assert.deepEqual(m.components,models[item.base].components);
      const variant=applyShotPlan(models[item.base],await read('plan.json'));
      assert.deepEqual(variant,m);
      assert(glb.instances<results[item.base].glb.instances);
    }
    results.push({dir:item.dir,objects:result.objects,instances:result.build.instances,frames:result.frames,
      stillFrame:result.stillFrame,size:result.size,fps:result.fps,video,glb,splitRebuilt:true,warnings:result.warnings});
  }
  return {ok:true,decoded:results.reduce((s,r)=>s+(r.video?.frames||0),0),results};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
  console.log(JSON.stringify(await checkCollection(path.resolve(process.argv[2])),null,2));
