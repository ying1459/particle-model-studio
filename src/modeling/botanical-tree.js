import {BufferGeometry,Float32BufferAttribute,Vector3} from 'three';
import {TreeGeometry} from '../vendor/ez-tree/geometry.js';
import {rng} from '../core/elevation.js';

// These are topology budgets, not a collection of species or finished
// meshes. A branch sprouts independently at each level of the skeleton.
// XZ scale, clumps, planting, motion and light all belong to the host.
const levels=[
  [[3,1],[4,3],[4],1],
  [[6,3],[6,4],[14],7],
  [[8,4,2],[7,4,3],[13,9],14],
  [[10,5,3,2],[9,6,4,3],[14,8,4],10]
];
const whorls=[
  [[3,1],[4,3],[5],2],
  [[6,2],[5,3],[14],6],
  [[8,2],[6,3],[22],12],
  [[12,4,2],[8,4,3],[23,6],11]
];

export function treeStructure(layer,seed){
  const pine=layer.kind==='evergreen',d=layer.detail-1;
  const [sections,segments,counts,leaves]=(pine?whorls:levels)[d];
  const r=rng(seed^0x6e624eb7),skew=(r()-.5)*layer.breakup,axis=r()*Math.PI*2;
  const branchAngle=layer.forkAngle+(pine?27:0);
  const lean=Math.min(.52,layer.lean)*(.23+.77*r());
  const structure=layer.branchDensity;
  const children=counts.map((n,i)=>Math.max(1,Math.round(n*Math.pow(structure,1/(1+i)))));
  const openness=layer.fullness*(1+.19*skew);
  const force=layer.upturn;
  return {
    seed,type:layer.kind,
    branch:{
      levels:children.length,sections,segments,children,
      length:pine?[10,3.35*openness,1.42*openness]:[5.48,2.83*openness,1.35*openness,.69*openness],
      radius:pine?[.151,.192,.3]:[.196,.42,.52,.48],
      taper:[.52,.64,.72,.84],
      start:[0,Math.min(.965,layer.trunk*(pine?1:1.37)),.22,.14],
      angle:[0,branchAngle,branchAngle*.76,branchAngle*.57],
      twist:[.02+skew*.13,.42+skew*.51,.12+.31*skew,.6],
      gnarliness:(pine?[.003,.012,.023]:[.023,.035,.026,.014]).map(n=>n*layer.sinuosity),
      force:{direction:{x:Math.sin(axis)*lean,y:Math.sqrt(1-lean*lean),z:Math.cos(axis)*lean},
        strength:(pine?.00022:.00095)*force}
    },
    leaves:{
      count:leaves,angle:pine?46:49,start:pine?.095:.24,
      size:(pine?[2.9,1.9,1.2,.534]:[2.96,1.81,.647,.298])[d]*layer.leafSize,
      sizeVariance:.16+.42*layer.breakup,billboard:!pine&&(d===0||d===3)?'single':'double'
    }
  };
}

function buffer(data,color){
  const g=new BufferGeometry();
  for(const [k,a,n] of [['position',data.verts,3],['normal',data.normals,3],['color',color,3],['uv',data.uvs,2]]){
    g.setAttribute(k,new Float32BufferAttribute(a,n));
  }
  g.setIndex(data.indices);
  g.computeBoundingBox();g.computeBoundingSphere();
  g.userData.generator='EZ-Tree';
  return g;
}

