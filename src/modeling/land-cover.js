import * as THREE from 'three';
import {isTree,isBranchingTree} from '../core/landform.js';
import {detailSurface} from './ground-surface.js';
import {leafAtlas,attachAtlas} from './leaf-atlas.js';
import {botanicalTree} from './botanical-tree.js';
import {windReference} from './radiance-write.js';
import {coverEnvelope,shadowClip,shadowRestore} from './cover-window.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { sprig,coverageMips } from './leaf-sprig.js';
import { pigmentGLSL,pigmentLattice } from './pigment-lattice.js';
import { rng, noiseField, saturate, coverSeed, coverSamples } from '../core/elevation.js';

const V=THREE.Vector3, up=new V(0,1,0),tau=2*Math.PI;
const polar=(angle,y,r)=>new V(Math.cos(angle)*r,y,Math.sin(angle)*r);

function builder(){
  const pos=[],norm=[],col=[],uv=[],indices=[];
  const vertex=(p,n,u,v,c)=>{
    pos.push(p.x,p.y,p.z);norm.push(n.x,n.y,n.z);uv.push(u,v);
    if(typeof c==='number')col.push(c,c,c);else col.push(...c);
    return pos.length/3-1;
  };
  function geo(){
    const g=new THREE.BufferGeometry();
    for(const [key,values] of Object.entries({position:pos,normal:norm,color:col,uv})){
      g.setAttribute(key,new THREE.Float32BufferAttribute(values,key==='uv'?2:3));
    }
    g.setIndex(indices);
    return g;
  }
  function branch(a,b,ra,rb,n,shade){
    const axis=b.clone().sub(a).normalize(),right=(Math.abs(axis.x)>.998?new V(0,1,0):new V(1,0,0)).cross(axis).normalize();
    const other=axis.clone().cross(right);
    for(let i=0;i<=n;i++){
      const radial=right.clone().multiplyScalar(Math.cos(tau*i/n)).addScaledVector(other,Math.sin(tau*i/n));
      const j=vertex(a.clone().addScaledVector(radial,ra),radial,0,0,shade);
      vertex(b.clone().addScaledVector(radial,rb),radial,0,1,shade);
      if(i>0)indices.push(j-2,j,j+1,j-2,j+1,j-1);
    }
  }
  // Three-sided, tapered twig for intermediate trees: no floating sprays.
  function twig(a,b,r,shade){
    const axis=b.clone().sub(a).normalize();
    const right=(Math.abs(axis.x)>.998?new V(0,1,0):new V(1,0,0)).cross(axis).normalize();
    const across=axis.clone().cross(right);
    const start=vertex(b,axis,.5,1,shade*1.2);
    for(let i=0;i<3;i++){
      const n=right.clone().multiplyScalar(Math.cos(tau*i/3)).addScaledVector(across,Math.sin(tau*i/3));
      vertex(a.clone().addScaledVector(n,r),n,i*.5,0,shade);
      indices.push(start,start+i+1,start+1+(i+1)%3);
    }
  }
  return {vertex,indices,geo,branch,twig};
}

// Ribbons follow an arc-length spine. Older outer leaves bow over,
// the tight younger leaves grow nearly upright. Bending does not stretch
// the centre line. No camera-facing vertices or texture-card grass.
function meadow(layer,random){
  const b=builder();
  const counts=[[2,2,2,2],[3,3,3,2],[4,3,3,3,3],[6,5,5,4,4,4,3,3]][layer.detail-1];
  const offset=random()*tau;
  for(let i=0;i<counts.length;i++){
    const segments=counts[i],age=i/(counts.length-1);
    const az=offset+i*2.39996323+(random()-.5)*.93;
    const curl=(.115+1.21*age*age+random()*.37)*(.63+1.74*layer.lean);
    const slope=.044+(age+.17)*(.07+layer.lean*.43)*random();
    const length=(.69+random()*.49)*(1-.21*age);
    const twist=(random()-.5)*1.66;
    const width=(.0061+.0089*random())*layer.leafSize;
    const tint=.62+.67*random(),dry=age*age*random()*.92;
    const foot=polar(az,-.047,(.025+random()*.146)*age);
    const p=foot.clone(),dir=polar(az,0,1);
    let prev;
    for(let j=0;j<=segments;j++){
      const f=j/segments;
      if(j){
        const a=slope+curl*((j-.5)/segments)**1.57;
        p.addScaledVector(dir,Math.sin(a)*length/segments);
        p.y+=Math.cos(a)*length/segments;
      }
      const ang=slope+curl*f**1.57;
      const n=polar(az+twist*f,Math.sin(ang)+.23,-Math.cos(ang)).normalize();
      const right=polar(az+Math.PI*.5+twist*f,0,1);
      const edge=width*(1-.39*f-.61*f*f)*(.7+.3*Math.sin(f*3.5))*Math.max(.4,layer.fullness);
      const y=tint*(.16+1.28*Math.sqrt(f))*(.84+.21*Math.sin(f*3.1));
      const warm=dry*f*f;
      const color=[y*(.85+.24*f+.49*warm),y*(1.03-.15*warm),y*(1.15-.36*f-.23*warm)];
      if(j===segments){
        const tip=b.vertex(p,n,.5,1,color);
        b.indices.push(prev,prev+1,tip);
      }else{
        const k=b.vertex(p.clone().addScaledVector(right,-edge),n.clone().addScaledVector(right,-.33).normalize(),0,f,color);
        b.vertex(p.clone().addScaledVector(right,edge),n.clone().addScaledVector(right,.33).normalize(),1,f,color);
        if(j)b.indices.push(prev,prev+1,k,k,prev+1,k+1);
        prev=k;
      }
    }
  }
  return b.geo();
}

