import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,writeFile,rm,stat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {meshBounds} from './blend-scene.js';
import {normalizeModelingRecipe} from '../src/core/modeling-recipe.js';
import {normalizeLightCache,lightSignature} from '../src/core/light-cache.js';

const run=promisify(execFile);
export function bakeRequest(doc,target,samples=128){
  const subject=doc.objects.find(o=>o.id===target);
  if(subject?.type!=='asset'||!subject.visible||!/^mesh-[1-9]\d?$/.test(target)||
      !doc.assets?.some(a=>a.id===subject.asset))
    throw Error('请选择由 .blend 直接导入的可见实体网格作为感应源。');
  if(doc.camera?.keys?.length!==1||doc.camera.follow||doc.pipeline!=='physical'||
      doc.environment||doc.objects.some(o=>o.motion||o.sim||o.type==='asset'&&o.clip>=0))
    throw Error('原镜头光照需要静态物体、单一透视机位和光影增强模式。');
  if(!Number.isInteger(samples)||samples<1||samples>4096)throw Error('采样数应为 1–4096。');
  let signature;
  for(const o of doc.objects){
    if(o.type==='water'&&/^mirror-\d+$/.test(o.id))continue;
    if(!o.visible||o.type!=='asset'||!/^mesh-\d+$/.test(o.id)||o.repeat||o.along||o.anchor==='center')
      throw Error('光照烘焙需要原场景中的静态部件。请先导入完整场景再烘焙。');
    const data=doc.assets.find(a=>a.id===o.asset).dataUrl;
    const bytes=Buffer.from(data.slice(data.indexOf(',')+1),'base64');
    const {height,position}=meshBounds(bytes);
    if(o.rotation.some(Math.abs)||o.position.some((v,i)=>Math.abs(v-position[i])>.0001)||
        o.scale.some(v=>Math.abs(o.shape*v-height)>.0001))
      throw Error('部件位置或大小已改变，请在原 .blend 中修改并重新导入后烘焙。');
    if(o===subject)signature=createHash('sha256').update(bytes).digest('hex');
  }
  const {position,target:aim,fov}=doc.camera.keys[0];
  const view={position,target:aim,fov,roll:doc.filmRoll,shiftX:doc.filmShiftX,shiftY:doc.filmShiftY};
  return {width:doc.width,height:doc.height,samples,view,signature,group:Number(target.slice(5))-1,
    match:doc.assets.find(a=>a.id===subject.asset).name.replace(/\.glb$/i,'')};
}
export async function readLightCache(folder,doc,id){
  const {width,height,transfer,samples,frame}=JSON.parse(await readFile(path.join(folder,'light.json'),'utf8'));
  if(width!==doc.width||height!==doc.height)throw Error('烘焙尺寸与镜头不符。');
  async function layer(file){
    const f=path.join(folder,file);
    const s=await stat(f);
    if(!s.isFile()||s.size>width*height*8.02+65536)throw Error('光照数据格式无效。');
    return (await readFile(f)).toString('base64');
  }
  return normalizeLightCache({format:'radiance-z1',target:id,signature:lightSignature(doc),
    samples,frame,width,height,transfer,surface:await layer('surface.bin'),behind:await layer('behind.bin')});
}

export async function bakeBlendLight(file,executable,doc,id,samples=128,signal){
  if(path.extname(file).toLowerCase()!=='.blend'||!(await stat(file)).isFile())
    throw Error('请指定用于导入当前场景的原 .blend。');
  if(!executable)throw Error('请指定本机 Blender 可执行文件。');
  const request=bakeRequest(doc,id,samples);
  const dir=await mkdtemp(path.join(os.tmpdir(),'studio-radiance-'));
  try{
    for(const name of ['blend-static.py','blend-light.py'])
      await writeFile(path.join(dir,name),await readFile(new URL('../electron/'+name,import.meta.url)),{flag:'wx'});
    await writeFile(path.join(dir,'view.json'),JSON.stringify(request),{flag:'wx'});
    try{
      await run(executable,['--factory-startup','--background','--disable-autoexec',path.resolve(file),
        '--python-exit-code','4','--python',path.join(dir,'blend-light.py'),'--',dir],
        {cwd:dir,windowsHide:true,timeout:90*60*1000,maxBuffer:16*1024**2,signal});
    }catch(e){
      if(signal?.aborted)throw Error('已取消烘焙。');
      const detail=e.stdout?.match(/(?:ValueError|RuntimeError): ([^\r\n]+)/)?.[1];
      throw Error('双层光照烘焙失败，请确认 .blend 对应本工程，并检查 Blender 版本、显存和磁盘空间。'+(detail?' '+detail:''));
    }
    return await readLightCache(dir,doc,id);
  }finally{await rm(dir,{recursive:true,force:true});}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [source,project,output,target,exe,rate]=process.argv.slice(2);
  if(!source||!project||!output?.toLowerCase().endsWith('.pms')||!target)
    throw Error('node automation/blend-light.js FILE.blend INPUT.pms NEW.pms mesh-1 [BLENDER_EXE] [SAMPLES]');
  const file=JSON.parse(await readFile(project,'utf8'));
  const doc=normalizeModelingRecipe(file.modeling);
  doc.lightCache=await bakeBlendLight(source,exe||process.env.BLENDER_PATH||'blender',doc,target,Number(rate||128));
  doc.rayLight=1;
  await writeFile(output,JSON.stringify({...file,savedAt:new Date().toISOString(),
    modeling:{...doc,standalone:true,openOnLoad:true}}),{flag:'wx'});
  console.log('Cycles',doc.lightCache.samples,'samples x 2',doc.width+'x'+doc.height,target,output);
}
