import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildSolid } from '../modeling/solid-tools.js';

// A single reusable context for the open draft. It never changes the real
// project or its timeline, and is disposed as soon as the sheet is closed.
export function createFormPreview(canvas){
  const renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:false});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.6));
  renderer.setClearColor(0x141c25);
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(35,1,.01,5000);
  const controls=new OrbitControls(camera,canvas);
  const key=new THREE.DirectionalLight(0xfff4e6,2.8),rim=new THREE.DirectionalLight(0xb5ffff,2.7);
  key.position.set(-4,6,5);rim.position.set(3,1,-4);
  const mesh=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshStandardMaterial({roughness:.46,metalness:.12,side:THREE.DoubleSide}));
  scene.add(mesh,key,rim,new THREE.HemisphereLight(0xcddfff,0x739899,1.72));
  camera.position.set(.63,.47,1.2);
  const render=()=>renderer.render(scene,camera);
  const resize=()=>{
    const {clientWidth:w,clientHeight:h}=canvas;
    if(!(w&&h))return;
    renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();render();
  };
  const obs=new ResizeObserver(resize);obs.observe(canvas);
  controls.addEventListener('change',render);
  let ready=false;
  function fit(){
    const box=new THREE.Box3().setFromObject(mesh,true);
    if(box.isEmpty())return;
    const center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());
    const offset=camera.position.clone().sub(controls.target).normalize();
    const distance=Math.max(.001,Math.max(size.x/Math.min(1.5,camera.aspect),size.y,size.z)*2.1);
    camera.near=distance*.001;camera.far=distance*100;
    controls.minDistance=distance*.03;controls.maxDistance=distance*10;
    camera.position.copy(center).addScaledVector(offset,distance);
    controls.target.copy(center);camera.updateProjectionMatrix();controls.update();ready=true;
  }
  resize();
  return {fit,show(o,reset=false){
    const next=buildSolid(o);mesh.geometry.dispose();mesh.geometry=next;
    mesh.material.color.set(o.color);
    if(!ready||reset)fit();
    render();
    return next.attributes.position.count/3;
  },dispose(){
    obs.disconnect();controls.dispose();
    mesh.geometry.dispose();mesh.material.dispose();renderer.dispose();renderer.forceContextLoss();
  }};
}
