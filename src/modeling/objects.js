import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildDesign } from './scene-instances.js';
import { finishSurface } from './surfaces.js';
import { buildWater } from './water-patch.js';
import { createDynamics } from './dynamics.js';
import { buildFlexible } from './flexible-mesh.js';
import { STATIC_TYPES, FABRICS } from '../core/form-tools.js';
import { actorAt } from '../core/scene-motion.js';
import { relativeBounds } from '../core/shot-composition.js';
import { buildPedestrian } from './pedestrian.js';
import { buildAsset } from './glb-actor.js';
import { modelPose, seedSequence } from '../core/modeling-recipe.js';

const vec = a => new THREE.Vector3(...a);
const tint = (color, f) => new THREE.Color(color).multiplyScalar(f);
const turn = Math.PI * 2;
const up = new THREE.Vector3(0,1,0);
const wood = '#493632', metal = '#323441', dark = '#201f2a';

// Bake disconnected solids into one mesh per rigid part. This keeps a few
// hundred planks, spokes and rail fittings from becoming hundreds of draws.
export function solids(parent, name, options = {}) {
  const parts = [];
  function add(source, color, where = [0,0,0], angle = [0,0,0]) {
    const g = source.index ? source.toNonIndexed() : source;
    g.deleteAttribute('uv');
    g.clearGroups();
    const rotation = angle.isQuaternion ? angle : new THREE.Quaternion().setFromEuler(new THREE.Euler(...angle));
    g.applyQuaternion(rotation);
    g.translate(...where);
    const c = new THREE.Color(color);
    const colors = new Float32Array(g.attributes.position.count * 3);
    for (let i=0; i<colors.length; i+=3) c.toArray(colors,i);
    g.setAttribute('color',new THREE.BufferAttribute(colors,3));
    parts.push(g);
  }
  function box(size, where, color, angle) { add(new THREE.BoxGeometry(...size),color,where,angle); }
  function orb(scale, where, color, angle, segments=12) {
    add(new THREE.SphereGeometry(1,segments,Math.max(6,segments-4)).scale(...scale),color,where,angle);
  }
  function rod(a,b,r,color,end=r,sides=9) {
    const v=vec(b).sub(vec(a)), len=v.length();
    if (len < 1e-6) return;
    const q=new THREE.Quaternion().setFromUnitVectors(up,v.normalize());
    add(new THREE.CylinderGeometry(end,r,len,sides),color,vec(a).lerp(vec(b),.5).toArray(),q);
  }
  function ring(at, radius, tube, color, angle) {
    add(new THREE.TorusGeometry(radius,tube,8,36),color,at,angle);
  }
  function tube(points,r,color) {
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(vec)),points.length*5,r,6,false),color);
  }
  function finish() {
    if (!parts.length) return;
    const geo = mergeGeometries(parts,false);
    const material = options.unlit ? new THREE.MeshBasicMaterial({vertexColors:true}) :
      new THREE.MeshStandardMaterial({vertexColors:true,roughness:options.roughness ?? .78, metalness:options.metalness ?? .05});
    const result = new THREE.Mesh(geo,material);
    result.name = name;
    result.castShadow = result.receiveShadow = !options.unlit;
    parent.add(result);
    return result;
  }
  return { add,box,orb,rod,ring,tube,finish };
}

