import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { link, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { audioSource, REEL_LIMITS } from '../src/core/reel.js';
import { localMovie } from './composite-sampler.js';
import path from 'node:path';

export function decodeCompositePng(dataUrl, width, height) {
  if (typeof dataUrl !== 'string' || dataUrl.length > 90_000_000 || !dataUrl.startsWith('data:image/png;base64,')) throw new Error('无效的 PNG 帧。');
  const buffer = Buffer.from(dataUrl.slice(22), 'base64');
  if (buffer.length < 33 || buffer.subarray(0,8).toString('hex') !== '89504e470d0a1a0a') throw new Error('PNG 帧损坏。');
  const w = buffer.readUInt32BE(16), h = buffer.readUInt32BE(20);
  if (w < 16 || h < 16 || w > 4096 || h > 4096 || w*h > 3840*2160 || (width && (w !== width || h !== height))) throw new Error('PNG 帧尺寸与输出设置不一致。');
  return buffer;
}

export const modelingNvencArgs = ['-c:v','h264_nvenc','-preset','p5','-tune','hq','-rc','vbr',
  '-cq','15','-b:v','0','-spatial-aq','1','-temporal-aq','1','-bf','3'];

// A high-detail H.264 option for moving leaves and thin geometric edges.
// Fixed quantization, no temporal AQ or B/P quality alternation. Still a
// lossy 4:2:0 delivery, and intentionally separate from alpha composites.
export const detailNvencArgs=['-c:v','h264_nvenc','-profile:v','high','-preset','p6','-tune','hq',
  '-rc','constqp','-qp','14','-bf','0','-spatial-aq','0','-temporal-aq','0'];
const detailCpu=['-c:v','libx264','-profile:v','high','-preset','medium','-qp','14','-bf','0'];

export class CompositeVideoExport {
  constructor(ffmpegPath, { spawnProcess = spawn } = {}) { this.ffmpegPath=ffmpegPath;this.spawnProcess=spawnProcess;this.jobs=new Map(); }
  // Embedded plates may have their MP4 sample table at the end. Use a
  // seekable private file, not another pipe. Only this temporary copy is owned.
  async beginWithAudio(owner, options, source) {
    if (options.format !== 'mp4') throw new Error('底片原声仅支持最终合成的 MP4。');
    const input=await localMovie(source);
    const audioPath=path.resolve(input.file);
    try {
      if(audioPath.toLowerCase()===path.resolve(options.path).toLowerCase())throw Error('请选择不同于原始底片的输出文件。');
      const result=this.begin(owner,{...options,audioPath,convertAudio:source.convertAudio===true||/\.(mov|webm)$/i.test(audioPath)});
      if(!source.registeredPath)this.jobs.get(result.id).temporaryAudio=audioPath;
      return result;
    } catch(error){await input.remove();throw error;}
  }

  async beginReel(owner,options,score){
    const base={...options,reel:true,raw:true,opaque:true,format:'mp4'};
    if(!score)return this.begin(owner,base);
    // Accept embedded audio only. A project cannot name a path, a playlist,
    // another network resource, arbitrary ffmpeg arguments or an output.
    const {name,dataUrl}=audioSource(score.name,score.dataUrl);
    const ext=name.split('.').pop().toLowerCase();
    const bytes=Buffer.from(dataUrl.slice(dataUrl.indexOf(',')+1),'base64');
    const tag=(at,n)=>bytes.toString('ascii',at,at+n);
    if(bytes.length<16||bytes.length>REEL_LIMITS.audio||
       (ext==='wav'&&(tag(0,4)!=='RIFF'||tag(8,4)!=='WAVE'))||
       (ext==='mp3'&&tag(0,3)!=='ID3'&&!(bytes[0]===255&&(bytes[1]&224)===224))||
       (ext==='m4a'&&tag(4,4)!=='ftyp'))throw Error('配乐与文件类型不符。');
    const file=path.join(tmpdir(),'particle-reel-'+randomUUID()+'.'+ext);
    await writeFile(file,bytes,{flag:'wx'});
    try{
      const job=this.begin(owner,{...base,soundFile:file,demux:{mp3:'mp3',wav:'wav',m4a:'mov'}[ext]});
      this.jobs.get(job.id).temporaryAudio=file;
      return job;
    }catch(e){await rm(file,{force:true}).catch(()=>{});throw e;}
  }

  begin(owner, options) {
    if([...this.jobs.values()].some(j=>j.owner===owner))throw new Error('已有视频正在渲染。');
    const {width,height,fps,frames}=options;
    if(![width,height,frames].every(Number.isInteger)||!Number.isFinite(fps)||width<16||height<16||width>4096||height>4096||width*height>3840*2160||fps<1||fps>60||frames<1||frames>(options.reel?REEL_LIMITS.frames:7200)||width%2||height%2)throw new Error('视频输出参数不正确。');
    const format=options.format==='mov'?'mov':'mp4',id=randomUUID(),destination=path.resolve(options.path);
    const temporary=path.join(path.dirname(destination),`.${path.basename(destination)}.${id}.partial.${format}`);
    const fadeIn=options.fadeIn??0,fadeOut=options.fadeOut??0;
    if(options.reel&&(![fadeIn,fadeOut].every(n=>Number.isInteger(n)&&n>=0)||fadeIn+fadeOut>=frames))
      throw Error('片头片尾淡变范围无效。');
    const duration=String(frames/fps);
    const audio = options.reel&&options.soundFile
      ? ['-protocol_whitelist','file,pipe','-f',options.demux,'-i',options.soundFile,
         '-map','0:v:0','-map','1:a:0','-af','aresample=48000,apad,atrim=duration='+duration,
         '-ac','2','-c:a','aac','-b:a','256k','-t',duration]
      : options.audioPath && format === 'mp4'
      ? ['-protocol_whitelist','file,pipe','-f',/\.webm$/i.test(options.audioPath)?'matroska':'mov','-i',options.audioPath,'-map','0:v:0','-map','1:a:0?',
        ...(options.convertAudio?['-c:a','aac','-b:a','256k']:['-c:a','copy']),'-t',String(frames/fps)]
      : ['-an'];
    const raw=options.raw===true;
    const tags=['-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709'];
    let filters=raw?'vflip,':'';
    if(options.reel&&fadeIn)filters+='fade=t=in:s=0:n='+fadeIn+',';
    if(options.reel&&fadeOut)filters+='fade=t=out:s='+(frames-1-fadeOut)+':n='+fadeOut+',';
    // The modeling framebuffer is opaque. Bypass premultiplication only for
    // that path; composites still require premultiplication or a true alpha file.
    const opaque = raw && format==='mp4' && options.opaque===true;
    const nvenc = opaque && options.nvenc===true;
    const alphaFilter = opaque ? '' : 'format=gbrap,premultiply=inplace=1,';
    const cpu = ['-c:v','libx264','-preset','fast','-crf',raw?'13':options.audioPath?'14':'18'];
    const video=opaque&&options.videoDetail===true?(nvenc?detailNvencArgs:detailCpu):(nvenc?modelingNvencArgs:cpu);
    const codec = format === 'mov'
      ? [...(raw?['-vf','vflip,scale=out_color_matrix=bt709:out_range=tv,format=yuva444p10le',...tags]:[]),
        '-c:v','prores_ks','-profile:v','4','-pix_fmt','yuva444p10le']
      : ['-vf',filters+alphaFilter+'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
        ...tags,...video,'-movflags','+faststart'];
    const input=raw?['-f','rawvideo','-pix_fmt','rgba','-video_size',width+'x'+height]:['-f','image2pipe','-vcodec','png'];
    const child=this.spawnProcess(this.ffmpegPath,['-hide_banner','-loglevel','error','-y','-filter_threads','2',...input,'-framerate',String(fps),'-i','pipe:0',...audio,...codec,temporary],{windowsHide:true,stdio:['pipe','ignore','pipe']});
    const job={id,owner,exclusive:!!options.reel,raw,child,destination,temporary,width,height,frames,received:0,writing:false,stderr:'',error:null,closed:false,phase:'rendering',cancelled:false};
    child.stderr.on('data',data=>{job.stderr=(job.stderr+data.toString()).slice(-12000)});
    child.stdin.on('error',error=>{job.error=error});
    job.done=new Promise(resolve=>{child.on('error',error=>{job.error=error});child.once('close',code=>{job.closed=true;job.code=code;resolve(code)})});
    this.jobs.set(id,job);return opaque ? {id,encoder:nvenc?'NVENC':'libx264'} : {id};
  }
  get(owner,id){const job=this.jobs.get(id);if(!job||job.owner!==owner)throw new Error('渲染任务不存在。');return job;}
  failure(job) { return new Error(job.cancelled ? '已取消渲染。' : job.stderr || job.error?.message || '视频编码器已关闭。'); }
  async clean(job) {
    // Keep ownership until cleanup is complete, so another export cannot race it.
    await rm(job.temporary,{force:true}).catch(()=>{});
    if(job.temporaryAudio)await rm(job.temporaryAudio,{force:true}).catch(()=>{});
    if(this.jobs.get(job.id)===job)this.jobs.delete(job.id);
  }
  waitForDrain(job) {
    return new Promise((resolve,reject)=>{
      const stream=job.child.stdin;
      let settled=false;
      const finish=error=>{
        if(settled)return;settled=true;
        stream.off('drain',drained);stream.off('error',failed);stream.off('close',closed);
        error?reject(error):resolve();
      };
      const drained=()=>finish(),failed=error=>finish(error),closed=()=>finish(this.failure(job));
      stream.once('drain',drained);stream.once('error',failed);stream.once('close',closed);
      // A child can exit without stdin emitting either drain or error.
      job.done.then(closed);
      if(job.cancelled||job.closed||job.error)closed();
    });
  }
  async write(owner,{id,index,dataUrl,raw}){
    const job=this.get(owner,id);if(job.phase!=='rendering'||job.writing||index!==job.received||index>=job.frames||job.closed||job.error)throw new Error(job.cancelled?'已取消渲染。':job.stderr||job.error?.message||'渲染帧顺序错误。');
    if(job.raw && (!(raw instanceof Uint8Array)||raw.byteLength!==job.width*job.height*4))throw Error('RGBA 帧尺寸不正确。');
    const buffer=job.raw?Buffer.from(raw.buffer,raw.byteOffset,raw.byteLength):decodeCompositePng(dataUrl,job.width,job.height);
    job.writing=true;
    try{
      if(!job.child.stdin.write(buffer))await this.waitForDrain(job);
      if(job.cancelled||job.closed||job.error)throw this.failure(job);
      job.received++;return {frame:job.received};
    }finally{job.writing=false;}
  }
  async finish(owner,{id}){
    const job=this.get(owner,id);
    if(job.finishing)return job.finishing;
    if(job.cancelled)throw this.failure(job);
    if(job.received!==job.frames||job.writing)throw new Error('视频帧尚未完整写入。');
    job.phase='finishing';
    job.finishing=(async()=>{
      try{
        job.child.stdin.end();const code=await job.done;
        if(job.cancelled||code!==0||job.error)throw this.failure(job);
        // Point of commit: cancellation before this line wins. After this line,
        // report completion rather than promise to undo an atomic file replace.
        job.phase='committing';
        if(job.exclusive)await link(job.temporary,job.destination);
        else await rename(job.temporary,job.destination);
        job.phase='complete';
        return {path:job.destination,frames:job.received};
      }finally{await this.clean(job);}
    })();
    return job.finishing;
  }
  async cancel(owner,{id}){
    const job=this.get(owner,id);
    if(job.phase==='committing'||job.phase==='complete'){
      const result=await job.finishing;return {cancelled:false,completed:true,...result};
    }
    // Set this synchronously, before awaiting process exit or pending finish.
    job.cancelled=true;job.phase='cancelled';
    if(!job.cancelling)job.cancelling=(async()=>{
      if(!job.closed)job.child.kill();await job.done;
      if(job.finishing)await job.finishing.catch(()=>{});
      await this.clean(job);return {cancelled:true};
    })();
    return job.cancelling;
  }
  async cancelOwner(owner){await Promise.all([...this.jobs.values()].filter(j=>j.owner===owner).map(j=>this.cancel(owner,{id:j.id}).catch(()=>{})));}
}
