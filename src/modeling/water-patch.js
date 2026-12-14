import * as THREE from 'three';
import { waterOptics } from './water-optics.js';
import { reflectorFor } from './material-patterns.js';
import { gridSize } from './surface-field.js';
import { paintGeometry } from './surfaces.js';

const sky=new THREE.Color('#cfdeec');
const decl=`
  varying vec3 vSurfaceWorld;
  varying vec3 vSurfaceNormal;
  varying vec2 vSurfaceUv;
`;
const optical=waterOptics;

// A short-lived sheet at the impact front. Droplets inherit horizontal
// momentum, rather than all spawning at the point where the centre stopped.
function makeCrown(root) {
  const n=72,layers=5,limit=8;
  const geometry=new THREE.BufferGeometry(),indices=[];
  const pos=new THREE.BufferAttribute(new Float32Array(limit*n*layers*3),3);
  const color=new THREE.BufferAttribute(new Float32Array(limit*n*layers*4),4);
  for(let j=0;j<limit;j++)for(let k=0;k<layers-1;k++)for(let i=0;i<n;i++){
    const a=(j*layers+k)*n+i,b=(j*layers+k)*n+(i+1)%n;
    indices.push(a,a+n,b,b,a+n,b+n);
  }
  geometry.setAttribute('position',pos);geometry.setAttribute('color',color);
  geometry.setIndex(indices);geometry.setDrawRange(0,0);geometry.computeVertexNormals();
  const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({
    vertexColors:true,transparent:true,side:THREE.DoubleSide,depthWrite:false,
    roughness:.165,metalness:.145,emissive:0x29454c,emissiveIntensity:.37
  }));
  mesh.frustumCulled=false;mesh.userData.helper=true;mesh.renderOrder=2;root.add(mesh);
  return (events,time,o)=>{
    let count=0;
    for(const e of events){
      const t=(time-e.t)/.61,power=e.power*o.surface.splash;
      if(t<=0||t>=1||power<=0||count>=limit)continue;
      const amplitude=Math.sqrt(power);
      const onset=Math.min(t*12,1),fade=Math.min(1,(1-t)*1.8);
      const height=.31*amplitude*Math.sin(t*Math.PI)*Math.exp(-1.16*t);
      for(let i=0;i<n;i++){
        const a=i*2*Math.PI/n;
        const phase=a*9+e.t;
        const uneven=.32+.55*(1+Math.cos(phase))*.5+.31*Math.sin(a*23-t*5)+.21*Math.sin(a*31);
        const spine=Math.max(.15,uneven);
        for(let k=0;k<layers;k++){
          const arc=k/(layers-1);
          const radius=e.radius*(.55+.37*arc)+amplitude*t*(.52+.49*arc)+.049*Math.sin(phase+t)*arc;
          const u=e.x+(Math.cos(a)*radius+e.vx*t*.136)/o.scale[0];
          const v=e.z+(Math.sin(a)*radius+e.vz*t*.136)/o.scale[2];
          const idx=(count*layers+k)*n+i;
          const edge=Math.abs(u)>o.shape*.5||Math.abs(v)>o.surface.length*.5;
          pos.setXYZ(idx,u,(height*spine*Math.sin(arc*2.94)-.023)/o.scale[1],v);
          const d=Math.min(1,onset*fade*(.09+.81*spine)*Math.sin(Math.PI*arc)**.63);
          color.setXYZW(idx,.19+.67*d,.62+.36*d,.67+.3*d,edge?0:.74*d);
        }
      }
      count++;
    }
    // Keep an empty draw range rather than removing the draw item. WebGL
    // can prepare the program on frame one, not stall on the first contact.
    geometry.setDrawRange(0,count*n*(layers-1)*6);
    if(count){
      pos.needsUpdate=color.needsUpdate=true;
      geometry.computeVertexNormals();
    }
  };
}

