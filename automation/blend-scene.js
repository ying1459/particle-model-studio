// Desktop/CLI bridge shared by the importer and batch tools. Blender reads the
// external file in a factory process with Python auto-execution disabled. Only
// geometry and bounded declarative scene data can cross into the renderer.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,writeFile,rm,stat} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {MODEL_SIZES,modelingPreset,normalizeModelingRecipe} from '../src/core/modeling-recipe.js';

const run=promisify(execFile);
const clip=(x,min,max)=>Math.min(max,Math.max(min,x));
function hex(colors){
  return '#'+colors.map(c=>Math.round(255*clip(c<=.0031308?12.92*c:1.055*c**(1/2.4)-.055,0,1)).toString(16).padStart(2,'0')).join('');
}
export function meshBounds(bytes){
  if(bytes.length<28||bytes.readUInt32LE(0)!==0x46546c67||bytes.readUInt32LE(4)!==2||bytes.readUInt32LE(8)!==bytes.length)
    throw Error('静态网格转换失败。');
  const header=JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)));
  const list=header.meshes.flatMap(m=>m.primitives.map(p=>header.accessors[p.attributes.POSITION]));
  const lo=[0,1,2].map(i=>Math.min(...list.map(a=>a.min[i]))),hi=[0,1,2].map(i=>Math.max(...list.map(a=>a.max[i])));
  const height=hi[1]-lo[1],position=[(hi[0]+lo[0])*.5,lo[1],(hi[2]+lo[2])*.5];
  return {height,position,triangles:header.meshes.reduce((n,m)=>n+m.primitives.reduce((n,p)=>n+header.accessors[p.indices??p.attributes.POSITION].count/3,0),0)};
}
function cameraView(camera){
  if(!camera)return {};
  const {position,direction,up,shiftX,shiftY,fov}=camera;
  const [x,y,z]=direction;
  const right=[-z,0,x];
  const side=up[0]*right[0]+up[2]*right[2];
  const vertical=up[1]*(z*z+x*x)-y*(x*up[0]+z*up[2]);
  const roll=Math.hypot(x,z)>1e-6?-Math.atan2(side,vertical)*180/Math.PI:0;
  return {camera:{keys:[{time:0,position,target:position.map((v,i)=>v+direction[i]*15),fov:clip(fov,8,100)}]},
    filmShiftX:shiftX,filmShiftY:shiftY,filmRoll:roll};
}
function lights(meta){
  const set={lightPower:0,fixtures:[]};
  let spots=0;
  for(const l of meta.lights){
    if(l.kind==='SUN'){
      set.lightPower=clip(l.energy,0,6);
      set.lightAngle=Math.round(Math.atan2(-l.direction[0],-l.direction[2])*180/Math.PI);
      set.sunTilt=Math.asin(clip(-l.direction[1],-1,1))*180/Math.PI;
      set.softness=clip(l.angle*90/Math.PI,0,8);
      continue;
    }
    const spot=l.kind==='SPOT',panel=l.kind==='AREA';
    if(set.fixtures.length>=8||spot&&++spots>2){meta.warnings.push('超出灯光预算：'+l.name);continue;}
    const intensity=Math.max(.0001,...l.color);
    const power=l.energy*intensity/(panel?Math.PI*l.size*l.size:4*Math.PI);
    set.fixtures.push({kind:spot?'spot':panel?'panel':'point',name:l.name,id:'lamp-'+(set.fixtures.length+1),
      position:l.position,target:l.position.map((v,i)=>v+l.direction[i]*5),
      power:clip(power,0,50000),range:160,color:hex(l.color.map(c=>c/intensity)),
      width:clip(l.size,.02,100),height:clip(l.size,.02,100),
      ...(spot?{angle:clip(l.cone*90/Math.PI,2,84),penumbra:clip(l.penumbra,0,1)}:{})});
  }
  return set;
}

