import {ContourAssist,backdropFrame} from './gesture-contour.js';
import {screenToPlate,evaluatedGesture} from './gesture-authoring.js';
import {normalizeWaterGesture,waterSample} from './water-gesture.js';
import {solveBoardMotion} from './gesture-plane.js';

const round=v=>Math.round(v*100)/100;
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
export const mediaSource=a=>a.url?.startsWith('/__runtime-asset/')?{url:a.url}:{dataUrl:a.dataUrl};

async function createTracker(){
  const {FilesetResolver,HandLandmarker}=await import('@mediapipe/tasks-vision');
  const wasm=await FilesetResolver.forVisionTasks(new URL('/mediapipe/wasm',location.href).href);
  return HandLandmarker.createFromOptions(wasm,{
    baseOptions:{modelAssetPath:new URL('/mediapipe/models/hand_landmarker.task',location.href).href,delegate:'CPU'},
    runningMode:'VIDEO',numHands:1,minHandDetectionConfidence:.36,minTrackingConfidence:.4,minHandPresenceConfidence:.36
  });
}
function seek(video,t){
  const target=Math.max(0,Math.min(video.duration-.001,t+.00025));
  if(!video.seeking&&video.readyState>=2&&Math.abs(video.currentTime-target)<.0006)return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const complete=()=>{clean();resolve()}, fail=()=>{clean();reject(Error('无法读取该视频帧。'))};
    const timer=setTimeout(fail,16000);
    const clean=()=>{clearTimeout(timer);video.removeEventListener('seeked',complete);video.removeEventListener('error',fail)};
    video.addEventListener('seeked',complete,{once:true});video.addEventListener('error',fail,{once:true});video.currentTime=target;
  });
}

export async function inspectPlate(asset,file) {
  const video=/^(mp4|m4v|webm|mov)$/i.test(asset.extension),api=window.electronAPI;
  if(video&&api?.inspectCompositeMovie)return api.inspectCompositeMovie(mediaSource(asset));
  const url=file?URL.createObjectURL(file):asset.url||asset.dataUrl;
  const el=document.createElement(video?'video':'img');
  try{
    el.src=url;
    if(!video){await el.decode();return {width:el.naturalWidth,height:el.naturalHeight,duration:10,fps:30,audio:false};}
    el.muted=true;el.playsInline=true;
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('底片元数据加载超时。')),18000);
      el.onloadedmetadata=()=>{clearTimeout(timer);resolve()};el.onerror=()=>{clearTimeout(timer);reject(Error('底片解码失败。'))};
    });
    if(!Number.isFinite(el.duration))throw Error('视频缺少时长信息。');
    return {width:el.videoWidth,height:el.videoHeight,duration:el.duration,fps:30,audio:false,estimated:true};
  }finally{
    if(video){el.pause();el.removeAttribute('src');el.load();}
    if(file)URL.revokeObjectURL(url);
  }
}

