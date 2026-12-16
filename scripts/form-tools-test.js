import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { objectLinks } from '../src/core/scene-links.js';
import { patternUV, portablePBR } from '../src/modeling/bake-surfaces.js';
import { Box3, Vector3, Raycaster, SphereGeometry, BoxGeometry } from 'three';
import { readSvg, exportSvg } from '../src/core/vector-import.js';
import { parseProfile, profileRegions, serializeProfile, area } from '../src/core/profile-path.js';
import { FORM_TYPES } from '../src/core/form-tools.js';
import { readKit, kitText, resolveAssembly, componentFromObjects } from '../src/core/assembly-kit.js';
import { modelingPreset, makeModelObject, normalizeModelingRecipe } from '../src/core/modeling-recipe.js';
import { splitShotSource, compactShotPlan, applyShotPlan, sceneSummary, sceneCatalog } from '../src/core/shot-director.js';
import { validateAutomationRequest as validate } from '../src/core/studio-automation.js';
import { actorAt, guideSamples, shotAt } from '../src/core/scene-motion.js';
import { buildObject, releasePart, measureSubject } from '../src/modeling/objects.js';
import { buildSolid } from '../src/modeling/solid-tools.js';
import { partSignature } from '../src/modeling/scene-instances.js';
import { bakeActor } from '../src/modeling/glb-actor.js';
import { loadShotInputs, readShotOptions } from '../automation/shot-runner.js';
import { planFileDrop } from '../src/core/file-drop.js';

const file=f=>path.resolve('examples/forge',f);
const get=f=>readFile(file(f),'utf8');
const from=(plan,model)=>applyShotPlan(model,validate('scene_apply',plan),measureSubject);
const build=(type,settings={})=>buildSolid(makeModelObject(type,'shape',settings));
const close=(x,y,eps=.0001)=>assert(Math.abs(x-y)<eps,x+' ≠ '+y);
const plate='M0 0H4V4H0Z M1 1H3V3H1Z';

function volume(g) {
  const {position:v}=g.attributes;
  let sum=0;
  const key=i=>[v.getX(i),v.getY(i),v.getZ(i)].map(x=>Math.round(x*1e5)).join('_');
  const edges=new Map();
  for(let i=0;i<v.count;i+=3){
    for(let j=0;j<3;j++){
      const a=i+j,b=i+(j+1)%3,c=i+(j+2)%3;
      sum+=v.getX(a)*(v.getY(b)*v.getZ(c)-v.getZ(b)*v.getY(c))/6;
      const A=key(a),B=key(b);assert.notEqual(A,B,'degenerate face');
      const id=[A,B].sort().join(':');
      const e=edges.get(id)||[0,0];
      e[0]++;e[1]+=A>B?1:-1;edges.set(id,e);
    }
  }
  for(const pair of edges.values())assert.deepEqual(pair,[2,0],'non-manifold or wrong winding');
  g.dispose();return sum;
}

