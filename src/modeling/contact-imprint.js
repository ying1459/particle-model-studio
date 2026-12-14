import * as THREE from 'three';
import { occurrences, faceMaterial } from './mesh-contact.js';
import { contactField } from './contact-shaders.js';

// Extract real silhouette candidates and dihedral creases, not the arbitrary
// diagonals of a triangulation. Weld identical positions only in this lookup:
// UV seams, authored normals and the editable mesh itself are untouched.
function creasePairs(mesh){
  const g=mesh.geometry,p=g.attributes.position;
  const start=g.drawRange.start;
  const size=Math.floor((Math.min(g.index?.count??p.count,start+g.drawRange.count)-start)/3)*3;
  if(!size)return new Uint32Array();
  const from=new Uint32Array(size),end=i=>i%3===2?i-2:i+1;
  const normal=new Float32Array(size);
  const heads=new Int32Array(p.count).fill(-1),next=new Int32Array(size);
  const state=new Uint8Array(size);
  const a=new THREE.Vector3(),b=a.clone(),c=a.clone();
  const attribute=new Float32Array(3),bits=new Uint32Array(attribute.buffer);
  const links=new Int32Array(p.count);
  function weld(i){
    a.fromBufferAttribute(p,i).toArray(attribute);
    const hash=(Math.imul(bits[0],73856093)^Math.imul(bits[1],19349663)^Math.imul(bits[2],83492791))>>>0;
    const key=hash%heads.length;
    for(let j=heads[key];j>=0;j=links[j])if(b.fromBufferAttribute(p,j).equals(a))return j;
    links[i]=heads[key];heads[key]=i;return i;
  }
  const ids=new Int32Array(p.count).fill(-1);
  for(let i=0;i<size;i++){
    const j=g.index?g.index.getX(start+i):start+i;
    if(ids[j]<0)ids[j]=weld(j);
    from[i]=ids[j];
  }
  heads.fill(-1);
  for(let i=0;i<size;i+=3){
    const m=faceMaterial(mesh,start+i);
    if(!m||m.visible===false||m.opacity<.05||m.alphaTest>0&&m.map)continue;
    a.fromBufferAttribute(p,from[i]);b.fromBufferAttribute(p,from[i+1]);c.fromBufferAttribute(p,from[i+2]);
    b.sub(a).cross(c.sub(a));
    if(b.lengthSq()<1e-28)continue;
    b.normalize().toArray(normal,i);
    for(let k=i;k<i+3;k++){
      const u=from[k],v=from[end(k)],low=Math.min(u,v);
      let mate=-1,limit=96;
      for(let j=heads[low];j!==-1&&limit-->0;j=next[j]){
        if((from[j]===u&&from[end(j)]===v)||(from[j]===v&&from[end(j)]===u)){
          mate=j;break;
        }
      }
      if(mate<0){
        state[k]=1;next[k]=heads[low];heads[low]=k;
      }else{
        const f=mate-mate%3;
        const dot=normal[f]*b.x+normal[f+1]*b.y+normal[f+2]*b.z;
        state[mate]=Math.abs(dot)<.81?2:0;
      }
    }
  }
  let count=0;
  for(let i=0;i<size;i++)if(state[i])count++;
  const pairs=new Uint32Array(count*2);
  for(let i=0,k=0;i<size;i++)if(state[i]){
    pairs[k++]=from[i];pairs[k++]=from[end(i)];
  }
  return pairs;
}