// Zero-mean high-pass template matching for a selected light or reticle.
// No assumed icon, colour, filename or fixed radius in source pixels.
export class MarkerTracker {
  constructor(width,height,point,radius=24){
    this.w=width;this.h=height;
    this.x=point[0]*width/1280;this.y=point[1]*height/720;
    this.r=clamp(Math.round(radius*width/1280),5,45);
    this.gray=new Uint8Array(width*height);this.lap=new Int16Array(width*height);
    this.dx=this.dy=this.lost=0;
  }
  detect(bytes){
    const {gray:g,lap:l,w,h,r}=this;
    for(let i=0;i<g.length;i++){const k=i*4;g[i]=(bytes[k]*3+bytes[k+1]*5+bytes[k+2]) / 9;}
    const offset=3*w;
    for(let i=offset+3;i<l.length-offset-3;i++)l[i]=4*g[i]-g[i-3]-g[i+3]-g[i-offset]-g[i+offset];
    const margin=r+4;
    if(!this.taps){
      const x=clamp(Math.round(this.x),margin,w-margin),y=clamp(Math.round(this.y),margin,h-margin);
      const candidates=[];
      for(let j=-r;j<=r;j++)for(let i=-r;i<=r;i++){
        if(i*i+j*j>r*r)continue;
        const d=j*w+i,v=l[y*w+x+d];
        candidates.push({d,v});
      }
      this.cx=g[y*w+x];
      const ordered=candidates.sort((a,b)=>Math.abs(b.v)-Math.abs(a.v));
      this.taps=[...ordered.slice(0,66),...ordered.filter(p=>p.v<0).slice(0,34),
        ...ordered.slice(68).filter((p,i)=>i%Math.max(1,Math.floor(ordered.length/92))===0)];
      const mean=this.taps.reduce((s,p)=>s+p.v,0)/this.taps.length;
      this.taps=this.taps.map(p=>({...p,v:p.v-mean}));
      this.norm=Math.sqrt(this.taps.reduce((s,p)=>s+p.v*p.v,0));
      if(Math.abs(x-this.x)>2||Math.abs(y-this.y)>2)throw Error('标记太靠近画面边缘，请向内选取。');
      if(this.norm<143)throw Error('所选位置对比度太低，请点选有轮廓的标记。');
      this.x=x;this.y=y;return [1280*x/w,720*y/h,1];
    }
    const radius=Math.round((this.lost?128:65)*w/1280);
    const x0=Math.round(this.x+this.dx),y0=Math.round(this.y+this.dy);
    let bx=x0,by=y0,best=-1,confidence=-1;
    const search=(x1,y1,x2,y2,step)=>{
      for(let y=Math.max(margin,y1);y<=Math.min(h-margin-1,y2);y+=step){
        for(let x=Math.max(margin,x1);x<=Math.min(w-margin-1,x2);x+=step){
          const k=y*w+x;
          if(Math.abs(g[k]-this.cx)>46)continue;
          let dot=0,len=0,sum=0;
          for(let j=0;j<this.taps.length;j++){
            const a=this.taps[j],z=l[k+a.d];dot+=z*a.v;len+=z*z;sum+=z;
          }
          len=Math.max(0,len-sum*sum/this.taps.length);
          const c=dot/(this.norm*Math.sqrt(len+2600));
          const val=c-.14*((x-x0)**2+(y-y0)**2)/(radius*radius)-Math.abs(g[k]-this.cx)*.003;
          if(val>best){best=val;bx=x;by=y;confidence=c;}
        }
      }
    };
    search(x0-radius,y0-radius,x0+radius,y0+radius,1);
    search(bx-3,by-3,bx+3,by+3,1);
    if(confidence<.51){this.dx=this.dy=0;this.lost++;return null;}
    this.dx=this.dx*.28+(bx-this.x)*.72;this.dy=this.dy*.28+(by-this.y)*.72;
    this.x=bx;this.y=by;this.lost=0;
    return [1280*bx/w,720*by/h,confidence];
  }
}

// Replace observations only inside the working interval. A cut is not a long
// straight brush mark: unsampled time between two takes remains non-emitting.
function joinGaps(list) {
  const out=[];
  for(const [start,end] of list.filter(([a,b])=>b>=a).sort((a,b)=>a[0]-b[0])){
    const tail=out.at(-1);
    if(tail&&start<=tail[1]+.0001)tail[1]=Math.max(tail[1],end);
    else out.push([start,end]);
  }
  return out;
}
export function spliceTrack(original,replacement,{start,end,marker=false}) {
  if(original.practice||original.tipManual&&!original.tipKeys?.length)return replacement;
  const fps=replacement.fps,epsilon=.49/fps;
  const old=original.tipManual?evaluatedGesture(original):original;
  const oldStart=Math.round(old.tipStart*fps/old.fps);
  const oldEnd=Math.round((old.tipStart+old.tip.length-1)*fps/old.fps);
  const cutStart=Math.round(start*fps),cutEnd=Math.round(end*fps);
  const from=replacement.tipStart,to=from+replacement.tip.length-1;
  const first=oldStart<cutStart?oldStart:from,last=oldEnd>cutEnd?oldEnd:to;
  const outside=t=>t<start-epsilon||t>end+epsilon;
  const keep=rows=>rows?.filter(r=>outside(r[0]))||[];
  const tip=Array.from({length:last-first+1},(_,k)=>{
    const f=k+first;
    if(f>=from&&f<=to)return replacement.tip[f-from];
    if(f>=oldStart&&f<=oldEnd&&(f<cutStart||f>cutEnd))return waterSample(old,'tip',f/fps);
    return f<from?replacement.tip[0]:replacement.tip.at(-1);
  });
  const gaps=[...(replacement.gaps||[])];
  for(const [a,b] of old.gaps||[]){
    if(a<start-epsilon)gaps.push([a,Math.min(b,start-epsilon)]);
    if(b>end+epsilon)gaps.push([Math.max(a,end+epsilon),b]);
  }
  if(first<from&&Math.min(cutStart-1,oldEnd)+1<from)gaps.push([(Math.min(cutStart-1,oldEnd)+.5)/fps,(from-.5)/fps]);
  if(last>to&&Math.max(cutEnd+1,oldStart)-1>to)gaps.push([(to+.5)/fps,(Math.max(cutEnd+1,oldStart)-.5)/fps]);
  const result={...replacement,tipStart:first,tip,tipKeys:keep(old.tipKeys),gaps:joinGaps(gaps)};
  if(!marker){
    for(const key of ['palm','hands','outlines']){
      const prior=original.palmManual&&key==='palm'?original.palmKeys:original[key];
      result[key]=[...keep(prior),...(replacement[key]||[])].sort((a,b)=>a[0]-b[0]);
    }
    result.palmKeys=keep(original.palmKeys);
  }
  return normalizeWaterGesture(result);
}

