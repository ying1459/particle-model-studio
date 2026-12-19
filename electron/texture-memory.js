import {totalmem,freemem} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import {existsSync} from 'node:fs';

const run=promisify(execFile);
// Use available memory, not a table of product names. Optional driver
// telemetry only, never shell evaluation or user-provided executables.
// Drivers without a memory query still use OS and WebGL capabilities.
export async function textureMemory(app){
  const limits={systemBytes:totalmem(),availableBytes:freemem()};
  if(process.platform!=='win32'||!process.env.SystemRoot)return limits;
  const exe=path.join(process.env.SystemRoot,'System32','nvidia-smi.exe');
  if(!existsSync(exe))return limits;
  try{
    const {gpuDevice}=await app.getGPUInfo('complete');
    if(!gpuDevice.some(d=>d.active&&d.vendorId===0x10de))return limits;
    const {stdout}=await run(exe,['--query-gpu=memory.total,memory.free','--format=csv,noheader,nounits'],
      {timeout:2200,maxBuffer:8192,windowsHide:true});
    const pairs=stdout.trim().split(/\r?\n/).map(line=>line.split(',').map(Number));
    if(!pairs.every(([n,f])=>n>=256&&f>=0&&f<=n))return limits;
    limits.deviceBytes=Math.min(...pairs.map(p=>p[0]))*1048576;
    limits.deviceFreeBytes=Math.max(1,Math.min(...pairs.map(p=>p[1]))*1048576);
  }catch{/* A transient driver query must not prevent importing the model. */}
  return limits;
}
