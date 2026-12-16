import * as THREE from 'three';
import { WORKPLANES } from '../core/draft-tools.js';

// Guides exist on the construction camera only. Thickness uses screen-space
// derivatives so the minor grid stays quiet even at grazing angles.
export function createWorkGrid(){
  const uniforms={spacing:{value:.1},axisU:{value:new THREE.Color()},axisV:{value:new THREE.Color()}};
  const grid=new THREE.Mesh(new THREE.PlaneGeometry(2400,2400),new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,side:THREE.DoubleSide,uniforms,
    vertexShader:`varying vec2 p;
      void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 p;
    uniform float spacing;
    uniform vec3 axisU,axisV;
    vec2 gridAt(float s,vec2 px){
      vec2 d=abs(fract(p/s+.5)-.5)*s/px;
      return (1.-smoothstep(.1,.95,d))*smoothstep(vec2(3.),vec2(12.),s/px);
    }
    void main(){
      vec2 px=max(fwidth(p),vec2(.00001));
      vec2 a=gridAt(spacing,px),b=gridAt(spacing*10.,px),c=gridAt(spacing*100.,px);
      float f=max(max(a.x,a.y)*.14,max(max(b.x,b.y)*.34,max(c.x,c.y)*.35));
      float fade=1.-smoothstep(.045,1.55,max(px.x,px.y));
      vec2 line=1.-smoothstep(.18,1.14,abs(p)/px);
      float strength=max(line.x,line.y);
      vec3 color=mix(vec3(.315,.395,.487),mix(axisU,axisV,line.x),strength);
      gl_FragColor=vec4(color,fade*max(f,.85*strength));
    }`
  }));
  const colors=['#bc6669','#70af8a','#61a5d9'];
  grid.renderOrder=8;
  grid.setGuide=(plane,level,spacing)=>{
    const {u,v,n}=WORKPLANES[plane];
    uniforms.spacing.value=spacing||.1;
    uniforms.axisU.value.set(colors[u]);uniforms.axisV.value.set(colors[v]);
    grid.position.setScalar(0);grid.position.setComponent(n,level+.001);
    grid.rotation.set(plane==='xz'?-Math.PI/2:0,plane==='zy'?Math.PI/2:0,0);
  };
  return grid;
}
