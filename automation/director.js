#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { surveyFrame } from '../src/core/frame-survey.js';
import { surveyLand,predictCover,coverWarnings } from '../src/core/elevation.js';
import { checkPlacements } from '../src/core/placement.js';
import { fileURLToPath } from 'node:url';
import { meshSelection } from '../src/core/scene-parts.js';
import { lightWarnings } from '../src/core/light-study.js';
import { checkDayFit } from '../src/core/day-fit.js';
import { sceneCatalog, applyShotPlan, sceneSummary, splitShotSource } from '../src/core/shot-director.js';
import { objectLinks, sceneLinks } from '../src/core/scene-links.js';
import { AUTOMATION_METHODS, validateAutomationRequest } from '../src/core/studio-automation.js';
import { makeModelObject, normalizeModelingRecipe } from '../src/core/modeling-recipe.js';
import { readKit, kitText } from '../src/core/assembly-kit.js';
import { readShotOptions, loadShotInputs, loadShotLights } from './shot-runner.js';

const usage=`Particle Model Studio · 镜头批处理
  node automation/director.js @examples/shots/blue-tracking.json --out "新的输出目录" --video
  node automation/director.js --render "工程/scene.pms" --frame 118 --frames 114,116,118,120,122 --out "入水检查"
  node automation/director.js @changes.json --project "上次/scene.pms" --out "新版本"
  node automation/director.js @plan.json --asset actor=角色.glb --out "成片" --subject actor --video

默认只输出镜头工程、静帧和多帧检查图。有行人时自动附上局部动作检查。
  --render FILE    从已有独立建模工程的保存帧直接输出，不需要新配方
  --frame N        指定当前静帧和 GLB 的取样帧，可覆盖配方（不裁短视频）
  --moments        按粒子触点、停驻、倒放、入水等实际动作选择检查帧
  --frames A,B,C   自选 1～9 个检查帧，含构图、可见性、色调和物理抽样
  --support [词]   查看能力核对表，例如 --support GI、--support 布料、--support WA03；* 列全部
  --catalog        离线列出原生建模、参数绑定、物理与运镜能力
  --schema         输出 scene_apply 的 JSON Schema
  --probe FILE F TARGET U,V ...  画幅内定位；F 为 1 起始帧，TARGET 为 ground / 地形 ID / z:0 等平面，UV 左上角 0,0
  --survey FILE ID X,Z ...  查询地形表面的高度、法线、坡度和可覆盖比例（世界坐标）
  --links FILE [ID]  列出工程内的引用；指定 ID 后仅检查上游、下游与同源实例
  --inspect FILE   读取 .pmskit 参数或 .pms 结构（不输出二进制）
  --split FILE --out NEW  将原生 .pms 拆为镜头 JSON、可复用组件包及清单
  --check          只校验配方、几何预算和引用，不启动渲染器
  --kit FILE       让多个工程复用同一 .pmskit 参数组件，可重复使用
  --graphic ID=FILE  读取带纯色填充的 SVG 作为贴花或投影图案
  --svg ID=FILE    读取纯几何 SVG，赋给 objects 中的轮廓部件（默认宽 2 米）
  --project FILE   指定建模底稿，JSON 仅提供改动，不包含 template
  --asset ID=FILE  在独立进程导入自带 GLB，可重复使用
  --looks FILE     同机位对比 2～9 组布光。输入参数数组或 looks.json，结果可在同帧试光重新打开
  --subject ID     额外检查一个部件
  --video          生成 MP4（角色配乐按工程静音设置输出）
  --glb            烘焙当前帧全部可见部件；加 --selected 仅输出所选部件
  --objects A,B    GLB 仅烘焙这些可见 ID，保留相对位置。与 --selected 二选一
  --origin base    GLB 原点：base 底部中心、center 几何中心、world 保留世界坐标。多件默认 base
  --app FILE       使用指定的 Particle Model Studio.exe。不修改前台已打开的工程。`;