test('a blank scene has zero authored actors and requires no assets, kit or script',()=>{
  const a=from({blank:true});
  assert.deepEqual(a.objects,[]);assert.equal(a.environment,false);assert(!a.assets);
  assert.deepEqual(sceneCatalog().forge.inputs.map(o=>o.type),FORM_TYPES);
  assert.throws(()=>from({template:'sunset',blank:true}));
  assert(!sceneCatalog().objects.some(o=>/gallery|swim|fan|afterlight/i.test(o.type)));
});
test('editable SVG commands, relative arcs and nested even/odd islands',()=>{
  const a=parseProfile('m0 1 q0 -1 1 -1 t1 1 c0 1 -.5 1 -1 1 s-1 -.5 -1 -1z');
  assert(a[0].some(c=>c.op==='C'));assert(a[0].some(c=>c.op==='Q'));
  assert.deepEqual(parseProfile(serializeProfile(a)),a);
  const c=profileRegions('M1 0a1 1 0 11-2 0a1 1 0 11 2 0z');
  close(area(c[0].outer),Math.PI,.015);
  const rings=profileRegions(plate+' M1.3 1.4h.9v.4h-.9z');
  assert.equal(rings.length,2);assert.equal(rings[0].holes.length,1);
  assert(area(rings[0].holes[0])<0);
});
test('SVG geometry import is inert, keeps holes, and retains editable control points through export',async()=>{
  const d=readSvg(await get('outline.svg'));
  const regions=profileRegions(d);
  assert.equal(regions[0].holes.length,3);assert(d.includes('C'));
  const back=readSvg(exportSvg(d));
  assert.equal(profileRegions(back)[0].holes.length,3);
  assert.equal(profileRegions(readSvg('<svg><g transform="translate(5,7) scale(2)"><path d="M0 0L6 0L6 1L0 1Z"/></g></svg>',12))[0].outer[0][0],-6);
  for(const s of ['<script>alert(1)</script>','<path d="'+plate+'" onload="x"/>','<image href="x"/>','<foreignObject/>','<style/>','<path fill="url(#a)" d="'+plate+'"/>','<path d="M0 0L1 0"/>']){
    assert.throws(()=>readSvg('<svg>'+s+'</svg>'),s);
  }
  assert.throws(()=>readSvg('<!DOCTYPE evil><svg/>'));
  assert.throws(()=>readSvg('x'.repeat(300000)));
  for(const name of ['draw.svg','forms.pmskit']){
    assert.equal(planFileDrop([{name}],{workspace:'modeling'}).mode,'form-design');
    assert.throws(()=>planFileDrop([{name},{name:'ambiguous.glb'}],{workspace:'modeling'}));
  }
});
test('the same profile produces closed, oriented solids, not a textured quad',()=>{
  close(volume(build('extrude',{shape:2,profile:plate})),24);
  close(volume(build('revolve',{shape:90,profile:'M0 0H2V2H0Z'})),2*Math.PI,.01);
  close(volume(build('revolve',{shape:360,profile:'M1 0H2V2H1Z'})),6*Math.PI,.02);
  close(volume(build('sweep',{shape:1,rail:[[0,0,0],[0,0,4]],profile:'M-1 -1H1V1H-1Z'})),16);
  close(volume(build('sweep',{shape:1,rail:[[0,0,0],[0,0,5]],profile:plate})),60);
  const part=buildObject(makeModelObject('extrude','p',{shape:1,profile:plate}));
  part.group.updateMatrixWorld(true);
  const cast=x=>new Raycaster(new Vector3(x,2,4),new Vector3(0,0,-1)).intersectObject(part.group,true).length;
  assert(cast(.5)>0);assert.equal(cast(2),0);
  releasePart(part);
});
test('inward bevels retriangulate their caps around holes and keep cap normals planar',async()=>{
  const profile=readSvg(await get('outline.svg'));
  const g=build('extrude',{shape:.12,bevel:.018,profile});
  const {position:p,normal:n}=g.attributes;
  let faces=0;
  for(let i=0;i<p.count;i+=3) {
    if(![0,1,2].every(j=>Math.abs(p.getZ(i+j)-.06)<1e-6))continue;
    const [a,b,c]=[0,1,2].map(j=>new Vector3().fromBufferAttribute(p,i+j));
    assert(b.sub(a).cross(c.sub(a)).z>0,'a bevel flipped a cap triangle through a cutout');
    for(const j of [0,1,2])assert.equal(n.getZ(i+j),1);
    faces++;
  }
  assert(faces>50);
  assert.equal(g.userData.effectiveBevel,.018);
  assert(volume(g)>0);
  const edge=build('extrude',{shape:1,bevel:.33,profile:'M0 0H2V2H0Z M.09 .1H1.9V1.9H.09Z'});
  assert(edge.userData.effectiveBevel<.05);
  assert(volume(edge)>0);
});

