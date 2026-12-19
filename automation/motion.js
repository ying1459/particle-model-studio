// Pack local sources into the same editable asset the modelling workspace
// creates. All animation, IK, shading and drawing remain in the application.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { writeFile,readFile,open } from 'node:fs/promises';
import { localPmx,localBytes,motionParts } from './motion-source.js';
import { encodeMotion,motionSettings,motionChunks,MOTION_TYPE } from '../src/core/motion-package.js';
import { readPmx,readVmd,trackName,MMD_LIMITS } from '../src/core/mmd-format.js';
import { makeModelObject,normalizeModelingRecipe,blankModel } from '../src/core/modeling-recipe.js';
import { writeAutomationArtifact } from './files.js';

const args=process.argv.slice(2);
if(!args.length||args.includes('--help')){
  console.log('node automation/motion.js model.pmx [motion.vmd ...] [score.wav] --out scene.pms [--hide 1,2] [--height 1.75] [--fps 60] [--overwrite]');
  process.exit(0);
}
let dest,hidden=[],height=1.75,fps=60,overwrite=false,model,audio;
const motions=[];
for(let i=0;i<args.length;i++){
  const a=args[i];
  if(a==='--out')dest=path.resolve(args[++i]);
  else if(a==='--height')height=Number(args[++i]);
  else if(a==='--fps')fps=Number(args[++i]);
  else if(a==='--overwrite')overwrite=true;
  else if(a==='--hide')hidden=args[++i].split(',').map(Number);
  else if(/\.pmx$/i.test(a)&&!model)model=path.resolve(a);
  else if(/\.vmd$/i.test(a)&&motions.length<32)motions.push(path.resolve(a));
  else if(/\.wav$/i.test(a)&&!audio)audio=path.resolve(a);
  else throw Error('未知选项或重复素材：'+a);
}
if(!model||!dest||!/\.pms$/i.test(dest)||!(height>=.05&&height<=50&&Number.isInteger(fps)&&fps>=1&&fps<=60))
  throw Error('请指定 PMX、输出 .pms、有效的高度和帧率。运行 --help 查看参数。');
if(hidden.length&&process.env.PMS_EXPECT_MOTION)throw Error('完整绑定测试请使用原 PMX，不要指定 --hide。');
const source=await localPmx(model,hidden),pmx=readPmx(source.pmx);
if(hidden.length)console.warn('已指定材质过滤，此工程不适合用作完整绑定测试。');
const ids=new Set(pmx.bones.map(b=>trackName(b.name)));
const morphs=new Set(pmx.morphs.filter(m=>m.type<=2).map(m=>trackName(m.name)));
const clips=[];
source.motions=[];
let duration;
for(const file of motions){
  const bytes=await localBytes(file,'vmd'),v=readVmd(bytes),name=path.basename(file);
  const tracks=[...v.tracks].filter(([id])=>ids.has(id));
  const expressions=[...v.expressions].filter(([id,keys])=>morphs.has(id)&&keys.some(k=>k.weight!==0));
  if(!tracks.length&&!expressions.length)throw Error(name+' 与模型骨架不匹配或是镜头 VMD。');
  const frames=1+[...tracks,...expressions].reduce((n,[,keys])=>Math.max(n,keys.at(-1).frame),0);
  duration??=frames/30;
  clips.push({name,frames,animated:tracks.filter(([,a])=>a.length>1).length,expressions:expressions.length});
  source.motions.push({name,bytes});
}
if(audio)source.audio={name:path.basename(audio),bytes:await localBytes(audio,'audio')};
const packet=motionChunks(source);
const large=packet.size>MMD_LIMITS.inline;
const token='pms-motion:'+randomUUID();
const asset={id:'motion-'+randomUUID(),name:path.basename(model),dataUrl:large?token:encodeMotion(source)};
const actor=makeModelObject('asset','actor',{asset:asset.id,shape:height,inPlace:false,name:path.basename(model,path.extname(model))});
const recipe=normalizeModelingRecipe({...blankModel(),...motionSettings(height,duration),fps,
  objects:[actor],selected:actor.id,assets:[asset]});
const meta=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
const doc={format:'particle-model-studio-project',schemaVersion:1,appVersion:meta.version,
  savedAt:new Date().toISOString(),scene:{options:{},model:null,sceneModels:null},modeling:{...recipe,standalone:true,openOnLoad:true}};
const result=await writeAutomationArtifact(dest,overwrite,async tmp=>{
  if(large){
    doc.modeling.assets[0]={id:asset.id,name:asset.name,storage:'rig-motion',dataUrl:token};
    const [head,tail]=JSON.stringify({rigStreams:1,...doc}).split(token);
    const fd=await open(tmp,'wx');
    try{
      await fd.writeFile(head+MOTION_TYPE);
      let carry=Buffer.alloc(0);
      for await(const part of motionParts(packet.chunks)){
        const view=Buffer.from(part.buffer,part.byteOffset,part.byteLength);
        for(let i=0;i<view.length;i+=3*1048576){
          let bytes=view.subarray(i,i+3*1048576);
          if(carry.length)bytes=Buffer.concat([carry,bytes]);
          const end=bytes.length-bytes.length%3;
          await fd.writeFile(bytes.toString('base64',0,end));
          carry=Buffer.from(bytes.subarray(end));
        }
      }
      await fd.writeFile(carry.toString('base64')+tail);
      return (await fd.stat()).size;
    }finally{await fd.close();}
  }
  const json=JSON.stringify(doc);
  await writeFile(tmp,json,{flag:'wx'});return Buffer.byteLength(json);
});
console.log(JSON.stringify({...result,vertices:pmx.positions.length/3,triangles:pmx.indices.length/3,
  bones:pmx.bones.length,hidden,textures:source.images.length,clips,duration:recipe.duration,fps,audio:!!audio}));
