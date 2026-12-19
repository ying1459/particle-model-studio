import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {rigAssets} from '../electron/rig-assets.js';
import {packPixels,unpackPixels,frameLane} from '../src/core/frame-packet.js';
import {motionFixture} from './motion-fixture.js';
import {mapDimensions,textureLimits,residentBytes,checkMap} from '../src/core/texture-budget.js';
import {motionChunks,joinMotion,motionBytes,motionIndex,streamedMotion} from '../src/core/motion-package.js';
import {streamedPack,imageBytes} from '../src/modeling/motion-stream.js';
import {previewLimit} from '../src/core/preview-budget.js';
import {memoryAllowance,previewHeadroom,changedFrames,previewPlan,previewCache,windowIndices} from '../src/modeling/preview-cache.js';
import {blankModel,makeModelObject} from '../src/core/modeling-recipe.js';
import {sceneTimeline} from '../src/core/studio-transport.js';

test('In-memory packets preserve stride tails, near-black differences, noise and transparency',()=>{
  let seed=4431;
  const random=()=>{seed=(1664525*seed+1013904223)>>>0;return seed/4294967296;};
  for(const pixels of [1,7,8,9,10,14,15,32,101,30015])for(const n of [1,2,4,8,16,32,64,128,256]){
    const image=Uint8Array.from({length:pixels*4},(_,i)=>i%4===3?255:Math.floor(random()*n));
    const source=image.slice();
    const packet=packPixels(image);
    assert.deepEqual(source,image);
    assert.deepEqual(unpackPixels(packet,new Uint8Array(image.length)),source);
  }
  const data=new Uint8Array(512);data[23]=123;assert.equal(packPixels(data),data);
});
test('Reference prediction is reversible on long runs, alpha changes, clipped ends and high-frequency grain',()=>{
  for(const n of [7,8,9,1009,16387]){
    const key=Uint8Array.from({length:4*n},(_,i)=>i%4===3?255:i*97+11);
    const pixels=key.slice();
    for(const gap of [n+1,97,9,3,1]){
      for(let i=gap;i<n;i+=gap){
        pixels[4*i]^=234;pixels[4*i+1]+=i*12;pixels[4*i+2]-=i*235;
      }
      const encoded=packPixels(pixels,key);
      assert.deepEqual(unpackPixels(encoded,new Uint8Array(4*n),key),pixels);
      if(gap>n&&n>1000){
        assert(encoded.byteLength<n*.04);
        assert.throws(()=>unpackPixels(encoded,new Uint8Array(4*n)));
      }
    }
    pixels[3]=0;
    assert.deepEqual(unpackPixels(packPixels(pixels,key),new Uint8Array(4*n),key),pixels);
    pixels[3]=255;key[3]=25;
    assert.deepEqual(unpackPixels(packPixels(pixels,key),new Uint8Array(4*n),key),pixels);
  }
});
test('Preview capacity follows real headroom or a manual request without touching resolution',()=>{
  const MiB=1048576,grid=sceneTimeline(80,60),size={width:1920,height:1080};
  const many={total:16*1024*MiB,free:7*1024*MiB,measured:true};
  const busy={...many,free:1.5*1024*MiB};
  const auto=memoryAllowance(many),limited=memoryAllowance(busy),requested=memoryAllowance(many,2048);
  assert(previewLimit(0)>=3840);
  assert(auto.budget>512*MiB);assert(limited.budget<512*MiB);assert.equal(requested.budget,2048*MiB);
  assert(memoryAllowance(busy,2048).budget<=busy.free-limited.reserve);
  const crowded=memoryAllowance({...many,free:2.5*1024*MiB},1024);
  assert.equal(crowded.budget,1024*MiB);
  assert.equal(crowded.reserve,1.25*1024*MiB);
  const largePC=memoryAllowance({...many,total:128*1024*MiB,free:10*1024*MiB});
  assert(largePC.budget>2*1024*MiB);
  assert.equal(memoryAllowance({...many,free:600*MiB},2048).budget,0);
  assert.equal(previewHeadroom({margin:crowded.reserve},limited),256*MiB);
  assert.equal(previewHeadroom({margin:auto.reserve},limited),0);
  assert.equal(previewHeadroom({margin:auto.reserve},{measured:false}),null);
  for(const m of [auto,limited,requested]){
    const plan=previewPlan(grid,null,size,m.budget);
    assert.equal(plan.width,1920);assert.equal(plan.height,1080);assert.equal(plan.fps,60);
    assert.equal(plan.storage,'memory');
  }
});
test('Very tight UHD budgets keep whole frames without reserving an oversized decoder pool',async()=>{
  const grid=sceneTimeline(5,60);
  const uhd=previewPlan(grid,null,{width:3840,height:2160},128*1048576);
  assert.equal(uhd.compressed,false);assert.equal(uhd.reserve,0);
  assert.equal(Math.floor(uhd.budget/uhd.bytes),4);
  const range={first:71,last:155};
  const frameSize=64*32*4,budget=4*frameSize+3;
  const plan=previewPlan(grid,range,{width:64,height:32},budget);
  const session=previewCache(plan,assert.fail);
  const taken=[];
  await session.build((frame,out)=>{
    taken.push(frame);out.fill(frame);return {frame};
  });
  assert.deepEqual(taken,[71,72,73,74]);
  assert.deepEqual(range,{first:71,last:155});assert.equal(grid.frames,300);
  assert.equal(plan.last,74);assert(plan.limited);assert(session.complete());
  const info=session.stats();
  assert.equal(info.working,frameSize*4);assert(info.working<=budget);
  assert.equal(info.buffered,4);assert.equal(info.diskBytes,0);
  assert.equal(session.read(75,1),null);
  session.invalidate([0]);
  await session.build((frame,out)=>{assert.equal(frame,71);out.fill(31);return {frame};});
  assert(session.read(71,-1).view.every(n=>n===31));
  assert(session.read(74,1).view.every(n=>n===74));
  assert.equal(session.stats().working,frameSize*4);
  await session.dispose();assert.equal(session.stats().working,0);
});
test('The memory ceiling shortens only the rehearsal and never spills a frame',async()=>{
  const old=globalThis.Worker;
  globalThis.Worker=class{
    process=frameLane();
    postMessage(input,transfer){
      const msg=structuredClone(input,{transfer});
      queueMicrotask(()=>{
        const out=this.process(msg);
        const data=structuredClone(out,{transfer:[out.frame,out.packet,out.anchor].filter(Boolean)});
        this.onmessage({data});
      });
    }
    terminate(){}
  };
  try{
    const grid=sceneTimeline(90,60);
    const plan=previewPlan(grid,null,{width:128,height:64},1024*1024);
    const session=previewCache(plan,assert.fail);
    await session.build((frame,out)=>{
      for(let i=0;i<out.length;i+=4){out[i]=frame;out[i+1]=(i/4)%233;out[i+2]=i/4;out[i+3]=255;}
      return {frame};
    });
    const info=session.stats();
    assert.equal(info.diskBytes,0);assert(info.limited);assert.equal(info.ready,plan.frames);
    assert(info.frames<grid.frames);assert.equal(grid.frames,5400);
    for(const f of [plan.last,1,4,plan.last-2]){
      await session.warm(f,-1);
      const hit=session.read(f,-1);
      assert.equal(hit.preview.frame,f);
      assert.equal(hit.view[0],f%256);
      assert(session.stats().working<=info.budget);
    }
    if(plan.predict)assert(info.anchors>0);
    session.invalidate([0]);
    await session.build((i,out)=>{assert.equal(i,1);out.fill(234);return {frame:i};});
    for(const f of [1,plan.last,2,4]){
      await session.warm(f,1);
      const hit=session.read(f,1);
      assert.equal(hit.view[0],f===1?234:f%256);
      assert.equal(hit.view[3],f===1?234:255);
    }
    await session.dispose();assert.equal(session.stats().resident,0);
    assert.equal(session.stats().anchors,0);
  }finally{if(!old)delete globalThis.Worker;else globalThis.Worker=old;}
});

