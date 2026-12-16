// Batch mode calls the desktop app's typed operations. It never evaluates a
// script from a recipe, takes a destination from it, or touches the open editor.
import path from 'node:path';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { meshSelection } from '../src/core/scene-parts.js';
import { readLightTable,LIGHT_TABLE_BYTES } from '../src/core/light-study.js';
import { coverWarnings } from '../src/core/elevation.js';
import { graphicFromSvg } from '../src/core/graphic.js';
import { readSvg } from '../src/core/vector-import.js';
import { makeModelObject } from '../src/core/modeling-recipe.js';
import { readKit, kitText } from '../src/core/assembly-kit.js';
import { partId } from '../src/core/form-tools.js';
import { validateAutomationRequest } from '../src/core/studio-automation.js';

const pretty=value=>JSON.stringify(value,null,2)+'\n';
const findPath=(input,suffix,label)=>{
  if(!input||!path.isAbsolute(input)||input.includes('\0')||suffix&&path.extname(input).toLowerCase()!==suffix) {
    throw Error(label+'：请指定绝对路径'+(suffix?'（'+suffix+'）':'')+'。');
  }
  return path.normalize(input);
};
const assetArg=value=>{
  const i=value.indexOf('=');
  const asset={id:value.slice(0,i),path:findPath(value.slice(i+1),'.glb','GLB')};
  if(i<=0)throw Error('素材格式为：部件ID=GLB绝对路径');
  validateAutomationRequest('scene_import',asset);
  return asset;
};
function meshOptions(opts){
  return {selectedOnly:!!opts.selected,...(opts.objects&&{objects:opts.objects}),...(opts.origin&&{origin:opts.origin})};
}
export function readShotOptions(args) {
  const opts={assets:[],kits:[],svgs:[]};
  const seen=new Set();
  for(let i=0;i<args.length;i++){
    const flag=args[i];
    if(!flag.startsWith('--studio-'))continue;
    const name=flag.slice(9);
    if(seen.has(name)&&!['asset','kit','svg','graphic'].includes(name))throw Error('重复的镜头参数：'+flag);
    seen.add(name);
    if(['video','glb','selected','moments'].includes(name))opts[name]=true;
    else if(['shot','out','subject','project','asset','kit','svg','graphic','looks','frame','frames','objects','origin'].includes(name)){
      let value=args[++i];
      if(!value||value.startsWith('--'))throw Error('缺少参数：'+flag);
      // The Node CLI sends the ID and the absolute file as separate argv
      // entries. Keep the earlier single ID=FILE form for native callers.
      if(['asset','svg','graphic'].includes(name)&&!value.includes('=')){
        const source=args[++i];
        if(!partId(value)||!source||source.startsWith('--'))throw Error('需要部件 ID 和素材文件：'+flag);
        value+='='+source;
      }
      if(name==='frame'||name==='frames'){
        if(!/^\d+(?:,\d+)*$/.test(value)||name==='frame'&&value.includes(','))throw Error('请指定从 1 开始的帧号。');
        const frames=value.split(',').map(Number);
        validateAutomationRequest('scene_preview',{frames});
        if(new Set(frames).size!==frames.length)throw Error('检查帧号请勿重复。');
        opts[name]=name==='frame'?frames[0]:frames;
      }
      else if(name==='objects')opts.objects=value.split(',').map(s=>s.trim());
      else if(name==='asset')opts.assets.push(assetArg(value));
      else if(name==='kit')opts.kits.push(findPath(value,'.pmskit','组件包'));
      else if(name==='svg'||name==='graphic'){
        const j=value.indexOf('='),id=value.slice(0,j);
        if(j<=0||!partId(id))throw Error('请使用 --svg 部件ID=绝对路径.svg');
        opts.svgs.push({id,graphic:name==='graphic',path:findPath(value.slice(j+1),'.svg','轮廓')});
      }else opts[name]=value;
    }else throw Error('未知镜头参数：'+flag);
  }
  if(opts.shot&&path.extname(opts.shot).toLowerCase()==='.pms'){
    if(opts.project||opts.kits.length||opts.svgs.length||opts.assets.length)
      throw Error('直接渲染已有工程时请移除底稿与新增素材参数。需要更改内容时请使用 JSON 差量。');
    opts.project=opts.shot;
    delete opts.shot;
  }else opts.shot=findPath(opts.shot,'.json','镜头配方');
  opts.out=findPath(opts.out,'','新输出文件夹');
  if(opts.project)opts.project=findPath(opts.project,'.pms','建模底稿');
  if(opts.looks)opts.looks=findPath(opts.looks,'.json','光照比较');
  if(opts.subject)validateAutomationRequest('scene_preview',{subject:opts.subject});
  if(opts.moments&&opts.frames)throw Error('请在 --moments 与 --frames 中选择一种检查方式。');
  if((opts.selected||opts.objects||opts.origin)&&!opts.glb)throw Error('--selected、--objects 和 --origin 仅用于 --glb。');
  if(opts.glb)validateAutomationRequest('scene_export',{path:'model.glb',...meshOptions(opts)});
  if(opts.assets.length>16||new Set(opts.assets.map(a=>a.id)).size!==opts.assets.length)throw Error('每个 GLB 应对应不同的编号，最多 16 项。');
  if(opts.kits.length>32||opts.svgs.length>32||new Set(opts.svgs.map(s=>s.id)).size!==opts.svgs.length)throw Error('组件包和 SVG 请各提供最多 32 项，SVG 目标 ID 不重复。');
  return opts;
}
export function proofFrames(total,count=6) {
  const n=Math.min(total,count);
  return Array.from({length:n},(_,i)=>Math.round(i*(total-1)/Math.max(1,n-1))+1);
}
export function detailFrames(total,fps,frame=1) {
  const n=Math.min(6,total);
  const step=Math.max(1,Math.min(Math.floor((total-1)/Math.max(1,n-1)),Math.round(fps*.18)));
  const first=Math.max(1,Math.min(frame,total-step*(n-1)));
  return Array.from({length:n},(_,i)=>first+i*step);
}
async function waitReady(call) {
  const start=Date.now();
  while(Date.now()-start<120000){
    if((await call('status')).ready)return;
    await delay(100);
  }
  throw Error('软件启动超时。');
}
export async function finishSceneJob(call,params) {
  let job=await call('scene_export',params);
  let activity=Date.now(),completed=-1;
  while(job.status==='running') {
    if(job.progress?.completed>completed){activity=Date.now();completed=job.progress.completed;}
    if(Date.now()-activity>5*60000) {
      await call('scene_cancel',{id:job.id});
      throw Error('连续五分钟未收到渲染进度，已取消。');
    }
    await delay(job.kind==='glb'?60:225);
    job=await call('scene_job',{id:job.id});
  }
  if(job.status!=='complete')throw Error(job.error||'镜头输出未完成：'+job.status);
  return job;
}