function meadowSurface(material){
  material.customProgramCacheKey=()=>'meadow-v1';
  material.onBeforeCompile=shader=>{
    const vary='varying vec2 vBlade;varying float vSeason;\n';
    shader.vertexShader=vary+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      vBlade=uv;vSeason=.5;
      #ifdef USE_INSTANCING
        vec2 origin=instanceMatrix[3].xz;
        float slope=cos(dot(origin,vec2(.49,.31)));
        vSeason=.5+.24*sin(dot(origin,vec2(1.5,2.7))+1.65*slope)
          +.18*cos(dot(origin,vec2(-.85,.29)))+.08*slope;
      #endif
    `);
    shader.fragmentShader=vary+shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      float mid=abs(vBlade.x-.5);
      float ridge=1.-smoothstep(.008,.058+min(.32,fwidth(vBlade.x)),mid);
      float edge=smoothstep(.385,.5,mid);
      float tip=smoothstep(.61,.99,vBlade.y);
      // Light is transmitted through the thinner edges, while the
      // longitudinal rib stays pale. Keep the root in the tuft's shade.
      diffuseColor.rgb*=mix(vec3(.64,.81,1.13),vec3(1.22,1.02,.80),vSeason);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(dot(diffuseColor.rgb,vec3(.25,.61,.14))),.094);
      diffuseColor.rgb*=1.+.072*ridge+.094*edge-.074*tip;
    `).replace('#include <roughnessmap_fragment>',`
      #include <roughnessmap_fragment>
      roughnessFactor=clamp(.72-.17*vBlade.y+.068*vSeason+.037*ridge,.43,.89);
    `);
  };
}

function plants(layer,random){
  const b=builder(),flower=layer.kind==='bloom',seed=layer.kind==='reed',level=layer.detail;
  const blades=seed?1:flower?level:[4,6,9,12][level-1];
  const bladeShape=level===4||seed&&level>1;
  for(let i=0;i<blades;i++){
    const a=tau*(i*.6180339+random()*.21);
    const h=seed?.964:.52+random()*.55;
    const lean=layer.lean*(.25+random()*1.1)+.055;
    const foot=new V((random()-.5)*.46,-.045,(random()-.5)*.46);
    const tangent=polar(a,0,1),right=polar(a+Math.PI*.5,0,1);
    const width=(seed?.0049:flower?.0044:.0181)*(.67+random()*.89);
    const tone=seed?.83:.59+random()**1.54*1.04;
    const twist=random()*1.36-.68;
    const spine=(t)=>foot.clone().addScaledVector(up,h*t).addScaledVector(tangent,lean*t*t);
    // Rolled and twisted edges have different lighting. All levels meet
    // at the same planted root and bend continuously into an actual point.
    const bands=bladeShape?3:2;
    let prev;
    for(let k=0;k<bands;k++){
      const t=k/bands;
      const u=spine(t),r=polar(a+Math.PI*.5+t*twist,0,width*(1-.72*t*t));
      const normal=polar(a+twist*t,.27+t*t*lean*2.8,1).normalize();
      const c=tone*(.137+t*1.14);
      const l=b.vertex(u.clone().sub(r),normal.clone().addScaledVector(right,-.27).normalize(),0,t,c);
      b.vertex(u.clone().add(r),normal.clone().addScaledVector(right,.26).normalize(),1,t,c*1.21);
      if(k)b.indices.push(prev,prev+1,l,l,prev+1,l+1);
      prev=l;
    }
    const tip=spine(1);
    const n=polar(a+twist,1.2,1.).normalize();
    const end=b.vertex(tip,n,.5,1,1.56*tone);
    b.indices.push(prev,prev+1,end);
    if(seed){
      // A loose, branching panicle. Do not scale the whole grass patch
      // vertically just to catch a few higher glints in sunlight.
      const count=[5,10,20,31][level-1];
      for(let q=0;q<count;q++){
        const u=(q+.5)/count,at=.746+.249*u;
        const start=spine(at),dir=a+q*2.39996;
        const height=.016+.076*(1-u)*(.48+random()*.74);
        const w=polar(dir+1.571,0,(.004+.003*random())*layer.leafSize);
        const vector=polar(dir,height,(.15+.56*random())*height*layer.fullness);
        const t=start.clone().add(vector),k=b.vertex(start,n,.5,0,.74);
        const mid=start.clone().lerp(t,.64);
        b.vertex(mid.clone().sub(w),n,0,.61,1.29);
        b.vertex(mid.clone().add(w),n,1,.61,1.58);
        b.vertex(t,up,.5,1,1.89);
        b.indices.push(k,k+1,k+2,k+1,k+2,k+3);
      }
    }
    if(!flower)continue;
    const r=(.019+random()*.021)*layer.leafSize;
    const tilt=.42*random();
    const center=polar(a,1,tilt).normalize();
    for(let p=0;p<6;p++){
      const phase=p*tau/6+a;
      const k=b.vertex(tip,center,.5,.5,[1.82,1.21,.24]);
      b.vertex(tip.clone().add(polar(phase,r*.33,r)),center,0,1,1.78);
      b.vertex(tip.clone().add(polar(phase+.91,r*.39,r)),center,1,1,1.91);
      b.indices.push(k,k+1,k+2);
      if(level===4){
        b.vertex(tip.clone().add(polar(phase+.42,r*.32,r*1.41)),center,.5,1,2.29);
        b.indices.push(k+1,k+2,k+3);
      }
    }
  }
  return b.geo();
}

// A single blade, in the local frame of its twig. Only its serrated
// outline and pigmentation are sampled. No view-dependent leaf planes,
// and the same laminae remain visible in sunlight, depth and .glb export.
function leafBlade(seed,cut){
  const random=rng(seed),w=128,h=256,bytes=new Uint8Array(w*h*4);
  const variation=.61+random()*.25,veins=5+Math.floor(random()*4),curl=(random()-.5)*.13;
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const y=(j+.5)/h,x=2*(i+.5)/w-1;
    const axis=curl*Math.sin(y*Math.PI*1.4);
    const u=x-axis;
    const width=Math.max(.001,Math.sin(Math.PI*y)**variation*(1.1-.46*y));
    const side=Math.abs(u)/width;
    const stripe=veins*y-.31*side-.163*Math.sin(side*1.89)+(u>0?.32:0.);
    const serration=.019*Math.sin(31.6*stripe)+.034*Math.sin(12.566*stripe);
    const edge=.977+serration-.05*Math.sin(y*21.+Math.sign(u)*1.7);
    const vein=Math.exp(-148*(stripe-Math.round(stripe))**2);
    const midrib=Math.exp(-1272*u*u)*(.92-.64*y);
    const dots=random()-.5;
    const light=Math.min(1,.684+.132*y+.081*Math.cos(7.15*u+y*5)+.085*vein+.239*midrib+.099*dots);
    const index=(j*w+i)*4;
    // Give transparent neighbours the same pigment to prevent black rims
    // when minified. Alpha testing, not blending, determines occlusion.
    bytes[index]=Math.min(255,Math.round(250*light*(.94+.17*y)));
    bytes[index+1]=Math.round(255*light);
    bytes[index+2]=Math.round(224*light);
    bytes[index+3]=Math.round(255*saturate(.5+39*(edge-side)));
  }
  const map=new THREE.DataTexture(bytes,w,h);
  map.name='GrowthMask';
  return coverageMips(map,cut);
}

