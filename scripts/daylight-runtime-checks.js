// Actual inspector, Chrome WebGL2 and packaged-app checks. No default
// object library, external meshes, direct renderer hooks or image plates.
import assert from 'node:assert/strict';

export async function daylightChecks({p,click,shot,property,current,press,checkFit,wait}){
  const api=(method,params)=>p.evaluate(([m,s])=>particleStudio.automation(m,s),[method,params]);
  const apply=params=>api('scene_apply',params);
  const sky=()=>p.evaluate(()=>particleStudio.getModelingStats().skyField);
  const visible=()=>p.waitForFunction(()=>particleStudio.getModelingStats()?.skyField.active);
  const open=async name=>{
    const toggle=p.getByText(name,{exact:true}).first();
    if(!await toggle.evaluate(e=>e.parentElement.open))await toggle.click();
  };
  const start=Date.now();
  await apply({
    blank:true,objects:[
      {type:'extrude',id:'panel',name:'带孔拉伸',profile:'M-1.6 0H1.6V2.1H-1.6Z M-.55 .45H.55V1.1A.55 .55 0 0 1 -.55 1.1Z',color:'#ab9c81',shape:.27},
      {type:'terrain',id:'hill',shape:10,terrain:{length:9,resolution:32,erosion:.45,relief:.12,snow:true,snowLine:.6,snowDrift:.36,
        layers:[{kind:'reed',count:32,seed:57,detail:4},{kind:'spire',count:2,size:1.24,x:3,width:1,length:4,detail:4},
          {kind:'crown',size:1.37,x:-3,width:1,length:1,detail:4,count:1},{kind:'crag',count:12,detail:4}]}}],
    world:{surface:'water',sky:'weather',level:-.051},select:'panel',
    camera:{keys:[{time:0,position:[2.8,2.28,6.2],target:[0,1,0],fov:33}]},
    volumes:[{id:'bank',position:[0,.67,-3],extent:[7,1.1,4],density:.36,billow:.94},
      {id:'mote',position:[2,.71,-1.2],extent:[3,1.4,4],density:.142,billow:1.2}]});
  await click('model-tab-form');
  await property('实体铺砌','yes');
  await property('排布方式','radial');
  await property('圆心 Y / 米','1.13');
  await property('块宽 / 米','.47');
  await property('纵倾 ΔZ / Y','-.164');
  await property('纹理','limestone');
  let recipe=await current();
  assert.equal(recipe.objects[0].courses.bond,'radial');
  assert.equal(recipe.objects[0].courses.centerY,1.13);
  assert.equal(recipe.objects[0].rake,-.164);
  assert.equal(recipe.objects[0].pbr.pattern,'limestone');
  await press('Control+z');assert(!((await current()).objects[0].pbr));
  await press('Control+y');assert.equal((await current()).objects[0].pbr.pattern,'limestone');
  await checkFit();
  await click('model-tab-light');
  await property('光照方式','daylight');await visible();
  // Hidden Electron windows may present a new RAF only once a second.
  // Observe actual sky atlas revisions, not a delay before reading statistics.
  const rebuilt=prev=>p.waitForFunction(n=>particleStudio.getModelingStats().skyField.builds>n,prev.builds);
  const startSky=await sky();
  await click('model-fit-day-part');await rebuilt(startSky);
  recipe=await current();
  assert.equal(recipe.pipeline,'physical');assert(recipe.daylight);
  assert(Math.abs(recipe.probe[1]-1.05)<.02);assert(recipe.farSpan>=recipe.skySpan);
  assert.equal(await p.locator('#model-sunX').count(),0);
  assert.equal(await p.locator('#model-sunTilt').count(),1);
  const t=await sky();
  await open('日光范围与精度');
  await property('天光采样方向数值','7');
  await p.waitForFunction(()=>particleStudio.getModelingStats().skyField.directions===7);
  const u=await sky();assert(u.builds>t.builds);
  await click('model-fit-day-shot');await rebuilt(u);
  assert.notEqual((await current()).skySpan,recipe.skySpan);
  const before=await sky();
  await property('方位角 / °数值',42.37);
  assert.equal((await current()).lightAngle,42.37);
  await p.waitForFunction(prev=>particleStudio.getModelingStats().skyField.updates>prev,before.updates);
  const after=await sky();
  assert.equal(after.builds,before.builds);
  await p.keyboard.press('Control+k');await p.locator('#studioQuery').fill('反弹光采样');
  await p.keyboard.press('Enter');
  await p.waitForFunction(()=>document.activeElement?.id==='model-bounceCache');
  assert(await p.locator('#model-bounceCache').isVisible());
  await open('遮蔽、反弹与透光');await property('反弹光遮挡数值','.67');
  assert.equal((await current()).bounceOcclusion,.67);
  await p.waitForFunction(b=>particleStudio.getModelingStats().skyField.grid.builds>b,after.grid.builds);
  assert.equal((await sky()).blockerBuilds,before.blockerBuilds);
  const returnBuilds=(await sky()).grid.builds;
  await property('反弹光采样','2');
  await p.waitForFunction(()=>particleStudio.getModelingStats()?.skyField?.grid?.mode===2);
  assert.equal((await current()).bounceCache,2);
  assert.equal((await sky()).grid.builds,returnBuilds);
  await property('反弹光采样','1');
  await open('接地与风化');await property('接地返潮数值','.94');
  await p.waitForFunction(()=>particleStudio.getModelingStats().skyField.rainMaps>0);
  const beforeMaps=await sky();
  await property('雨蚀挂痕数值','.82');await property('苔衣覆盖数值','.62');await property('返潮高度 / 米数值','2.08');
  assert.equal((await current()).dampRise,2.08);
  assert.equal((await sky()).rainMaps,beforeMaps.rainMaps);
  await open('云雾投影');
  await property('云层投影数值','.82');await property('雾体投影数值','.91');
  await p.waitForFunction(()=>particleStudio.getModelingStats().skyField.weather.local>.9);
  assert.equal((await current()).mistCast,.91);
  await open('天空散射与体积云');await property('云缘起伏数值','.76');
  assert.equal((await current()).cloudDetail,.76);
  await click('forge-add-point');
  await property('光色来源','temperature');await property('灯具色温 / K','2850');
  const fixture=(await current()).fixtures[0];
  assert.equal(fixture.kelvin,2850);await checkFit();await shot('17-temperature');
  await property('光色来源','color');assert.equal((await current()).fixtures[0].color,fixture.color);
  await click('forge-delete-'+fixture.id);
  await open('空气透视与散射');await property('高度雾密度数值','.0382');
  assert.equal((await current()).airDensity,.0382);
  await checkFit();
  await click('model-tab-form');
  await p.locator('.mw-fields').evaluate(e=>e.scrollTop=0);await shot('11-radial');
  await click('model-tab-export');
  await p.locator('#model-quality').selectOption('cinema');
  await property('每帧采样数值','6');await property('快门角 / °数值','92');
  await property('入瞳直径 / mm数值','85');await property('对焦距离 / 米数值','7');
  const film=await current();
  assert.equal(film.pupilMM,85);assert.equal(film.shutterAngle,92);assert.equal(film.filmSamples,6);
  await property('亚像素抗闪数值','.69');
  assert.equal((await current()).sensorAA,.69);
  await click('model-shot');
  await property('暂停精修','full');
  const settle=()=>p.waitForFunction(()=>{
    const stats=particleStudio.getModelingStats();
    return !stats.playing&&stats.preview?.samples===6&&stats.preview?.refining===false;
  });
  await settle();
  const refined=await current();
  await checkFit();await shot('12-sensor');
  await property('暂停精修','off');
  await p.waitForFunction(()=>particleStudio.getModelingStats().preview?.samples===1);
  await wait(560);
  assert.equal(await p.evaluate(()=>particleStudio.getModelingStats().preview.samples),1);
  assert.deepEqual(await current(),refined);
  await property('暂停精修','auto');
  await property('播放预览','fast');await click('model-play');
  await p.waitForFunction(()=>particleStudio.getModelingStats().preview?.live);
  await click('model-play');
  await p.waitForFunction(()=>!particleStudio.getModelingStats().preview?.live);
  await property('播放预览','auto');await settle();
  const frames=await api('scene_preview',{frames:[3],width:600,looks:[{}, {lightAngle:-88,sunTemperature:4350},{skyVisibility:0,bouncedSun:0}]});
  assert.equal(frames.bounds.length,3);
  const tones=frames.bounds.map(b=>b.tone);
  assert(tones.every(t=>t.mean>.008&&t.mean<.994));
  assert.notDeepEqual(tones[0],tones[1]);
  assert.notDeepEqual(tones[0],tones[2]);
  assert.deepEqual((await current()).objects,film.objects);
  // Isolate the red reflection from an OFFSCREEN wall. The white floor
  // receives no direct sun. A thin divider spans only one half of the set.
  await apply({
    blank:true,set:{pipeline:'physical',daylight:1,quality:'cinema',filmSamples:10,
      lightAngle:90,sunTilt:21,lightPower:4.2,skySpan:11,shadowSpan:16,farSpan:30,
      probe:[0,1.2,0],sunTemperature:6500,fillPower:0,bounceLength:5.9,bouncedSun:2.98,
      bounceOcclusion:1,airDensity:0,cloudShade:0,bloom:0,skySamples:24,reflectionGain:0,
      filmGrain:0,occlusion:0,defocus:0,bounceLight:0,shadowTint:0,agx:0,shutterAngle:0,fps:24,duration:4},
    world:{surface:'none',sky:'solid'},
    objects:[
      {id:'base',type:'box',position:[0,-.11,0],shape:0,scale:[10,.11,10],color:'#c6c6c6'},
      {id:'reflector',type:'box',position:[-2,0,0],shape:0,scale:[.18,3.26,9.85],color:'#fd3c16'},
      {id:'divider',type:'box',position:[0,0,-2.32],shape:0,scale:[.104,2.24,4.64],color:'#030303'},
      {id:'flag',type:'box',position:[3,0,0],shape:0,scale:[.16,1.43,10],color:'#050505'}],
    camera:{keys:[{time:0,position:[1.55,4.91,-2.22],target:[1.56,0,-2.39],fov:15},
      {time:2,position:[1.55,4.91,2.24],target:[1.56,0,2.41],fov:15}]}});
  const bounce=async frame=>(await api('scene_preview',{frames:[frame],width:980,
    looks:[{bouncedSun:0},{bounceOcclusion:0},{bounceOcclusion:1},{bounceOcclusion:1,bounceCache:2}]})).bounds.map(b=>b.tone.mean);
  const divided=await bounce(1),unobstructed=await bounce(49);
  assert(divided[0]<.005&&unobstructed[0]<.005);
  assert(divided[1]>.09&&divided[2]<divided[1]*.28,'leak: '+divided);
  assert(unobstructed[1]>.09&&unobstructed[2]>unobstructed[1]*.78,'self shadow: '+unobstructed);
  assert(divided[3]<divided[1]*.34&&unobstructed[3]>unobstructed[1]*.64,'irradiance grid: '+divided+' / '+unobstructed);
  console.log('indirect / flag vs open',divided,unobstructed);
  // First camera sees only dry ground. At a fresh target resolution a
  // skipped first reflection used to allocate the subsequent water pass
  // with mismatched colour/depth sizes, silently turning it black.
  await apply({blank:true,set:{pipeline:'physical',daylight:1,width:1280,height:720,
      quality:'standard',skySamples:5,airDensity:0,wind:0,filmGrain:0,bloom:0,fps:24,duration:3},
    world:{sky:'weather',surface:'water',level:0},
    objects:[{id:'island',type:'terrain',shape:36,position:[0,2,0],terrain:{length:36,resolution:24,relief:0}}],
    camera:{keys:[{time:0,position:[0,10,3],target:[0,1,0],fov:31},
      {time:2,position:[62,5,3],target:[63,2.5,-9],fov:29}]}});
  await click('model-shot');
  await p.waitForFunction(()=>particleStudio.getModelingStats()?.mirror?.window===null);
  const dry=await api('scene_preview',{frames:[1,49],width:1560});
  const wet=await api('scene_preview',{frames:[49,1],width:1560});
  const skyAfterLand=dry.bounds[1].tone.mean,skyFirst=wet.bounds[0].tone.mean;
  assert(skyFirst>.48&&Math.abs(skyAfterLand-skyFirst)<.001,JSON.stringify({skyAfterLand,skyFirst}));
  console.log('water / first dry vs first wet',skyAfterLand,skyFirst);
  // A small cloud that is OUT of the camera frustum but in the sunlight.
  // Project onto the receiver, then translate behind it on the same ray:
  // there must be no "shadow" painted in from behind the opaque surface.
  await apply({
    blank:true,set:{lightAngle:-90,sunTilt:45,daylight:1,pipeline:'physical',lightPower:5.4,fillPower:.37,airDensity:0,
      skySpan:15,farSpan:32,shadowSpan:16,cloudShade:0,skySamples:6,quality:'standard',bloom:0,reflectionGain:0},
    world:{sky:'solid',surface:'none'},objects:[{id:'floor',type:'box',color:'#aaaaaa',scale:[11,.1,11]}],
    camera:{keys:[{time:0,position:[0,4.24,4.7],target:[0,.07,0],fov:22}]},
    volumes:[{id:'test',position:[-5,5.1,0],extent:[6,2.13,6],density:6,speed:0,cover:1,turbulence:.03,billow:.26}]});
  const probe=async()=> (await api('scene_preview',{frames:[1],width:840,looks:[{mistCast:0},{mistCast:.5},{mistCast:1}]})).bounds.map(o=>o.tone.mean);
  const light=await probe();
  assert(light[0]>light[1]+.033&&light[1]>light[2]+.041,'occlusion: '+light);
  await apply({volumes:[{id:'test',position:[5,-4.9,0]}]});
  const behind=await probe();
  assert(Math.abs(behind[2]-behind[0])<.002,'back projection: '+behind);
  console.log('offscreen cloud / in front of receiver vs behind',light,behind);
  await click('model-tab-light');
  await property('光照方式','stage');
  await p.waitForFunction(()=>!particleStudio.getModelingStats().skyField.active);
  await property('渲染方式','classic');
  await click('model-shot');
  await wait(430);await checkFit();
  assert.equal((await current()).daylight,0);
  console.log('daylight PASS: fit / transported shadow / reprojection / radial / lens',JSON.stringify({tones,ms:Date.now()-start}));
}
