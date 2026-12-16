import { readFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { checkInstanceStreams } from './check-instanced-glb.js';

// Exercise the same picker for an optional caller-supplied document and a
// separate tiny instancing fixture. No source project is written to disk.
export async function meshGroupChecks({p,app,out,shot,click,current,selection}){
  const dialog=p.locator('dialog.mw-parts-dialog');
  const wait=async()=>dialog.locator('.mp-preview canvas:not([hidden])').waitFor({timeout:70000});
  async function choose(ids){
    await click('model-tab-export');await click('model-group');
    await dialog.waitFor({state:'visible'});
    await click('parts-clear');
    for(const id of ids)await dialog.locator('[data-pick=ids][value="'+id+'"]').check();
    assert.equal(await dialog.locator('input:checked').count(),ids.length);
    await wait();
    assert(await dialog.evaluate(d=>Array.from(d.querySelectorAll('main,footer,section')).every(x=>x.scrollWidth<=x.clientWidth+2)));
  }
  async function save(file){
    if(app){
      await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},file);
      await click('parts-apply');
    }else{
      const ready=p.waitForEvent('download',{timeout:180000});
      await click('parts-apply');await (await ready).saveAs(file);
    }
    await dialog.waitFor({state:'detached',timeout:180000});
    const bytes=await readFile(file);
    assert.equal(bytes.readUInt32LE(8),bytes.length);
    const model=JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)));
    console.log('picked mesh bytes / nodes',bytes.length,model.nodes.length);
    return model;
  }
  async function transfer(label){
    await click('parts-particles');
    await dialog.waitFor({state:'detached',timeout:180000});
    await p.waitForFunction(()=>!particleStudio.getModelingStats().active&&particleStudio.getParticleBounds()?.particles?.count>0,null,{timeout:90000});
    await shot(label);
    const b=await p.evaluate(()=>particleStudio.getParticleBounds());
    console.log('particle measurement',b);
    assert(b.particles.size.every(v=>v>.02&&v<=4.12));
    await p.locator('[data-workspace-mode=modeling]').click();
    await p.waitForFunction(()=>particleStudio.getModelingStats().active&&!particleStudio.getModelingStats().busy);
    return b;
  }
  if(selection?.length){
    const selected=await current();
    await choose(selection);await shot('21-selection');
    await save(path.join(out,'选件.glb'));
    assert.deepEqual(await current(),selected);
    await choose(selection);await transfer('22-particles');
    assert.deepEqual(await current(),selected);
  }
  await p.evaluate(()=>particleStudio.automation('scene_apply',{
    blank:true,objects:[
      {type:'terrain',id:'island',name:'散布阵列',shape:10,position:[6,1,-7],terrain:{length:7,resolution:24,relief:0,
        layers:[{kind:'spire',detail:2,seed:57,count:17,cluster:0,size:5,variation:.11,spread:.71,x:1.7,width:4,length:4}]}},
      {id:'seat',type:'box',name:'活动件',position:[2,1,-7],scale:[1,.7,3]},
      {id:'outside',type:'box',name:'画外件',position:[160,0,0]},
      {id:'hidden',type:'box',visible:false}
    ],select:'seat'
  }));
  const ids=['island','seat'];
  const prior=await current();
  await choose(ids);
  assert.equal(await dialog.locator('[data-pick=ids][value=hidden]').count(),0);
  const canvas=dialog.locator('canvas');
  const capture=()=>canvas.evaluate(e=>e.toDataURL());
  const first=await capture(),rect=await canvas.boundingBox();
  await p.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);
  await p.mouse.down();await p.mouse.move(rect.x+rect.width*.35,rect.y+rect.height*.61,{steps:5});await p.mouse.up();
  await p.mouse.wheel(0,-120);
  assert.notEqual((await capture()).length,first.length);
  await click('parts-reset-view');assert.equal((await capture())===first,true);
  const pivot=dialog.getByLabel('网格原点');
  assert.equal(await pivot.inputValue(),'base');
  await pivot.selectOption('world');await pivot.selectOption('base');
  await shot('23-instancing');
  const model=await save(path.join(out,'实例组.glb'));
  assert(model.extensionsUsed.includes('EXT_mesh_gpu_instancing'));
  const verified=checkInstanceStreams(await readFile(path.join(out,'实例组.glb')));
  assert(verified.cover>1&&verified.cover===verified.supports&&verified.cover===verified.colored);
  const roots=model.scenes[0].nodes.map(i=>model.nodes[i]).flatMap(r=>r.children.map(i=>model.nodes[i]));
  assert.equal(roots.length,2);
  assert(!model.nodes.some(o=>o.name==='画外件'));
  assert.deepEqual(await current(),prior);
  await choose(ids);
  const actual=await transfer('24-instanced-particles');
  assert(actual.particles.size[1]>1.4,'lost instance heights: '+JSON.stringify(actual));
  assert.deepEqual(await current(),prior);
  console.log('PASS: selected GLB + instanced surface transfer / return without editing the source');
}