async function readText(file,max=262144) {
  const info=await stat(file);
  if(!info.isFile()||info.size>max)throw Error('文件需为 '+max/1024+' KiB 内的文本：'+path.basename(file));
  return (await readFile(file,'utf8')).replace(/^\uFEFF/,'');
}

export async function loadShotLights(file){
  return readLightTable(await readText(file,LIGHT_TABLE_BYTES));
}

// Imported dependencies are explicitly supplied by the caller, never read
// from an untrusted plan. Merge into a self-contained, reusable data recipe.
export async function loadShotInputs({shot,kits=[],svgs=[],project,frame}){
  if(!shot&&project)return frame==null?{}:{frame};
  const plan=JSON.parse(await readText(shot,524288));
  if(frame!=null)plan.frame=frame;
  for(const file of kits){
    const parts=readKit(await readText(file),makeModelObject);
    (plan.components??=[]).push(...parts);
  }
  for(const svg of svgs){
    const part=plan.objects?.find(o=>o.id===svg.id);
    const key=svg.graphic?'graphic':'profile';
    if(!part||part[key])throw Error('请在 objects 中指定 SVG 接收部件，并移除其 '+key+'：'+svg.id);
    part[key]=svg.graphic?graphicFromSvg(await readText(svg.path)):readSvg(await readText(svg.path));
  }
  validateAutomationRequest('scene_apply',plan);
  if(plan.dryRun||plan.revision!=null)throw Error('离线配方请移除 dryRun 和 revision，软件会自动预检。');
  if(project&&(plan.template||plan.blank))throw Error('已指定 .pms 底稿，请移除 template 和 blank，仅提供需要修改的字段。');
  if(!project&&!plan.template&&!plan.blank)throw Error('新建请用 blank:true 或 template；增量修改时请指定建模 .pms 底稿。');
  if(Buffer.byteLength(JSON.stringify(plan))>524288)throw Error('合并后的配方超过 512 KiB。');
  return plan;
}