// Local spray is a short-lived ballistic response to a recorded impact, not
// a looping overlay. Hashes depend on the impact tick, never on frame order.
function spray(root) {
  const crown=makeCrown(root);
  const g=new THREE.BufferGeometry(),limit=2200;
  const pos=new THREE.BufferAttribute(new Float32Array(limit*3),3);
  const size=new THREE.BufferAttribute(new Float32Array(limit),1);
  g.setAttribute('position',pos);g.setAttribute('radius',size);g.setDrawRange(0,0);
  const m=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,
    vertexShader:`attribute float radius;
      varying float alpha;
      void main(){
        vec4 v=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*v;
        gl_PointSize=clamp(radius*640./max(1.,-v.z),1.,8.);
        alpha=clamp(radius*22.,0.,.88);
      }`,
    fragmentShader:`varying float alpha;
      void main(){
        float r=length(gl_PointCoord-.5);
        if(r>.5)discard;
        gl_FragColor=vec4(.91,.984,1.,alpha*(1.-smoothstep(.2,.5,r)));
      }`
  });
  const points=new THREE.Points(g,m);
  points.frustumCulled=false;points.userData.helper=true;points.renderOrder=3;
  root.add(points);
  return (events,time,o)=>{
    crown(events,time,o);
    let k=0;
    for(const event of events){
      const t=time-event.t,power=event.power*o.surface.splash;
      if(t<0||power<=0)continue;
      for(let j=0;j<Math.min(580,226*power)&&k<limit;j++){
        const seed=event.t*317.231+j*73.137;
        const rand=i=>Math.abs((Math.sin(seed+i*218.48)*43758.5321)%1);
        const age=t-.08*rand(2);
        if(age<0)continue;
        const theta=rand(1)*Math.PI*2;
        const speed=(.92+rand(5)*1.438)*Math.sqrt(power);
        const radial=rand(3);
        const dist=event.radius*(.38+rand(6)*.66)+age*speed*(.28+.48*radial);
        const height=age*(speed*(1-.41*radial)-4.905*age);
        if(height<0)continue;
        const drift=age*(.147+.274*rand(7));
        const u=event.x+(Math.cos(theta)*dist+event.vx*drift)/o.scale[0];
        const v=event.z+(Math.sin(theta)*dist+event.vz*drift)/o.scale[2];
        if(Math.abs(u)>o.shape*.5||Math.abs(v)>o.surface.length*.5)continue;
        pos.setXYZ(k,u,height/o.scale[1],v);size.setX(k++,.005+.034*rand(4));
      }
    }
    g.setDrawRange(0,k);pos.needsUpdate=size.needsUpdate=true;
  };
}

