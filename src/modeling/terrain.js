import * as THREE from 'three';
import { terrainSampler } from '../core/elevation.js';
import { pigmentGLSL,pigmentLattice } from './pigment-lattice.js';
import {detailSurface,meadowField} from './ground-surface.js';
import { registerElevation } from './lake-window.js';
import { buildCover } from './land-cover.js';

const coords=`
varying vec3 landPos;
varying vec3 landAxis;
varying vec3 landCavity;
`;
const stone=pigmentGLSL+`
uniform vec3 uLandRock;
uniform vec3 uLandIce;
uniform vec4 uSnow,uBedding;
uniform vec2 uLeeward;
uniform vec3 uRock;
float lmGrain(vec2 p){return scalarNoise(p);}
float lmFractal(vec2 p){return grainFbm(p);}
vec3 lmNormal(vec3 n,vec3 p,float h){
  vec3 a=dFdx(p),b=dFdy(p);
  vec3 r=cross(b,n),s=cross(n,a);
  float det=dot(a,r);
  vec3 grad=sign(det)*(dFdx(h)*r+dFdy(h)*s);
  return normalize(max(abs(det),1.e-12)*n-grad);
}
`;
const texturize=`
  // Use the three face planes on crags instead of pulling a single XZ
  // projection down a vertical cut. Low ripples survive on shallow slopes.
  vec3 axis=normalize(landAxis);
  vec3 blend=pow(abs(axis),vec3(4.));
  blend/=max(.001,blend.x+blend.y+blend.z);
  vec3 geo=landPos*uBedding.w;
  vec3 uvw=geo+vec3(uRock.z);
  vec2 loc=landPos.xz+landPos.y*vec2(.214,-.732)+uRock.z;
  float pix=max(.00001,length(fwidth(landPos)));
  float mass=lmFractal(uvw.yz*.29)*blend.x+lmFractal(uvw.xz*.29)*blend.y+lmFractal(uvw.xy*.29)*blend.z;
  float veins=lmFractal(uvw.yz*vec2(1.62,.89)+mass*1.54)*blend.x+
    lmFractal(uvw.xz*vec2(.89,1.62)+mass*1.54)*blend.y+
    lmFractal(uvw.xy*vec2(.89,1.62)+mass*1.54)*blend.z;
  float bed=dot(geo,uBedding.xyz)+mass*.71+(veins-.55)*.22;
  float fold=lmFractal(vec2(geo.x*.36+geo.z*.21,bed*4.18)+uRock.z+veins*.54);
  float fleck=lmFractal(loc*4.72+veins*1.47);
  float dust=lmGrain(loc*62.);
  float strata=1.-smoothstep(.019,.12,abs(fract(bed+.038*(fleck-.512))-.5));
  float nearBand=1.-smoothstep(.097,.46,pix*uBedding.w);
  float closeUp=1.-smoothstep(.02,.15,pix);
  float g=(mass-.47)*.84+(veins-.49)*.91+(fleck-.5)*(.38+.49*nearBand)+(dust-.5)*.27*closeUp;
  vec3 face=normalize(cross(dFdx(landPos),dFdy(landPos)));
  float slope=mix(axis.y,abs(face.y),.21);
  float jagged=slope+(g*.125+(fold-.5)*.09)*uRock.y;
  float cliff=(1.-smoothstep(uRock.x-.092,uRock.x+.136,jagged))*(1.-landCavity.z);
  float cut=smoothstep(.47,.76,veins-.36*(fold-.5)+.28*(fleck-.5));
  float channels=1.-smoothstep(.055,.284,abs(veins-1.31*mass+.119+.18*(fold-.5)));
  float soil=clamp(1.+uRock.y*(g+.124*(cut-.35)+.23*(fold-.52)),.216,2.06);
  vec3 binder=diffuseColor.rgb*soil;
  binder*=vec3(1.+(mass-.45)*.32,1.,1.-(veins-.5)*.32);
  float split=.29*nearBand*strata+.31*max(0.,channels-.24);
  vec3 wall=uLandRock*clamp(1.+uRock.y*(.59*g+.42*cut+.47*(fold-.51)-split),.095,1.86);
  wall*=mix(vec3(1.),vec3(.71,.83,.57),smoothstep(.59,.79,.62*veins+.49*fleck)*smoothstep(.42,.89,slope));
  float frost=0.;
  if(uSnow.w>0.){
    float drift=dot(axis.xz,uLeeward);
    float storage=landCavity.y*.87+drift*.71+(mass-.51)*.68;
    float h=landPos.y-uSnow.x+uSnow.y*(g*.47+storage);
    float altitude=smoothstep(-uSnow.y,uSnow.y,h);
    float catchment=jagged+storage*.22+.084*(channels-.47);
    frost=smoothstep(.218,.722,altitude*smoothstep(uSnow.z-.237,uSnow.z+.166,catchment));
    frost*=1.-landCavity.z;
  }
  vec3 snow=uLandIce*(.957+g*.104);
  diffuseColor.rgb=mix(mix(binder,wall,cliff),snow,frost)*landCavity.x;
  float relief=((veins-.5)*.076+(mass-.5)*.283+(fleck-.5)*.021+(dust-.5)*.0019*closeUp)*uRock.y;
  relief*=mix(.34,1.62,cliff)*(1.-frost*.83);
  relief+=min(2.,1./uBedding.w)*cliff*(.036*(fold-.5)-.025*split)*uRock.y*(1.-frost);
`;

