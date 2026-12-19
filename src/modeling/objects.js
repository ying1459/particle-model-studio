import { buildTerrain } from './terrain.js';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { partBounds } from './part-bounds.js';
import { drawings } from './legacy-drawings.js';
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
import {releaseShapeLayout} from './morph-span.js';
import { modelPose, seedSequence } from '../core/modeling-recipe.js';

const vec = a => new THREE.Vector3(...a);
const tint = (color, f) => new THREE.Color(color).multiplyScalar(f);
const up = new THREE.Vector3(0,1,0);
const wood = '#493632', metal = '#323441';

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
  kit.finish();
}

export function buildObject(object,asset,model) {
  const group=new THREE.Group(), moving=new THREE.Group();
  group.add(moving);
  group.userData.modelId=object.id;
  const builder={lamp,skiff:boat,sailboat:boat,walker:buildPedestrian}[object.type] || shape;
  const design=STATIC_TYPES.includes(object.type)||object.type==='assembly';
  let animate,flex,surface;
  if(design)buildDesign(object,moving,model,shape);
  else if(object.type==='terrain')animate=buildTerrain(object,moving,disposeTree);
  else if(object.type==='water')surface=buildWater(object,moving);
  else if(FABRICS.includes(object.type))flex=buildFlexible(object,moving);
  else if(object.type==='asset')animate=buildAsset(object,moving,asset);
  else {
    const drawing=drawings[object.type];
    if(drawing){
      const kit=solids(moving,drawing.name||object.name,drawing.material);
      drawing.build(object,kit,tint);
      kit.finish();
    }else animate=builder(object,moving,solids);
    if(object.finish||object.pbr)moving.traverse(node=>finishSurface(node,object));
  }
  let motion=actorAt(object,0);
  return { group,flex,surface,landscape:moving.userData.landscape,motionRig:asset?.mmd?animate:null,rigStats:animate?.rigStats,handles:animate?.handles,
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
    update(o, seconds, recipe, continuous=false,frame) {
      const pose=modelPose(o,seconds,recipe.pace);
      moving.position.set(pose.x,pose.y,0);
      moving.rotation.z=pose.roll;
      return animate?.(seconds,recipe,motion,o,continuous,frame);
    }
  };
}

// Imported instances share meshes/textures with their library entry. Only
// per-instance skeletons are ours to release. Temporary composition probes
// obey the exact same ownership rule as the real viewport.
export function releasePart(part) {
  if (!part.asset) return disposeTree(part.group);
  part.motionRig?.dispose();
  for(const mat of part.lightingMaterials||[])mat.dispose();
  part.group.traverse(node=>{
    releaseShapeLayout(node);
    node.skeleton?.dispose();
    if(node.userData.mediumCard)node.material.dispose();
    if(node.userData.studioStrain)node.geometry.dispose();
    if(node.userData.studioRigMaterial){
      node.customDepthMaterial?.dispose();node.customDistanceMaterial?.dispose();
      if(!node.userData.studioModified)for(const m of [].concat(node.material))m.dispose();
    }
    if(node.userData.studioModified){
      node.geometry?.dispose();
      for(const m of [].concat(node.material||[]))m.dispose();
    }
  });
  part.group.removeFromParent();
}

export function measurePart(object,scene,asset){
  const part=buildObject(object,asset,scene);
  part.asset=asset;
  try{
    part.setTransform(object,scene.seconds,scene.pace);
    part.update(object,scene.seconds,scene);
    const box=partBounds(part.group);
    if(box.isEmpty())return null;
    const localSize=partBounds(part.group,{local:true}).getSize(new THREE.Vector3()).toArray();
    return {min:box.min.toArray(),max:box.max.toArray(),localSize};
  }finally{releasePart(part);}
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
  const done=new Set();
  function release(resource){
    if(!resource||done.has(resource))return;
    done.add(resource);resource.dispose();
  }
  group.traverse(node=>{
    if(node.isInstancedMesh)release(node);
    release(node.customDepthMaterial);
    if(!node.isSprite)release(node.geometry);
    for(const mat of [].concat(node.material||[])){
      if(['VectorGraphic','GrowthMask'].includes(mat?.map?.name))release(mat.map);
      release(mat);
    }
  });
  group.removeFromParent();
}