export async function readDecodedStage(folder){
  const meta=JSON.parse(await readFile(path.join(folder,'stage.json'),'utf8'));
  if(!meta.groups?.length||meta.groups.length>16)throw Error('未找到适合导入的网格组。');
  const {width,height}=meta;
  const output=MODEL_SIZES.find(([w,h])=>width===w&&height===h)||[1920,1080];
  const doc={...modelingPreset('studio'),...cameraView(meta.camera),...lights(meta),floor:false,pipeline:'physical',
    width:output[0],height:output[1],fps:clip(meta.fps,1,60),duration:clip(meta.duration,.25,120),
    // The raster bridge has no path-traced indirect bounce from the room.
    // Integrate the two ambient hemispheres and retain a low-gloss probe.
    fillPower:clip(Math.max(...meta.world)*2*Math.PI,0,3),rimPower:0,reflectionGain:.09,
    backdrop:hex(meta.world),agx:meta.view==='AgX'?1:0,contrast:1.06,vignette:0,defocus:0,occlusion:1.26,bounceLight:.83,
    shafts:0,bloom:.15,objects:[],assets:[],view:meta.camera?'shot':'orbit'};
  const report={frame:meta.frame,triangles:0,groups:[],warnings:meta.warnings};
  let total=0;
  for(const [index,item] of meta.groups.entries()){
    const file=path.join(folder,'asset'+String(index).padStart(2,'0')+'.glb');
    const st=await stat(file);total+=st.size;
    if(!st.isFile()||st.size>32*1024**2||total>96*1024**2)throw Error('静态文件超出内嵌预算，请分组导入。');
    const bytes=await readFile(file);
    const {height,position,triangles}=meshBounds(bytes);
    if(height<1.e-6){report.warnings.push('零高度网格：'+item.name);continue;}
    const id='mesh-'+(index+1),asset='asset-'+randomUUID();
    const shape=clip(height,.05,50),s=height/shape;
    const sculpt=item.kind==='crystal'?{style:'crystal',body:'#272938',trim:'#96979b',angle:58,weight:.44,
      roughness:.29,metalness:.58,edge:1,inlay:.63,grain:.36}:
      item.kind==='sheet'?{style:'sheet',body:'#ffffff',inlay:.51,grain:.57,edge:1.25}:
      {style:'source',angle:43,weight:.66};
    doc.assets.push({id:asset,name:item.name.slice(0,76)+'.glb',dataUrl:'data:model/gltf-binary;base64,'+bytes.toString('base64')});
    doc.objects.push({id,type:'asset',name:item.name,position,shape,scale:[s,s,s],asset,clip:-1,...(sculpt&&{sculpt})});
    report.triangles+=triangles;
    report.groups.push({id,triangles,...item});
  }
  if(!doc.objects.length)throw Error('没有有效的三维网格。');
  doc.selected=doc.objects[0].id;
  if(meta.volumes.length>12)report.warnings.push('已保留前 12 个局部体积。');
  doc.volumes=meta.volumes.slice(0,12).map((e,i)=>({...e,id:'volume-'+(i+1),seed:33+i*17,
    density:1.25,billow:1.6,cover:.214,scatter:.28,phase:.095,speed:.057}));
  for(const [i,m] of meta.mirrors.slice(0,4).entries()){
    const w=clip(m.extent[0],.1,100),h=clip(m.extent[2],.1,100);
    doc.objects.push({type:'water',id:'mirror-'+(i+1),name:m.name,position:m.position,
      rotation:[0,m.rotation[1],0],scale:[m.extent[0]/w,1,m.extent[2]/h],shape:w,color:'#474652',
      surface:{length:h,depth:1,clarity:.08,reflection:.78,caustics:0,waves:0,distortion:0,
        coating:1,roughness:.85,speed:0,splash:0}});
  }
  return {modeling:normalizeModelingRecipe(doc),report};
}

export async function importBlendScene(file,executable){
  if(!file||path.extname(file).toLowerCase()!=='.blend'||!(await stat(file)).isFile())
    throw Error('请选择本机 .blend 文件。');
  if(!executable)throw Error('未找到 Blender，请安装或设置 BLENDER_PATH。');
  const dir=await mkdtemp(path.join(tmpdir(),'studio-mesh-'));
  try{
    const py=path.join(dir,'read-scene.py');
    const source=await readFile(new URL('../electron/blend-static.py',import.meta.url));
    await writeFile(py,source,{flag:'wx'});
    try{
      await run(executable,['--factory-startup','--background','--disable-autoexec',path.resolve(file),
        '--python-exit-code','4','--python',py,'--',path.join(dir,'stage.json'),'--scene'],
        {timeout:15*60*1000,windowsHide:true,maxBuffer:8*1024**2,cwd:dir});
    }catch(e){
      const issue=/PMS_STATIC_ERROR:\s*([^\r\n]+)/.exec(e.stdout||'')?.[1];
      throw Error(issue||'Blender 静态读取失败，请检查文件版本、网格数量与可用内存。');
    }
    return await readDecodedStage(dir);
  }finally{await rm(dir,{recursive:true,force:true});}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [file,output,exe]=process.argv.slice(2);
  if(!file||!output||!output.toLowerCase().endsWith('.pms'))throw Error('node automation/blend-scene.js INPUT.blend NEW.pms [BLENDER_EXE]');
  const {modeling,report}=await importBlendScene(file,exe||process.env.BLENDER_PATH||'blender');
  const {version}=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
  await writeFile(output,JSON.stringify({format:'particle-model-studio-project',schemaVersion:1,appVersion:version,
    savedAt:new Date().toISOString(),scene:{options:{},model:null,sceneModels:null},modeling:{...modeling,standalone:true,openOnLoad:true}}),{flag:'wx'});
  console.log(JSON.stringify(report,null,2));
}