function surface(t,sward){
  const mat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.93,side:THREE.DoubleSide});
  mat.name='Elevation • strata';
  mat.shadowSide=THREE.DoubleSide;
  const rad=Math.PI/180;
  const phi=t.bearing*rad,spin=t.dip*rad;
  mat.customProgramCacheKey=()=> 'landform-2';
  mat.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,{
      uMineral:{value:pigmentLattice()},
      uBedding:{value:new THREE.Vector4(Math.cos(phi)*Math.sin(spin),Math.cos(spin),-Math.sin(phi)*Math.sin(spin),1/t.strata)},
      uLeeward:{value:new THREE.Vector2(Math.cos(phi)*t.snowDrift,-Math.sin(phi)*t.snowDrift)},
      uLandRock:{value:new THREE.Color(t.rock)},uLandIce:{value:new THREE.Color(t.snowColor)},
      uRock:{value:new THREE.Vector3(Math.cos(t.cliff*rad),t.grain,(t.seed%977)*3.11)},
      uSnow:{value:new THREE.Vector4(t.snowLine,t.snowFade,Math.cos(t.snowSlope*rad),t.snow?1:0)}
    });
    shader.vertexShader=coords+'attribute vec3 cavity;\n'+shader.vertexShader
      .replace('#include <begin_vertex>','#include <begin_vertex>\nlandPos=position;landAxis=normal;landCavity=cavity;');
    shader.fragmentShader=coords+stone+shader.fragmentShader
      .replace('#include <color_fragment>','#include <color_fragment>\n'+texturize)
      .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=clamp(roughnessFactor-.21*cliff*fold-.16*frost+.057*(dust-.5)*closeUp,.52,1.);')
      .replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\nnormal=lmNormal(normal,-vViewPosition,relief);')
      .replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\ntotalEmissiveRadiance+=frost*diffuseColor.rgb*vec3(.08,.12,.17);');
  };
  detailSurface(mat,t,'soil',sward);
  return mat;
}

// A short horizon scan catches concave valleys without making lit,
// uniformly sloping ground darker. It also supplies the snow catchment.
function ambient(heights,nx,nz,sx,sz){
  const stride=nx+1;
  return (i,j,k)=>{
    let pocket=0;
    for(let d=1;d<=16;d*=2){
      const h=heights[k];
      const x=i<d||i+d>nx?0:(heights[k-d]+heights[k+d]-2*h)/(d*sx);
      const z=j<d||j+d>nz?0:(heights[k-d*stride]+heights[k+d*stride]-2*h)/(d*sz);
      pocket+=Math.atan(.68*(x+z));
    }
    return Math.min(1,Math.max(-1,pocket*.29));
  };
}
// Use the exact survey vertices, normals, tints and path masks for a
// coarser interactive grid. The original heightfield still owns snapping,
// picking, collision, the sky atlas and every offline pass.
const lowGrids=new WeakMap();
export const previewTerrain=geometry=>lowGrids.get(geometry);
export function simplifyGrid(geo,nx,nz){
  if(nx*nz<48000)return;
  const dx=2,dz=2,stride=nx+1;
  const faces=new geo.index.array.constructor(Math.ceil(nx/dx)*Math.ceil(nz/dz)*6);
  let k=0;
  for(let z=0;z<nz;z+=dz)for(let x=0;x<nx;x+=dx){
    const a=z*stride+x,b=Math.min(z+dz,nz)*stride+x,d=Math.min(dx,nx-x);
    faces[k++]=a;faces[k++]=b;faces[k++]=a+d;
    faces[k++]=a+d;faces[k++]=b;faces[k++]=b+d;
  }
  const grid=new THREE.BufferGeometry();
  for(const [id,attr] of Object.entries(geo.attributes))grid.setAttribute(id,attr);
  grid.setIndex(new THREE.BufferAttribute(faces,1));
  grid.boundingSphere=geo.boundingSphere;grid.boundingBox=geo.boundingBox;
  lowGrids.set(geo,grid);
  geo.addEventListener('dispose',()=>grid.dispose());
  return grid;
}

