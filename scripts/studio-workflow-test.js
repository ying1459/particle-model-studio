import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Vector3 } from 'three';
import { sceneTimeline, transportCommand, keyframeCollision, isEditingField } from '../src/core/studio-transport.js';
import { compositeTimeline } from '../src/core/live-composite-timeline.js';
import { StudioSession, documentScope } from '../src/core/studio-session.js';
import { rankCommands, rememberCommand } from '../src/core/studio-commands.js';
import { actorAt } from '../src/core/scene-motion.js';
import { MODEL_TYPES, MODEL_PRESETS, SHAPE_FIELDS, MODEL_LIMIT, makeModelObject,
  normalizeModelingRecipe, modelingPreset, shutterSamples } from '../src/core/modeling-recipe.js';
import { buildObject, disposeTree } from '../src/modeling/objects.js';

test('one-based scene frame numbers agree with the encoder across every supported fps',()=>{
  for (let fps=1;fps<=60;fps++) {
    for(const duration of [.25,.75,5,12,71.066,120]){
      const g=sceneTimeline(duration,fps);
      const encoder=compositeTimeline(duration,fps);
      assert.equal(g.frames,encoder.frames);
      assert.equal(g.lastTime,encoder.lastTime);
      assert.equal(g.timeAt(-10),0);
      assert.equal(g.timeAt(Infinity),0);
      assert.equal(g.frameAt(duration+40),g.frames);
      for(let i=0;i<g.frames;i++){
        assert.equal(g.timeAt(i+1),i/fps);
        assert.equal(g.frameAt(i/fps),i+1);
        if(i>0) assert(!g.same((i-1)/fps,i/fps));
      }
    }
  }
  assert.equal(sceneTimeline(5,30).timeAt(31),1);
  assert.equal(sceneTimeline(5,30).timeAt(150),149/30);
  assert.equal(sceneTimeline(5,61).fps,60);
});

test('marker drop rejects the same channel only, never another parameter or video plane',()=>{
  const g=sceneTimeline(5,60);
  const a={id:'a',field:'pointSize',track:'scale',videoPlaneId:'one',time:0};
  const b={...a,id:'b',time:1/60};
  const c={...a,id:'c',field:'speed',videoPlaneId:'two',time:2/60};
  const keys=[a,b,c],ids=new Set(['a']);
  for (const type of ['camera','parameter','video']){
    assert(keyframeCollision(type,keys,ids,1/60,g));
    assert(!keyframeCollision(type,keys,ids,0,g));
    assert.equal(keyframeCollision(type,keys,ids,2/60,g),type==='camera');
  }
  assert(!keyframeCollision('video',[a,{...b,track:'opacity'}],ids,1/60,g));
});

test('transport ignores IME, repeated space and keyboard chords, keeps native text editing',()=>{
  for (const option of ['isComposing','defaultPrevented','ctrlKey','altKey','metaKey','repeat']) {
    assert.equal(transportCommand({key:' ',[option]:true}),null);
  }
  assert.equal(transportCommand({key:'j',keyCode:229}),null);
  assert.deepEqual(transportCommand({key:'ArrowLeft',shiftKey:true}),{type:'step',amount:-10});
  assert.deepEqual(transportCommand({key:'J'}),{type:'play',direction:-1});
  assert(isEditingField({isContentEditable:true}));
  assert(!isEditingField(null));
});

test('undoing to the last save is clean, new edits during save or switched targets are not',()=>{
  const s=new StudioSession();
  s.reset('scene','scene.pms',true);
  const original=s.revision('scene');
  s.edit('scene');
  assert(s.dirty('scene'));
  s.edit('scene',original);
  assert(!s.dirty('scene'));
  const ticket=s.ticket('scene');
  assert.equal(ticket.saveAs,false);
  s.edit('graph');
  s.savedTicket(ticket,'scene.pms');
  assert(s.dirty('scene'));
  s.newComposition('water.pms');
  assert(s.dirty('gesture')&&s.ticket('gesture').saveAs);
  const pending=s.ticket('gesture');
  s.edit('composite');
  s.savedTicket(pending,'water.pms');
  assert(s.dirty('gesture'));
  assert(s.ticket('scene').saveAs);
  const late=s.ticket('gesture');
  s.reset('scene','new.pms',true);
  assert.equal(s.savedTicket(late,'late.pms'),false);
  assert.equal(s.names.scene,'new.pms');
  assert.equal(s.linked,'scene');
});

test('modeling saves independently; restoring the parked particle scene does not erase later model edits',()=>{
  const s=new StudioSession();
  const backup=s.backup();
  s.openModel('lake.pms',true);
  s.edit('modeling');
  assert(s.dirty('modeling')&&!s.dirty('scene'));
  s.resetScene('scene','bike.pms',false);
  assert(s.dirty('modeling')&&!s.dirty('scene'));
  s.restore(backup);
  assert(s.dirty('modeling')&&s.ticket('modeling').saveAs);
  assert.equal(s.names.modeling,'lake.pms');
  const gesture={standalone:true};
  assert.equal(documentScope({modeling:{standalone:true}}),'modeling');
  assert.equal(documentScope({liveComposite:gesture}),'gesture');
  assert.equal(documentScope({liveComposite:gesture,operatorGraph:{}}),'scene');
  assert.equal(documentScope({liveComposite:gesture,scene:{particleSource:{}}}),'scene');
});

