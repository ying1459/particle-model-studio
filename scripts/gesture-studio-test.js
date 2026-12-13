import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ffmpeg from 'ffmpeg-static';
import { CompositeSampler, inspectMovie, readMovieInfo } from '../electron/composite-sampler.js';
import { CompositeBundle } from '../electron/composite-bundle.js';
import { compileCompositeGraph, normalizeCompositeParams } from '../src/core/live-composite-graph.js';
import {
  activeRepairs, addRepair, applyRecipe, chooseLook, createRecipe, deliveryDocument, evaluatedGesture, fitCues,
  fitStage, inferOrbit, localCanvasRect, makeGestureScene, markGesture, parseRecipe,
  pinCue, plateToScreen, rectFromPoints, retimeGesture, rigRange, screenToPlate
} from '../src/core/gesture-authoring.js';
import {
  normalizeWaterGesture, EXAMPLE_WATER_GESTURE as example, waterSample, waterStroke
} from '../src/core/water-gesture.js';
import { handAt } from '../src/core/gesture-joint-matte.js';
import { MatteCleanup } from '../src/core/gesture-matte-cleanup.js';
import { MarkerTracker, solveGesture, spliceTrack } from '../src/core/gesture-scanner.js';
import { solvePair, solveBoardMotion, reprojectGesture } from '../src/core/gesture-plane.js';

const plate={id:'clip1',extension:'mp4',name:'untitled.mp4'};
const make=(options={},info={})=>makeGestureScene(plate,{width:1280,height:720,duration:10,fps:30,...info},options);
const brush=scene=>scene.graph.nodes.find(n=>n.type==='waterbrush').params;
const near=(a,b,delta=1e-6)=>assert(Math.abs(a-b)<=delta,String(a)+' ≠ '+String(b));
const point=(a,b,d)=>a.forEach((v,i)=>near(v,b[i],d));