export function solveGesture(g,rows,{fps,start,end,marker=false,merge=false}){
  const good=rows.filter(r=>r.tip);
  if(good.length<2)throw Error('没有找到可连续跟踪的目标，原轨迹未改动。请缩小区间、改用标记跟踪或手动点选。');
  const first=Math.round(good[0].t*fps),last=Math.round(good.at(-1).t*fps);
  const gaps=[];
  const cadence=(rows.at(-1).t-rows[0].t)/Math.max(1,rows.length-1);
  if(good[0].t-start>.16)gaps.push([start,good[0].t-.5/fps]);
  for(let i=1;i<good.length;i++){
    const a=good[i-1].t,b=good[i].t;
    if(b-a>Math.max(.175,cadence*2.5))gaps.push([a+.5/fps,b-.5/fps]);
  }
  if(end-good.at(-1).t>.16)gaps.push([good.at(-1).t+.5/fps,end]);
  let j=1;
  const tip=Array.from({length:1+last-first},(_,i)=>{
    const t=(i+first)/fps;
    while(j<good.length-1&&good[j].t<t)j++;
    const a=good[j-1],b=good[j],m=clamp((t-a.t)/(b.t-a.t),0,1);
    return a.tip.map((v,k)=>round(v+(b.tip[k]-v)*m));
  });
  const base={...g,fps,tipStart:first,tip,tipManual:false,tipKeys:[],practice:false,gaps};
  if(fps!==g.fps){
    base.planeStart=Math.round(g.planeStart/g.fps*fps);
    base.plane=Array.from({length:1+Math.round((g.plane.length-1)*fps/g.fps)},(_,i)=>waterSample(g,'plane',(base.planeStart+i)/fps));
  }
  if(!marker){
    base.palm=good.map(r=>[r.t,...r.palm.map(round)]);
    base.hands=good.filter(r=>r.joints).map(r=>[r.t,...r.joints.flat().map(round)]);
    base.outlines=good.filter(r=>r.outline).map(r=>[r.t,...r.outline.flat().map(round)]);
    base.palmKeys=[];base.palmManual=false;
  }
  const track=normalizeWaterGesture(base);
  return {gesture:merge?spliceTrack(g,track,{start,end,marker}):track,detected:good.length,total:rows.length,gaps};
}