test('solid validation rejects crossings, touching holes, invalid radii and excessive workloads before mutation',()=>{
  const bad=[
    {type:'extrude',profile:'M0 0 L2 2L0 2L2 0z'},{type:'extrude',profile:'M0 0 H2V2H0Z M0 1H1V1.2H0Z'},
    {type:'extrude',profile:'M0 0Q-1 1 2Z'},{type:'revolve',profile:'M-1 0 H1 V1H0Z'},
    {type:'sweep',rail:[[0,0,0],[0,0,0]]},{type:'sweep',rail:[[0,0,0],[0,1,0]],bevel:1},
    {type:'box',repeat:[{count:36,step:[1,0,0]},{count:24,step:[0,1,0]}]},
    {type:'sphere',shape:64,scatter:{count:128},repeat:[{count:3,step:[.3,0,0]}]},
    {type:'box',pbr:{pattern:'invalid'}},{type:'assembly',source:'missing'},{type:'box',along:{track:'missing'}},
    {type:'box',buoy:{water:'dry'}},{type:'grove',scatter:{count:102}},{type:'cloth',profile:plate}
  ];
  const m=modelingPreset(),before=JSON.stringify(m);
  for(const item of bad)assert.throws(()=>from({objects:[{id:'bad',...item}]},m),JSON.stringify(item));
  assert.equal(JSON.stringify(m),before);
});
test('a single SVG retains color layers and can drive a spotlight; dangling links fail without touching the lamp',async()=>{
  const m=await loadShotInputs({shot:file('outline.json'),svgs:[{id:'plate',path:file('outline.svg'),graphic:true}]});
  assert.equal(m.objects[0].graphic.layers.length,4);
  const model=from({...m,fixtures:[{id:'throw',kind:'spot',gobo:'plate'}]});
  assert.throws(()=>from({remove:['plate']},model));
  assert.throws(()=>from({objects:[{id:'plate',graphic:{enabled:false}}]},model));
  const edit=from({objects:[{id:'plate',graphic:{caption:'Door 4'}}]},model);
  assert.equal(edit.objects[0].graphic.layers.length,4);
  assert.equal(edit.fixtures[0].gobo,'plate');
  assert.deepEqual(from(compactShotPlan(edit)),edit);
  assert.throws(()=>from({objects:[{id:'plate',graphic:{layers:[{profile:'<svg onload="no">'},{profile:'bad'}]}}]},edit));
});

test('spline camera is bounded, continuously moving, and gently brakes at a turn',()=>{
  const camera={ease:'spline',keys:[0,.7,2.2,5].map((time,i)=>({time,target:[0,0,0],position:[i,1,7-i],fov:36+3*i}))};
  const scene=from({blank:true,camera});
  let previous=-1;
  for(let i=0;i<=200;i++){
    const {position,fov}=shotAt(scene,i/40);
    assert(position[0]>=previous&&position[0]<=3&&fov>=36&&fov<=45);
    previous=position[0];
  }
  const x=t=>shotAt(scene,t).position[0];
  const left=(x(.7)-x(.6999))*1e4,right=(x(.7001)-x(.7))*1e4;
  assert(left>.5&&Math.abs(left-right)<.002);
});

test('the distributed architecture can be reduced to a kit and a replayable blank plan',async()=>{
  const kits=['structure','arcade','furniture'].map(f=>file(f+'.pmskit'));
  const m=from(await loadShotInputs({shot:file('gallery.json'),kits}));
  assert(m.objects.length>20&&m.components.length>5);
  assert(!m.assets);assert(!Object.hasOwn(m,'preset'));
  const {plan,components}=splitShotSource(m);
  assert.equal(plan.blank,true);
  const kit=readKit(kitText(components),makeModelObject);
  assert.deepEqual(from({...plan,components:kit}),m);
  const stats=sceneSummary(m).build;
  assert(stats.instances>500&&stats.released===1&&stats.fixtures>=2);
  const other=from(await loadShotInputs({shot:file('ornament.json'),kits:[file('arcade.pmskit')]}));
  assert.deepEqual(other.components.find(d=>d.id==='lunette'),m.components.find(d=>d.id==='lunette'));
  assert(!other.objects.some(o=>o.type==='water'));
  assert.equal(other.fixtures.find(l=>l.gobo).gobo,'dial');
});