// Hierarchical crowns: the biggest forks establish the silhouette. Smaller
// lateral shoots compete for light and vary independently of tree height.
function broadleaf(layer,random){
  const branches=builder(),leaves=builder(),interactive=builder(),hero=layer.detail===4;
  const phase=random()*tau,bend=polar(phase,0,layer.lean*(.35+.63*random()));
  const base=.034+layer.trunk*.75,sparse=layer.breakup;
  const stem=h=>polar(phase+h*4.1,h,.019*h).addScaledVector(bend,h*h);
  const node=t=>base+t*(.97-base);
  const piece=(a,b,r,s,shade,sides=4)=>branches.branch(a,b,r,s,sides,shade);
  let root=stem(-.045);
  const diameter=.014+random()*.006;
  for(let k=1;k<=9;k++){
    const b=stem(k*.098);
    piece(root,b,diameter*(1-(k-1)*.098)*(k===1?1.67:1),diameter*(1-k*.098),.68+random()*.34,hero?10:7);
    root=b;
  }
  if(hero)for(let i=0;i<7;i++){
    const phi=phase+i*tau/7+random()*.32;
    piece(stem(.046),polar(phi,-.028,.044+random()*.034),diameter*.81,.003,.49,6);
  }
  // Fine surfaces in a phyllotactic spiral: the two sides of the midrib
  // have distinct normals. The optional close tier bends at the midrib.
  function shoot(a,b,tint,angle){
    const r=(.00539+random()*.00534)*layer.leafSize;
    const horizontal=polar(angle,random()-.43,1).normalize();
    const count=hero?8:6;
    for(let i=0;i<count;i++){
      const phi=angle+i*2.39996;
      const length=r*(1.85+random()*1.28),width=length*(.235+random()*.196);
      const light=tint*(.62+random()**1.69*1.92);
      const pos=a.clone().lerp(b,(i+.57)/count);
      const dir=polar(phi,random()*1.46-.87,1).addScaledVector(horizontal,.82).normalize();
      const transverse=polar(phi+1.57,(random()-.5)*1.24,1);
      transverse.addScaledVector(dir,-dir.dot(transverse)).normalize();
      const normal=transverse.clone().cross(dir).normalize();
      if(normal.y<0)normal.negate();
      normal.lerp(polar(phi,.8,.77).normalize(),.46).normalize();
      const tip=pos.clone().addScaledVector(dir,length);
      const baseWidth=width*(.8+.24*random()),endWidth=width*(.56+.3*random());
      // Flatten adjacent pairs into one wider leaf on the same shoot.
      // Keep the exact major branches, individual trees and wind anchors.
      // No extra RNG calls: the full-detail mesh stays bit-identical.
      if(i%2===0){
        const tipFar=tip.clone().lerp(pos,-.19),a=baseWidth*1.61,b=endWidth*1.61;
        const k=interactive.vertex(pos.clone().addScaledVector(transverse,-a),normal,0,0,light*.61);
        interactive.vertex(pos.clone().addScaledVector(transverse,a),normal,1,0,light*.78);
        interactive.vertex(tipFar.clone().addScaledVector(transverse,b),normal,1,1,light*1.37);
        interactive.vertex(tipFar.clone().addScaledVector(transverse,-b),normal,0,1,light*1.28);
        interactive.indices.push(k,k+1,k+2,k,k+2,k+3);
      }
      const edge=(p,n,u,v,color)=>leaves.vertex(p,n,u,v,color);
      if(hero){
        const index=edge(pos,normal,.5,0,light*.67);
        edge(tip,normal,.5,1,light*1.46);
        for(const sign of [-1,1]){
          const tilted=normal.clone().addScaledVector(transverse,sign*(.22+.39*random())).normalize();
          const u=sign<0?0:1;
          edge(pos.clone().addScaledVector(transverse,sign*baseWidth).addScaledVector(normal,-.24*width),tilted,u,0,.72*light);
          edge(tip.clone().addScaledVector(transverse,sign*endWidth).addScaledVector(normal,-.45*width),tilted,u,1,1.16*light);
        }
        const k=index;
        leaves.indices.push(k,k+2,k+1,k+2,k+3,k+1,k,k+1,k+4,k+1,k+5,k+4);
      }else{
        const k=edge(pos.clone().addScaledVector(transverse,-baseWidth),normal,0,0,light*.57);
        edge(pos.clone().addScaledVector(transverse,baseWidth),normal,1,0,light*.82);
        edge(tip.clone().addScaledVector(transverse,endWidth).addScaledVector(normal,-.25*width),normal,1,1,light*1.41);
        edge(tip.clone().addScaledVector(transverse,-endWidth),normal,0,1,light*1.21);
        leaves.indices.push(k,k+1,k+2,k,k+2,k+3);
      }
    }
  }
  const arms=22,clusters=6,twigs=hero?12:11;
  for(let i=0;i<arms;i++){
    const f=(i+.25+random()*.42)/arms,theta=phase+i*2.39996+random()*.84;
    const h=node(.837*f),start=stem(h);
    const envelope=Math.sqrt(Math.max(.09,1-((f-.38)/.746)**2));
    const spread=1+layer.crownBias*(f-.57)*1.23;
    const wide=envelope*spread*(1+sparse*(random()-.48)*.91);
    const reach=(.172+random()*.122)*wide;
    const m=start.clone().add(polar(theta,(.024+.096*random())*(1-f*.46),reach*.385));
    const b=m.clone().add(polar(theta+(random()-.5)*.71,(.023+random()*.072)*(1-f*.51),reach*.361));
    const r=(.0057+random()*.004)*(1-.44*f);
    piece(start,m,r,r*.65,.8,hero?6:4);
    piece(m,b,r*.72,r*.42,.72);
    const vitality=1-sparse*random()**4*.84;
    for(let j=0;j<clusters;j++){
      const angle=theta+((j+.26+random()*.34)/clusters-.5)*2.57;
      const k=j%2,leader=k?m:b;
      const tip=leader.clone().add(polar(angle,.012+random()*.113,(.033+random()*.083)*wide));
      piece(leader,tip,.0032,.00121,.65,hero?4:3);
      const ball=(.061+random()*.069)*layer.fullness*vitality;
      const hue=(.69+.81*random())*(.64+f*.61);
      for(let q=0;q<twigs;q++){
        // Lateral buds alternate along the leader. They do not all fan
        // out of a single point into a spiky, regular sphere.
        const phase=(q+.46)/twigs;
        const a=angle+2.39996*q+random()*.91;
        const bud=leader.clone().lerp(tip,.193+.806*phase);
        const u=.26+.49*Math.cos(a*2.87+theta)+.39*(phase-.5);
        const dir=polar(a,u,.84).add(polar(angle,.13,.46)).normalize();
        const end=bud.clone().addScaledVector(dir,(.79+.63*random())*ball*(1.19-.31*phase));
        const thickness=.00134*(1.11-.36*phase);
        const long=hero&&q%2===0;
        const elbow=bud.clone().lerp(end,.44).add(polar(angle+a*.52,-.083*ball,.13*ball));
        if(long){
          piece(bud,elbow,thickness,.7*thickness,.59,3);
          branches.twig(elbow,end,thickness*.73,.69);
        }else branches.twig(bud,end,thickness,.62);
        const shootStart=long?elbow:bud.clone().lerp(end,.233);
        if(random()<sparse*.058)continue;
        shoot(shootStart,end,hue*(.82+u*.27+random()*.41),a);
      }
    }
  }
  return {wood:branches.geo(),crown:leaves.geo(),interactive:interactive.geo()};
}

