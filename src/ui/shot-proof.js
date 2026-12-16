import { lightVariant,lightWarnings } from '../core/light-study.js';
import { sceneTimeline } from '../core/studio-transport.js';
import { shotMoments } from '../core/shot-moments.js';
import { sceneSummary } from '../core/shot-director.js';

function tones(ctx,x,y,w,h){
  const data=ctx.getImageData(x,y,w,h).data;
  let total=0,black=0,white=0,n=0,sumSquares=0;
  const stride=Math.max(1,Math.floor(w*h/180000));
  for(let i=0;i<data.length;i+=stride*4){
    const v=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2];
    total+=v;sumSquares+=v*v;n++;
    if(v<7)black++;
    if(v>249)white++;
  }
  const round=v=>Number(v.toFixed(4)),mean=total/n;
  return {mean:round(mean/255),contrast:round(Math.sqrt(Math.max(0,sumSquares/n-mean*mean))/255),black:round(black/n),white:round(white/n)};
}

// Use the real renderer at sampled times. A sheet must be deterministic and
// must not edit the playhead, orbit pose, camera keys or project resolution.
export function renderShotProof(engine,canvas,recipe,params={}) {
  const grid=sceneTimeline(recipe.duration,recipe.fps);
  let moments;
  if(params.moments){
    if(params.frames||params.subject||params.looks)throw Error('动作检查和指定帧、单件或试光请分开使用。');
    let simulation;
    if(recipe.objects.some(o=>o.visible&&o.buoy?.release==='ballistic')){
      engine.render(recipe,grid.lastTime,320,Math.max(2,Math.min(720,Math.round(320*recipe.height/recipe.width))),{output:true});
      simulation=engine.stats()?.dynamics;
    }
    moments=shotMoments(recipe,simulation);
  }
  const times=moments?.map(m=>m.frame)||params.frames||[grid.frameAt(recipe.seconds)];
  const frames=params.looks?params.looks.map(()=>times[0]):times;
  const multiple=frames.length>1;
  if (!frames.length || frames.length>9 || frames.some(f=>!Number.isInteger(f)||f<1||f>grid.frames)) {
    throw Error('预览帧号必须在 1 到 '+grid.frames+' 之间，最多九帧。');
  }
  const columns=multiple?Math.ceil(Math.sqrt(frames.length)):1;
  const rows=Math.ceil(frames.length/columns);
  const ratio=params.subject ? .84 : recipe.width/recipe.height;
  const width=params.width??(multiple?1440:960);
  const height=params.height??Math.min(2160,Math.round(width*rows/columns/ratio));
  if (width<128 || height<128 || width>3840 || height>2160 || width*height>3840*2160)throw Error('请将预览画幅限制在 3840 × 2160 以内。');
  const plate=document.createElement('canvas');
  plate.width=width;plate.height=height;
  const ctx=plate.getContext('2d',{alpha:false});
  ctx.fillStyle='#0a0e14';ctx.fillRect(0,0,width,height);
  const cellW=Math.floor(width/columns),cellH=Math.floor(height/rows);
  const innerW=Math.min(cellW,Math.round(cellH*ratio)),innerH=Math.min(cellH,Math.round(innerW/ratio));
  const size=Math.max(9,Math.min(18,Math.round(cellW*.035)));
  ctx.font='600 '+size+'px Segoe UI, sans-serif';
  const summary=sceneSummary(recipe,frames);
  if(params.looks)summary.warnings.push(...lightWarnings(recipe,params.looks));
  const focus=recipe.camera?.follow||recipe.selected;
  const ids=params.subject?[params.subject]:recipe.objects.filter(o=>o.visible&&
    (o.id===focus||o.type==='walker'||o.type==='asset'||o.motion)).map(o=>o.id);
  const bounds=[];
  frames.forEach((frame,i)=>{
    const time=grid.timeAt(frame);
    const x=(i%columns)*cellW+Math.floor((cellW-innerW)/2);
    const y=Math.floor(i/columns)*cellH+Math.floor((cellH-innerH)/2);
    const variant=params.looks?lightVariant(recipe,params.looks[i]):recipe;
    engine.render(variant,time,innerW,innerH,{output:true,subject:params.subject,trial:params.trial});
    const subjects=engine.coverage(ids);
    const physics=engine.stats?.().dynamics;
    ctx.drawImage(canvas,x,y,innerW,innerH);
    const visibility=params.audit&&!params.subject&&focus?engine.visibility?.(focus):null;
    bounds.push({frame,subjects,...(visibility&&{visibility}),tone:tones(ctx,x,y,innerW,innerH),...(physics&&{physics})});
    if (multiple) {
      const label=params.looks?'L'+(i+1)+'    F'+frame:(moments?moments[i].label+'    ':'')+'F'+frame+'   '+time.toFixed(2)+' s';
      ctx.fillStyle='#0d141fd9';ctx.fillRect(x,y,Math.ceil(ctx.measureText(label).width)+16,size+11);
      ctx.fillStyle='#eef4ff';ctx.fillText(label,x+8,y+size+2);
    }
  });
  for(const b of bounds[0]?.physics?.bodies||[]){
    if(b.initialCorrection>.075)summary.warnings.push(b.id+' 初始放置与地面或碰撞体相交，已矫正 '+b.initialCorrection.toFixed(2)+' 米。');
  }
  const subject=recipe.objects.find(o=>o.id===focus);
  if (!params.subject && subject?.visible && subject.type!=='pier') {
    const missing=[],cropped=[],hidden=[];
    for(const sample of bounds) {
      const b=sample.subjects.find(s=>s.id===focus);
      if(sample.visibility?.projected>=20&&sample.visibility.ratio<.1)hidden.push('F'+sample.frame);
      if(!b?.inside)missing.push('F'+sample.frame);
      else if(b.partial)cropped.push('F'+sample.frame);
    }
    if(hidden.length)summary.warnings.push(subject.name+' 在 '+hidden.join('、')+' 被遮挡超过九成。');
    if(missing.length)summary.warnings.push(subject.name+' 在 '+missing.join('、')+' 出画，请检查机位。');
    if(cropped.length)summary.warnings.push(subject.name+' 在 '+cropped.join('、')+' 可能被裁切。');
  }
  return {width,height,frames,bounds,...(moments&&{moments}),subject:params.subject||null,warnings:summary.warnings,dataUrl:plate.toDataURL()};
}