test('Map budget distinguishes single-side GPU limit from full decoded mip storage',()=>{
  const gib=1024**3;
  const caps=textureLimits({systemBytes:16*gib,availableBytes:6*gib,deviceBytes:6*gib,deviceFreeBytes:4*gib,maxSide:16384});
  let resident=0;
  for(const pair of [[8192,8192],[8192,8192],[16384,1024],[8192,4096]])
    resident=checkMap(...pair,resident,caps);
  assert.equal(resident,984263376);
  assert.equal(residentBytes(1,1),4);
  assert.equal(residentBytes(1,4),28);
  const other=textureLimits({maxSide:8192,systemBytes:8*gib});
  assert.throws(()=>checkMap(12000,120,0,other));
  assert.throws(()=>checkMap(8192,8192,0,textureLimits({maxSide:8192,availableBytes:128*1024**2})));
  assert.throws(()=>checkMap(-4,20,0,caps));
  const {image}=motionFixture();assert.deepEqual(mapDimensions(image),[1,1]);
  const wide=Buffer.from(image);wide.writeUInt32BE(16384,16);wide.writeUInt32BE(2048,20);
  assert.deepEqual(mapDimensions(wide),[16384,2048]);
  assert.equal(mapDimensions(new Uint8Array([1,2])),null);
});
test('A desktop pack larger than 512 MiB validates by file bounds, without joining or reducing any map',()=>{
  const {pmx,image}=motionFixture();
  const images=Array.from({length:4},(_,index)=>({index,source:{length:144*1048576,prefix:image.slice(0,12)}}));
  const packet=motionChunks({pmx,images});
  const {files}=motionIndex(packet.chunks[0],packet.size);
  assert(packet.size>576*1048576);
  assert.equal(files.length,5);
  assert.equal(files.at(-1).offset+files.at(-1).length,packet.size);
  assert.throws(()=>motionIndex(packet.chunks[0],packet.size-1));
  assert.throws(()=>joinMotion(packet));
});
test('A borrowed motion fetches no maps/audio; desktop decoding reads the requested map exactly',async()=>{
  const {pmx,vmd,image,wav}=motionFixture();
  const bytes=joinMotion(motionChunks({pmx,images:[{index:0,bytes:image}],
    motions:[{name:'one',bytes:vmd},{name:'two',bytes:vmd}],audio:{name:'score',bytes:wav}}));
  const original=globalThis.fetch,reads=[];
  globalThis.fetch=async(url,{headers:{Range}})=>{
    const [a,b]=Range.slice(6).split('-').map(Number);
    reads.push([a,b]);
    assert(a>=0&&b<bytes.length);
    return new Response(bytes.slice(a,b+1),{status:206,headers:{'Content-Range':'bytes '+a+'-'+b+'/'+bytes.length}});
  };
  try{
    const motion=await streamedPack('asset',{borrow:true,clip:1});
    assert.deepEqual(motion.pmx,new Uint8Array(pmx));
    assert.equal(motion.motions[1].name,'two');assert(!motion.motions[0]);
    assert.equal(motion.images.length,0);assert.equal(motion.audio,null);
    assert.equal(reads.length,4);
    const files=motionIndex(bytes,bytes.length).files;
    for(const i of [1,2,4])assert(!reads.some(([a,b])=>b>=files[i].offset&&a<files[i].offset+files[i].length));
    const all=await streamedPack('asset');
    assert(!all.images[0].bytes);
    assert.deepEqual(await imageBytes('asset',all.images[0]),new Uint8Array(image));
    assert.equal(all.motions.length,2);assert.equal(all.audio.name,'score');
    globalThis.fetch=async()=>new Response(bytes);
    await assert.rejects(()=>streamedPack('asset'));
  }finally{globalThis.fetch=original;}
});
test('Large motions use ordered chunks, opaque handles and identical binary payloads',async()=>{
  const {pmx,image,vmd}=motionFixture();
  const bytes=joinMotion(motionChunks({pmx,images:[{index:0,bytes:image}],motions:[{name:'walk',bytes:vmd}]}));
  const dirs=new Set(),vault=rigAssets(()=>'local',dirs);
  try{
    const id=await vault.storeMotion({total:bytes.length});
    await assert.rejects(()=>vault.storeMotion({id,chunk:new Uint8Array(4)}));
    assert.equal(await vault.storeMotion({id,chunk:bytes.slice(0,12)}),undefined);
    const dataUrl=await vault.storeMotion({id,chunk:bytes.slice(12)});
    assert(streamedMotion(dataUrl));
    await assert.rejects(()=>vault.storeMotion({id,chunk:bytes}));
    await assert.rejects(()=>vault.resolve('pms-motion:../other'));
    const doc={modeling:{assets:[{name:'a',id:'b',dataUrl}]}},streams=[];
    const staged=await vault.stage(doc,streams);
    assert.equal(doc.modeling.assets[0].dataUrl,dataUrl);
    assert.equal(staged.rigStreams,1);
    assert.equal(staged.modeling.assets[0].storage,'rig-motion');
    assert.equal(streams[0].mime,'application/x-pms-motion');
    assert(!JSON.stringify(staged).includes(tmpdir()));
    const written=await readFile(streams[0].sourcePath);
    assert.equal(written.compare(bytes),0);
    const unpacked=motionBytes(written);
    assert.equal(vmd.compare(unpacked.motions[0].bytes),0);
    assert.equal(pmx.compare(unpacked.pmx),0);
    const fresh=await vault.pmxSource({pmx,images:[{index:0,bytes:image}]});
    const entry=motionIndex(written,written.length).files.find(f=>f.kind==='image');
    const copy=await vault.storeMotion({total:bytes.length});
    await vault.storeMotion({id:copy,chunk:bytes.slice(0,entry.offset)});
    await assert.rejects(()=>vault.storeMotion({id:copy,source:dataUrl,offset:bytes.length,length:entry.length}));
    await vault.storeMotion({id:copy,source:dataUrl,offset:entry.offset,length:entry.length});
    const result=await vault.storeMotion({id:copy,chunk:bytes.slice(entry.offset+entry.length)});
    assert.equal((await readFile((await vault.resolve(result)).file)).compare(bytes),0);
    await vault.storeMotion({finish:fresh,keep:false});
    await assert.rejects(()=>vault.resolve(fresh));
    await assert.rejects(()=>vault.storeMotion({finish:dataUrl,keep:false}));
    assert.equal((await vault.resolve(dataUrl)).bytes,bytes.length);
  }finally{
    for(const dir of dirs)if(path.dirname(dir)===tmpdir()&&path.basename(dir).startsWith('studio-motion-'))
      await rm(dir,{recursive:true,force:true});
  }
});
test('A short lossless loop supports reverse and forward wrap; only changed poses invalidate',async()=>{
  const timeline=sceneTimeline(3,60);
  const plan=previewPlan(timeline,{first:31,last:110},{width:16,height:12});
  assert.equal(plan.storage,'memory');
  const session=previewCache(plan,assert.fail);
  let rendered=0;
  await session.build((i,out)=>{out.fill(i);rendered++;return {time:(i-1)/60};});
  assert.equal(rendered,80);assert(session.complete());assert.equal(session.read(30,1),null);
  assert(session.read(31,1).view.every(x=>x===31));
  assert(session.read(110,-1).view.every(x=>x===110));
  assert.deepEqual(windowIndices(0,-1,15,4),[0,14,13,12]);
  assert.deepEqual(windowIndices(14,1,15,4),[14,0,1,2]);
  const old={...blankModel(),objects:[makeModelObject('asset','a',{asset:'r'})]};
  const next=structuredClone(old);
  next.objects[0].poseKeys=[{point:'rightFoot',time:1,fade:.2,clip:0,delta:[.02,.1,0]}];
  const changes=changedFrames(old,next,plan);
  assert(changes.length>20&&changes.length<26);
  session.invalidate(changes);
  assert(!session.complete());assert.equal(session.read(61,1),null);
  await session.build((i,out)=>{out.fill(230);rendered++;return {time:(i-1)/60};});
  assert.equal(rendered,80+changes.length);
  assert(session.read(61,1).view.every(x=>x===230));
  assert(session.read(110,1).view.every(x=>x===110));
  next.objects[0].rotation[1]+=5;
  assert.equal(changedFrames(old,next,plan),null);
  await session.dispose();assert(!session.complete());
  const large=previewPlan(timeline,null,{width:1728,height:972});
  assert.equal(large.storage,'memory');assert.equal(large.budget,memoryAllowance().budget);
  assert.equal(large.compressed,true);assert.equal(session.stats().diskBytes,0);
});
