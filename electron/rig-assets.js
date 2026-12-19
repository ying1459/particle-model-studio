// Large rigged GLBs are streamed inside the same .pms. The renderer holds
// only opaque, per-process handles; a project cannot specify a local path.
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import {motionChunks} from '../src/core/motion-package.js';
import {MMD_LIMITS} from '../src/core/mmd-format.js';
import {readFile,writeFile,stat,mkdtemp,rm,open,statfs} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {motionParts} from '../automation/motion-source.js';

const run=promisify(execFile);
const limit=384*1024**2;
async function requireSpace(bytes){
  // Guard temporary *source* snapshots separately from memory-only previews.
  const info=await statfs(tmpdir()).catch(()=>null);
  if(info?.bsize&&info.bavail*info.bsize<bytes+128*1048576)
    throw Error('临时目录空间不足以保留原始素材（'+Math.ceil(bytes/1048576)+' MiB）。请先释放空间。');
}
export function rigAssets(register,dirs){
  const active=new Map();
  function remember(file,url=register(file),motion=false){
    const handle=(motion?'pms-motion:':'pms-rig:')+randomUUID();
    active.set(handle,{file,url,motion});
    return handle;
  }
  async function resolve(handle){
    const data=active.get(handle);
    if(!data)throw Error('角色素材未在当前会话打开。请重新打开原始 .pms。');
    const info=await stat(data.file);
    if(!info.isFile()||info.size>(data.motion?MMD_LIMITS.package:limit)||info.size<28)
      throw Error('角色素材超出限制或读取不完整。');
    return {...data,bytes:info.size};
  }
  async function importFile(file,blender){
    if(typeof file!=='string'||!path.isAbsolute(file)||!['.glb','.blend'].includes(path.extname(file).toLowerCase()))
      throw Error('请选择本地绑定角色。');
    const name=path.basename(file);
    if(/\.glb$/i.test(file)){
      const info=await stat(file);
      if(!info.isFile()||info.size>limit)throw Error('角色文件请控制在 384 MiB 以内。');
      // Freeze the selected bytes. A later Save As must not follow changes
      // to the original path, even if it is replaced while editing.
      const dir=await mkdtemp(path.join(tmpdir(),'studio-rig-'));
      dirs.add(dir);
      const dest=path.join(dir,'actor.glb');
      const {copyFile}=await import('node:fs/promises');
      await copyFile(file,dest);
      return {rigged:true,descriptor:{id:'rig-'+randomUUID(),name,dataUrl:remember(dest)}};
    }
    if(!blender)throw Error('未找到本机 Blender，请先设置 BLENDER_PATH。');
    const dir=await mkdtemp(path.join(tmpdir(),'studio-rig-'));
    let keep=false;
    try{
      const py=path.join(dir,'rig.py'),dest=path.join(dir,'actor.glb');
      await writeFile(py,await readFile(new URL('./blend-rig.py',import.meta.url)),{flag:'wx'});
      try{
        await run(blender,['--factory-startup','--background','--disable-autoexec',file,
          '--python-exit-code','4','--python',py,'--',dest],{cwd:dir,windowsHide:true,timeout:900000,maxBuffer:8388608});
      }catch(e){
        throw Error(/PMS_RIG_ERROR:\s*([^\r\n]+)/.exec(e.stdout||'')?.[1]||'绑定读取失败，请检查 Blender 版本和可用内存。');
      }
      const info=JSON.parse(await readFile(dest+'.json','utf8'));
      if(!info.rigged)return {rigged:false};
      if((await stat(dest)).size>limit)throw Error('绑定角色超过 384 MiB。请在 Blender 中仅显示要导入的角色。');
      keep=true;dirs.add(dir);
      return {rigged:true,info,descriptor:{id:'rig-'+randomUUID(),name,dataUrl:remember(dest)}};
    }finally{if(!keep)await rm(dir,{recursive:true,force:true});}
  }
  const imports=new Set(),pending=new Map();
  async function pmxSource(pack){
    const {chunks,size}=motionChunks(pack);
    await requireSpace(size);
    const dir=await mkdtemp(path.join(tmpdir(),'studio-motion-'));
    dirs.add(dir);
    const dest=path.join(dir,'actor.pmsm');
    const fd=await open(dest,'wx');
    try{
      try{for await(const part of motionParts(chunks))await fd.writeFile(part);}
      finally{await fd.close();}
    }catch(e){await rm(dest,{force:true}).catch(()=>{});throw e;}
    const handle=remember(dest,undefined,true);
    imports.add(handle);
    return handle;
  }
  // No path arguments. Existing image ranges can be copied natively without
  // a second decoded bitmap or a giant renderer-to-main IPC message.
  async function storeMotion({id,total,chunk,abort,source,offset,length,finish,keep}={}){
    if(finish){
      // Only a newly imported, not-yet-committed snapshot can be discarded.
      if(!imports.delete(finish))throw Error('角色导入会话无效。');
      if(!keep){
        const data=active.get(finish);
        active.delete(finish);
        await rm(data.file,{force:true});
      }
      return;
    }
    let item=pending.get(id);
    if(!id){
      if(chunk||source||abort||!Number.isSafeInteger(total)||total<28||total>MMD_LIMITS.package||pending.size>=2)
        throw Error('角色素材大小不正确或正在保存。');
      await requireSpace(total);
      const dir=await mkdtemp(path.join(tmpdir(),'studio-motion-'));
      dirs.add(dir);id=randomUUID();
      pending.set(id,{dest:path.join(dir,'actor.pmsm'),total,used:0});
      return id;
    }
    if(!item||item.writing)throw Error('角色暂存会话无效。');
    if(abort){pending.delete(id);await rm(item.dest,{force:true});return;}
    item.writing=true;
    try{
      if(source){
        const previous=await resolve(source);
        if(!previous.motion||!item.used||chunk||!Number.isSafeInteger(offset)||offset<8||!Number.isSafeInteger(length)||
           length<12||length>MMD_LIMITS.image||offset+length>previous.bytes||length+item.used>item.total)
          throw Error('贴图范围无效。');
        const stream=createReadStream(previous.file,{start:offset,end:offset+length-1,highWaterMark:1048576});
        await writeFile(item.dest,stream,{flag:'a'});
        if(stream.bytesRead!==length)throw Error('贴图素材未完整写入。');
        item.used+=length;
      }else{
        if(!(chunk instanceof Uint8Array)||!chunk.length||chunk.length>8*1048576||item.used+chunk.length>item.total||
           !item.used&&String.fromCharCode(...chunk.subarray(0,4))!=='PMSM')throw Error('动作数据块无效。');
        await writeFile(item.dest,chunk,{flag:item.used?'a':'wx'});item.used+=chunk.length;
      }
    }finally{item.writing=false;}
    if(item.used===item.total){
      pending.delete(id);
      return remember(item.dest,undefined,true);
    }
  }
  async function stage(document,assets){
    const list=document.modeling?.assets;
    if(!Array.isArray(list)||!list.some(a=>/^pms-(rig|motion):/.test(a?.dataUrl)))return document;
    const models=[];
    for(const a of list){
      if(!/^pms-(rig|motion):/.test(a.dataUrl)){models.push(a);continue;}
      const {file,motion}=await resolve(a.dataUrl);
      const token='__PMS_RIG_'+randomUUID()+'__';
      assets.push({token,sourcePath:file,mime:motion?'application/x-pms-motion':'model/gltf-binary'});
      models.push({id:a.id,name:a.name,storage:motion?'rig-motion':'rig-glb',dataUrl:token});
    }
    return {rigStreams:1,...document,modeling:{...document.modeling,assets:models}};
  }
  return {remember,resolve,importFile,pmxSource,storeMotion,stage};
}
