// Decode the actual delivered MP4 and run the same sparse continuity probe
// used before encoding. Read only: does not re-encode, retime or alter frames.
import ffmpeg from 'ffmpeg-static';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { frameContinuity } from '../src/core/frame-continuity.js';
import assert from 'node:assert/strict';

const [, , folder]=process.argv;
if(!folder)throw Error('node scripts/check-shot-encode.js <director output folder>');
const doc=JSON.parse((await readFile(path.join(folder,'result.json'),'utf8')).replace(/^\uFEFF/,''));
const [w,h]=doc.size;
assert(w>=128&&h>=128&&w*h<=3840*2160&&doc.artifacts.video==='shot.mp4');
const checker=frameContinuity(w,h,doc.fps,{channels:1,bottomUp:false});
const child=spawn(ffmpeg,['-hide_banner','-nostdin','-loglevel','error','-protocol_whitelist','file',
  '-i',path.resolve(folder,'shot.mp4'),'-map','0:v:0','-pix_fmt','gray','-fps_mode','passthrough','-f','rawvideo','-'],
  {windowsHide:true,stdio:['ignore','pipe','inherit']});
const done=once(child,'close');
const data=Buffer.alloc(w*h),changes=[];
let offset=0;
for await(const chunk of child.stdout){
  let p=0;
  while(p<chunk.length){
    const count=Math.min(data.length-offset,chunk.length-p);
    chunk.copy(data,offset,p,p+count);
    p+=count;offset+=count;
    if(offset===data.length){changes.push(checker.push(data));offset=0;}
  }
}
const [code]=await done;
assert.equal(code,0);assert.equal(offset,0);assert.equal(changes.length,doc.frames);
const rows=checker.regions();
const highest=changes.slice().sort((a,b)=>b.residual-a.residual).slice(0,6);
console.log(JSON.stringify({summary:checker.summary(),highest,regions:rows,changes}));