function fir(layer,random){
  const d=layer.detail-1,wood=builder(),tips=builder(),start=tau*random();
  const lean=polar(start,0,layer.lean*(.14+random()*.39)),size=.76+random()*.38;
  const trunk=height=>lean.clone().multiplyScalar(height*height).addScaledVector(up,height);
  const girth=.007+random()*.005;
  const stem=[1,4,6,8][d];
  for(let j=0;j<stem;j++){
    const f=j/stem,g=(j+1)/stem;
    wood.branch(trunk(j===0?-.05:f),trunk(g),girth*(1-.973*f),girth*(1-.973*g),[4,5,6,8][d],.62+.29*random());
  }
  function spray(a,b,angle,half,intensity,tilt){
    const right=polar(angle+1.5708,tilt,1).normalize().multiplyScalar(half);
    const normal=polar(angle,.29+random()*.86,.84).normalize();
    const j=tips.vertex(a.clone().sub(right),normal,0,0,.56*intensity);
    tips.vertex(a.clone().add(right),normal,1,0,.48*intensity);
    right.multiplyScalar(.41+random()*.39);
    const out=normal.clone().lerp(up,.35).normalize();
    tips.vertex(b.clone().add(right),out,1,1,1.58*intensity);
    tips.vertex(b.clone().sub(right),out,0,1,1.33*intensity);
    tips.indices.push(j,j+1,j+2,j,j+2,j+3);
  }
  // No continuous cone inside the canopy. Staggered whorls end in lighter
  // upturned tips. In the far tier most of the budget still goes to the
  // silhouette, not a thick vertical trunk or a camera-facing cross.
  const stems=[28,55,103,121][d],low=.05+layer.trunk*.73+.046*random();
  const taper=.625+random()*.33-.24*layer.crownBias;
  const age=layer.breakup;
  for(let i=0;i<stems;i++){
    const f=(i+.38*random())/stems;
    const level=low+(.995-low)*f;
    const whorl=Math.floor(i/[3,5,7,8][d]);
    const phi=start+i*2.39996+random()*.57;
    const stagger=.86+Math.sin(whorl*17.435+start)*.142*age;
    const w=(.193+.092*random())*size*stagger*(1-.983*f)**taper;
    const reach=w*(1+age*(random()-.48)*.78);
    const drop=reach*((.34+random()*.345)*(1-f)-.04)+.012;
    const u=trunk(level);
    const mid=u.clone().add(polar(phi,-drop*.69,reach*.51));
    const end=mid.clone().add(polar(phi+.31*(random()-.5),.018+.019*f-drop*.11,reach*.52));
    const hue=(.68+.97*random())*(.62+.83*f);
    const width=(.0085+.52*reach+.018*(1-f))*layer.leafSize*layer.fullness;
    if(d===0){
      spray(u,end,phi,width*1.32,hue,(random()-.5)*2.4);
      continue;
    }
    if((d===1&&i%3===0&&i<45)||(d===2&&i%2===0&&i<95))
      wood.branch(u,end,.0036*(1-f),.00048,3,.54);
    if(d===3){
      wood.branch(u,mid,.0041*(1-f),.00172,4,.57);
      wood.branch(mid,end,.00177,.00037,3,.46);
    }
    spray(u,end,phi,width*(d===1?.98:.59),hue,random()*1.61-.805);
    const laterals=[0,1,4,12][d];
    for(let k=0;k<laterals;k++){
      const side=k%2?-1:1,t=(k+.35+.52*random())/laterals;
      const branch=t<.5?u.clone().lerp(mid,2*t):mid.clone().lerp(end,2*t-1);
      const a=phi+side*(.572+random()*.79);
      const length=(.019+reach*(.32+.23*random()))*(1-.71*t);
      const drop2=length*(.37+.78*random())*(1-f);
      const tip=branch.clone().add(polar(a,.018-drop2,length));
      const radius=width*(.285+random()*.31)*(1-.59*t);
      const glow=hue*(.632+.657*random()+.28*t);
      spray(branch,tip,a,radius,glow,side*(.29+random()*1.04));
      if(d===3){
        if(!(k%3))wood.branch(branch,tip,.00125,.0003,3,.49);
        spray(branch,tip.clone().addScaledVector(up,.013),a+.44,radius*.76,glow*1.24,-side);
      }
    }
  }
  return {wood:wood.geo(),crown:tips.geo()};
}