export async function analyzeGesture({asset,video,gesture,range,mode,signal,point,width,height,fit='contain',fps,offset=0,merge=false,onProgress}){
  const api=window.electronAPI, useNative=!!api?.startCompositeScan;
  const board=mode==='board',marker=mode==='marker'||board;
  if(!video)throw Error('请先选择视频底片。');
  const step=Math.max(1,Math.ceil(fps/(marker?30:15)));
  const factor=(marker?960:768)/Math.max(width,height);
  const w=Math.max(16,2*Math.round(width*factor/2)),h=Math.max(16,2*Math.round(height*factor/2));
  const options={width:w,height:h,fps,step,start:range.start,count:Math.ceil(range.frames/step),fit};
  const image=document.createElement('canvas');image.width=w;image.height=h;
  const ctx=image.getContext('2d',{willReadFrequently:true});
  const scale=fit==='cover'?Math.max(w/video.videoWidth,h/video.videoHeight):Math.min(w/video.videoWidth,h/video.videoHeight);
  const dw=fit==='stretch'?w:video.videoWidth*scale,dh=fit==='stretch'?h:video.videoHeight*scale;
  const rows=[],samples=[];
  let hand,job;
  const abort=()=>{if(signal.aborted)throw Error('分析已取消，原轨迹未改动。')};
  const stop=()=>{if(job)api.stopCompositeScan(job.id).catch(()=>{})};
  signal.addEventListener('abort',stop,{once:true});
  const close=async()=>{if(job)await api.stopCompositeScan(job.id).catch(()=>{});job=null;};
  const iterate=async (process,readPixels,pass)=>{
    abort();
    if(useNative)job=await api.startCompositeScan({asset:mediaSource(asset),options});
    abort();
    try {
      for(let i=0;i<options.count;i++){
        abort();
        const t=range.start+i*step/fps,time=t+offset;
        let bytes;
        if(job){
          bytes=await api.readCompositeScan(job.id);if(!bytes)break;
          if(!readPixels)ctx.putImageData(new ImageData(new Uint8ClampedArray(bytes.buffer,bytes.byteOffset,bytes.byteLength),w,h),0,0);
        }else{
          await seek(video,t);ctx.clearRect(0,0,w,h);ctx.drawImage(video,(w-dw)/2,(h-dh)/2,dw,dh);
          bytes=ctx.getImageData(0,0,w,h).data;
        }
        const m=waterSample(gesture,'plane',time);
        const row=process(i,bytes,m,time);
        if(row)rows.push({t:time,...row});
        if(i%3===0||i===options.count-1){onProgress(i+1,options.count,pass);await new Promise(r=>setTimeout(r,0));}
      }
    }finally{await close();}
  };
  try{
    abort();
    let method=marker?'标记':'手部';
    if(board){
      const pair=point.map(p=>new MarkerTracker(w,h,p,25));
      await iterate((i,bytes)=>{
        const found=pair.map(tracker=>tracker.detect(bytes));
        return found.every(Boolean)?{pair:found.map(p=>p.slice(0,2))}:{};
      },true,'跟踪画布双锚点');
      abort();
      return {...solveBoardMotion(gesture,rows),method:'画布'};
    }else if(marker){
      const tracker=new MarkerTracker(w,h,point);
      await iterate((i,bytes,m)=>{
        const result=tracker.detect(bytes);
        return result?{tip:screenToPlate(result,m)}:{};
      },true,method);
    }else{
      const forceSurface=mode==='right'||mode==='left';
      if(!forceSurface){
        try{hand=await createTracker();}
        catch(error){
          if(mode==='joints')throw Error('本地手部模型启动失败，请检查安装文件或选亮底手套模式。');
          // Some machines cannot initialize the landmark runtime. The bright
          // fixed-camera fallback needs no model, network or external process.
          hand=null;
        }
      }
      await iterate((i,bytes,m)=>{
        if(i%Math.max(1,Math.floor(options.count/14))===0)samples.push(backdropFrame(bytes));
        if(!hand)return {};
        const points=hand.detectForVideo(image,Math.round(i*step*1000/fps)+1).landmarks[0];
        if(points?.length!==21)return {};
        const joints=points.map(p=>screenToPlate([p.x*1280,p.y*720],m));
        const palm=[0,1].map(k=>(joints[0][k]+joints[5][k]+joints[9][k]+joints[13][k]+joints[17][k])/5);
        return {tip:joints[8],palm,joints};
      },!hand,!hand?'分析固定背景':'识别手部');
      const primary=rows.filter(x=>x.tip).length;
      if(forceSurface||(mode!=='joints'&&primary<.42*rows.length)){
        const assist=new ContourAssist(w,h,samples,gesture.bounds,forceSurface?mode:'auto');
        const fallback=[];
        if(assist.level>=122)await iterate((i,bytes,m,t)=>{
          const a=assist.detect(bytes,point);
          if(!a){fallback.push({t});return;}
          fallback.push({t,tip:screenToPlate(a.tip,m),palm:screenToPlate(a.palm,m),
            outline:a.outline?.map(q=>screenToPlate(q,m))});
        },true,'估计亮底手套轮廓');
        if(fallback.filter(p=>p.tip).length>Math.max(1,primary)){
          rows.length=0;rows.push(...fallback);method='轮廓估计';
          smoothSpikes(rows);
        }
      }
    }
    abort();
    return {...solveGesture(gesture,rows,{fps,start:range.start+offset,end:range.end+offset,marker,merge}),method};
  }catch(e){
    abort();throw e;
  }finally{
    signal.removeEventListener('abort',stop);
    await close();hand?.close();
  }
}

function smoothSpikes(rows){
  for(const name of ['tip','palm']){
    const copy=rows.map(q=>q[name]);
    for(let i=1;i<rows.length-1;i++){
      const a=copy[i-1],v=copy[i],b=copy[i+1];
      if(!a||!b||!v)continue;
      const mid=[.5*(a[0]+b[0]),.5*(a[1]+b[1])];
      const deviation=Math.hypot(v[0]-mid[0],v[1]-mid[1]);
      const span=Math.hypot(a[0]-b[0],a[1]-b[1]);
      const weight=deviation>Math.max(16,.77*span)?.88:span>48?.21:.47;
      rows[i][name]=v.map((z,j)=>z+weight*(mid[j]-z));
    }
  }
}
