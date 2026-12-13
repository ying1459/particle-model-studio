import * as THREE from 'three';
import { seedSequence } from '../core/modeling-recipe.js';

// No billboards or distant plate. One indexed mesh per seed: tapered stems,
// compound leaf clusters, two-sided folded leaves, spatial color variation.
// Repeats reuse the mesh and cast real, perforated shadows.
export function growCanopy(o,parent){
  const random=seedSequence(o.scatter?.seed||1257);
  const h=o.shape,turn=Math.PI*2;
  const verts=[],normals=[],colors=[],faces=[];
  const vec=(...p)=>new THREE.Vector3(...p);
  const up=vec(0,1,0),right=vec(1,0,0);
  const leafColor=new THREE.Color(o.color);
  const bark=new THREE.Color('#514132');
  function vertex(p,n,c) {
    verts.push(p.x*h,p.y*h,p.z*h);normals.push(n.x,n.y,n.z);
    colors.push(c.r,c.g,c.b);return verts.length/3-1;
  }
  function limb(a,b,r,s,sides){
    const v=b.clone().sub(a).normalize();
    const x=vec().crossVectors(v,Math.abs(v.y)>.98?right:up).normalize();
    const z=vec().crossVectors(v,x).normalize();
    const base=verts.length/3;
    for(let i=0;i<sides;i++){
      const rad=turn*i/sides;
      const n=vec().addScaledVector(x,Math.cos(rad)).addScaledVector(z,Math.sin(rad));
      const c=bark.clone().multiplyScalar(.56+.76*random());
      vertex(a.clone().addScaledVector(n,r),n,c);
      vertex(b.clone().addScaledVector(n,s),n,c);
      const j=base+2*i,k=base+2*((i+1)%sides);
      faces.push(j,k,j+1,k,k+1,j+1);
    }
  }
  function cluster(center,extent){
    const hue=(random()-.5)*.066,tone=.51+random()*.63;
    for(let k=0;k<61;k++){
      const r=extent*Math.cbrt(random()),a=turn*random(),y=2*random()-1;
      const side=Math.sqrt(1-y*y);
      const n=vec(Math.sin(a)*side,y,Math.cos(a)*side);
      const p=center.clone().addScaledVector(n,r);
      const b=turn*random(),rise=random()*.87-.41;
      const color=leafColor.clone().offsetHSL(hue+.025*(random()-.5),0,0)
        .multiplyScalar(tone*(.56+.83*random())*(.4+Math.max(.1,p.y))*(.81+.45*y));
      const e=vec(Math.sin(b),rise,Math.cos(b)).normalize();
      const tangent=vec(-e.z,random()*.7-.35,e.x).normalize();
      const size=.007+random()*.0115;
      const normal=n.clone().addScaledVector(up,.65).addScaledVector(tangent,.7).normalize();
      const i=vertex(p.clone().addScaledVector(e,-size),normal,color);
      vertex(p.clone().addScaledVector(tangent,size*.67),normal,color);
      vertex(p.clone().addScaledVector(e,size),normal,color);
      vertex(p.clone().addScaledVector(tangent,-size*.67),normal,color);
      faces.push(i,i+1,i+2,i,i+2,i+3);
    }
  }
  const base=vec(0,0,0),mid=vec(.012,.229,-.011),core=vec(-.014,.53,.018);
  limb(base,mid,.022,.016,10);limb(mid,core,.017,.011,9);
  for(let i=0;i<15;i++){
    const f=i/15,az=i*2.4+.55*random();
    const a=mid.clone().lerp(core,.11+f*.88);
    const dist=.145+.193*Math.sin(.38+2.54*f)*(.4+random()*.6);
    const c=vec(dist*Math.cos(az),.526+.344*f+random()*.082,dist*Math.sin(az));
    const b=a.clone().lerp(c,.5);b.y-=.06;
    limb(a,b,.009,.006,6);limb(b,c,.006,.0024,6);
    for(let j=0;j<7;j++){
      const t=b.clone().lerp(c,.15+j*.127);
      const phi=turn*random(),r=.06+random()*.075;
      const tip=t.clone().add(vec(r*Math.cos(phi),.03+.083*random(),r*Math.sin(phi)));
      limb(t,tip,.003,.00096,4);
      for(let k=0;k<3;k++){
        const angle=k*2.07+phi;
        const p=tip.clone().add(vec(.068*Math.cos(angle),.08*random()-.05,.068*Math.sin(angle)));
        cluster(p,.066+.048*random());
      }
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));
  g.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));g.setIndex(faces);
  g.computeBoundingBox();
  g.scale(h/g.boundingBox.max.y,h/g.boundingBox.max.y,h/g.boundingBox.max.y);
  const material=new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:.83});
  material.shadowSide=THREE.DoubleSide;
  material.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
      outgoingLight+=diffuseColor.rgb*vec3(.13,.153,.072);
      #include <opaque_fragment>`);
  };
  const mesh=new THREE.Mesh(g,material);
  mesh.name=o.name;mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);
}