test('a standalone shot is ready to draw with no model, demo motion, or fake reticle',()=>{
  const doc=make(),p=brush(doc);
  assert(doc.openOnLoad&&doc.standalone&&doc.previewOnly&&doc.keepAudio);
  assert.equal(doc.assets.length,1);assert.equal(p.mode,'follow');
  assert.equal(p.reticle,'off');assert(p.gesture.tipManual&&!p.gesture.tipKeys?.length);
  assert.deepEqual(compileCompositeGraph(doc.graph).order.map(n=>n.id),['plate','fx-preview','mix','output']);
  const demo=make({mode:'sequence',mask:{id:'holdout',extension:'mov'}});
  assert(brush(demo).gesture.practice);
  assert.equal(compileCompositeGraph(demo.graph).input('fx-preview','mask'),'glove');
  assert.equal(normalizeCompositeParams('waterbrush').reticle,'on','legacy HUD shots retain their original knockout');
});
test('camera formats and fractional frame rates produce a bounded, even raster with inclusive in and out points',()=>{
  const fps=30000/1001;
  const doc=make({}, {width:2161,height:3841,fps,duration:72.06,audio:false});
  assert(doc.width<=2160&&doc.height<=3840&&doc.width%2===0&&doc.height%2===0&&!doc.keepAudio);
  near(doc.fps,fps);
  assert.equal(rigRange(doc.duration,fps,[12/fps,24/fps]).frames,13);
  assert.equal(rigRange(doc.duration,fps,[-9,999]).frames,Math.round(72.06*fps));
  assert.equal(rigRange(10,30,[2,1]).frames,1);
  const max=make({}, {fps:120,duration:200,width:9000,height:6000});
  assert(max.width*max.height<=3840*2160&&max.duration===120&&max.fps===60);
  assert.deepEqual(localCanvasRect({width:1200,height:900},16/9),{x:0,y:112.5,width:1200,height:675});
});
test('delivery excludes unused footage while the editable graph and retained matte remain intact',()=>{
  const scene=make({mask:{id:'hand',extension:'mp4'}});
  scene.assets.push({id:'unused',extension:'webm'});
  scene.graph.nodes.push({id:'prior',type:'media',params:{asset:'unused'}});
  const copy=deliveryDocument(scene,compileCompositeGraph(scene.graph));
  assert.deepEqual(copy.assets.map(a=>a.id),['clip1','hand']);
  assert.equal(scene.assets.length,3);assert.equal(scene.graph.nodes.length,6);
  assert.equal(copy.graph.nodes.length,5);assert(compileCompositeGraph(copy.graph).order.length===5);
});
test('pinning beats redistributes only unlocked neighbours, without moving observations',()=>{
  const g=brush(make({mode:'sequence'})).gesture;
  const a=pinCue(g,4,4.1),b=pinCue(a,10,7.1),c=pinCue(b,7,5.2);
  assert.deepEqual(c.pins,[4,7,10]);
  assert.equal(c.cues[4],4.1);assert.equal(c.cues[10],7.1);
  assert.deepEqual(c.cues.slice(0,5),a.cues.slice(0,5));
  assert.deepEqual(c.cues.slice(10),b.cues.slice(10));assert.deepEqual(c.tip,g.tip);
  assert(c.cues.every((v,i,q)=>i===0||q[i-1]<v));
  assert.throws(()=>pinCue(c,5,4.1));assert.throws(()=>pinCue(c,8,7.1));
  assert.throws(()=>retimeGesture(c,5,c.cues[5]+.001,{ripple:true}));
  const d=pinCue(c,0,1);assert.equal(d.cues[0],1);assert.equal(d.cues[4],4.1);
  const remap=fitCues(3,14,c.cues);near(remap[0],3);near(remap.at(-1),14);
  assert.throws(()=>fitCues(2,1));assert.throws(()=>fitCues(0,4,[1,1,1]));
});
test('look sharing whitelists only water settings and normalized rhythm, never paths, masks or tracking',()=>{
  const source=brush(make({mode:'sequence'}));
  source.gesture=pinCue(source.gesture,4,2.4);source.gesture.tipKeys=[[0,99,202]];
  source.deep='#2c6d88';source.seed=110;source.offset=3;source.sourcePath='private-file';
  const recipe=createRecipe(source);
  assert(!/private-file|tipKeys|plate|gesture":|bounds|offset|plane|palm/.test(JSON.stringify(recipe)));
  const next=brush(make({mode:'sequence',recipe},{duration:20}));
  assert.equal(next.deep,source.deep);assert.equal(next.seed,110);near(next.gesture.cues[4],4.8);
  assert.equal(next.offset,0);assert(!next.gesture.tipKeys);
  assert.equal(applyRecipe(next,recipe).gesture,undefined);
  const loaded=applyRecipe(next,JSON.stringify(recipe),{timing:true});
  assert.deepEqual(loaded.gesture.tip,next.gesture.tip);
  assert.throws(()=>parseRecipe({...recipe,look:{...recipe.look,deep:'red'}}));
  assert.throws(()=>parseRecipe({...recipe,rhythm:recipe.rhythm.slice().reverse()}));
  assert.throws(()=>parseRecipe({...recipe,look:{...recipe.look,bloom:-1}}));
});
test('median plate light ignores transparent pixels and isolates daylight, low-key and haze looks',()=>{
  const pixels=y=>Uint8Array.from(Array.from({length:12},()=>[y,y,y,255]).flat());
  assert.equal(chooseLook(pixels(212)).key,'daylight');assert.equal(chooseLook(pixels(40)).key,'blue');
  assert.equal(chooseLook(pixels(135)).key,'ink');assert.throws(()=>chooseLook(new Uint8Array(8)));
});
test('replacing a manual key is frame-aware; measured corrections are local and non-destructive',()=>{
  const empty=brush(make()).gesture;
  let g=markGesture(empty,'tip',.5,[22,55]);
  g=markGesture(g,'tip',1.5,[322,155]);g=markGesture(g,'tip',1.5,[222,155]);
  const e=evaluatedGesture(g);assert.equal(g.tipKeys.length,2);assert.equal(e.tipStart,15);
  point(waterSample(e,'tip',1),[122,105]);
  const before=structuredClone(example),corrected=markGesture(example,'tip',1,[750,321]),after=evaluatedGesture(corrected);
  point(after.tip[30],[750,321]);point(after.tip[10],example.tip[10]);point(after.tip[70],example.tip[70]);
  assert.deepEqual(example,before);
  const fixed=markGesture(example,'palm',2,[300,200]);
  assert(evaluatedGesture(fixed).palm.some(([t,x,y])=>t===2&&x===300&&y===200));
});
test('a lost marker pauses emission; one correction does not silently validate seconds of missing motion',()=>{
  const rows=Array.from({length:61},(_,i)=>({t:i/30,tip:(i<5||i>54)?[100+i*4,200+i*3]:null}));
  const {gesture,gaps}=solveGesture(example,rows,{fps:30,start:0,end:2,marker:true});
  assert.equal(gaps.length,1);
  const e=evaluatedGesture(markGesture(gesture,'tip',1,[220,300]));assert.equal(e.gaps.length,2);
  assert(e.gaps[0][1]<1&&e.gaps[1][0]>1);
  const stroke=waterStroke(e,256,true);
  assert(stroke.data.some((v,i)=>i%4===3&&v===0));assert(stroke.data.some((v,i)=>i%4===3&&v===1));
  assert.throws(()=>solveGesture(example,rows.slice(9,13),{fps:30,start:0,end:2,marker:true}));
});
test('local reanalysis keeps outside strokes, edits and palm observations; unsampled intervals remain empty',()=>{
  const g=normalizeWaterGesture({fps:10,tipStart:0,tip:Array.from({length:31},(_,i)=>[i,2*i]),
    palm:[[0,1,2],[1.5,3,4],[3,5,6]],tipKeys:[[0,4,5],[1.5,9,9],[3,30,60]],gaps:[[.1,.3],[1,1.5]]});
  const rows=Array.from({length:11},(_,i)=>({t:1+i/10,tip:[52,53+i],palm:[10,20]}));
  const {gesture:e}=solveGesture(g,rows,{fps:10,start:1,end:2,merge:true});
  assert.deepEqual(e.tip[6],g.tip[6]);assert.deepEqual(e.tip[17],[52,60]);assert.deepEqual(e.tip[27],g.tip[27]);
  assert.equal(e.palm.length,13);assert.equal(e.tipKeys.length,2);assert.deepEqual(e.gaps,[[.1,.3]]);
  const outside=normalizeWaterGesture({fps:10,tipStart:47,tip:[[100,200],[104,220]]});
  const joined=spliceTrack(g,outside,{start:4.7,end:4.8,marker:true});
  assert.deepEqual(joined.tip.at(-1),[104,220]);assert(joined.gaps.some(([a,b])=>a<4&&b>4));
});
test('a traced orbit fits to its measured bounds and a framed canvas drives the same wave transform',()=>{
  const arc=Array.from({length:90},(_,i)=>[504+180*Math.cos(i*Math.PI/45),305+90*Math.sin(i*Math.PI/45)]);
  const g=normalizeWaterGesture({fps:30,tip:arc}),orbit=inferOrbit(g,0,3);
  point(orbit,[504,305,180,90],2.5);
  const r=rectFromPoints([977,554],[282,90]);assert.deepEqual(fitStage(g,r).stage,[1,1,0,0]);
  assert.throws(()=>rectFromPoints([0,0],[4,5]));
});
test('repair strokes follow plate coordinates, round-trip, and never leak into a neighbouring frame',()=>{
  const g=normalizeWaterGesture({...example,plane:[[2,0,3,6]]});
  const a=addRepair(g,'cover',[[23,46],[23,46]],1,{radius:12,span:0,follow:false});
  const b=addRepair(a,'reveal',[[60,70],[80,70]],1,{radius:10,span:2/30,follow:true});
  assert.deepEqual(a.patches[0].points,[[10,20]]);
  assert.equal(activeRepairs(b,1).length,2);
  assert.equal(activeRepairs(b,1+1/30).length,1);assert.equal(activeRepairs(b,1-3/30).length,0);
  assert.deepEqual(normalizeWaterGesture(JSON.stringify(b)),b);
  for(const x of [{span:-1},{radius:0},{action:'none'},{points:[]},{points:[[NaN,1]]}])
    assert.throws(()=>normalizeWaterGesture({...b,patches:[{...a.patches[0],...x}]}));
  assert.throws(()=>normalizeWaterGesture({...b,pins:[20]}));
});
test('hand mattes interpolate only over short gaps',()=>{
  assert.deepEqual(handAt([[0,10,30],[.2,20,50]],.1),[15,40]);
  assert.equal(handAt([[0,1,3],[2,1,3]],1),null);
  assert.equal(handAt([[.4,2,1]],0),null);
});
test('light-glove cleanup fills enclosed fabric, keeps open finger gaps, prunes noise and resets between frames',()=>{
  const w=181,h=135,matte=new MatteCleanup(w,h);
  const put=(x,y,value)=>matte.rgba[4*(y*w+x)]=value;
  for(let y=25;y<h;y++)for(let x=48;x<128;x++){
    const gap=x>73&&x<94&&y<61;
    const hole=x>84&&x<99&&y>76&&y<90;
    if(!gap&&!hole)put(x,y,255);
  }
  for(let y=6;y<9;y++)for(let x=6;x<9;x++)put(x,y,255);
  const result=matte.process(),at=(x,y)=>result[y*w+x];
  assert.equal(at(7,7),0);assert.equal(at(90,83),255);
  assert.equal(at(83,43),0);assert.equal(at(64,43),255);assert.equal(at(100,h-1),255);
  matte.rgba.fill(0);assert(matte.process().every(v=>!v));
  matte.rgba.fill(255);assert(matte.process().every(v=>v===255));
  assert.throws(()=>new MatteCleanup(2000,100));
});
test('two-point camera motion reprojects all observed channels without shifting screen contact',()=>{
  const m=[.9,.1,15,-10],pair=[[120,100],[880,205]];
  const screen=pair.map(p=>plateToScreen(p,m));
  point(solvePair(pair,screen),m);
  point(screenToPlate(screen[1],m),pair[1]);assert.throws(()=>screenToPlate([0,0],[0,0,0,0]));
  let g=normalizeWaterGesture({fps:30,tip:pair,palm:[[0,500,450]],tipKeys:[[1,300,250]],hands:[[0,...Array(42).fill(60)]]});
  g=addRepair(g,'cover',[[90,140]],1,{radius:4,span:0,follow:true});
  const e=reprojectGesture(g,[m]);
  point(plateToScreen(e.tip[0],m),g.tip[0]);point(plateToScreen(e.tipKeys[0].slice(1),m),[300,250]);
  point(plateToScreen(e.patches[0].points[0],m),[90,140]);
  point(plateToScreen(e.hands[0].slice(1,3),m),[60,60]);
  const frames=Array.from({length:31},(_,i)=>({t:i/30,pair:i===10?null:pair.map(([x,y])=>[x+i,y-i])}));
  const solved=solveBoardMotion(g,frames);assert.equal(solved.detected,30);
  point(solved.gesture.plane[10],[1,0,10,-10]);
  assert.throws(()=>solveBoardMotion(g,frames.map((f,i)=>i>4?{t:f.t}:f)));
});
test('marker tracking follows an arbitrary detailed feature and reports plateaus rather than hallucinating a point',()=>{
  const w=320,h=180;
  const frame=(x,y)=>{
    const data=new Uint8Array(w*h*4).fill(177);
    for(let j=-6;j<=6;j++)for(let i=-6;i<=6;i++){
      const r=Math.hypot(i,j);if(r>6)continue;
      const index=((y+j)*w+x+i)*4;data.fill(r>=4?16:i>0?234:121,index,index+3);
    }
    return data;
  };
  const tracker=new MarkerTracker(w,h,[280,320]);
  for(let i=0;i<20;i++)point(tracker.detect(frame(70+2*i,80+i)).slice(0,2),[(70+2*i)*4,(80+i)*4]);
  const blank=new Uint8Array(w*h*4).fill(127);
  assert.equal(tracker.detect(blank),null);
  assert.throws(()=>new MarkerTracker(w,h,[300,300]).detect(blank));
});

async function temp(t){
  const dir=await mkdtemp(path.join(tmpdir(),'pms-studio-'));
  t.after(async()=>{for(const name of await readdir(dir))await rm(path.join(dir,name));await rmdir(dir);});
  return dir;
}
function ff(args){
  const result=spawnSync(ffmpeg,['-loglevel','error','-nostdin','-y',...args],{windowsHide:true,timeout:20000,maxBuffer:4e6});
  assert.equal(result.status,0,result.stderr.toString());
  return result.stdout;
}
test('frame-count metadata respects camera rotation, 29.97 FPS and a longer audio stream',()=>{
  const meta='Duration: 00:00:05.03\nStream #0:0: Video: h264, yuv420p, 1920x1080, 29.97 fps, 29.97 tbr\nrotation of -90 degrees\nStream #0:1: Audio: aac\nOutput stream #0:0 (video): 150 packets muxed';
  const m=readMovieInfo(meta);
  assert.equal(m.width,1080);assert.equal(m.height,1920);
  near(m.fps,30000/1001);near(m.duration*m.fps,150);
  assert(m.constantRate&&m.audio);assert.throws(()=>readMovieInfo('empty'));
});
test('native sequential decode starts on the same frame as the full take, respects job ownership, and cleans up on abort',async t=>{
  const dir=await temp(t),file=path.join(dir,'plate.mp4'),sampler=new CompositeSampler(ffmpeg);
  t.after(async()=>sampler.cancelOwner('edit'));
  ff(['-f','lavfi','-i','testsrc2=s=96x64:r=30:d=1','-f','lavfi','-i','sine=duration=1.018','-c:v','libx264','-g','30','-c:a','aac',file]);
  const source={registeredPath:file};
  const info=await inspectMovie(ffmpeg,source);
  assert.equal(info.duration,1);assert(info.audio&&info.constantRate);
  const options={width:96,height:64,fps:30,step:1,start:13/30,count:10};
  const data=ff(['-i',file,'-an','-filter_threads','2','-vf','scale=out_range=full:flags=accurate_rnd+full_chroma_int','-pix_fmt','rgba','-f','rawvideo','pipe:1']);
  const job=await sampler.start('edit',source,options,true);
  await assert.rejects(sampler.read('another',job.id));
  const bytes=96*64*4;
  for(let i=13;i<23;i++){
    const a=await sampler.read('edit',job.id);
    assert(Buffer.from(a).equals(data.subarray(i*bytes,(i+1)*bytes)),'decoded frame '+i);
  }
  assert.equal(await sampler.read('edit',job.id),null);await sampler.stop('edit',job.id);
  assert((await sampler.start('edit',source,{...options,fps:24},true)).fallback);
  assert.equal(sampler.jobs.size,0);
  const embedded={dataUrl:'data:video/mp4;base64,'+(await readFile(file)).toString('base64')};
  const scan=await sampler.start('edit',embedded,{...options,width:48,height:32,step:2});
  const temporary=sampler.jobs.get('edit').source.file;
  assert.equal((await sampler.read('edit',scan.id)).byteLength,48*32*4);
  await sampler.stop('edit',scan.id);
  await assert.rejects(readFile(temporary),{code:'ENOENT'});
  await assert.rejects(sampler.start('edit',{dataUrl:'data:video/mp4;base64,QQ=='},options));
  await assert.rejects(sampler.start('edit',source,{...options,width:3000}));
  assert.equal(sampler.jobs.size,0);
});
test('bundling stages files privately, enforces frame order, and never replaces a destination on cancel or failure',async t=>{
  const dir=await temp(t),zip=path.join(dir,'delivery.zip');await writeFile(zip,'original');
  const doc=make({}, {width:64,height:32,duration:1,fps:4});
  const cfg={width:64,height:32,frames:4,fps:4,path:zip,alpha:true};
  const bundle=new CompositeBundle(ffmpeg,{writeProject:(file,d)=>writeFile(file,JSON.stringify(d))});
  t.after(()=>bundle.cancelOwner(22));
  const data=new Uint8Array(64*32*4).fill(145);
  const write=(id,index)=>bundle.write(22,{id,index,color:data,alpha:data});
  const a=await bundle.begin(22,cfg,doc);
  await assert.rejects(write(a.id,1));await assert.rejects(bundle.cancel(3,a.id));
  await write(a.id,0);await bundle.cancel(22,a.id);
  assert.equal((await readFile(zip,'utf8')),'original');
  const b=await bundle.begin(22,cfg,doc);
  await write(b.id,0);await assert.rejects(bundle.finish(22,b.id));
  assert.equal(await readFile(zip,'utf8'),'original');
  assert.deepEqual(await readdir(dir),['delivery.zip']);
  const c=await bundle.begin(22,cfg,doc);
  for(let i=0;i<cfg.frames;i++)await write(c.id,i);
  const output=await bundle.finish(22,c.id);
  const bytes=await readFile(zip);
  assert.equal(output.bytes,bytes.length);
  for(const name of ['01_成片.mp4','02_合成工程.pms','03_透明层.mov','交接说明.txt','SHA256.txt'])
    assert(bytes.includes(Buffer.from('实景合成/'+name)));
  assert.equal(bundle.jobs.size,0);assert.equal(bundle.encoder.jobs.size,0);
  assert.deepEqual(await readdir(dir),['delivery.zip']);
});