function canopy(layer,random){
  if(layer.kind==='spire')return fir(layer,random);
  if(layer.detail>=3)return broadleaf(layer,random);
  const d=layer.detail-1;
  const bark=builder(),leaf=builder();
  const a0=random()*tau;
  const bend=polar(a0,0,layer.lean*random()*.45);
  const spine=t=>bend.clone().multiplyScalar(t*t).addScaledVector(up,t);
  const stem=.016,end=.78;
  const steps=d===0?1:4;
  for(let i=0;i<steps;i++){
    const f=i/steps,g=(i+1)/steps;
    bark.branch(spine(f*end-.03),spine(g*end),stem*(1-.88*f),stem*(1-.88*g),4+d,.8);
  }
  // Each spray sits on a real outward branch, with a gradient from the
  // shaded fork to its exposed tip. Two tilted rows keep edge-on views full.
  function spray(start,angle,rise,reach,width,brightness,tilt){
    const right=polar(angle+Math.PI*.5,tilt,1).normalize().multiplyScalar(width);
    const n=polar(angle,.42+random()*.96,.86).normalize();
    const tip=start.clone().add(polar(angle,rise,reach));
    const j=leaf.vertex(start.clone().sub(right),n,0,0,brightness*.56);
    leaf.vertex(start.clone().add(right),n,1,0,brightness*.49);
    leaf.vertex(tip.clone().add(right),n,1,1,brightness*1.52);
    leaf.vertex(tip.clone().sub(right),n,0,1,brightness*1.23);
    leaf.indices.push(j,j+1,j+2,j,j+2,j+3);
  }
  {
    // Tiered branching out to clusters for middle and far ground.
    const arms=d?14:9,forks=d?3:1;
    for(let i=0;i<arms;i++){
      const f=(i+.5)/arms,angle=a0+i*2.39996+random()*.49;
      const level=.04+layer.trunk*.43+(.79-layer.trunk*.39)*f+(random()-.5)*.095;
      const radius=(.16+.11*random())*Math.sqrt(1-f*f)*(1+(f-.57)*layer.crownBias)*(1+(random()-.42)*layer.breakup*.79);
      const root=spine(level);
      const hub=spine(level+.102).add(polar(angle,0,radius*.61));
      if(d>0)bark.branch(root,hub,.011*(1-f*.5),.0036,3,.74);
      const hue=(.75+random()*.54)*(.78+f*.43);
      for(let arm=0;arm<forks;arm++){
        const a=angle+(random()-.5)*2.69;
        const dist=(.36+.3*random())*radius;
        const center=hub.clone().add(polar(a,.035+random()*.116,dist));
        bark.twig(d?hub:root,center,d?.0039:.0092,.79);
        const ball=layer.fullness*(d?.124:.209)*(.73+.53*random());
        const sprays=d?arm===0?5:4:2;
        for(let j=0;j<sprays;j++){
          const b=a+j*2.39996+random()*.61;
          const k=random()*2-1,flat=Math.sqrt(1-k*k);
          const scale=ball*(.78+random()*.92)*layer.leafSize;
          const light=hue*(.92+.34*random()+.26*k);
          spray(center,b,scale*(.26+k*.88),scale*(flat*.74+.29),scale*.51,light,(random()-.5)*2.1);
        }
      }
    }
  }
  return {wood:bark.geo(),crown:leaf.geo()};
}

function outcrop(layer,random){
  const geo=new THREE.IcosahedronGeometry(.641,[0,1,3,7][layer.detail-1]);
  const p=geo.getAttribute('position'),color=new Float32Array(p.count*3);
  const phase=random()*71,field=noiseField(Math.round(random()*83746));
  const shear=.31*(random()-.51),cut=.61+.38*random();
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
    const f=field(phase+x*2.27-y,z*2.59+y*1.43),g=field(phase+x*5.34-y,z*4.7+y*3.1);
    const q=field(x*11.73+y*7.1+phase,z*13.81+x*4.79);
    const j=field(phase+y*7.3-x*2.78,z*1.42-y*1.91);
    // A broad shelved fracture and finer receding breaks. The same local
    // position always maps to the same displacement on adjacent triangles.
    const rip=Math.abs(j-.039*f);
    const wear=.038*Math.max(0,1-rip*7.);
    const k=1+.259*f+.137*g+.064*q-.092*Math.abs(j)-wear;
    const skew=.12*x-shear*z;
    const h=y*k+skew;
    const level=.425+Math.min(cut-.157,.793*h+.028*j+.072*Math.floor(6.05*h+.28*g)*.47);
    p.setXYZ(i,x*k+y*.25+shear*level,level,z*k+shear*x);
    const pigment=Math.min(1.45,Math.max(.085,(.89+.33*f+.27*g+.18*q-.29*rip)*(.36+.73*level)));
    color[i*3]=pigment*(1+.12*q);color[i*3+1]=pigment;color[i*3+2]=pigment*(1-.14*g);
  }
  geo.setAttribute('color',new THREE.BufferAttribute(color,3));
  if(layer.detail>=3)return toCreasedNormals(geo,.732);
  geo.computeVertexNormals();
  return geo;
}