export async function runShot(opts,dispatch) {
  const {shot,out,project,assets=[],subject}=opts;
  const started=Date.now(),stagesMs={};
  let last=started;
  const mark=key=>{const next=Date.now();stagesMs[key]=next-last;last=next;};
  const call=async(method,params={})=>{
    validateAutomationRequest(method,params);
    return dispatch(method,params);
  };
  const file=name=>path.join(out,name);
  const write=(name,value)=>writeFile(file(name),pretty(value),{encoding:'utf8',flag:'wx'});
  await mkdir(path.dirname(out),{recursive:true});
  try{await mkdir(out);}catch(e){
    if(e.code==='EEXIST')throw Error('输出目录已存在。请指定新目录，不覆盖上一次结果。');
    throw e;
  }
  try {
    const plan=await loadShotInputs(opts);
    const looks=opts.looks?await loadShotLights(opts.looks):null;
    await waitReady(call);
    if(project) {
      const base=await call('open_project',{path:project,confirm:true});
      if(base.project.scope!=='modeling')throw Error('请指定独立建模工程，不使用合成或粒子工程作为底稿。');
    }
    // File dependencies are explicit command-line arguments, not paths embedded
    // in a downloaded recipe. An import always happens in this isolated window.
    const changes={...plan};
    if(assets.length) {
      if(plan.blank)await call('scene_apply',{blank:true});
      else if(plan.template)await call('scene_apply',{template:plan.template});
      delete changes.template;delete changes.blank;
      for(const item of assets)await call('scene_import',item);
      if(!Object.keys(changes).length)changes.frame=1;
    }
    const base=await call('scene_read');
    if(!opts.shot&&changes.frame==null){
      // Rendering the stored frame is a real request; it needs no invented
      // source file. Save a minimal, replayable delta next to the result.
      changes.frame=plan.frame=base.samples[0].frame;
    }
    mark('load');
    const draft={...changes,revision:base.revision};
    const check=await call('scene_apply',{...draft,dryRun:true});
    if(opts.frames?.some(n=>n>check.frames))throw Error('检查帧应在 1 到 '+check.frames+' 之间。');
    mark('validate');
    const live=await call('scene_apply',draft);
    mark('apply');
    const {revision,recipe,frames}=live;
    if(opts.glb)meshSelection(recipe,opts.selected?recipe.selected:opts.objects,opts.origin);
    const warnings=new Set(check.warnings);
    const artifacts={plan:'plan.json'};
    const save=(key,name)=>{artifacts[key]=name;return file(name);};
    await write('plan.json',plan);
    if(recipe.components?.length)await writeFile(save('kit','components.pmskit'),kitText(recipe.components),{encoding:'utf8',flag:'wx'});
    await call('save_project',{path:save('project','scene.pms')});
    mark('save');
    const sample=live.samples[0].frame;
    const tall=recipe.height>recipe.width;
    const sheet=await call('scene_preview',{revision,outputPath:save('proof','proof.png'),
      ...(opts.moments?{moments:true}:{frames:opts.frames||proofFrames(frames)}),audit:true,width:tall?1620:1920});
    mark('proof');
    sheet.warnings.forEach(w=>warnings.add(w));
    if(looks){
      const study=await call('scene_preview',{revision,frames:[sample],looks,width:tall?1920:looks.length===4?3840:2880,
        outputPath:save('looks','looks.png')});
      study.warnings.forEach(w=>warnings.add(w));
      artifacts.comparison='looks.json';
      await write('looks.json',looks.map((set,i)=>({index:i+1,set,tone:study.bounds[i].tone})));
    }
    if(sheet.bounds?.some(b=>b.physics)){
      artifacts.dynamics='dynamics.json';
      await write(artifacts.dynamics,sheet.bounds.map(({frame,physics})=>({frame,...physics})));
    }
    await call('scene_preview',{revision,frames:[sample],width:recipe.width,height:recipe.height,outputPath:save('still','frame.png')});
    mark('still');
    const actor=subject||recipe.objects.find(o=>o.visible&&(o.type==='walker'||o.type==='asset'&&o.motion))?.id;
    if(actor)await call('scene_preview',{revision,subject:actor,frames:detailFrames(frames,recipe.fps,sample),
      width:1440,outputPath:save('detail','detail.png')});
    const geometry=opts.glb?await finishSceneJob(call,{path:save('model','model.glb'),...meshOptions(opts),revision}):null;
    if(opts.glb||actor)mark('modelAndDetail');
    const video=opts.video?await finishSceneJob(call,{path:save('video','shot.mp4'),revision}):null;
    if(video)mark('video');
    const current=recipe.daylight||recipe.objects.some(o=>o.terrain)?await call('scene_read'):null;
    const terrain=current?.lastRenderTerrain;
    const transport=current?.lastRenderDaylight;
    if(terrain)for(const warning of coverWarnings(terrain))warnings.add(warning);
    const result={ok:true,artifacts,template:recipe.preset,frames,fps:recipe.fps,duration:recipe.duration,
      size:[recipe.width,recipe.height],objects:live.actors,visibility:sheet.bounds?.filter(b=>b.visibility).map(({frame,visibility})=>({frame,...visibility})),tone:sheet.bounds?.map(({frame,tone})=>({frame,...tone})),build:live.build,...(terrain?.length&&{terrain}),components:recipe.components?.map(d=>d.id),stillFrame:sample,proofFrames:sheet.frames,...(sheet.moments&&{moments:sheet.moments}),subject:actor,
      ...(live.daylight&&{daylight:{...live.daylight,transport}}),...(geometry?.timing&&{mesh:geometry.timing}),
      warnings:[...warnings],timing:video?.timing,stagesMs,elapsedMs:Date.now()-started};
    await write('result.json',result);
    return result;
  }catch(e) {
    await write('result.json',{ok:false,error:String(e.message||e).slice(0,1000)}).catch(()=>{});
    throw e;
  }
}