test('command palette matches Chinese and ids, composes search tokens, limits recents',()=>{
  const items=[{id:'glowRadius',label:'辉光半径',group:'粒子'},{id:'dissolve',label:'消散',group:'粒子'},
    {id:'export',label:'导出',group:'文件',alias:'render'}];
  assert.deepEqual(rankCommands(items,'  Glow 半径 '),[items[0]]);
  assert.deepEqual(rankCommands(items,'粒子 消散'),[items[1]]);
  assert.deepEqual(rankCommands(items,'render'),[items[2]]);
  assert.deepEqual(rankCommands(items,'none'),[]);
  assert.deepEqual(rememberCommand(['b','a','c'],'a',2),['a','b']);
  assert.equal(rankCommands(items,'',['dissolve'])[0],items[1]);
});

test('every template round trips without assets, executable code, or wall-clock randomness',()=>{
  for(const id of Object.keys(MODEL_PRESETS)){
    const doc=modelingPreset(id);
    assert.deepEqual(doc,normalizeModelingRecipe(JSON.parse(JSON.stringify(doc))));
    assert.deepEqual(doc,modelingPreset(id));
    assert(!JSON.stringify(doc).includes('data:'));
    assert(JSON.stringify(doc).length<10000);
  }
  const doc=modelingPreset('sunset');
  assert.throws(()=>normalizeModelingRecipe({...doc,schemaVersion:101}));
  assert.throws(()=>normalizeModelingRecipe({...doc,objects:[doc.objects[0],doc.objects[0]]}));
  assert.throws(()=>normalizeModelingRecipe({...doc,objects:Array(MODEL_LIMIT+1).fill({})}));
  assert.throws(()=>makeModelObject('__proto__','x'));
  const safe=normalizeModelingRecipe({...doc,seed:999999, fps:130, width:10000, height:5000,
    evil:{script:'alert(0)'},objects:[{id:'a',type:'lamp',color:'url() ',shape:-90,rotation:[100000,NaN,null],scale:[-1,0,Infinity]}]});
  assert(!safe.evil);
  assert.equal(safe.seed,999);assert.equal(safe.width,1920);assert.equal(safe.fps,60);
  assert.deepEqual(safe.objects[0].scale,[.03,.03,1]);
  assert.equal(safe.objects[0].shape,1.5);
  assert.equal(safe.objects[0].rotation[0],3600);
});

test('all parametric parts are finite, non-empty meshes at both shape bounds',()=>{
  const recipe=modelingPreset();
  for(const type of Object.keys(MODEL_TYPES)){
    if(type==='asset')continue; // GLB import is exercised with real bytes in shot-director-runtime-test.
    for(const shape of SHAPE_FIELDS[type].slice(1,3)){
      const fixture=type==='assembly'?{source:'demo'}:{};
      const definitions=type==='assembly'?{components:[{id:'demo',name:'Test',
        parts:[makeModelObject('extrude','plate')],controls:[]}]}:undefined;
      const o=makeModelObject(type,'example',{shape,...fixture});
      const part=buildObject(o,undefined,definitions);part.setTransform(o);part.update(o,6,recipe);
      const dimensions=new Box3().setFromObject(part.group).getSize(new Vector3());
      assert(dimensions.toArray().every(n=>Number.isFinite(n)&&n>0),type);
      let triangles=0;
      part.group.traverse(node=>{
        if (!node.isMesh) return;
        const {position,normal,color}=node.geometry.attributes;
        assert(position.array.every(Number.isFinite)&&normal.array.every(Number.isFinite)&&color.array.every(Number.isFinite));
        triangles+=position.count/3;
      });
      assert(triangles>=12,type);
      disposeTree(part.group);
    }
  }
});

test('motion is seekable, film mode samples four unique subpixel positions with bounded shutter',()=>{
  const scene=modelingPreset('sunset'),actor=scene.objects.find(o=>o.type==='walker');
  assert(actorAt(actor,8).position[0]>actorAt(actor,0).position[0]);
  assert.deepEqual(actorAt(actor,9,0).position,actorAt(actor,0).position);
  for(const t of [0,3.25,scene.duration]){
    const samples=shutterSamples(scene,t);
    assert.equal(new Set(samples.map(s=>s.x+'/'+s.y)).size,4);
    assert(samples.every(s=>s.time>=0&&s.time<=scene.duration&&Math.abs(t-s.time)<.25/scene.fps));
    assert.deepEqual(samples,shutterSamples(scene,t));
  }
});
