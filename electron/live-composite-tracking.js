import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export function runPlanarTrack(script,source,roi) {
  if(!path.isAbsolute(source)||!existsSync(source)||!Array.isArray(roi)||roi.length!==4||roi.some(v=>!Number.isFinite(v)))throw new Error('跟踪素材或分析区域无效。');
  return new Promise((resolve,reject)=>{
    const child=spawn(process.env.PARTICLE_STUDIO_PYTHON||'python',[script,source,'--roi',JSON.stringify(roi)],{windowsHide:true,stdio:['ignore','pipe','pipe']});
    let out='',err='',settled=false;const finish=(error,result)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(result);};
    const timer=setTimeout(()=>{child.kill();finish(new Error('跟踪超过 120 秒；请缩短素材或缩小分析区域。'));},120000);
    child.stdout.on('data',chunk=>{out+=chunk;if(out.length>16*1024*1024){child.kill();finish(new Error('跟踪结果过大。'));}});
    child.stderr.on('data',chunk=>{err=(err+chunk).slice(-4000);});child.on('error',()=>finish(new Error('平面跟踪需要本机 Python + opencv-python + numpy；可用 PARTICLE_STUDIO_PYTHON 指定解释器。')));
    child.on('close',code=>{if(code!==0)return finish(new Error(err||'平面跟踪失败。'));try{finish(null,JSON.parse(out));}catch{finish(new Error('跟踪数据读取失败。'));}});
  });
}