test('external kit supplies only validated data; overrides regenerate real geometry, GLB nodes and dimensions',async()=>{
  const defs=readKit(await get('rotor.pmskit'),makeModelObject);
  assert.deepEqual(readKit(kitText(defs),makeModelObject),defs);
  const scene=from({blank:true,components:defs,objects:[{id:'wheel',type:'assembly',source:'rotor'}]});
  const change=from({objects:[{id:'wheel',params:[{key:'blades',value:3}]}]},scene);
  const patched=from({objects:[{id:'wheel',params:[{key:'pitch',value:11}]}]},change);
  assert.equal(patched.objects[0].params.length,2);
  for(const [m,n] of [[scene,4],[change,3],[patched,3]]){
    const o=m.objects[0],part=buildObject(o,null,m);
    const blades=part.group.children[0].children.find(mesh=>mesh.name==='叶片');
    assert.equal(blades.count,n);
    assert.equal(bakeActor(part.group).children.filter(mesh=>mesh.name.startsWith('叶片')).length,n);
    releasePart(part);
  }
  assert.throws(()=>from({removeComponents:['rotor']},patched));
  assert.throws(()=>from({objects:[{id:'wheel',params:[{key:'bad',value:1}]}]},patched));
  assert.deepEqual(from(compactShotPlan(patched)),patched);
  assert.deepEqual(normalizeModelingRecipe(patched),patched);
});
test('a user component is linked across instances and its numeric binding cannot escape the allowlist',()=>{
  const def=componentFromObjects('module','Frame',[makeModelObject('extrude','rail',{profile:plate})],makeModelObject);
  def.controls=[{key:'depth',label:'depth',min:.03,max:1,value:.21,targets:[{part:'rail',field:'shape'}]}];
  const m=from({blank:true,components:[def],objects:[{id:'a',type:'assembly',source:'module'},{id:'b',type:'assembly',source:'module',position:[8,0,0]}]});
  const after=from({components:[{...def,controls:[{...def.controls[0],value:.66}]}]},m);
  for(const o of after.objects)close(resolveAssembly(after.components[0],o,makeModelObject)[0].shape,.66);
  assert.throws(()=>from({components:[{...def,controls:[{...def.controls[0],targets:[{part:'rail',field:'__proto__.pollute'}]}]}]},m));
  assert.equal({}.pollute,undefined);
  assert.throws(()=>from({components:[{id:'cycle',parts:[{id:'a',type:'assembly',source:'cycle'}]}]},m));
});
test('one sweep controls motion and arc-length placements with transforms; edits propagate by ID',()=>{
  const m=from({blank:true,objects:[
    {id:'guide',type:'sweep',rail:[[0,0,0],[0,1,0],[1,2,2]],position:[2,3,-2],rotation:[0,90,0],scale:[1,1,2],visible:false},
    {id:'mobile',type:'sphere',motion:{track:'guide',end:4}},
    {id:'railings',type:'box',along:{track:'guide',count:5,align:'tangent',tints:['#fff1af','#1c7932']}}
  ]});
  const [guide,mobile,rows]=m.objects,pts=guideSamples(guide,rows.along);
  assert.deepEqual(pts[0].position,[2,3,-2]);
  close(pts.at(-1).position[0],6);close(pts.at(-1).position[2],-3);
  pts.forEach((p,i)=>assert.deepEqual(p.position,actorAt(mobile,i).position));
  const part=buildObject(rows,null,m);
  const g=bakeActor(part.group);assert.equal(g.children.length,5);
  assert.notEqual(g.children[0].material.color.getHex(),g.children[1].material.color.getHex());
  g.children.forEach((n,i)=>close(n.position.distanceTo(new Vector3(...pts[i].position)),0));
  releasePart(part);
  const changed=from({objects:[{id:'guide',position:[3,3,-2]}]},m);
  close(actorAt(changed.objects[1],4).position[0],7);
  assert.notEqual(partSignature(rows,m),partSignature(changed.objects[2],changed));
  assert.throws(()=>from({remove:['guide']},m));
});
test('span arrays keep both ends attached across sloped rails, overhead anchors, edits and static bake',()=>{
  const m=from({blank:true,objects:[
    {id:'slope',type:'sweep',rail:[[0,1,0],[4,4,0]],visible:false},
    {id:'posts',type:'cylinder',position:[0,-.1,0],anchor:'center',scale:[.2,1.33,.2],
      along:{track:'slope',count:3,align:'span',level:-1}}
  ]});
  const check=(model,expected)=>{
    const o=model.objects[1],part=buildObject(o,null,model);
    part.setTransform(o);
    const baked=bakeActor(part.group);
    assert.equal(baked.children.length,expected.length);
    baked.children.forEach((n,i)=>{
      const box=new Box3().setFromObject(n,true);
      close(box.min.y,expected[i][0]);close(box.max.y,expected[i][1]);
      close(box.getCenter(new Vector3()).x,i*2);
      close(box.max.z-box.min.z,.2);
    });
    releasePart(part);
  };
  check(m,[[-1,.9],[-1,2.4],[-1,3.9]]);
  const overhead=from({objects:[{id:'slope',position:[0,1,0]},{id:'posts',position:[0,.15,0],along:{level:7}}]},m);
  check(overhead,[[2.15,7],[3.65,7],[5.15,7]]);
  const shift=from({objects:[{id:'posts',position:[0,0,0]}]},m);
  assert.notEqual(partSignature(m.objects[1],m),partSignature(shift.objects[1],shift));
  assert.throws(()=>from({objects:[{id:'posts',buoy:{water:'w'}},{id:'w',type:'water'}]},m));
});
test('two-axis arrays and seeded scatter use real bounds for framing and repeat after reopen',()=>{
  const m=from({blank:true,objects:[{id:'r',type:'box',shape:0,scale:[.5,2,1],repeat:[{count:4,step:[1,0,0],space:'assembly'},{count:3,step:[0,0,2]}]}]});
  const g=buildObject(m.objects[0],null,m);
  g.setTransform(m.objects[0]);
  const size=new Box3().setFromObject(g.group,true).getSize(new Vector3());
  close(size.x,3.5);close(size.z,5);
  const measured=measureSubject(m.objects[0],m);
  close(measured.max[0]-measured.min[0],3.5);
  assert.equal(sceneSummary(m).build.instances,12);
  releasePart(g);
  const scatter=from({objects:[{id:'r',repeat:[],scatter:{count:15,seed:564}}]},m);
  const original=buildObject(scatter.objects[0],null,scatter),again=buildObject(normalizeModelingRecipe(scatter).objects[0],null,scatter);
  assert.deepEqual(original.group.children[0].children[0].instanceMatrix.array,again.group.children[0].children[0].instanceMatrix.array);
  releasePart(original);releasePart(again);
});
test('export projections use scene metres, preserve sphere stripes at the seam and keep inputs untouched',()=>{
  const box=new BoxGeometry(1,1,1);
  const tex=box.attributes.uv.array.slice();
  const pattern={p:{pattern:'ceramic',size:.25},data:{uPivot:{value:new Vector3()}}};
  const b=patternUV(box,pattern,new Vector3(1,2,3));
  assert.deepEqual(box.attributes.uv.array,tex);
  close(Math.max(...b.attributes.uv.array),1.5);close(Math.min(...b.attributes.uv.array),-1.5);
  const raw=new SphereGeometry(1,48,24);
  pattern.p.pattern='segments';
  const a=patternUV(raw,pattern,new Vector3(1,1,1)).attributes.uv;
  for(let i=0;i<a.count;i+=3){
    const vals=[i,i+1,i+2].map(j=>a.getX(j));
    assert(vals.every(Number.isFinite));
    assert(Math.max(...vals)-Math.min(...vals)<.03);
  }
});
test('links distinguish data namespaces, include hidden dependencies and deduplicate grips',()=>{
  const model={objects:[
    {id:'a',source:'b',visible:false},{id:'b',motion:{track:'a'},source:'b'},
    {id:'c',along:{track:'a'}},{id:'d',sim:{handles:[{target:'b'},{target:'b'}]}},
    {id:'e',buoy:{water:'a'}}],fixtures:[{id:'b',gobo:'a'}],camera:{follow:'a'}};
  const a=objectLinks(model,'a');
  assert.equal(a.usedBy.length,5);
  assert.deepEqual(a.related,['b','c','e']);
  assert.deepEqual(a.siblings,['b']);
  assert.deepEqual(objectLinks(model,'b').usedBy.map(l=>l.relation),['handle']);
  assert.throws(()=>objectLinks(model,'z'));
});
test('GLB materials export ISO texture coordinates instead of renderer-specific properties',()=>{
  for(const value of [{channel:0,index:4},{channel:2,index:0},{channel:0,index:3,texCoord:1}]){
    const slot={...value};
    portablePBR().writeMaterial(null,{pbrMetallicRoughness:{metallicRoughnessTexture:slot}});
    assert.deepEqual(slot,{index:value.index,texCoord:value.texCoord??value.channel});
  }
  portablePBR().writeMaterial(null,{});
});
test('direct .pms replay samples arbitrary valid frames without a recipe or external overrides',async()=>{
  const args=['--studio-shot',file('one.pms'),'--studio-out',file('out')];
  const opts=readShotOptions([...args,'--studio-frame','118','--studio-frames','123,115,118']);
  assert.equal(opts.project,file('one.pms'));assert.equal(opts.shot,undefined);
  assert.deepEqual(opts.frames,[123,115,118]);assert.deepEqual(await loadShotInputs(opts),{frame:118});
  assert.deepEqual(await loadShotInputs(readShotOptions(args)),{});
  for(const extra of [['--studio-frame','-1'],['--studio-frame','1.2'],['--studio-frame','1,2'],
    ['--studio-frames','1,1'],['--studio-frames','1,2,3,4,5,6,7,8,9,10'],
    ['--studio-project',file('another.pms')],['--studio-asset','guest',file('model.glb')]])
      assert.throws(()=>readShotOptions([...args,...extra]));
});
test('native argument pairs preserve repeated inputs, embedded = and trailing flags',()=>{
  const args=['--studio-shot',file('outline.json'),'--studio-out',path.dirname(file('new'))];
  const mesh=file('带 空格=a.glb'),svg=file('outline.svg');
  const got=readShotOptions([...args,'--studio-svg','r',svg,'--studio-asset','hero',mesh,
    '--studio-graphic','print',svg,'--studio-asset','other',mesh,'--studio-video']);
  assert.equal(got.video,true);
  assert.deepEqual(got.assets,[{id:'hero',path:mesh},{id:'other',path:mesh}]);
  assert.deepEqual(got.svgs,[{id:'r',path:svg,graphic:false},{id:'print',path:svg,graphic:true}]);
  assert.throws(()=>readShotOptions([...args,'--studio-asset','hero','--studio-video']));
  assert.throws(()=>readShotOptions([...args,'--studio-graphic','print','relative.svg']));
});
test('check, patch, relight, compact and reload use identical data independent of example files',async()=>{
  const inp=readShotOptions(['--studio-shot',file('outline.json'),'--studio-out',path.dirname(file('x')),'--studio-svg','plate='+file('outline.svg')]);
  const input=await loadShotInputs(inp);
  const recipe=from(input);
  assert.equal(recipe.objects.length,1);assert(!recipe.assets);
  const changed=from({fixtures:[{id:'soft',position:[1,2,0],target:[0,0,0],power:1.72}],set:{probe:[0,1,0]}},recipe);
  assert.deepEqual(from(compactShotPlan(changed)),changed);
  assert.equal(from({fixtures:[{id:'soft',power:2}]},changed).fixtures[0].width,2);
  assert(!from({removeFixtures:['soft']},changed).fixtures);
  assert.throws(()=>from({fixtures:[{id:'soft',position:[1,1,1],target:[1,1,1]}]},changed));
  assert.throws(()=>validate('scene_preview',{looks:[{},{}],frames:[1,2]}));
  assert.throws(()=>validate('scene_preview',{looks:[{duration:30},{}]}));
  assert.throws(()=>readShotOptions(['--studio-shot',file('outline.json'),'--studio-out',path.dirname(file('x')),'--studio-kit','../a.pmskit']));
});