const motion=`
uniform vec2 uGrowthTime;
uniform bool uWindReference;
uniform vec2 uWindAxis;
uniform vec2 uGust;
vec3 sway(vec3 local){
  #ifdef USE_INSTANCING
    vec2 p=instanceMatrix[3].xz;
    float a=uGrowthTime.x*1.84;
    float along=dot(p,uWindAxis),across=dot(p,vec2(-uWindAxis.y,uWindAxis.x));
    float b=.48+.71*sin(along*.69+across*.18-a)+.46*sin(across*1.03+along*.94-a*1.42)
      +.24*sin(along*2.81-across*1.7-a*2.63);
    float weight=max(0.,local.y);
    // The random yaw of each plant must not rotate the breeze. Transform
    // the same travelling wind back into each stem's local frame.
    vec3 air=vec3(uWindAxis.x,0.,uWindAxis.y);
    vec2 axis=vec2(dot(normalize(instanceMatrix[0].xyz),air),dot(normalize(instanceMatrix[2].xyz),air));
    float flutter=uGust.y*sin(a*4.27+dot(local,vec3(18.,17.,24.))+along*4.)*weight;
    local.xz+=axis*uGrowthTime.y*uGust.x*weight*weight*(uWindReference?.48:b+flutter);
  #endif
  return local;
}
`;
function animate(material,wind,amplitude,leaves,layer){
  const base=material.customProgramCacheKey(),prior=material.onBeforeCompile;
  const angle=layer.windAngle*Math.PI/180;
  material.customProgramCacheKey=()=>base+'|cover:v3:'+leaves;
  material.onBeforeCompile=(shader,renderer)=>{
    prior.call(material,shader,renderer);
    shader.uniforms.uGrowthTime=wind;
    shader.uniforms.uWindReference=windReference;
    shader.uniforms.uGust={value:new THREE.Vector2(amplitude,leaves?.115:.02)};
    shader.uniforms.uWindAxis={value:new THREE.Vector2(Math.cos(angle),Math.sin(angle))};
    shader.vertexShader=motion+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\ntransformed=sway(transformed);');
    // Normals describe the leaf's upper surface irrespective of the side
    // facing the camera. The light stage handles backscatter separately.
    if(leaves)shader.fragmentShader=shader.fragmentShader
      .replace('#include <normal_fragment_begin>','#include <normal_fragment_begin>\nnormal*=faceDirection;')
      .replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\ntotalEmissiveRadiance+=diffuseColor.rgb*.012;');
  };
}

