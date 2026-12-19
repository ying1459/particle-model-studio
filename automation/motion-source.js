import path from 'node:path';
import { realpath,readFile,stat,open } from 'node:fs/promises';
import { modelMaterials,imageType } from '../src/core/motion-package.js';
import { MMD_LIMITS } from '../src/core/mmd-format.js';

export async function localBytes(file,kind){
  const info=await stat(file);
  if(!info.isFile()||!info.size||info.size>MMD_LIMITS[kind])throw Error('文件为空或超过读取上限：'+path.basename(file));
  const bytes=await readFile(file);
  if(bytes.length!==info.size)throw Error('读取时源文件发生变化，请重试。');
  return bytes;
}

// Resolve only the PMX diffuse maps, relative to the real selected file.
// The renderer can never submit additional paths to this resolver.
export async function localPmx(input,hidden=[],streamAt=MMD_LIMITS.inline){
  if(typeof input!=='string'||!path.isAbsolute(input)||!/^.+\.pmx$/i.test(input)||/^[\\/]{2}/.test(input))
    throw Error('请选择本机 PMX 文件。');
  const file=await realpath(input),root=path.dirname(file);
  if(!/\.pmx$/i.test(file)||/^[\\/]{2}/.test(file))throw Error('PMX 来源无效。');
  const pmx=await localBytes(file,'pmx'),maps=modelMaterials(pmx,hidden);
  if(maps.length>256)throw Error('PMX 引用贴图超过 256 张。');
  const images=[];
  let total=pmx.length;
  for(const map of maps){
    const filename=await realpath(path.join(root,map.path)).catch(()=>null);
    if(!filename)continue;
    const relative=path.relative(root,filename);
    if(!relative||path.isAbsolute(relative)||relative.split(path.sep)[0]==='..'||!/\.(png|jpe?g|bmp|webp)$/i.test(relative))continue;
    const fd=await open(filename,'r');
    try{
      const {size:length,mtimeMs,ino}=await fd.stat();
      if(length<12||length>MMD_LIMITS.image)throw Error('角色贴图大小超出支持范围：'+path.basename(filename));
      const prefix=Buffer.alloc(12);
      if((await fd.read(prefix,0,12,0)).bytesRead!==12||!imageType(prefix))continue;
      total+=length;
      images.push({index:map.index,source:{filename,length,prefix,mtimeMs,ino}});
    }finally{await fd.close();}
  }
  // Small inline assets keep their existing format. Large sets never
  // require the sum of all the compressed files in RAM at once.
  if(total<=streamAt)for(const item of images){
    const blocks=[];
    for await(const b of motionParts([item.source]))blocks.push(b);
    item.bytes=blocks.length===1?blocks[0]:Buffer.concat(blocks);
    delete item.source;
  }
  return {pmx,images,hidden};
}

// Source paths here are constructed by localPmx after resolving containment;
// neither project descriptors nor IPC payloads are used as paths.
export async function* motionParts(chunks){
  for(const part of chunks){
    if(part instanceof Uint8Array){yield part;continue;}
    const {filename,length,mtimeMs,ino}=part;
    const changed=()=>Error('读取中贴图已改变，请重新导入：'+path.basename(filename));
    if(await realpath(filename)!==filename)throw changed();
    const stream=await open(filename,'r');
    try{
      const match=info=>info.isFile()&&info.size===length&&info.ino===ino&&info.mtimeMs===mtimeMs;
      if(!match(await stream.stat()))throw changed();
      for(let i=0;i<length;){
        const bytes=Buffer.allocUnsafe(Math.min(3*1048576,length-i));
        const n=(await stream.read(bytes,0,bytes.length,i)).bytesRead;
        if(!n)throw changed();
        yield bytes.subarray(0,n);
        i+=n;
      }
      if(!match(await stream.stat()))throw changed();
    }finally{await stream.close();}
  }
}