function pier(o, root) {
  const kit=solids(root,'Deck · timber',{roughness:.73});
  const {box,rod} = kit;
  const length=o.shape, half=length/2, plankCount=Math.round(length/.237);
  const rand=seedSequence(428);
  for (let i=0;i<plankCount;i++) {
    const x=-half+length*(i+.5)/plankCount;
    box([length/plankCount-.006,.102,2.35],[x,-.052-rand()*.003,0],tint(o.color,.65+rand()*.64));
    if (i%2===0) for (const z of [-.9,.9]) box([.017,.005,.014],[x,.0008,z],metal);
  }
  for (const z of [-1.015,1.015]) {
    box([length,.24,.16],[0,-.2,z],wood);
    box([length,.085,.06],[0,-.34,z],dark);
  }
  const bays=Math.ceil(length/2.6), w=length/bays;
  for(let i=0; i<=bays;i++) {
    const x=-half+w*i;
    box([.24,.18,2.5],[x,-.37,0],wood);
    for (const z of [-1,1]) {
      box([.175,1.36,.18],[x,-1.05,z],tint(wood,.8));
      box([.195,.065,.2],[x,-.56,z],metal);
      if(i>0) box([.085,1.19,.09],[x-.42,-.76,z],'#533f39',[0,0,.8]);
      if(i<bays) box([.085,1.19,.09],[x+.42,-.76,z],wood,[0,0,-.8]);
    }
    if (!o.variant) {
      rod([x,0,-1.05],[x,1.05,-1.05],.029,metal);
      box([.1,.04,.1],[x,.02,-1.05],metal);
    }
  }
  if (!o.variant) for(const y of [.28,.52,.76,1.05]) {
    rod([-half,y,-1.05],[half,y,-1.05],y>1?.037:.008,y>1?'#70513a':metal);
  }
  kit.finish();
}

function lamp(o,root) {
  const kit=solids(root,'Lamp · frame',{metalness:.44}), {rod,box,orb}=kit;
  const h=o.shape, c=o.color;
  rod([0,0,0],[0,.33,0],.111,c,.079,12);
  rod([0,.26,0],[0,h,0],.049,c,.033,12);
  rod([0,h-.09,0],[.74,h-.09,0],.033,c);
  rod([0,h-.43,0],[.36,h-.09,0],.017,c);
  rod([.72,h-.1,0],[.72,h-.29,0],.018,c);
  rod([.72,h-.31,0],[.72,h-.22,0],.22,c,.047,18);
  rod([.72,h-.34,0],[.72,h-.31,0],.222,c,.22,20);
  orb([.05,.05,.05],[0,h,0],c);
  for(const y of [.05,.29,.35,h-.11])box([.114,.035,.114],[0,y,0],c);
  kit.finish();
  const bulb=solids(root,'Lamp · light',{unlit:true});
  bulb.rod([.72,h-.49,0],[.72,h-.335,0],.058,'#ffe6ab',.093,20);
  bulb.rod([.72,h-.351,0],[.72,h-.334,0],.18,'#fff4d2',.18,20);
  bulb.finish();
  const glow=new THREE.Sprite(new THREE.ShaderMaterial({
    uniforms:{strength:{value:1}},transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,
    vertexShader:`varying vec2 vUv;
    void main(){vUv=uv;vec4 eye=modelViewMatrix*vec4(0.,0.,0.,1.);
    eye.xy+=position.xy*vec2(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz));
    gl_Position=projectionMatrix*eye;}`,
    fragmentShader:`uniform float strength;varying vec2 vUv;
    void main(){vec2 p=vUv-.5;float r=length(p)*2.;
    float a=.32*exp(-r*6.)+.84*exp(-r*r*77.)+.25*exp(-abs(p.y)*125.-abs(p.x)*12.);
    gl_FragColor=vec4(1.,.63,.235,a*strength*smoothstep(0.,.17,1.-r));}`
  }));
  glow.scale.setScalar(1.65);glow.position.set(.72,h-.39,.097);glow.userData.helper=true;
  root.add(glow);
  const spot = new THREE.PointLight(0xffb366,2.5,5,2);
  spot.position.set(.72,h-.5,0);spot.userData.helper=true;root.add(spot);
  return (time,recipe) => {glow.material.uniforms.strength.value=recipe.glow;spot.intensity=recipe.glow*4.6;};
}