export function buildWater(o,root){
  const [nx,ny]=gridSize(o);
  const g=paintGeometry(new THREE.PlaneGeometry(o.shape,o.surface.length,nx,ny).rotateX(-Math.PI/2),o.color);
  const position=g.attributes.position;
  position.setUsage(THREE.DynamicDrawUsage);
  const m=new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:.42,metalness:.09});
  const uniforms={uBelow:{value:null},uFloorDepth:{value:null},uPoolVP:{value:new THREE.Matrix4()},
    uPoolSize:{value:new THREE.Vector3()},uBed:{value:new THREE.Vector4()},
    uPlaneHeight:{value:0},uRoughMirror:{value:o.surface.roughness||0},uCoat:{value:o.surface.coating||0},uMirrorDepth:{value:null},uMirrorBack:{value:new THREE.Matrix4()},
    uMirror:{value:new THREE.Matrix4()},uBounce:{value:null},uWave:{value:new THREE.Vector4()},
    uFarColor:{value:new THREE.Color()},uStar:{value:new THREE.Vector3()},uGlint:{value:sky.clone()}};
  m.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,uniforms);
    shader.vertexShader=decl+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      vSurfaceWorld=(modelMatrix*vec4(position,1.)).xyz;
      vSurfaceNormal=inverseTransformDirection(normalMatrix*normal,viewMatrix);
      vSurfaceUv=uv;`);
    shader.fragmentShader=decl+optical+shader.fragmentShader.replace('#include <opaque_fragment>',`
      outgoingLight=lightThroughWater(outgoingLight,diffuseColor.rgb);
      #include <opaque_fragment>`);
  };
  const mesh=new THREE.Mesh(g,m);
  mesh.receiveShadow=true;mesh.name=o.name;root.add(mesh);
  // glTF has no view-dependent simulation pass. Keep the displaced grid,
  // tint and a translucent surface so exported pool floors stay visible.
  mesh.userData.exportMaterial=new THREE.MeshStandardMaterial({
    vertexColors:true,transparent:true,opacity:.56,depthWrite:false,
    side:THREE.DoubleSide,roughness:.14,metalness:.085
  });
  m.addEventListener('dispose',()=>mesh.userData.exportMaterial.dispose());
  const droplets=spray(root);
  return {
    root,mesh,
    plane(texture,depth,matrix,height){
      uniforms.uMirror.value.copy(matrix);uniforms.uMirrorBack.value.copy(matrix).invert();
      uniforms.uPlaneHeight.value=height;uniforms.uBounce.value=texture;uniforms.uMirrorDepth.value=depth;
    },
    below(texture,depthTexture,matrix,w,h,depth) {
      uniforms.uBelow.value=texture;uniforms.uFloorDepth.value=depthTexture;
      uniforms.uPoolVP.value.copy(matrix);uniforms.uPoolSize.value.set(w,h,depth);
    },
    draw(state,time,model){
      for(let i=0;i<position.count;i++)position.setY(i,state.draw[i]);
      position.needsUpdate=true;
      g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();
      uniforms.uBed.value.set(o.surface.depth,o.surface.caustics,o.surface.distortion,model.lightPower);
      uniforms.uWave.value.set(time*o.surface.speed,o.surface.waves,o.surface.clarity,o.surface.reflection);
      if(model.environment)uniforms.uStar.value.set(model.sunX,model.sunY,-1).normalize();
      else {
        const a=model.lightAngle*Math.PI/180;
        uniforms.uStar.value.set(Math.sin(a),1.18,Math.cos(a)).normalize();
      }
      uniforms.uFarColor.value.set(model.backdrop);
      uniforms.uGlint.value.set(model.environment?0xffd7af:0xddefff);
      droplets(state.spray,time,o);
    }
  };
}