// The tip, midrib and hem share a real petiole. A high-detail blade bows
// and folds along its vein instead of rotating to follow the camera.
function leavesOf(leaves,layer,random){
  const pine=layer.kind==='evergreen',fold=!pine&&layer.detail===4;
  const spray=layer.leafStyle!=='blade';
  const data={verts:[],normals:[],uvs:[],indices:[]},colors=[];
  const p=new Vector3(),s=new Vector3(),t=new Vector3(),n=new Vector3(),v=new Vector3(),face=new Vector3();
  const card=(k,u,w,crease)=>{
    v.copy(p).addScaledVector(s,u-.5).addScaledVector(t,w);
    if(fold){
      v.addScaledVector(n,(crease-.21*w*w)*t.length());
      v.y-=.12*t.length()*w*w;
    }
    data.verts.push(v.x,v.y,v.z);
    face.copy(n);
    if(fold)face.addScaledVector(s,(u-.5)*.46/Math.max(.0001,s.length())).addScaledVector(t,.26*w/Math.max(.0001,t.length()));
    // Leaves grow toward the light. Interpolate the actual plane normal
    // with its local crown orientation, not a global up-facing normal.
    if(face.y<0)face.negate();
    face.normalize().multiplyScalar(fold?.59:.33);
    v.set(p.x,.26+Math.max(0,p.y-3)*.21,p.z).normalize();
    face.addScaledVector(v,fold?.37:.79);face.y+=.17;
    face.normalize();data.normals.push(face.x,face.y,face.z);
    data.uvs.push(u,w);
    const l=k*(.73+.47*w+(.5-u)*.093);
    colors.push(l*(.92+.16*w),l*(1.03-.036*w),l*(.86+.18*(1.-w)));
  };
  for(let i=0;i<leaves.verts.length;i+=12){
    p.fromArray(leaves.verts,i+3);
    s.fromArray(leaves.verts,i+6).sub(p);
    t.fromArray(leaves.verts,i).sub(p);
    p.addScaledVector(s,.5);n.fromArray(leaves.normals,i);
    s.multiplyScalar(fold&&!spray?.49+.21*random():pine?.72+.21*random():.97);
    if(fold&&spray)t.multiplyScalar(1.2);
    const id=data.verts.length/3,lum=.83+random()*.52;
    if(fold&&spray){
      const twist=(random()-.5)*.24;
      for(let j=0;j<=3;j++){
        const h=j/3;
        card(lum,0,h,-h*twist);card(lum,1,h,h*twist);
        if(j){
          const i=id+2*j;
          data.indices.push(i-2,i-1,i,i,i-1,i+1);
        }
      }
    }else if(fold){
      card(lum,.5,0,0);
      card(lum,0,.43,-.075);card(lum,.5,.44,.018);card(lum,1,.43,-.061);
      card(lum,.11,.78,-.042);card(lum,.89,.78,-.033);
      card(lum,.5,1,0);
      for(const j of [0,2,1,0,3,2,1,2,4,2,3,5,4,2,6,2,5,6])data.indices.push(id+j);
    }else{
      card(lum,0,1,0);card(lum,0,0,0);card(lum,1,0,0);card(lum,1,1,0);
      data.indices.push(id,id+1,id+2,id,id+2,id+3);
    }
  }
  return {data,colors};
}

export function botanicalTree(layer,seed){
  const options=treeStructure(layer,seed);
  const {branches,leaves}=new TreeGeometry(options).generate();
  const conifer=layer.kind==='evergreen';
  const random=rng(seed^0x711a23);
  const {data,colors}=leavesOf(leaves,layer,random);
  let height=.001;
  for(const stream of [branches,data])for(let k=1;k<stream.verts.length;k+=3)height=Math.max(height,stream.verts[k]);
  const woodColor=[];
  const az=random()*Math.PI*2;
  const lean=(.18+.39*random())*layer.lean;
  for(const stream of [branches,data]){
    for(let k=0;k<stream.verts.length;k+=3){
      const y=stream.verts[k+1]/height,x=stream.verts[k]/height,z=stream.verts[k+2]/height;
      // The leader of a conifer stays exposed: older whorls spread at
      // the base, young needles form a narrow spear. Apply one continuous
      // deformation to wood and petioles so they cannot come apart.
      const taper=conifer?.81-.56*Math.min(1,Math.max(0,y))**1.93:1;
      const f=taper*Math.max(.23,1+(y-.63)*layer.crownBias);
      stream.verts[k]=x*f+Math.cos(az)*lean*y*y;
      stream.verts[k+1]=y;
      stream.verts[k+2]=z*f+Math.sin(az)*lean*y*y;
      if(stream===branches){
        const v=.56+.37*y+.13*random();
        woodColor.push(v*1.08,v,v*.94);
      }else{
        const sun=Math.min(1,Math.max(0,.28*y+Math.hypot(x,z)*2.5));
        if(conifer){
          colors[k]*=.35+.41*sun;colors[k+1]*=.53+.37*sun;colors[k+2]*=.96+.055*sun;
        }else{
          colors[k]*=.52+.81*sun;colors[k+1]*=.69+.58*sun;colors[k+2]*=.94+.13*sun;
        }
      }
    }
  }
  return {wood:buffer(branches,woodColor),crown:buffer(data,colors)};
}