const root=fileURLToPath(new URL('../',import.meta.url));
const [name,...raw]=process.argv.slice(2);
async function loadProject(file) {
  const input=JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));
  if(!input.modeling?.standalone)throw Error('请指定独立建模工程。');
  return normalizeModelingRecipe(input.modeling);
}
async function main() {
  const print=value=>console.log(JSON.stringify(value,null,2));
  if(name==='--support'){
    const {supportReport}=await import('../src/core/studio-capabilities.js');
    return print(supportReport(raw.join(' ')));
  }
  if(name==='--catalog')return print(sceneCatalog());
  if(name==='--schema')return print(AUTOMATION_METHODS.scene_apply.schema);
  if(name==='--split'){
    if(raw.length!==3||raw[1]!=='--out'||!raw[2])throw Error('请用 --split 建模.pms --out 新文件夹');
    const model=await loadProject(raw[0]);
    const {plan,components}=splitShotSource(model);
    const full={...plan,...(components.length?{components}:{})};
    validateAutomationRequest('scene_apply',full);
    const roundtrip=applyShotPlan(null,full);
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    if(!same(model.objects,roundtrip.objects)||!same(model.components,roundtrip.components)||
        !same(model.camera,roundtrip.camera)||!same(model.fixtures,roundtrip.fixtures))throw Error('工程重建校验有差异，已保留原件。');
    const pretty=data=>JSON.stringify(data,null,2).replace(/\[\n[\d\s.,e+-]+\]/gi,m=>m.replace(/\s+/g,' ').replace('[ ','[').replace(' ]',']'))+'\n';
    const directory=path.resolve(raw[2]);
    const content=pretty(plan),kit=kitText(components);
    if(Buffer.byteLength(kit)>262144||Buffer.byteLength(content)>524288||Buffer.byteLength(JSON.stringify(full))>524288)
      throw Error('配方或组件包超出导入限额，请拆分工程。');
    await mkdir(path.dirname(directory),{recursive:true});await mkdir(directory);
    const write=(name,data)=>writeFile(path.join(directory,name),data,{encoding:'utf8',flag:'wx'});
    const manifest={format:'pms-source/1',shot:'scene.json',kit:components.length?'parts.pmskit':null,
      definitions:components.map(d=>({id:d.id,name:d.name,parameters:d.controls.map(c=>c.key)})),build:sceneSummary(model).build};
    await write('scene.json',content);
    if(components.length)await write('parts.pmskit',kit);
    await write('source.json',pretty(manifest));
    return print({ok:true,directory,...manifest});
  }
  if(name==='--probe'){
    const [file,frame,target,...pairs]=raw;
    if(!file||!frame||!target||!pairs.length)throw Error('请用 --probe 工程.pms 帧号 ground|地形ID|z:0 U,V [U,V ...]');
    const plane=/^([xyz]):([^:]+)$/i.exec(target);
    const points=pairs.map(p=>p.split(',').map(s=>s.trim()?Number(s):NaN));
    const option=plane?{axis:plane[1].toLowerCase(),level:Number(plane[2])}:target==='ground'?{}:{id:target.replace(/^id:/,'')};
    return print(surveyFrame(await loadProject(file),{frame:Number(frame),...option,points}));
  }
  if(name==='--survey'){
    const [file,id,...pairs]=raw;
    if(!file||!id||!pairs.length)throw Error('请用 --survey 工程.pms 地形ID X,Z [X,Z ...]');
    const points=pairs.map(p=>p.split(',').map(s=>s.trim()?Number(s):NaN));
    return print(surveyLand(await loadProject(file),{id,points}));
  }
  if(name==='--links'){
    if(!raw[0]||raw.length>2)throw Error('请用 --links 建模.pms [ID]');
    const model=await loadProject(raw[0]);
    const report=raw[1]?objectLinks(model,raw[1]):{links:sceneLinks(model)};
    const focus=raw[1]?new Set([raw[1],...report.related,...report.siblings]):null;
    return print({objects:model.objects.filter(o=>!focus||focus.has(o.id)).map(({id,name,type,visible})=>({id,name,type,visible})),...report});
  }
  if(name==='--inspect'){
    if(!raw[0])throw Error('请指定组件包或建模工程。');
    if(path.extname(raw[0]).toLowerCase()==='.pmskit'){
      return print(readKit(await readFile(raw[0],'utf8'),makeModelObject).map(d=>({id:d.id,name:d.name,parts:d.parts.map(p=>p.id),controls:d.controls})));
    }
    const {assets,lightCache,...recipe}=await loadProject(raw[0]);
    return print({recipe,...(lightCache&&{lightCache:{target:lightCache.target,samples:lightCache.samples,frame:lightCache.frame}}),assets:assets?.map(({id,name})=>({id,name})),...sceneSummary(recipe)});
  }
  const source=name==='--render'?raw.shift():name.replace(/^@/,'');
  if(!source||name==='--render'&&path.extname(source).toLowerCase()!=='.pms')throw Error('请指定独立建模 .pms 文件。');
  const args=['--studio-shot',path.resolve(source)];
  let app,check=false;
  for(let i=0;i<raw.length;i++) {
    const flag=raw[i];
    if(flag==='--check'){check=true;continue;}
    if(['--video','--glb','--selected','--moments'].includes(flag)) {
      args.push('--studio-'+flag.slice(2));
      continue;
    }
    if(!['--app','--out','--project','--asset','--subject','--kit','--svg','--graphic','--looks','--frame','--frames','--origin','--objects'].includes(flag))throw Error('未知参数：'+flag);
    const value=raw[++i];
    if(!value||value.startsWith('--'))throw Error('缺少参数：'+flag);
    if(flag==='--app') {app=path.resolve(value);continue;}
    args.push('--studio-'+flag.slice(2));
    if(flag==='--asset'||flag==='--svg'||flag==='--graphic') {
      const at=value.indexOf('=');
      if(at<1)throw Error('请使用 ID=文件路径');
      // Keep the drive-qualified path in its own argument. A Windows
      // packaged build may exit before startup if ID=C:\\... precedes a flag.
      if(!value.slice(at+1))throw Error('请为 '+flag+' 指定文件路径。');
      args.push(value.slice(0,at),path.resolve(value.slice(at+1)));
    }else args.push(['--subject','--frame','--frames','--origin','--objects'].includes(flag)?value:path.resolve(value));
  }
  if(check&&!args.includes('--studio-out'))args.push('--studio-out',root);
  const options=readShotOptions(args);
  if(check){
    if(options.assets.length)throw Error('请在桌面应用中导入并校验 GLB；--check 仅检查已内嵌的引用。');
    const plan=await loadShotInputs(options);
    const current=options.project?await loadProject(options.project):null;
    const {compose,place,dayFit,...direct}=plan;
    const model=applyShotPlan(current,direct);
    if(place)checkPlacements(model,place);
    if(dayFit)checkDayFit(model,dayFit,plan.set);
    const summary=sceneSummary(model,options.frames||[1]);
    if(options.looks){
      const sets=await loadShotLights(options.looks);
      summary.lightVariants=sets.length;
      summary.warnings.push(...lightWarnings(model,sets));
    }
    if(options.glb){
      const {include,anchor}=meshSelection(model,options.selected?model.selected:options.objects,options.origin);
      summary.mesh={objects:include.map(o=>o.id),origin:anchor};
    }
    const terrain=predictCover(model.objects);
    if(terrain.length){summary.terrain=terrain;summary.warnings.push(...coverWarnings(terrain));}
    if(options.frames?.some(n=>n>summary.frames))throw Error('检查帧应在 1 到 '+summary.frames+' 之间。');
    if(compose&&!model.objects.some(o=>o.id===(compose.subject||model.selected)&&o.visible))throw Error('自动取景主体不存在或已隐藏。');
    return print({ok:true,mode:'data-only',deferred:[...(place?['place']:[]),...(compose?['compose']:[]),...(dayFit?['dayFit']:[]),'render'],
      components:model.components?.map(d=>d.id),...summary});
  }
  if(existsSync(options.out))throw Error('输出目录已存在。请指定一个新目录。');
  const { version }=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));
  const portable=path.resolve(root,'..','Particle-Model-Studio-'+version+'-Windows-x64-Lite.exe');
  if(!app&&!existsSync(path.join(root,'electron/main.js'))&&existsSync(portable))app=portable;
  if(!app&&!existsSync(path.join(root,'dist/index.html')))throw Error('请指定 --app 或先在源码目录运行 npm run build。');
  const executable=app||path.join(root,'node_modules/electron/dist/electron.exe');
  if(!existsSync(executable))throw Error('未找到程序，请使用 --app 指向 Particle Model Studio.exe。');
  const env={...process.env,PARTICLE_STUDIO_BACKGROUND:'1',PARTICLE_STUDIO_AUTOMATION:'0'};
  delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(executable,[...(app?[]:[root]),...args],{env,windowsHide:true,stdio:['ignore','ignore','pipe']});
  let detail='';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data',data=>{detail=(detail+data).slice(-1200);});
  const [code]=await once(child,'close');
  let result;
  try{result=JSON.parse(await readFile(path.join(options.out,'result.json'),'utf8'));}
  catch{throw Error(detail||'程序退出（'+code+'），未生成结果文件。请检查程序版本与输入位置。');}
  if(!result.ok||code!==0)throw Error(result.error||detail||'渲染进程异常退出。');
  console.log(JSON.stringify({out:options.out,...result},null,2));
}
if(!name||name==='--help'||name==='help')console.log(usage);
else main().catch(e=>{console.error(JSON.stringify({ok:false,error:e.message}));process.exitCode=1;});
