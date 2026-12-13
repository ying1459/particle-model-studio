import * as THREE from 'three';
import { gaitWeight, walkPose } from '../core/walk-cycle.js';

// Cross-section profiles, not spheres for the joints. Swept sleeves and
// trousers share rings across each bend and keep a continuous silhouette.
function sectionMesh(parent,name,rows,tone,dynamic=false,sides=16) {
  const positions=new Float32Array(rows.length*sides*3);
  const indices=[],colors=[];
  const base=new THREE.Color(tone);
  for(let i=0;i<rows.length;i++)for(let j=0;j<sides;j++) {
    const a=i*sides+j,b=i*sides+(j+1)%sides;
    if(i<rows.length-1)indices.push(a,a+sides,b,b,a+sides,b+sides);
    const shade=rows[i][5]??1;
    colors.push(base.r*shade,base.g*shade,base.b*shade);
  }
  const g=new THREE.BufferGeometry();
  const position=new THREE.BufferAttribute(positions,3);
  if(dynamic)position.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position',position);g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  g.setIndex(indices);
  const material=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.89,side:THREE.DoubleSide});
  const mesh=new THREE.Mesh(g,material);mesh.name=name;
  mesh.castShadow=mesh.receiveShadow=true;mesh.frustumCulled=!dynamic;
  parent.add(mesh);
  const update=(sample=rows)=>{
    for (let i=0;i<rows.length;i++){
      const [y,x,width,depth,z=0]=sample[i];
      for(let j=0;j<sides;j++){
        const a=j*2*Math.PI/sides;
        const fold=dynamic ? 1+.02*Math.sin(5*a+i*.7)+.008*Math.sin(7*a-i):1;
        position.setXYZ(i*sides+j,x+width*Math.cos(a)*fold,y,z+depth*Math.sin(a)*fold);
      }
    }
    position.needsUpdate=true;
    g.computeVertexNormals();
    if(dynamic) {g.boundingBox=null;g.boundingSphere=null;}
  };
  update();
  return update;
}

function joint(parent,name) {
  const node=new THREE.Group();node.name=name;parent.add(node);return node;
}

function garment(parent,name,color,profile) {
  const update=sectionMesh(parent,name,profile,color,true);
  const rows=profile.map(row=>row.slice());
  return (base,mid,tip)=>{
    for(let i=0;i<rows.length;i++) {
      const row=rows[i],n=profile[i][0];
      const p=n<1?base:mid, q=n<1?mid:tip, f=n<1?n:n-1;
      row[1]=p[0]+(q[0]-p[0])*f+profile[i][1];
      row[0]=p[1]+(q[1]-p[1])*f;
      row[4]=p[2]+(q[2]-p[2])*f;
    }
    update(rows);
  };
}

