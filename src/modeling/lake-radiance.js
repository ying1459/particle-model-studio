import { BufferGeometry,Float32BufferAttribute,Plane,Vector3,Vector4 } from 'three';
import { sunDepthGLSL } from './day-transport.js';
import { weatherGLSL } from './weather-shade.js';

// Use the complete sensor pose (including roll, off-axis pupil, shifted
// gate and any view offset) for both global water and local reflectors.
// The two cameras have opposite horizontal handedness.
export function waterCamera(mirror,camera,level){
  mirror.copy(camera);
  const target=camera.getWorldDirection(new Vector3());
  target.y*=-1;
  mirror.position.y=2*level-mirror.position.y;
  mirror.up.setFromMatrixColumn(camera.matrixWorld,1);
  mirror.up.y*=-1;
  if(camera.isPerspectiveCamera){
    mirror.projectionMatrix.elements[8]*=-1;
    mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
  }
  mirror.lookAt(target.add(mirror.position));
  mirror.updateMatrixWorld();
}

// Replace the reflected camera's near plane by the water plane. Submerged
// terrain cannot block a tree or the sky in the reflected ray. The first
// two projection rows stay intact, including lens and film gate offsets.
export function clipWater(camera,level){
  const plane=new Plane(new Vector3(0,1,0),-level).applyMatrix4(camera.matrixWorldInverse);
  const n=plane.normal,c=new Vector4(n.x,n.y,n.z,plane.constant);
  const farCorner=new Vector4(Math.sign(n.x),Math.sign(n.y),1,1).applyMatrix4(camera.projectionMatrixInverse);
  const span=c.dot(farCorner);
  if(!(span>1e-5))return false;
  c.multiplyScalar(2/span);
  const e=camera.projectionMatrix.elements;
  e[2]=c.x;e[6]=c.y;e[10]=c.z+1;e[14]=c.w;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  return true;
}

// The near sheet uses true depth. The horizon sheet occupies the last
// fraction of the depth range, behind the scene and in front of the sky.
// Both carry the same world-space coordinates, waves and reflection lookup;
// unlike a dome tint, the far surface still reflects the real moving sky.
// Two quads, one material, one draw. z is a layer flag, not an elevation.
export function waterSheets(){
  const g=new BufferGeometry();
  const q=z=>[-1,1,z, 1,1,z, -1,-1,z, 1,-1,z];
  g.setAttribute('position',new Float32BufferAttribute([...q(0),...q(1)],3));
  g.setIndex([0,2,1,2,3,1, 4,6,5,6,7,5]);
  return g;
}

export const waterVertex=`
  varying vec3 positionW;
  uniform vec4 uSolarSky;
  void main(){
    vec4 p=modelMatrix*vec4(position.xy*725.,0.,1.);
    bool farSheet=position.z>.5;
    if(uSolarSky.w>.5){
      p.xz=cameraPosition.xz+vec2(position.x,-position.y)*(farSheet?262144.:8192.);
    }else if(farSheet){
      gl_Position=vec4(0.,0.,2.,1.);
      return;
    }
    positionW=p.xyz;
    gl_Position=projectionMatrix*viewMatrix*p;
    if(farSheet){
      // 1 + P22 = -2*near/(far-near). Place the sheet just short of
      // the atmospheric pass's sky cutoff, without writing gl_FragDepth.
      gl_Position.z=(1.+.045*(1.+projectionMatrix[2].z))*gl_Position.w;
    }
  }
`;

export const waterOptics=sunDepthGLSL+weatherGLSL+`
  uniform sampler2D uReflectedDepth;
  uniform mat4 uReflectedInverse;
  uniform vec4 uWaterAir;
  uniform float uWaterFalloff;
  uniform vec3 uWaterSky;
  float lakeLight(vec3 p){
    vec3 q=(p-uSkyOrigin)*uSunAxes;
    float near=solarShadow(p,uSkyField.x,0.,.000095);
    float far=solarShadow(p,uSkyField.y,1.,.00017);
    float fade=smoothstep(.8,.974,max(abs(q.x),abs(q.y))*uSkyField.x);
    return mix(near,far,fade)*shadeAt(p,sun);
  }
  vec3 waterPath(vec3 color,vec2 uv,float eyeLength){
    float d=texture2D(uReflectedDepth,uv).x;
    if(d>.99999||uWaterAir.x<=0.)return color;
    vec4 hit=uReflectedInverse*vec4(2.*uv-1.,d*2.-1.,1.);
    float dist=length(hit.xyz)/max(.000001,abs(hit.w));
    // The camera-to-water path will be processed by the regular volume pass.
    // Integrate only the additional segment up to the reflected object here.
    float delta=clamp(dist-max(eyeLength,uWaterAir.y),0.,uWaterAir.z);
    float tau=delta*uWaterAir.x*exp(clamp((uWaterAir.w-positionW.y)*uWaterFalloff,-4.,3.));
    vec3 transmission=exp(-tau*vec3(.72,.92,1.14));
    return color*transmission+uWaterSky*(1.-transmission);
  }
  vec3 lakeRadiance(vec3 eye,vec3 bounce,vec2 uv,float bend,float ripple,float swell,float windGrain){
    vec3 N=normalize(vec3(.23*ripple*waves,1.,.34*bend+.037*waves*swell));
    float Neye=clamp(dot(N,eye),0.,1.);
    float fresnel=.02037+.97963*pow(1.-Neye,5.);
    float lit=lakeLight(positionW);
    vec3 body=mix(vec3(.021,.042,.053),waterTint*.523,worldOptics.z);
    body*=mix(.41,.96,lit)*(.83+.163*ripple);
    vec3 reflected=waterPath(bounce,uv,distance(cameraPosition,positionW));
    // A finite rough lobe keeps the horizon from turning into hard stripes
    // when the optical footprint spans several ripples.
    float spread=clamp(.068+.135*waves+.21*smoothstep(14.,180.,distance(positionW,cameraPosition)),0.,.51);
    vec3 scattered=mix(reflected,body,spread*.61);
    vec3 light=mix(body,scattered,clamp(worldOptics.w*(.079+.98*fresnel),.0,.988));
    vec3 H=normalize(sun+eye);
    float nh=max(dot(N,H),.0),hv=clamp(dot(eye,H),.0,1.);
    float a=.027+waves*.072,sq=a*a;
    float distribution=sq/(3.14159265*pow(1.+nh*nh*(sq-1.),2.));
    float F=.02037+.97963*pow(1.-hv,5.);
    float specular=F*distribution*.25/max(.09,Neye);
    light+=uDaySun*lit*min(8.,specular)*smoothstep(-.02,.12,dot(N,sun));
    return light*(1.+.083*waves*windGrain);
  }
`;