export function buildTerrain(o,parent,dispose){
  const t=o.terrain, sampler=terrainSampler(o);
  const {nx,nz,point,X,Z,paths}=sampler;
  const count=(nx+1)*(nz+1),heights=new Float32Array(count),pos=new Float32Array(3*count);
  const color=new Float32Array(3*count),cavity=new Float32Array(3*count);
  const indices=new (count>65535?Uint32Array:Uint16Array)(nx*nz*6);
  const base=new THREE.Color(o.color),trail=paths.map(({p})=>new THREE.Color(p.color)),ink=new THREE.Color();
  const paint=new Float32Array(paths.length);
  for(let j=0,k=0,idx=0;j<=nz;j++)for(let i=0;i<=nx;i++,k++){
    const x=X(i),z=Z(j);
    const y=point(x,z,paint);
    pos[3*k]=x;pos[3*k+1]=heights[k]=y;pos[3*k+2]=z;
    ink.copy(base);
    let tint=0;
    for(let n=0;n<paint.length;n++){
      ink.lerp(trail[n],paint[n]);
      tint+=paint[n]*(1-tint);
    }
    ink.toArray(color,3*k);cavity[3*k+2]=tint;
    if(i<nx&&j<nz){
      const b=k+nx+1;
      indices[idx++]=k;indices[idx++]=b;indices[idx++]=k+1;
      indices[idx++]=k+1;indices[idx++]=b;indices[idx++]=b+1;
    }
  }
  const shade=ambient(heights,nx,nz,o.shape/nx,t.length/nz);
  for(let j=0,k=0;j<=nz;j++)for(let i=0;i<=nx;i++,k++){
    const basin=shade(i,j,k);
    cavity[3*k]=Math.max(.42,.96-.48*Math.max(-.09,basin));cavity[3*k+1]=basin;
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
  geo.setAttribute('color',new THREE.BufferAttribute(color,3));
  geo.setAttribute('cavity',new THREE.BufferAttribute(cavity,3));
  geo.setIndex(new THREE.BufferAttribute(indices,1));
  geo.computeVertexNormals();geo.computeBoundingBox();geo.computeBoundingSphere();
  const roots=t.microDetail>0?new THREE.BufferAttribute(new Float32Array(count),1):null;
  if(roots)geo.setAttribute('grassRoots',roots);
  simplifyGrid(geo,nx,nz);
  const rooted=layers=>!!roots&&layers.some(l=>l.kind==='meadow');
  let sward=rooted(t.layers);
  const mesh=new THREE.Mesh(geo,surface(t,sward));
  mesh.name=o.name+' · 高程面';
  registerElevation(mesh,heights,nx,nz,o.shape,t.length);
  mesh.castShadow=mesh.receiveShadow=true;
  mesh.userData.landMaterial={rock:t.rock,snow:t.snow,snowLine:t.snowLine,snowSlope:t.snowSlope,
    snowFade:t.snowFade,bearing:t.bearing,snowDrift:t.snowDrift,snowColor:t.snowColor,cliff:t.cliff,seed:t.seed,grain:t.grain};
  parent.add(mesh);
  const wind={value:new THREE.Vector2()};
  // Heights are immutable while a user tunes ground cover. Reuse both
  // the mesh and all unaffected instance buffers across edits / reorders.
  const report=parent.userData.landscape={id:o.id,points:count,groundFaces:2*nx*nz};
  let entries=[],last;
  function sync(layers){
    const signature=JSON.stringify(layers);
    if(last===signature)return false;
    const pending=entries.slice(),next=[];
    for(const layer of layers){
      if(!layer.enabled)continue;
      const key=JSON.stringify(layer);
      const slot=pending.findIndex(entry=>entry.key===key);
      if(slot>=0){next.push(pending.splice(slot,1)[0]);continue;}
      const group=new THREE.Group();
      group.name=layer.name;
      const metric=buildCover(o,layer,group,sampler,heights,wind);
      next.push({key,group,metric});
    }
    for(const {group} of pending)dispose(group);
    for(const {group} of next)parent.add(group);
    const planted=rooted(layers);
    if(sward!==planted){
      sward=planted;
      mesh.material.dispose();
      mesh.material=surface(t,sward);
    }
    if(sward){
      meadowField(next.map(e=>e.group),nx,nz,o.shape,t.length,roots.array);
      roots.needsUpdate=true;
    }
    entries=next;last=signature;
    report.layers=entries.map(e=>e.metric);
    report.placed=report.layers.reduce((s,l)=>s+l.placed,0);
    report.faces=report.layers.reduce((s,l)=>s+l.triangles,report.groundFaces);
    return true;
  }
  sync(t.layers);
  return (time,recipe,_motion,current,continuous)=>{
    wind.value.set(time,recipe.wind);
    return !continuous&&sync(current.terrain.layers);
  };
}
