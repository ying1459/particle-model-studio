// Run the production shader paths in an isolated WebGL2 context. The small
// scene is made out of test geometry, never a render substitute for a user file.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { rolldown } from 'rolldown';

const bundle=await rolldown({
  input:'motion-test-entry',platform:'browser',
  plugins:[{
    name:'motion-fixture',
    resolveId(id){if(id==='motion-test-entry')return process.cwd().replaceAll('\\','/')+'/motion-test-entry.js';},
    load(id){
      if(id.endsWith('/motion-test-entry.js'))return `
        export * from 'three';
        export {skinSetup} from './src/modeling/mmd-skin.js';
        export {materialPairs} from './src/modeling/material-pair.js';
        export {createPoseSolver} from './src/modeling/mmd-pose.js';
        export {createLiveSun} from './src/modeling/live-sun.js';
        export {createLiveResolve} from './src/modeling/live-resolve.js';
      `;
    }
  }]
});
let browser;
try{
  const code=(await bundle.generate({format:'iife',name:'MotionTest',codeSplitting:false})).output[0].code;
  browser=await chromium.launch({channel:'chrome'});
  const page=await browser.newPage(),errors=[];
  page.on('console',msg=>{if(msg.type()==='error'||/GL_INVALID|shader error/i.test(msg.text()))errors.push(msg.text().slice(0,1200));});
  page.on('pageerror',e=>errors.push(e.message));
  await page.addScriptTag({content:code});
  const result=await page.evaluate(()=>{
    const T=MotionTest;
    const renderer=new T.WebGLRenderer({powerPreference:'high-performance'});
    renderer.shadowMap.enabled=true;
    renderer.shadowMap.type=T.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate=false;
    renderer.setSize(256,256,false);
    const scene=new T.Scene(),camera=new T.PerspectiveCamera(35,1,.1,40);
    camera.position.set(4,3,10);camera.lookAt(0,0,0);
    const key=new T.DirectionalLight(0xffffff,2);
    key.position.set(2,5,1);
    key.castShadow=true;key.shadow.mapSize.set(256,256);
    scene.add(key,key.target);
    const parts=new Map();
    function add(id,x,y,z,g){
      const group=new T.Group();
      const mesh=new T.Mesh(g,new T.MeshStandardMaterial());
      mesh.castShadow=true;mesh.receiveShadow=true;
      group.position.set(x,y,z);
      group.add(mesh);scene.add(group);parts.set(id,{group});
      return group;
    }
    add('cover',0,0,0,new T.BoxGeometry(2,2,2));
    add('slab',0,-1.1,0,new T.BoxGeometry(7,.2,7));
    const actor=add('actor',-.86,1,1.5,new T.SphereGeometry(.8,24,16));
    const layers=T.createLiveSun(scene);
    const read=()=>{
      const pixels=new Uint8Array(256*256*4);
      renderer.readRenderTargetPixels(key.shadow.map,0,0,256,256,pixels);return pixels;
    };
    let previous,changes=0;
    const differences=[];
    for(let i=0;i<5;i++){
      actor.position.set(-2+i,1.1,1-i*.42);
      renderer.shadowMap.needsUpdate=true;
      renderer.render(scene,camera);
      const reference=read();
      if(previous)for(let j=0;j<reference.length;j++)changes+=reference[j]!==previous[j];
      layers.draw(renderer,key,camera,parts,[actor],i>0);
      const candidate=read();
      differences.push(candidate.reduce((n,x,j)=>n+Number(x!==reference[j]),0));
      previous=reference;
    }
    const rig=layers.stats();
    const temporal=T.createLiveResolve(),before=camera.projectionMatrix.clone();
    const depth=new T.WebGLRenderTarget(256,256,{depthTexture:new T.DepthTexture(256,256)});
    const samples=[];
    for(const time of [0,.017,.034,3.1,3.083]){
      const view=temporal.begin(camera,256,256,time);
      renderer.setRenderTarget(depth);renderer.render(scene,view);
      renderer.setRenderTarget(temporal.current);renderer.render(scene,view);
      temporal.draw(renderer,depth.depthTexture);samples.push(temporal.samples());
    }
    const stable=before.equals(camera.projectionMatrix);
    const dual=()=>{
      // An asymmetric half turn around Y must carry a strip around the
      // axis instead of flattening it. Compare GPU coverage against a
      // separately constructed rigid 90° rotation and translation.
      const g=new T.PlaneGeometry(.36,.7);
      g.rotateY(-Math.PI/2);g.translate(1,0,0);
      const n=g.attributes.position.count;
      const attr=(name,values)=>g.setAttribute(name,new T.Float32BufferAttribute(Array.from({length:n},()=>values).flat(),values.length));
      attr('skinWeight',[.5,.5,0,0]);attr('skinIndex',[0,1,0,0]);
      attr('pmsPivot',[0,0,0,2]);attr('pmsLeft',[0,0,0]);attr('pmsRight',[0,0,0]);
      g.clearGroups();g.addGroup(0,g.index.count,0);
      const material=()=>new T.MeshBasicMaterial({side:T.DoubleSide});
      const m={bones:[{name:'base',parent:-1,position:[0,0,0]},{name:'child',parent:0,position:[0,.5,0]}],
        order:[0,1],ik:[],morphs:[],skinTypes:[0,0,0,0,n],sdef:{center:g.attributes.pmsPivot.array},
        joints:g.attributes.skinIndex.array,weights:g.attributes.skinWeight.array};
      const skinned=new T.SkinnedMesh(g,[material()]);skinned.frustumCulled=false;
      const pose=T.createPoseSolver(m,null);pose.sample(0);
      pose.rotation[1].setFromAxisAngle(new T.Vector3(0,1,0),Math.PI);
      pose.local[0].x=.27;pose.branch(0);
      const skin=T.skinSetup(skinned,m,pose);skin.update();
      const ref=new T.Mesh(g,material());ref.rotation.y=Math.PI/2;ref.position.x=.27;
      const view=new T.OrthographicCamera(-1,1,1,-1,.01,10);
      view.position.z=3;
      function capture(o){
        renderer.setRenderTarget(depth);renderer.render(o,view);
        const pix=new Uint8Array(256*256*4);renderer.readRenderTargetPixels(depth,0,0,256,256,pix);return pix;
      }
      const a=capture(skinned),b=capture(ref);
      const count=b.reduce((n,v,i)=>n+Number(i%4===0&&v>0),0);
      const mismatch=a.reduce((n,v,i)=>n+Number(v!==b[i]),0);
      skin.dispose();g.dispose();ref.material.dispose();skinned.material[0].dispose();
      return {count,mismatch};
    };
    const qdef=dual();
    temporal.dispose();layers.dispose();depth.dispose();renderer.dispose();
    return {differences,changes,rig,stable,samples,qdef};
  });
  console.log(JSON.stringify(result));
  assert.deepEqual(errors,[]);
  assert(result.changes>1000);
  assert.deepEqual(result.differences,[0,0,0,0,0]);
  // A backend exposing its FBO uses one depth+colour blit per frame.
  // Backends hiding the handle exercise the fragment path instead.
  assert([0,5].includes(result.rig.copies));
  assert.deepEqual(result.rig,{builds:1,draws:5,copies:result.rig.copies,regions:0,scans:0});
  assert(result.qdef.count>2000);assert.equal(result.qdef.mismatch,0);
  assert(result.stable);
  assert.deepEqual(result.samples,[1,2,3,1,2]);
  const packed=await page.evaluate(async()=>{
    const T=MotionTest,w=1381,h=769;
    const bytes=new Uint8ClampedArray(w*h*4);
    for(let i=0;i<w*h;i++){
      bytes[4*i]=170;bytes[4*i+1]=(i*67+i%13)&255;
      bytes[4*i+2]=(i*11+(i>>4))&255;bytes[4*i+3]=255;
    }
    const image=await createImageBitmap(new ImageData(bytes,w,h),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
    const source=new T.Texture(image);source.flipY=false;source.needsUpdate=true;
    source.wrapS=T.MirroredRepeatWrapping;source.repeat.set(7.2,1.3);source.offset.set(.65,.09);source.rotation=.51;
    const mat=new T.MeshStandardMaterial({metalnessMap:source,roughnessMap:source,metalness:.76,roughness:.66});
    const group=new T.Group(),quad=new T.PlaneGeometry(2,2),mesh=new T.Mesh(quad,mat);
    mesh.userData.studioAsset=true;group.add(mesh);
    const parts=new Map([['a',{group,asset:{gltf:{}}}]]);
    const renderer=new T.WebGLRenderer(),gl=renderer.getContext();
    const pairs=T.materialPairs(renderer),eye=new T.OrthographicCamera(-1,1,1,-1,0,2);
    eye.position.z=1;
    const light=new T.DirectionalLight(0xffffff,2),scene=new T.Scene();
    light.position.set(.2,.25,1);scene.add(group,light);
    const target=new T.WebGLRenderTarget(240,240);
    renderer.setRenderTarget(target);
    function shaded(){
      renderer.render(scene,eye);
      const out=new Uint8Array(240*240*4);
      renderer.readRenderTargetPixels(target,0,0,240,240,out);return out;
    }
    const ref=shaded(),key=mat.customProgramCacheKey,compile=mat.onBeforeCompile;
    pairs.begin(parts,false);
    const active=pairs.stats(),map=mat.roughnessMap,fbo=renderer.getRenderTarget()===target;
    const packed=shaded();pairs.restore();
    const restored=mat.roughnessMap===source&&mat.metalnessMap===source&&key===mat.customProgramCacheKey&&compile===mat.onBeforeCompile;
    pairs.begin(parts,true);const shared=mat.metalnessMap===map;pairs.restore();
    const pass=new T.Scene(),compare=new T.ShaderMaterial({
      uniforms:{original:{value:source},pair:{value:map},level:{value:0}},
      vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader:`
        uniform highp sampler2D original,pair;
        uniform int level;
        void main(){
          ivec2 p=ivec2(gl_FragCoord.xy);
          vec2 a=texelFetch(original,p,level).gb;
          vec2 b=texelFetch(pair,p,level).rg;
          gl_FragColor=vec4(abs(a-b),a);
        }`
    });
    pass.add(new T.Mesh(quad,compare));
    const test=new T.WebGLRenderTarget(w,h);
    let errors=0,total=0,range=0;
    const levels=map.mipmaps.length;
    const out=new Uint8Array(w*h*4);
    for(let level=0;level<levels;level++){
      const a=Math.max(1,w>>level),b=Math.max(1,h>>level);
      compare.uniforms.level.value=level;test.viewport.set(0,0,a,b);renderer.setRenderTarget(test);
      renderer.render(pass,eye);
      renderer.readRenderTargetPixels(test,0,0,a,b,out);
      for(let i=0;i<a*b;i++){
        errors+=Number(out[4*i]!==0)+Number(out[4*i+1]!==0);
        if(out[4*i+2]!==out[4*i+3])range++;
      }
      total+=a*b*2;
    }
    const ao=new T.MeshStandardMaterial({aoMap:source.clone()});
    group.add(new T.Mesh(quad,ao));
    pairs.begin(parts,false);
    const untouched=mat.roughnessMap===source&&pairs.stats().bytes===0;
    pairs.restore();ao.aoMap.dispose();ao.dispose();
    pairs.begin(new Map(),false);pairs.restore();
    const released=pairs.stats().bytes===0;
    const different=packed.reduce((n,c,i)=>n+Number(c!==ref[i]),0);
    const signal=new Set(packed).size;
    renderer.setRenderTarget(null);pairs.dispose();target.dispose();test.dispose();source.dispose();image.close();
    mat.dispose();compare.dispose();quad.dispose();
    const glError=gl.getError();renderer.dispose();
    return {active,levels,fbo,range,restored,shared,released,untouched,total,errors,different,signal,glError};
  });
  console.log('MATERIAL PAIRS',JSON.stringify(packed));
  assert(packed.restored&&packed.shared&&packed.released&&packed.untouched&&packed.fbo);
  assert(packed.levels===11&&packed.active.maps===1&&packed.total===packed.active.bytes);
  assert(packed.range>100000&&packed.signal>10);
  assert.equal(packed.errors,0);assert.equal(packed.different,0);assert.equal(packed.glError,0);
  assert.deepEqual(errors,[]);
}finally{await browser?.close();await bundle.close();}