function bicycle(o,root) {
  const kit=solids(root,'Bicycle',{metalness:.3}), {ring,rod,orb,tube,box}=kit;
  const r=o.shape, c=o.color, hub='#7a7474';
  for (const x of [-.557,.557]) {
    const center = [x,r,0];
    ring(center,r-.021,.021,dark);
    ring(center,r-.05,.008,hub);
    for(let i=0;i<20;i++){
      const a=i*turn/20;
      rod(center,[x+(r-.052)*Math.cos(a),r+(r-.052)*Math.sin(a),0],.0028,hub,.0028,4);
    }
    rod([x,r,-.04],[x,r,.04],.021,hub);
  }
  const crank=[-.116,r-.052,0], seat=[-.226,r+.425,0], head=[.312,r+.438,0], low=[.356,r+.293,0];
  rod([-.557,r,0],seat,.011,c);rod([-.557,r,0],crank,.012,c);rod(seat,head,.02,c);
  rod(crank,low,.022,c);rod(crank,seat,.021,c);rod(head,low,.023,c);
  for(const z of [-.022,.022])rod(low,[.557,r,z],.014,c);
  rod(seat,[-.255,r+.561,0],.015,hub);
  orb([.126,.026,.041],[-.244,r+.553,0],dark);
  rod(head,[.291,r+.59,0],.014,hub);
  tube([[.34,r+.552,-.242],[.428,r+.59,-.15],[.308,r+.593,0],[.428,r+.59,.15],[.34,r+.552,.242]],.013,hub);
  ring(crank,.088,.01,metal);
  for(const side of [-1,1]){
    rod(crank,[.014*side-.116,r-.052+.163*side,.058*side],.012,metal);
    box([.079,.019,.09],[.014*side-.116,r-.052+.163*side,.058*side],dark);
  }
  for (const side of [-1,1]) {
    const z=side*.037;
    tube([[-.74,r+.39,z],[-.561,r+.399,z],[-.304,r+.387,z]],.009,metal);
    rod([-.557,r,z],[-.7,r+.391,z],.006,hub);
    rod([-.557,r,z],[-.414,r+.392,z],.006,hub);
    rod([-.304,r+.387,z],[-.226,r+.393,0],.007,hub);
  }
  for (const x of [-.731,-.62,-.456,-.311])rod([x,r+.39,-.037],[x,r+.39,.037],.006,metal);
  for(const sign of [-1,1])rod([-.557,r+.036*sign,.031],[crank[0],crank[1]+.083*sign,.03],.004,hub);
  kit.finish();
}

function boat(o,root) {
  const yacht=o.type==='sailboat';
  const kit=solids(root,'Hull & rigging'), {rod,box}=kit;
  const length=yacht?4.5:o.shape;
  const contour = new THREE.Shape();
  contour.moveTo(-.5*length,.36);
  contour.lineTo(-.424*length,-.026);
  contour.lineTo(.37*length,-.026);
  contour.quadraticCurveTo(.461*length,.084,.51*length,.39);
  contour.quadraticCurveTo(.01*length,.257,-.5*length,.36);
  const hull=new THREE.ExtrudeGeometry(contour,{depth:.8,bevelThickness:.04,bevelSize:.032,bevelSegments:2});
  hull.translate(0,0,-.4);
  const pos=hull.attributes.position;
  for(let i=0;i<pos.count;i++) pos.setZ(i,pos.getZ(i)*Math.max(.03,1-Math.pow(Math.abs(pos.getX(i))/length*2,4)));
  hull.computeVertexNormals();
  kit.add(hull,yacht?'#484655':o.color);
  box([length*.77,.045,.81],[0,.315,0],tint(o.color,.72));
  if(yacht){
    box([1.86,.235,.76],[-.35,.436,0],o.color);
    for(let k=0;k<4;k++)box([.317,.149,.781],[-1.026+k*.438,.464,0],metal);
    box([2.02,.044,.82],[-.35,.587,0],o.color);
    rod([.23,.4,0],[.23,o.shape,0],.028,metal,.012,12);
    rod([-1.9,.39,0],[.23,o.shape-.06,0],.006,metal);
    rod([1.98,.36,0],[.23,o.shape-.15,0],.006,metal);
    rod([.235,.95,0],[-1.46,.916,0],.026,o.color);
    for(let i=0;i<5;i++)rod([.62+i*.31,.34,.31],[.62+i*.31,.52,.31],.011,metal);
    rod([.56,.5,.31],[1.96,.5,.31],.012,metal);
  } else for (let k=0;k<3;k++)box([.15,.048,.88],[(k-1)*length*.254,.372,0],wood);
  kit.finish();
}