export function buildPedestrian(o,root,solids) {
  const short=o.variant===1;
  const skin=short?'#c58b6c':'#b77958',hair=short?'#422d2a':'#302627';
  const dark=short?'#373647':'#29303c';
  const body=joint(root,'Torso'),head=joint(body,'Head');
  head.position.set(.037,.581,0);
  sectionMesh(body,'Coat',[
    [-.06,0,.158,.205,0,.62],[-.054,.002,.165,.207,0,.86],[-.042,.001,.163,.206],
    [-.018,0,.157,.2],[.062,0,.137,.177],[.101,.005,.126,.154],[.116,.006,.118,.155,0,.82],
    [.133,0,.122,.157],[.196,.004,short?.101:.122,.148],[.306,.017,short?.119:.131,.17],
    [.351,.02,.126,.177],[.414,.018,.112,.192],[.459,.016,.099,.207],[.478,.012,.087,.199],
    [.511,.013,.082,.143],[.531,.017,.065,.071],[.534,.02,.01,.02]
  ],o.color);
  sectionMesh(body,'Neck',[[.475,.024,.067,.06],[.549,.03,.05,.052],[.63,.037,.06,.061]],skin);
  sectionMesh(body,'Collar',[[.485,.015,.101,.12],[.533,.022,.087,.093],[.565,.022,.083,.085,0,.72]],o.color);
  sectionMesh(head,'Face',[
    [-.005,.053,.015,.024],[.009,.04,.052,.045],[.027,.025,.068,.065],
    [.05,.007,.083,.074],[.068,.003,.087,.079],[.093,.002,.091,.082],
    [.119,-.002,.096,.082],[.15,-.008,.094,.081],[.199,-.014,.076,.071],[.224,-.017,.013,.025]
  ],skin);
  sectionMesh(head,'Profile',[[.06,.087,.009,.012],[.076,.095,.011,.016],[.119,.086,.007,.01]],skin);
  sectionMesh(head,'Hair',[
    [.05,-.072,.036,.048],[.086,-.056,.06,.083],[.119,-.051,.067,.089],
    [.141,-.024,.094,.092],[.156,-.013,.111,.093],[.183,-.01,.113,.09],
    [.211,-.015,.096,.078],[.234,-.008,.067,.054],[.24,.005,.042,.032],[.241,.012,.001,.001]
  ],hair);
  const detail=solids(head,'Hairline');
  for(const sign of [-1,1]) {
    detail.rod([.069,.084,.047*sign],[.074,.083,.046*sign],.0029,hair);
    detail.orb([.018,.027,.013],[.002,.083,.077*sign],skin,[0,0,.16]);
    detail.orb([.031,.059,.016],[.016,.145,.074*sign],hair,[0,0,-.52]);
    detail.rod([.061,.112,.048*sign],[.081,.114,.036*sign],.006,hair);
  }
  if (short) {
    sectionMesh(head,'Bob',[
      [-.035,-.09,.055,.067],[.012,-.089,.05,.083],[.09,-.071,.061,.088],[.172,-.055,.067,.083]
    ],hair);
  }else{
    for(let i=0;i<12;i++)detail.orb([.056,.035,.023],[.035+.028*Math.sin(i*2),.205+.009*Math.cos(i),-.06+i*.01],hair,[0,0,.3]);
  }
  detail.finish();
  const bag=joint(body,'Bag');
  if(o.bag) {
    const canvas=short?'#715542':'#303741';
    const straps=solids(bag,'Webbing');
    if(!short){
      sectionMesh(bag,'Canvas backpack',[
        [.113,-.16,.052,.094],[.14,-.173,.083,.137],[.186,-.179,.086,.145],
        [.283,-.176,.08,.146],[.415,-.156,.076,.143],[.473,-.145,.052,.114],[.488,-.132,.022,.073]
      ],canvas);
      for(const side of [-1,1])straps.tube([[-.162,.438,side*.09],[-.036,.5,side*.118],[.091,.48,side*.14],[.122,.348,side*.135],[.056,.21,side*.137],[-.13,.173,side*.13]],.016,canvas);
      straps.box([.038,.115,.18],[-.243,.207,0],'#47474b',[0,0,.03]);
    } else {
      straps.tube([[-.092,.067,.145],[-.062,.314,.149],[.009,.501,.139],[.1,.367,.118],[.052,.137,.129]],.011,canvas);
      sectionMesh(bag,'Satchel',[
        [-.045,-.1,.043,.016,.159],[-.034,-.1,.092,.038,.159],
        [-.013,-.098,.105,.043,.16],[.071,-.09,.098,.041,.163],
        [.072,-.09,.105,.045,.166,.7],[.094,-.088,.103,.045,.165,1.1],
        [.117,-.084,.074,.032,.159],[.118,-.084,.003,.006,.159]
      ],canvas);
    }
    straps.finish();
  }
  const limbs=[-1,1].map(side=>{
    const pants=garment(root,'Trousers',dark,[
      [2.014,0,.062,.062,0,.68],[1.978,-.005,.068,.063],[1.934,.006,.065,.062],
      [1.855,0,.062,.057],[1.607,-.012,.068,.067],[1.425,-.015,.076,.07],
      [1.193,.003,.067,.068],[1.11,-.006,.065,.064,0,.75],[1.05,.003,.069,.068],
      [.995,0,.074,.069],[.916,-.003,.078,.071],[.685,0,.081,.078],
      [.38,.005,.094,.086],[.226,-.003,.09,.078],[.104,-.004,.082,.072],
      [0,-.006,.081,.071],[-.109,0,.065,.052]
    ]);
    const sleeve=garment(root,'Sleeve',o.color,[
      [1.993,0,.038,.037,0,.66],[1.907,0,.048,.04],[1.7,0,.045,.044],
      [1.36,0,.053,.051],[1.14,0,.049,.049,0,.78],[1.034,-.008,.055,.049],
      [.94,-.005,.054,.05],[.74,0,.06,.056],[.32,0,.068,.066],[.038,0,.071,.069],
      [-.082,0,.062,.06],[-.149,.002,.033,.037],[-.16,.003,.008,.009]
    ]);
    const hand=joint(root,'Hand');
    sectionMesh(hand,'Palm',[[-.129,.016,.014,.011],[-.099,.006,.034,.017],[-.045,.004,.038,.024],[.007,0,.026,.028]],skin);
    const thumb=solids(hand,'Thumb');
    thumb.rod([.023,-.048,.01*side],[.047,-.084,.006*side],.012,skin,.008);
    thumb.finish();
    const shoe=joint(root,'Ankle');
    sectionMesh(shoe,'Loafer',[
      [-.069,.052,.001,.001],[-.069,.052,.12,.045],[-.05,.054,.122,.054,0,1.22],[-.043,.054,.12,.051],
      [-.027,.048,.118,.05],[-.013,.024,.086,.05],[.021,.004,.065,.048],[.044,-.002,.049,.043]
    ],short?'#452d25':'#211e23');
    return {side,pants,sleeve,shoe,hand};
  });
  return (time,recipe,motion,current=o)=>{
    const amplitude=motion.average??motion.speed;
    const weight=gaitWeight(time,recipe.duration,current.motion);
    const p=walkPose(motion.distance/current.scale[0],amplitude,short?1:0,current.stride,weight);
    body.position.set(0,p.hips,p.sway);
    body.rotation.set(.015*Math.sin(2*Math.PI*p.phase)*p.activity,p.twist,p.inclination);
    head.rotation.z=-p.inclination*.62+.009*Math.sin(4*Math.PI*p.phase)*p.activity;
    head.rotation.y=-p.twist*.73;
    bag.rotation.z=-.02+.019*Math.sin(p.phase*Math.PI*4+.36)*p.activity;
    for (const [i,leg] of p.legs.entries()) {
      const {side,pants,sleeve,shoe,hand}=limbs[i];
      const z=side*(short?.076:.089);
      pants([0,p.hips,z+p.sway],[leg.kneeX,leg.kneeY,z*.93+p.sway*.48],[leg.x,leg.y,z*.88]);
      shoe.position.set(leg.x,leg.y,z*.88);
      shoe.rotation.z=leg.angle;
      const a=leg.phase*Math.PI*2;
      const arm=(short?.268:.304)*p.activity;
      const angle=-.158-arm*Math.cos(a-.28);
      const elbow=angle+.314+.066*Math.cos(a+.26)*p.activity;
      const shoulder=[.018+p.twist*side*.175,p.hips+.437,side*.19+p.sway];
      const mid=[shoulder[0]+.298*Math.sin(angle),shoulder[1]-.298*Math.cos(angle),side*.215+p.sway*.86];
      const wrist=[mid[0]+.248*Math.sin(elbow),mid[1]-.248*Math.cos(elbow),side*.217+p.sway*.63];
      sleeve(shoulder,mid,wrist);
      hand.position.fromArray(wrist);
      hand.rotation.z=.76*elbow-.07;
    }
  };
}