// One mirror pass per water level. Apply a near-plane shear in reflected
// camera space so the pool floor/underwater half of an actor cannot show up
// as an above-water reflection. Reflection textures never sample themselves.
export function createWaterMirrors(scene) {
  const targets=[],submerged=[];
  const top=new THREE.OrthographicCamera();
  function transmission(renderer,part,o,i){
    const [sx,,sz]=o.scale;
    const w=sx*o.shape,h=sz*o.surface.length;
    const depth=o.surface.depth;
    const a=o.rotation[1]*Math.PI/180;
    top.position.fromArray(o.position);top.position.y-=.003;
    top.up.set(-Math.sin(a),0,-Math.cos(a));
    top.lookAt(o.position[0],o.position[1]-1,o.position[2]);
    Object.assign(top,{left:-w/2,right:w/2,top:h/2,bottom:-h/2,near:.001,far:depth});
    top.updateProjectionMatrix();top.updateMatrixWorld();
    const scale=Math.min(160,1536/Math.max(w,h));
    const width=Math.max(128,Math.ceil(w*scale)),height=Math.max(128,Math.ceil(h*scale));
    const buffer=submerged[i]??=new THREE.WebGLRenderTarget(width,height,{type:THREE.HalfFloatType,
      depthBuffer:true,depthTexture:new THREE.DepthTexture(width,height,THREE.UnsignedIntType)});
    buffer.setSize(width,height);
    renderer.setRenderTarget(buffer);renderer.render(scene,top);
    part.surface.below(buffer.texture,buffer.depthTexture,vp.multiplyMatrices(top.projectionMatrix,top.matrixWorldInverse),w,h,depth);
  }
  const camera=new THREE.PerspectiveCamera(),vp=new THREE.Matrix4();
  const plane=new THREE.Plane(),clip=new THREE.Vector4(),corner=new THREE.Vector4();
  const normal=new THREE.Vector3(0,1,0);
  function reflect(renderer,main,width,height,parts,model,shorePass){
    const levels=new Map(),hidden=[],wet=[];
    for(const part of parts.values())if(part.group.visible)part.group.traverse(node=>{
      const data=reflectorFor(node.material);
      if(!data)return;
      data.uPlaneMap.value=null;data.uWetReady.value=0;
      node.updateWorldMatrix(true,false);
      const box=new THREE.Box3().setFromObject(node);
      wet.push({data,y:box.max.y});
    });
    for(const part of parts.values()){
      if(!part.surface||!part.group.visible)continue;
      const y=part.group.position.y;
      if(!levels.has(y))levels.set(y,[]);
      levels.get(y).push(part.surface);
      hidden.push(part.surface.root);part.surface.root.visible=false;
    }
    // All wet finishes share one proxy plane at the largest group of equal
    // heights. Hold its sampler unbound until offscreen renders have ended.
    if(wet.length){
      const counts=new Map();
      for(const {y} of wet)counts.set(y,(counts.get(y)||0)+1);
      const y=[...counts].sort((a,b)=>b[1]-a[1])[0][0];
      if(!levels.has(y))levels.set(y,[]);
      levels.get(y).push({wet:true});
    }
    while(submerged.length>hidden.length)submerged.pop().dispose();
    while(targets.length>levels.size)targets.pop().dispose();
    try {
      shorePass?.();
      let index=0,subIndex=0,wetTexture;
      for(const o of model.objects){
        const part=parts.get(o.id);
        if(part?.group.visible&&part.surface)transmission(renderer,part,o,subIndex++);
      }
      for(const [y,receivers] of levels){
        const buffer=targets[index]??=new THREE.WebGLRenderTarget(16,16,{type:THREE.HalfFloatType,depthTexture:new THREE.DepthTexture(16,16,THREE.UnsignedIntType)});
        index++;
        const mips=model.objects.some(o=>o.surface?.roughness>0);
        if(buffer.texture.generateMipmaps!==mips){
          buffer.dispose();
          buffer.texture.generateMipmaps=mips;
          buffer.texture.minFilter=mips?THREE.LinearMipmapLinearFilter:THREE.LinearFilter;
        }
        const scale=Math.min(.79,1640/Math.max(width,height));
        buffer.setSize(Math.max(16,Math.round(width*scale)),Math.max(16,Math.round(height*scale)));
        camera.copy(main);
        const direction=main.getWorldDirection(new THREE.Vector3());
        direction.y*=-1;camera.up.set(0,-1,0);
        camera.position.y=2*y-main.position.y;
        camera.lookAt(direction.add(camera.position));camera.updateMatrixWorld();
        plane.set(normal,-y-.003).applyMatrix4(camera.matrixWorldInverse);
        clip.set(...plane.normal.toArray(),plane.constant);
        const m=camera.projectionMatrix.elements;
        corner.set((Math.sign(clip.x)+m[8])/m[0],(Math.sign(clip.y)+m[9])/m[5],-1,(1+m[10])/m[14]);
        const denom=clip.dot(corner);
        if(Math.abs(denom)>.00001&&main.position.y>y+.01) {
          clip.multiplyScalar(2/denom);m[2]=clip.x;m[6]=clip.y;m[10]=clip.z+1;m[14]=clip.w;
          camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        }
        vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
        renderer.setRenderTarget(buffer);
        renderer.render(scene,camera);
        for(const receiver of receivers) {
          if(receiver.wet) {
            wetTexture=buffer.texture;
            for(const {data} of wet)data.uPlaneVP.value.copy(vp);
          }else receiver.plane(buffer.texture,buffer.depthTexture,vp,y);
        }
      }
      if(wetTexture)for(const {data} of wet){data.uPlaneMap.value=wetTexture;data.uWetReady.value=1;}
    }finally {
      for(const root of hidden)root.visible=true;
      renderer.setRenderTarget(null);
    }
  }
  return {reflect,dispose(){for(const target of [...targets,...submerged])target.dispose();targets.length=0;submerged.length=0;}};
}