// Keep the longest marks first under a hard, per-target memory budget.
// The reservoir compacts in place, so repeated meshes cannot flood the GPU.
export function imprintGeometry(root,{area,geometry}){
  const count=geometry.attributes.position.count;
  const limit=Math.min(210000,count);
  const inverse=root.matrixWorld.clone().invert(),transform=new THREE.Matrix4();
  const lines=new Float32Array(limit*6),a=new THREE.Vector3(),b=a.clone();
  let minimum=.128*area/count,used=0;
  function thin(){
    minimum*=1.75;
    let output=0;
    for(let i=0;i<used;i++){
      if(a.fromArray(lines,i*6).distanceToSquared(b.fromArray(lines,i*6+3))<minimum)continue;
      if(output<i)lines.copyWithin(output*6,i*6,i*6+6);
      output++;
    }
    used=output;
  }
  const cache=new WeakMap();
  occurrences(root,(mesh,matrix)=>{
    let pairs=cache.get(mesh);
    if(!pairs){pairs=creasePairs(mesh);cache.set(mesh,pairs);}
    const p=mesh.geometry.attributes.position;
    transform.multiplyMatrices(inverse,matrix);
    for(let i=0;i<pairs.length;i+=2){
      a.fromBufferAttribute(p,pairs[i]).applyMatrix4(transform);
      b.fromBufferAttribute(p,pairs[i+1]).applyMatrix4(transform);
      const length=a.distanceToSquared(b);
      if(length<minimum||!Number.isFinite(length))continue;
      a.toArray(lines,6*used);b.toArray(lines,6*used+3);
      if(++used===limit)while(used===limit)thin();
    }
  });
  const edges=new THREE.BufferGeometry();
  edges.setAttribute('position',new THREE.BufferAttribute(lines.slice(0,used*6),3));
  return edges;
}

// The imprint lies inside the *eroded* area. It dies down after the initial
// release, leaving only a few broken traces of the negative silhouette.
const imprintVertex=contactField+`
varying vec3 vHome;
uniform vec3 uContactUp;
uniform vec4 uContactFlow;
void main(){
  vHome=position;
  vec2 phase;
  vec4 cl=contactSample(position,phase);
  vec3 offset=vec3(0.);
  if(cl.w>.02){
    vec3 side=normalize(cross(uContactUp,uContactAxis));
    vec3 up=normalize(cross(uContactAxis,side));
    float tick=uContactClock*uContactFlow.w;
    vec3 p=position/uContactBody.x;
    float layer=contactNoise(p*vec3(2.1,7.1,2.4)+vec3(0.,tick*.31,0.))-.5;
    float little=sin(5.*dot(cl.xyz,up)+tick*1.3);
    float turn=clamp(uContactFlow.y,-1.,1.);
    float release=smoothstep(.13,.94,cl.w)*phase.x;
    offset=(side*(.068*layer+.023*little)+up*(.032*layer+.018*little)
       +.112*turn*cross(uContactAxis,cl.xyz)+uContactAxis*.045)*release*min(1.,uContactFlow.x);
  }
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position+uContactBody.x*offset,1.);
}`;
const imprintFragment=contactField+`
varying vec3 vHome;
uniform vec3 uContactGrain;
uniform float uContactSoft;
uniform sampler2D uSolidDepth;
void main(){
  vec2 crest;
  vec4 cl=contactSample(vHome,crest);
  float front=crest.x;
  if(cl.w<.04)discard;
  float release=contactEnergy(vHome,cl);
  if(release<.19)discard;
  float gain=smoothstep(.19,.58,release)*uContactGrain.y*uContactBody.z*uContactSheen.y;
  if(uContactSoft>0.){
    float sceneZ=texelFetch(uSolidDepth,ivec2(gl_FragCoord.xy),0).r;
    gain*=smoothstep(.0,uContactSoft*.7,sceneZ-1./gl_FragCoord.w);
  }
  vec3 cell=vHome/uContactBody.x;
  float pigment=contactNoise(cell*3.7+vec3(0.,-.29*uContactClock,1.3));
  float fleck=contactNoise(cell*59.);
  float fine=contactHash(floor(cell*176.));
  float stroke=smoothstep(.2,.78,pigment+.34*(fleck-.5));
  float dust=smoothstep(.24,.86,fine);
  vec3 color=mix(uContactEcho,uContactFire,smoothstep(.16,.49,pigment));
  gl_FragColor=vec4(color*gain*stroke*(.23+.77*dust)*(.61-.44*front+.22*sin(3.14159*front)*smoothstep(0.,.21,crest.y)),1.);
}`;

export function createImprint(root,samples,uniforms){
  return new THREE.LineSegments(imprintGeometry(root,samples),new THREE.ShaderMaterial({
    uniforms,defines:{CONTACT_WEAVE:1},vertexShader:imprintVertex,fragmentShader:imprintFragment,
    transparent:true,blending:THREE.AdditiveBlending,depthTest:true,depthWrite:false
  }));
}
