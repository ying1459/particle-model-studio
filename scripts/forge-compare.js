// Compare two independently rendered collections. The optional strict gate
// is for a replay on the same host, not an aesthetic score across GPUs.
import { isDeepStrictEqual,promisify } from 'node:util';
import { stat,readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import ffmpeg from 'ffmpeg-static';
import { collection } from './forge-collection.js';
const [previous,current,option]=process.argv.slice(2);
if(!current||option&&!['--strict'].includes(option))
  throw Error('node scripts/forge-compare.js OLD_DIR NEW_DIR [--strict]');
const run=promisify(execFile);
const read=async f=>JSON.parse(await readFile(f,'utf8'));
const sha=async file=>{
  const hash=createHash('sha256');
  for await(const block of createReadStream(file))hash.update(block);
  return hash.digest('hex');
};
async function rgb(file) {
  return (await run(ffmpeg,['-v','error','-xerror','-i',file,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','-'],
    {windowsHide:true,encoding:'buffer',maxBuffer:3840*2160*4})).stdout;
}
async function compareImage(a,b){
  const [x,y]=await Promise.all([sha(a),sha(b)]);
  if(x===y)return {identical:true,mean:0,changedPixels:0,maxChannelDelta:0,over8:0};
  const [old,now]=await Promise.all([rgb(a),rgb(b)]);
  if(old.length!==now.length)return {identical:false,changedDimensions:true};
  let diff=0,out=0,changedPixels=0,maxChannelDelta=0;
  for(let i=0;i<old.length;i+=3){
    let max=0;
    for(let c=0;c<3;c++){
      const d=Math.abs(old[i+c]-now[i+c]);diff+=d;max=Math.max(max,d);
    }
    if(max)changedPixels++;
    if(max>8)out++;
    maxChannelDelta=Math.max(maxChannelDelta,max);
  }
  return {identical:false,mean:Number((diff/old.length).toPrecision(8)),changedPixels,maxChannelDelta,over8:Number((out*3/old.length).toPrecision(8))};
}
const output=[];
for(const item of collection){
  const source=dir=>key=>path.join(dir,'示范工程',item.dir,key);
  const a=source(previous),b=source(current);
  const old=await read(a('result.json')),now=await read(b('result.json'));
  assert(old.ok&&now.ok,item.dir);
  const before=(await read(a('scene.pms'))).modeling;
  const after=(await read(b('scene.pms'))).modeling;
  const changed=[...new Set([...Object.keys(before),...Object.keys(after)])]
    .filter(k=>!isDeepStrictEqual(before[k],after[k]));
  const result={dir:item.dir,changed,warnings:now.warnings,
    newWarnings:now.warnings.filter(n=>!old.warnings.includes(n)),images:{},
    meshBytes:(await stat(b('model.glb'))).size,instances:now.build.instances};
  for(const key of ['still','proof','looks','detail']){
    if(old.artifacts[key]&&now.artifacts[key])result.images[key]=await compareImage(a(old.artifacts[key]),b(now.artifacts[key]));
    else if(old.artifacts[key]||now.artifacts[key])result.images[key]={identical:false,missing:true};
  }
  if(old.artifacts.dynamics||now.artifacts.dynamics)result.dynamicsMatch=!!old.artifacts.dynamics&&!!now.artifacts.dynamics&&
    isDeepStrictEqual(await read(a(old.artifacts.dynamics)),await read(b(now.artifacts.dynamics)));
  if(item.video)result.drawingMsPerFrame=[old,now].map(r=>Number((r.timing.drawing/r.timing.frames).toFixed(3)));
  result.match=!changed.length&&!result.newWarnings.length&&result.dynamicsMatch!==false&&
    Object.values(result.images).every(i=>i.identical)&&old.build.instances===now.build.instances;
  output.push(result);
}
const matches=output.filter(r=>r.match).length;
console.log(JSON.stringify({matches,scenes:output.length,output},null,2));
if(option==='--strict'&&matches!==output.length)process.exitCode=1;