function shape(o,root) {
  const kit=solids(root,o.name), c=o.color,p=o.shape;
  if (o.type==='box') kit.add(p?new RoundedBoxGeometry(1,1,1,3,p):new THREE.BoxGeometry(1,1,1),c,[0,.5,0]);
  if (o.type==='sphere') kit.orb([.57,.57,.57],[0,.57,0],c,[0,0,0],p);
  if (o.type==='cylinder') kit.rod([0,0,0],[0,1.24,0],.5,c,p,36);
  if (o.type==='cone') kit.rod([0,0,0],[0,1.3,0],p,c,0,36);
  if (o.type==='torus') kit.ring([0,.68+p,0],.68,p,c);
  if (o.type==='vase') {
    const pts=[[0,0],[.29,0],[.32,.025],[.32,.11],[.4,.21],[p,.54],[p*.98,.77],[p*.88,.93],[.24,1.23],[.196,1.47],[.21,1.55],[.26,1.59],[.25,1.64],[.186,1.641],[.143,1.59],[.17,1.3],[p*.8,.93],[p*.91,.6],[.28,.18],[0,.16]];
    const profile=new THREE.CatmullRomCurve3(pts.map(([radius,height])=>new THREE.Vector3(radius,height,0)));
    const rings=profile.getPoints((pts.length-1)*6)
      .map(point=>new THREE.Vector2(Math.max(0,point.x),Math.max(0,point.y)));
    kit.add(new THREE.LatheGeometry(rings,80),c);
  }
  if (o.type==='pine') {
    const rand=seedSequence(120);
    kit.rod([0,0,0],[0,p,0],p*.038,wood,.008);
    for(let i=0;i<115;i++) {
      const a=i*2.4,h=.16+i/145,len=p*(1-h)*(.17+rand()*.15);
      kit.rod([Math.sin(a)*len,p*h,Math.cos(a)*len],[0,p*h+len*.43,0],len*.27,tint(c,.67+rand()*.9),.015,6);
    }
  }
  if (o.type==='house') {
    kit.box([3.6,2.4,2.45],[0,1.2,0],c);
    for (const sign of [-1,1]) {
      kit.box([4,.13,Math.hypot(1.5,p)],[0,2.4+p*.5,sign*.74],wood,[sign*Math.atan2(p,1.5),0,0]);
      kit.box([.63,.8,.06],[sign*1.06,1.34,1.24],'#698897');
      kit.box([.05,.81,.08],[sign*1.06,1.34,1.25],wood);
    }
    kit.box([.74,1.76,.05],[0,.88,1.247],wood);
  }
  kit.finish();
}

