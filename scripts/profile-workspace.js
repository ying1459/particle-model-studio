// Reproducible cold-open and playback benchmark for an arbitrary native
// 3-D project. Only uses an isolated test browser; never writes to the .pms.
import path from 'node:path';
import { readFile,mkdir,mkdtemp,writeFile,stat } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium } from 'playwright';

const [filename,root='verification/benchmark',bundle='dist']=process.argv.slice(2);
if(!filename)throw Error('node scripts/profile-workspace.js scene.pms [output] [dist]');
const source=await readFile(filename);
const recipe=JSON.parse(source.toString('utf8').replace(/^\uFEFF/,'')).modeling;
assert(recipe?.objects.length);
await mkdir(root,{recursive:true});
const out=await mkdtemp(path.resolve(root,'case-'));
console.log(out);
const server=await preview({build:{outDir:path.resolve(bundle)},preview:{host:'127.0.0.1',open:false},logLevel:'error'});
let browser;
try{
  browser=await chromium.launch({channel:'chrome'});
  const p=await browser.newPage({viewport:{width:1632,height:964}});
  const errors=[];
  p.on('pageerror',error=>errors.push(error.message));
  p.on('console',m=>{if(m.type()==='error'||/GL_INVALID|Shader Error/.test(m.text()))errors.push(m.text().slice(0,1500));});
  p.on('dialog',d=>d.accept());
  await p.goto(server.resolvedUrls.local[0]);
  await p.waitForFunction(()=>window.particleStudio?.isReady(),null,{timeout:60000});
  await p.locator('[data-workspace-mode=modeling]').click();
  await p.waitForFunction(()=>particleStudio.getModelingStats()?.ready);
  const cdp=await p.context().newCDPSession(p);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval',{interval:1500});
  await cdp.send('Profiler.start');
  await p.evaluate(()=>{
    const proto=WebGL2RenderingContext.prototype;
    const times=window.pmsPerf={links:[],stages:[]};
    const opening=document.querySelector('.mw-load');
    const started=performance.now();
    new MutationObserver(()=>{
      if(!opening.hidden&&opening.matches('.mw-preparing'))times.stages.push({
        stage:opening.innerText.replace(/\s+/g,' '),ms:Math.round(performance.now()-started)
      });
    }).observe(opening,{childList:true,subtree:true});
    const lookup=new WeakMap(),originalLog=proto.getProgramInfoLog,originalSource=proto.shaderSource;
    proto.shaderSource=function(shader,source){
      const defs=['daylightSky','vRubble','vStem','uGrowthTime','landCavity','motion','uReflectiveSun',
        'uStyle','uPlaneMap','skyOcclusion','uHasMedium','uCalibrated','through','uSkyProbe','vAlbedo','nextMedium','uDaySun','clipVertex'];
      lookup.set(shader,{length:source.length,tags:defs.filter(x=>source.includes(x)),name:/#define SHADER_NAME (.*)/.exec(source)?.[1]});
      return originalSource.call(this,shader,source);
    };
    proto.getProgramInfoLog=function(program){
      const t=performance.now();
      const text=originalLog.call(this,program);
      const ms=performance.now()-t;
      if(ms>1)times.links.push({ms,shaders:this.getAttachedShaders(program).map(s=>lookup.get(s))});
      return text;
    };
    for(const k of ['shaderSource','compileShader','linkProgram','getProgramParameter','getShaderParameter','getActiveUniform','readPixels','bufferData','texImage2D','drawElementsInstanced','drawArrays','drawElements']){
      const saved=proto[k],bucket=times[k]={n:0,ms:0,max:0};
      proto[k]=function(...args){
        const t=performance.now();
        try{return saved.apply(this,args);}
        finally{
          const elapsed=performance.now()-t;bucket.n++;bucket.ms+=elapsed;bucket.max=Math.max(elapsed,bucket.max);
        }
      };
    }
  });
  const t0=Date.now();
  await p.locator('#projectInput').setInputFiles(path.resolve(filename));
  if(process.argv.includes('--status')){
    await p.getByText('准备材质和日光',{exact:true}).waitFor({state:'visible',timeout:40000});
    await p.screenshot({path:path.join(out,'preparing.png')});
  }
  await p.waitForFunction(count=>{
    const s=particleStudio.getModelingStats();
    return s?.ready&&s.objects===count&&s.preview&&!s.busy;
  },recipe.objects.length,{timeout:120000});
  const readyMs=Date.now()-t0;
  const state=await p.evaluate(()=>{
    const {preview,frameMs,skyField,mirror,objects,textures,geometries}=particleStudio.getModelingStats();
    return {preview,frameMs,skyField,mirror,objects,textures,geometries,gl:window.pmsPerf};
  });
  await p.screenshot({path:path.join(out,'first.png')});
  const screenMs=Date.now()-t0;
  const {profile}=await cdp.send('Profiler.stop');
  const hits=new Map(),parents=new Map();
  for(const {id,children=[]} of profile.nodes)for(const child of children)parents.set(child,id);
  for(let i=0;i<profile.samples.length;i++){
    const dt=profile.timeDeltas[i];
    let node=profile.samples[i],direct=true;
    while(node!=null){
      const record=hits.get(node)||{self:0,total:0};
      record.total+=dt;if(direct)record.self+=dt;
      hits.set(node,record);
      node=parents.get(node);direct=false;
    }
  }
  const count=profile.nodes.filter(n=>hits.has(n.id)).map(({id,callFrame:a})=>({
    fn:a.functionName.slice(0,72),file:a.url.split('/').pop().slice(0,88),line:a.lineNumber+1,
    self:Math.round(hits.get(id).self*.001),total:Math.round(hits.get(id).total*.001)
  }));
  const hottest=count.slice().sort((a,b)=>b.self-a.self).slice(0,32);
  const branches=count.slice().sort((a,b)=>b.total-a.total).slice(0,64);
  console.log(JSON.stringify({readyMs,screenMs,preview:state.preview,registrations:state.gl.linkProgram.n,frameMs:state.frameMs}));
  console.table(state.gl.links.sort((a,b)=>b.ms-a.ms).slice(0,15).map(a=>({ms:a.ms.toFixed(1),shader:a.shaders[1]?.name,length:a.shaders[1]?.length,tags:a.shaders[1]?.tags.join(',')})));
  console.table(hottest.slice(0,12));
  const play=p.locator('[data-studio-action="model-play"]');
  await play.click();
  const pacing=await p.evaluate(async()=>{
    const deltas=[],submits=[];let live;
    let start=performance.now(),last=start,prior=-1;
    for(let i=0;i<1000&&last-start<4800;i++){
      await new Promise(requestAnimationFrame);
      const now=performance.now();
      const frame=particleStudio.getModelingStats();
      if(frame.preview?.time!==prior){
        prior=frame.preview?.time;
        live={mirror:frame.mirror,preview:frame.preview,weather:frame.skyField?.weather};
        deltas.push(now-last);submits.push(frame.frameMs);last=now;
      }else if(now-last>1500)break;
    }
    const metric=list=>{
      list.sort((a,b)=>a-b);
      return {median:+list[Math.floor(list.length/2)]?.toFixed(1),p95:+list[Math.floor(list.length*.95)]?.toFixed(1)};
    };
    return {live,changes:deltas.length,fps:+(1000*deltas.length/(last-start)).toFixed(2),present:metric(deltas),cpu:metric(submits)};
  });
  await play.click();
  console.log(JSON.stringify(pacing));
  await writeFile(path.join(out,'metrics.json'),JSON.stringify({readyMs,screenMs,...state,pacing,hottest,branches,errors},null,2));
  if(process.argv.includes('--glb')){
    const inView=id=>p.locator('[data-studio-action="'+id+'"]').first();
    await inView('model-tab-export').click();
    const saving=p.waitForEvent('download',{timeout:150000});
    await inView('model-all').click();
    const model=path.join(out,'model.glb');
    await (await saving).saveAs(model);
    console.log('GLB bytes:',(await stat(model)).size);
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(await readFile(filename),source);
}finally{await browser?.close();await server.close();}
