import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {open,rm} from 'node:fs/promises';

export async function localMovie(source) {
  // A renderer may pass a registered asset token (resolved by the main process)
  // or embedded bytes, never an arbitrary URL or a command line.
  if(source?.registeredPath && /\.(mp4|mov|m4v|webm)$/i.test(source.registeredPath))
    return {file:source.registeredPath,remove:async()=>{}};
  const data=source?.dataUrl;
  const prefix=typeof data==='string' && /^data:video\/(mp4|x-m4v|quicktime|webm);base64,/i.exec(data);
  if(!prefix || data.length>480*1024*1024)throw Error('需要本地视频或工程内嵌视频。');
  const bytes=data.slice(prefix[0].length),header=Buffer.from(bytes.slice(0,32),'base64');
  const webm=header.toString('hex',0,4)==='1a45dfa3';
  if(!webm&&!['ftyp','mdat','moov','wide','free'].includes(header.toString('ascii',4,8)))throw Error('视频封装格式不正确。');
  const file=path.join(tmpdir(),'pms-scan-'+randomUUID()+(webm?'.webm':prefix[1]==='quicktime'?'.mov':'.mp4'));
  const h=await open(file,'wx',0o600);
  const remove=()=>rm(file,{force:true});
  try{try{await h.writeFile(bytes,{encoding:'base64'});}finally{await h.close();}}catch(error){await remove();throw error;}
  return {file,remove};
}
const videoArgs=file=>['-nostdin','-hide_banner','-protocol_whitelist','file,pipe','-f',/\.webm$/i.test(file)?'matroska':'mov'];
export function readMovieInfo(meta){
  const line=meta.split(/\r?\n/).find(t=>/Stream .*Video:/.test(t))||'';
  const dims=/\b(\d{2,5})x(\d{2,5})\b/.exec(line);
  if(!dims)throw Error('未找到可用视频画面。');
  const dur=/Duration:\s*(\d+):(\d+):([\d.]+)/.exec(meta);
  let fps=Number(/([\d.]+) fps\b/.exec(line)?.[1])||30;
  for(const rate of [24,30,48,60])if(Math.abs(fps-rate*1000/1001)<.006)fps=rate*1000/1001;
  const degrees=Number(/rotation of ([+-]?[\d.]+)/i.exec(meta)?.[1])||0;
  const rotate=Math.abs(Math.round(degrees/90))%2===1;
  const audioCodec=/Stream .*Audio:\s*([^\s,(]+)/.exec(meta)?.[1]||'';
  let duration=dur?+dur[1]*3600+ +dur[2]*60+ +dur[3]:0;
  // The container can be one AAC packet longer than the picture. Count packets
  // without decoding, but only trust a count consistent with the nominal rate.
  const count=Number(/Output stream #0:0 \(video\):\s*(\d+) packets muxed/.exec(meta)?.[1]);
  const rate=Number(/([\d.]+) tbr\b/.exec(line)?.[1]);
  if(count>0&&duration<=120&&(!rate||Math.abs(fps-rate)<.05)&&(!duration||Math.abs(count/fps-duration)<.1))
    duration=count/fps;
  return {width:+dims[rotate?2:1],height:+dims[rotate?1:2],fps,duration,audio:!!audioCodec,audioCodec,
    constantRate:count>0&&Math.abs(fps-rate)<.05&&Math.abs(count-duration*fps)<.51};
}
export async function inspectMovie(ffmpeg,source){
  const input=await localMovie(source);
  try{
    const c=spawn(ffmpeg,[...videoArgs(input.file),'-loglevel','verbose','-nostats','-i',input.file,'-map','0:v:0','-t','120','-c:v','copy','-f','null','-'],
      {stdio:['ignore','ignore','pipe'],windowsHide:true});
    let meta='',tail='';c.stderr.on('data',b=>{if(meta.length<65536)meta+=b.toString();else tail=(tail+b.toString()).slice(-4096)});
    const timer=setTimeout(()=>c.kill(),20000);
    try{await once(c,'close');}finally{clearTimeout(timer);}
    return readMovieInfo(meta+tail);
  }finally{await input.remove();}
}
export class CompositeSampler{
  constructor(ffmpeg){this.ffmpeg=ffmpeg;this.jobs=new Map();}
  async start(owner,source,options,native=false){
    const {width:w,height:h,fps,step,start,count,fit='contain'}=options;
    const limit=native?3840:1024;
    if(![w,h,step,count].every(Number.isInteger)||w<16||w>limit||h<16||h>limit||w*h>3840*2160||
      step<1||step>60||count<1||count>7201||!Number.isFinite(fps)||fps<1||fps>60||
      !Number.isFinite(start)||start<0||start>86400||!['contain','cover','stretch'].includes(fit))
      throw Error('分析区间或尺寸不正确。');
    if(this.jobs.has(owner))throw Error('正在分析视频。');
    const id=randomUUID(),job={id,owner,w,h,count,step,index:0};
    this.jobs.set(owner,job);
    try {
      job.source=await localMovie(source);
      if(native){
        // The sequential path is only for frame-aligned source movies. A new
        // frame must correspond to exactly one output time. Keep time remaps,
        // edits, VFR and short sources on the normal timeline seek path.
        const meta=await inspectMovie(this.ffmpeg,{registeredPath:job.source.file});
        if(!meta.constantRate||step!==1||Math.abs(meta.fps-fps)>.001||meta.width!==w||meta.height!==h||
            start*fps+count>meta.duration*fps+.5||Math.abs(start*fps-Math.round(start*fps))>.001){
          await this.stop(owner,id);return {fallback:true};
        }
      }
      if(this.jobs.get(owner)!==job){await job.source.remove();throw Error('分析已取消。');}
      const size=w+':'+h;
      const resize=fit==='contain'?'scale='+size+':force_original_aspect_ratio=decrease,pad='+size+':(ow-iw)/2:(oh-ih)/2':
        fit==='cover'?'scale='+size+':force_original_aspect_ratio=increase,crop='+size:'scale='+size;
      // The integer fast path darkens a pale, untouched BT.709 plate by
      // about one code value on a round trip through RGBA.
      const filter=native?'scale=out_range=full:flags=accurate_rnd+full_chroma_int':
        'fps='+fps+':start_time=0,select=not(mod(n\\,'+step+')),'+resize+',setsar=1';
      const args=[...videoArgs(job.source.file),'-loglevel','error','-ss',String(native?Math.max(0,start-.0001):start),'-threads','4','-i',job.source.file,
        '-an','-sn','-filter_threads','2','-vf',filter,'-fps_mode','passthrough','-frames:v',String(count),'-pix_fmt','rgba','-f','rawvideo','pipe:1'];
      const c=job.child=spawn(this.ffmpeg,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});
      c.stderr.on('data',b=>{job.error=b.toString().slice(-400)});
      job.done=once(c,'close').catch(error=>{job.error=error.message;return [-1]});
      job.iterator=c.stdout[Symbol.asyncIterator]();job.rest=Buffer.alloc(0);
      this.refresh(job);
      return {id};
    } catch(error){await this.stop(owner,id);throw error;}
  }
  refresh(j){clearTimeout(j.timer);j.timer=setTimeout(()=>this.stop(j.owner,j.id).catch(()=>{}),60000);j.timer.unref();}
  async read(owner,id){
    const j=this.jobs.get(owner);
    if(!j||j.id!==id||j.reading)throw Error('分析任务不可用。');
    if(j.index>=j.count)return null;
    j.reading=true;this.refresh(j);
    try{
      const bytes=j.w*j.h*4,frame=Buffer.alloc(bytes);
      let pos=0;
      while(pos<bytes){
        if(!j.rest.length){
          const next=await j.iterator.next();
          if(next.done){
            const [code]=await j.done;
            if(pos||code!==0||!j.index)throw Error(j.error||'视频解码中断。');
            return null;
          }
          j.rest=next.value;
        }
        const n=Math.min(bytes-pos,j.rest.length);
        j.rest.copy(frame,pos,0,n);pos+=n;j.rest=j.rest.subarray(n);
      }
      j.index++;return new Uint8Array(frame.buffer,frame.byteOffset,frame.byteLength);
    }finally{j.reading=false}
  }
  async stop(owner,id){
    const j=this.jobs.get(owner);
    if(!j||(id&&id!==j.id))return;
    this.jobs.delete(owner);clearTimeout(j.timer);
    if(j.child){
      // stdout is consumed by a pull iterator, not a flowing data listener.
      // A stopped reader can still own buffered bytes after FFmpeg has exited;
      // explicitly close that pipe or the child's close event can wait forever.
      if(j.child.exitCode===null)j.child.kill();
      j.child.stdout.destroy();
      await j.done;
    }
    await j.source?.remove();
  }
  cancelOwner(owner){return this.stop(owner);}
}