export function buildObject(object,asset,model) {
  const group=new THREE.Group(), moving=new THREE.Group();
  group.add(moving);
  group.userData.modelId=object.id;
  const builder={pier,lamp,bicycle,skiff:boat,sailboat:boat,walker:buildPedestrian}[object.type] || shape;
  const design=STATIC_TYPES.includes(object.type)||object.type==='assembly';
  let animate,flex,surface;
  if(design)buildDesign(object,moving,model,shape);
  else if(object.type==='water')surface=buildWater(object,moving);
  else if(FABRICS.includes(object.type))flex=buildFlexible(object,moving);
  else if(object.type==='asset')animate=buildAsset(object,moving,asset);
  else {
    animate=builder(object,moving,solids);
    if(object.finish||object.pbr)moving.traverse(node=>finishSurface(node,object));
  }
  let motion=actorAt(object,0);
  return { group,flex,surface,
    setTransform(o,seconds=0,pace=1) {
      group.name=o.name;
      motion=actorAt(o,seconds,pace);
      group.position.fromArray(motion.position);
      group.rotation.set(...o.rotation.map(THREE.MathUtils.degToRad));
      group.rotation.y+=motion.yaw;
      group.rotation.z+=motion.roll||0;
      group.scale.fromArray(o.scale);
      group.visible=o.visible;
    },
    update(o, seconds, recipe) {
      const pose=modelPose(o,seconds,recipe.pace);
      moving.position.set(pose.x,pose.y,0);
      moving.rotation.z=pose.roll;
      animate?.(seconds,recipe,motion,o);
    }
  };
}

// Imported instances share meshes/textures with their library entry. Only
// per-instance skeletons are ours to release. Temporary composition probes
// obey the exact same ownership rule as the real viewport.
export function releasePart(part) {
  if (!part.asset) return disposeTree(part.group);
  part.group.traverse(node=>{
    node.skeleton?.dispose();
    if(node.userData.mediumCard)node.material.dispose();
    if(node.userData.studioModified){
      node.geometry?.dispose();
      for(const m of [].concat(node.material||[]))m.dispose();
    }
  });
  part.group.removeFromParent();
}

export function measureSubject(object,scene,asset,options) {
  const part=buildObject(object,asset,scene);
  part.asset=asset;
  const pieces=new Map([[object.id,part]]);
  let dynamics;
  try {
    if(object.sim||object.buoy||object.surface){
      const participants=scene.objects.filter(o=>object.sim?.handles?.some(h=>h.target===o.id)||
        o.visible&&(o.id===object.id||o.collider||o.surface||o.buoy||o.type==='sweep'));
      for(const o of participants)if((o.collider||o.buoy)&&o!==object)pieces.set(o.id,buildObject(o,null,scene));
      dynamics=createDynamics({...scene,objects:participants},pieces);
    }
    return relativeBounds(object,scene,time=>{
      part.setTransform(object,time,scene.pace);
      part.update(object,time,scene);
      if(dynamics){
        for(const other of scene.objects)if(other.id!==object.id)pieces.get(other.id)?.setTransform(other,time,scene.pace);
        dynamics.apply(pieces,time);
      }
      part.group.updateMatrixWorld(true); // updates skinned bindMatrixInverse, not just world matrices
      const box=new THREE.Box3();
      part.group.traverseVisible(node=>{
        if(!node.isMesh||node.userData.helper)return;
        if(node.isSkinnedMesh) {
          node.skeleton.update();
          node.computeBoundingBox();
        }
        if(node.morphTargetInfluences?.length){
          const local=new THREE.Vector3();
          for(let i=0;i<node.geometry.attributes.position.count;i++){
            node.getVertexPosition(i,local);box.expandByPoint(local.applyMatrix4(node.matrixWorld));
          }
        } else {
          const source=node.isSkinnedMesh||node.isInstancedMesh?node:node.geometry;
          if(!source.boundingBox)source.computeBoundingBox();
          box.union(source.boundingBox.clone().applyMatrix4(node.matrixWorld));
        }
      });
      return {min:box.min.toArray(),max:box.max.toArray(),anchor:part.group.position.toArray()};
    },options);
  }finally{pieces.forEach(releasePart);}
}

export function disposeTree(group) {
  group.traverse(node=>{
    if(node.isInstancedMesh)node.dispose();
    if(node.material?.map?.name==='VectorGraphic')node.material.map.dispose();
    if (!node.isSprite) node.geometry?.dispose();
    if (Array.isArray(node.material)) node.material.forEach(m=>m.dispose());
    else node.material?.dispose();
  });
  group.removeFromParent();
}