// Photographed sprays contain their own pigment and veins. Separate
// luminance detail from saturation so a chosen leaf colour is not
// multiplied by a second oversaturated coat of green.
function leafSurface(material){
  material.customProgramCacheKey=()=>'leaf-tissue-v1';
  material.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
      vec4 pigment=texture2D(map,vMapUv);
      float tissue=dot(pigment.rgb,vec3(.2126,.7152,.0722));
      pigment.rgb=mix(vec3(tissue),pigment.rgb,.51);
      diffuseColor*=pigment;
    `).replace('#include <roughnessmap_fragment>',`
      #include <roughnessmap_fragment>
      roughnessFactor=clamp(.775-.33*tissue,.52,.80);
    `);
  };
}

function trunkSurface(material){
  material.customProgramCacheKey=()=>'growth-bark';
  material.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec3 vStem;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvStem=position;');
    shader.fragmentShader=`
      varying vec3 vStem;
      float seedBark(vec3 p){
        vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
        vec4 q=dot(i,vec3(1.,83.,191.))+vec4(.0,1.,83.,84.);
        vec4 k=mix(fract(sin(q)*8341.8),fract(sin(q+191.)*8341.8),f.z);
        return mix(mix(k.x,k.y,f.x),mix(k.z,k.w,f.x),f.y);
      }
    `+shader.fragmentShader.replace('#include <color_fragment>',`
       #include <color_fragment>
       float deepBark=seedBark(vStem*vec3(176.,11.,173.));
       float bark=seedBark(vStem*vec3(649.,48.,641.)+2.5*deepBark);
       float roughBark=seedBark(vStem*vec3(1177.,171.,1238.)+bark*.87);
       float moss=seedBark(vStem*84.+roughBark*.472);
       diffuseColor.rgb*=max(.13,.21+.9*deepBark+.54*bark+.49*roughBark-.47*smoothstep(.53,.8,bark));
       float damp=smoothstep(.44,.79,moss+.25*(roughBark-.52))*(1.-smoothstep(.03,.42,vStem.y));
       diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.066,.081,.032)*(.46+.81*roughBark),damp);
    `);
  };
}

function groundRock(mat){
  mat.customProgramCacheKey=()=> 'growth-rock-2';
  const field='varying vec3 vRubble;varying vec3 vStrata;\n';
  mat.onBeforeCompile=shader=>{
    shader.uniforms.uMineral={value:pigmentLattice()};
    shader.vertexShader=field+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      vRubble=position;
      vStrata=position;
      #ifdef USE_INSTANCING
        vec3 dim=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
        vStrata=position*sqrt(dim)+mod(instanceMatrix[3].xyz*vec3(.612,.122,.798),32.);
      #endif
    `);
    shader.fragmentShader=field+pigmentGLSL+`
      float rockFray(vec3 p){
        float z=floor(p.z),s=fract(p.z);
        vec2 q=p.xy+z*vec2(21.,13.);
        return mix(scalarNoise(q),scalarNoise(q+vec2(21.,13.)),s*s*(3.-2.*s));
      }
      float grain3(vec3 p){
        return .56*grainFbm(p.xy+p.z*vec2(.43,.21))+
          .44*grainFbm(p.yz+p.x*vec2(.33,-.28));
      }
      vec3 stoneNormal(vec3 n,vec3 view,float val){
        vec3 i=dFdx(view),j=dFdy(view),e=cross(j,n),f=cross(n,i);
        float d=dot(i,e);
        return normalize(n*max(.0000000001,abs(d))-sign(d)*(dFdx(val)*e+dFdy(val)*f));
      }
    `+shader.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        vec3 seamPos=vStrata;
        seamPos.y+=.19*seamPos.x-.48*seamPos.z;
        float cloud=grain3(seamPos*vec3(3.6,5.3,4.6));
        vec3 fracture=seamPos*vec3(3.9,17.3,3.2)+cloud*1.73;
        float bed=grain3(fracture);
        float chips=grain3(vStrata*26.61+1.7*bed);
        float grains=rockFray(vStrata*93.2+cloud);
        float joints=1.-smoothstep(.018,.13,abs(bed+.17*(chips-.49)-.449));
        float fissure=1.-smoothstep(.037,.201,abs(cloud+.24*bed+.15*chips-.625)*3.1);
        float aa=1.-smoothstep(.016,.107,length(fwidth(vStrata)));
        float pock=smoothstep(.6,.821,chips+.36*(grains-.52));
        float scale=clamp(.77+(cloud-.412)*1.51+(bed-.439)*1.03+(chips-.51)*1.2+
          .43*(grains-.5)*aa-.31*joints-.47*fissure-.45*pock,.071,2.12);
        float surface=1.-smoothstep(.48,.83,bed);
        vec3 rock=diffuseColor.rgb*scale*vec3(1.+.21*(cloud-.495),1.,1.+.27*(surface-.45));
        float moss=smoothstep(.566,.745,.57*cloud+.37*chips+.28*grains+.27*(vRubble.y-.681));
        float lime=smoothstep(.66,.79,chips+.32*(grains-.5))*smoothstep(.37,.61,cloud);
        rock=mix(rock,rock*vec3(.519,.73,.291),moss);
        diffuseColor.rgb=mix(rock,rock*1.4+vec3(.037,.034,.021),lime*.694);
        float h=(cloud-.5)*.082+(bed-.5)*.033+(chips-.5)*.019+
          (grains-.5)*aa*.0021-.0023*joints-.0033*fissure+.0037*moss;
      `).replace('#include <roughnessmap_fragment>',`
        #include <roughnessmap_fragment>
        roughnessFactor=clamp(roughnessFactor+.15*moss-.24*lime-.15*bed,.28,1.);
      `).replace('#include <normal_fragment_maps>',`
        #include <normal_fragment_maps>
        normal=stoneNormal(normal,-vViewPosition,h);
      `);
  };
}

// Keep the exact same matrices and tints, but give the camera smaller
// frusta to reject. Never hide a stand on distance alone: reflections,
// solar projections and a close off-axis camera have different visibility.
export function coverBuckets(poses,colors,faces){
  const n=poses.length/16,whole=[{poses,colors}];
  if(n<2||faces*n<105000)return whole;
  let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(let k=0;k<n;k++){
    const x=poses[16*k+12],z=poses[16*k+14];
    minX=Math.min(minX,x);maxX=Math.max(maxX,x);minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);
  }
  const w=maxX-minX,h=maxZ-minZ,total=Math.min(n,32,Math.ceil(n*faces/61800));
  const nx=Math.min(total,Math.max(1,Math.round(Math.sqrt(total*(w+.001)/(h+.001)))));
  const nz=Math.max(1,Math.round(total/nx)),cells=new Array(nx*nz);
  for(let k=0;k<n;k++){
    const i=Math.min(nx-1,Math.floor((poses[16*k+12]-minX)*nx/(w+.00001)));
    const j=Math.min(nz-1,Math.floor((poses[16*k+14]-minZ)*nz/(h+.00001)));
    (cells[i+j*nx]??=[]).push(k);
  }
  return cells.filter(Boolean).map(list=>{
    const p=new Float32Array(16*list.length),c=colors?new Float32Array(3*list.length):null;
    for(let i=0;i<list.length;i++){
      const k=list[i];
      for(let j=0;j<16;j++)p[16*i+j]=poses[16*k+j];
      if(c)for(let j=0;j<3;j++)c[3*i+j]=colors[3*k+j];
    }
    return {poses:p,colors:c};
  });
}

// A sphere is especially loose for a wide grassy patch seen at grazing
// incidence. A second, conservative box check runs after shadow submission
// for the main and mirror cameras, and separately for each light. Never
// toggle visibility: a patch outside the mirror can still cast a shadow.
const frusta=new WeakMap();
const worldBox=new THREE.Box3();
function coverFrustum(camera){
  let entry=frusta.get(camera);
  if(!entry){
    entry={planes:new THREE.Frustum(),view:new THREE.Matrix4(),lens:new THREE.Matrix4(),clip:new THREE.Matrix4()};
    frusta.set(camera,entry);
  }
  if(!entry.initialized||!entry.view.equals(camera.matrixWorldInverse)||!entry.lens.equals(camera.projectionMatrix)){
    entry.view.copy(camera.matrixWorldInverse);entry.lens.copy(camera.projectionMatrix);
    entry.planes.setFromProjectionMatrix(entry.clip.multiplyMatrices(entry.lens,entry.view));
    entry.initialized=true;
  }
  return entry.planes;
}
export function cullCoverBatch(mesh,windMargin){
  const local=mesh.boundingBox.clone().expandByScalar(windMargin);
  let held=0;
  const restore=()=>{
    if(held){mesh.count=held;held=0;}
  };
  const clip=camera=>{
    restore();
    worldBox.copy(local).applyMatrix4(mesh.matrixWorld);
    if(!coverFrustum(camera).intersectsBox(worldBox)){
      held=mesh.count;mesh.count=0;
    }
  };
  mesh.onBeforeRender=(_renderer,_scene,camera)=>clip(camera);
  mesh.onBeforeShadow=(_renderer,_object,eye,light)=>{
    clip(light);if(mesh.count)shadowClip(light,mesh,eye);
  };
  mesh.onAfterShadow=(_renderer,_object,_camera,light)=>{shadowRestore(light);restore();};
  mesh.onAfterRender=restore;
}

// The prototype, not the instance matrices, has an optional interactive
// LOD. Share it across spatial buckets and release it with the full mesh.
const previewMeshes=new WeakMap();
export function previewCover(geometry){return previewMeshes.get(geometry);}
function instances(layer,geometry,material,poses,colors,parent,wind,amplitude,leaves,lod){
  if(lod){
    previewMeshes.set(geometry,lod);
    geometry.addEventListener('dispose',()=>lod.dispose());
  }
  let depth;
  if(amplitude>0){
    animate(material,wind,amplitude,leaves,layer);
    depth=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking,side:THREE.DoubleSide,map:material.map,alphaTest:material.alphaTest});
    animate(depth,wind,amplitude,leaves,layer);
  }else if(leaves)animate(material,wind,0,true,layer);
  const faces=(geometry.index||geometry.attributes.position).count/3;
  const batches=coverBuckets(poses,colors,faces);
  for(const batch of batches){
    const mesh=new THREE.InstancedMesh(geometry,material,batch.poses.length/16);
    mesh.name=layer.name;
    mesh.instanceMatrix.array.set(batch.poses);
    if(batch.colors)mesh.instanceColor=new THREE.InstancedBufferAttribute(Float32Array.from(batch.colors),3);
    mesh.castShadow=mesh.receiveShadow=true;
    mesh.userData.groundCover=true;
    mesh.userData.coverKind=leaves||layer.kind==='crag'?layer.kind:'trunk';
    if(depth)mesh.customDepthMaterial=depth;
    mesh.computeBoundingBox();
    mesh.boundingSphere=mesh.boundingBox.getBoundingSphere(new THREE.Sphere());
    const growth=Math.max(1,...(layer.zones||[]).map(z=>z.scale));
    const maxSize=growth*layer.size*layer.spread*(1+layer.variation*1.4)*1.25;
    // Wind is evaluated in the vertex shader, after CPU culling.
    const windMargin=amplitude*maxSize*Math.max(1,geometry.boundingBox.max.y**2)*5;
    mesh.boundingSphere.radius+=windMargin;
    if(mesh.count*faces>10000)cullCoverBatch(mesh,windMargin);
    if(amplitude||mesh.count*faces>10000)coverEnvelope(mesh,amplitude,layer.windAngle*Math.PI/180);
    parent.add(mesh);
  }
}

export function buildCover(part,layer,parent,sampler,heights,wind){
  const {kind,count}=layer;
  const tree=isTree(kind),botanical=isBranchingTree(kind),rock=kind==='crag';
  const atlas=botanical&&leafAtlas(layer);
  const rootSeed=coverSeed(part,layer);
  // Small variations in the prototype are shared across a whole region.
  const groups=Math.min(tree?4:rock?7:3,Math.max(1,Math.ceil(count/27)));
  const bins=Array.from({length:groups},()=>({poses:[],colors:[]}));
  const p=new V(),scale=new V(),rot=new THREE.Quaternion(),yaw=new THREE.Quaternion(),axis=new V(),matrix=new THREE.Matrix4();
  const tint=new THREE.Color(layer.color),accent=new THREE.Color(layer.accent),color=new THREE.Color();
  const stats=coverSamples(part,layer,sampler,heights,(i,px,y,pz,h,span,normal,spin,v,extra,field)=>{
    scale.set(span,h,span*(rock?.49+.94*v:1));
    p.set(px,y-h*layer.sink,pz);
    yaw.setFromAxisAngle(up,tau*spin);
    axis.fromArray(normal).lerp(up,tree?.94:rock?.54:.77).normalize();
    if(rock)axis.x+=layer.lean*(extra-.5);
    rot.setFromUnitVectors(up,axis.normalize()).multiply(yaw);
    const bin=bins[i%groups];
    matrix.compose(p,rot,scale);
    matrix.toArray(bin.poses,bin.poses.length);
    color.copy(tint).lerp(accent,saturate(.6*v+.22+.44*field));
    color.multiplyScalar((.71+extra*.53)*(.96+.23*field));
    if(atlas){
      // The photographed spray already has a spectrum and a base
      // reflectance. Apply the authored pigment as a tint, not a second
      // dark albedo, before the colour reaches direct/indirect lighting.
      const mature=.76+.19*field+.22*v;
      // Light young tips and cooler sheltered leaves within a stand.
      color.setRGB(Math.sqrt(color.r)*2.24*mature,Math.sqrt(color.g)*2.01,
        Math.sqrt(color.b)*2.18*(1.28-.39*mature));
    }
    color.toArray(bin.colors,bin.colors.length);
  });
  const begin=parent.children.length;
  bins.forEach(({poses,colors},i)=>{
    if(!poses.length)return;
    const rand=rng(rootSeed+i*7103),amp=layer.wind*(tree?.015:.15);
    const common={vertexColors:true,roughness:rock?.87:tree?.705:kind==='reed'?.527:.66};
    if(tree){
      const generate=detail=>{
        const spec=detail===layer.detail?layer:{...layer,detail};
        return botanical?botanicalTree(spec,rootSeed+i*7103):canopy(spec,rng(rootSeed+i*7103));
      };
      const {wood,crown,interactive}=generate(layer.detail);
      const lod=layer.detail>1&&poses.length>=16*18?generate(1):null;
      const bark=new THREE.MeshStandardMaterial({...common,color:layer.barkColor,roughness:.91});
      if(layer.detail>=2)trunkSurface(bark);
      instances(layer,wood,bark,poses,null,parent,wind,amp,false,lod?.wood);
      const pine=kind==='spire'||kind==='evergreen',blade=kind==='crown'&&layer.detail>=3||kind==='deciduous'&&layer.detail===4;
      const alphaTest=atlas?.cut??(pine?.315:.434);
      const map=atlas?.map||(blade||layer.leafStyle==='blade'?leafBlade(rootSeed+i*269,alphaTest):sprig(rootSeed+i*269,pine,alphaTest));
      const mat=new THREE.MeshStandardMaterial({...common,map,alphaTest,side:THREE.DoubleSide});
      mat.shadowSide=THREE.DoubleSide;
      if(atlas){attachAtlas(mat,atlas);leafSurface(mat);}
      instances(layer,crown,mat,poses,colors,parent,wind,amp,true,lod?.crown||interactive);
    }else if(rock){
      const mat=new THREE.MeshStandardMaterial(common);groundRock(mat);
      detailSurface(mat,part.terrain,'rock');
      instances(layer,outcrop(layer,rand),mat,poses,colors,parent,wind,0,false);
    }else{
      const mat=new THREE.MeshStandardMaterial({...common,side:THREE.DoubleSide});
      const grow=kind==='meadow'?meadow:plants;
      if(kind==='meadow')meadowSurface(mat);
      mat.shadowSide=THREE.DoubleSide;
      const lod=layer.detail>1&&poses.length>=16*100?grow({...layer,detail:1},rng(rootSeed+i*7103)):null;
      instances(layer,grow(layer,rand),mat,poses,colors,parent,wind,amp,true,lod);
    }
  });
  const triangles=parent.children.slice(begin).reduce((sum,node)=>
    sum+node.count*(node.geometry.index||node.geometry.attributes.position).count/3,0);
  return {...stats,triangles};
}
