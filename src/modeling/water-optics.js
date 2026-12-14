// Meter-scale refracted rays, planar reflection, attenuated underwater color
// and a narrow moving light lattice. Refraction sees actual scene geometry via
// the overhead color/depth pass, not a picture composited under the camera.
export const waterOptics=`
  uniform sampler2D uBounce;
  uniform sampler2D uMirrorDepth;
  uniform mat4 uMirrorBack;
  uniform float uPlaneHeight,uRoughMirror,uCoat;
  uniform sampler2D uBelow;
  uniform sampler2D uFloorDepth;
  uniform mat4 uMirror;
  uniform mat4 uPoolVP;
  uniform vec4 uWave;
  uniform vec3 uStar,uFarColor;
  uniform vec3 uGlint;
  uniform vec4 uBed;
  uniform vec3 uPoolSize;
  float whash(vec2 p){
    vec3 h=fract(vec3(p.xyx)*.1031);
    h+=dot(h,h.zyx+31.32);
    return fract((h.x+h.y)*h.z);
  }
  float waterN(vec2 p){
    vec2 q=floor(p),t=fract(p);t=t*t*(3.-2.*t);
    return mix(mix(whash(q),whash(q+vec2(1,0)),t.x),
      mix(whash(q+vec2(0,1)),whash(q+vec2(1,1)),t.x),t.y);
  }
  vec2 ripples(vec2 p,float t){
    // Mixed moving spectra. Fade the shortest bands at their pixel footprint.
    vec2 drift=vec2(t*.31,t*-.28);
    float roll=waterN(p*.94+drift)-.5;
    vec2 q=p*vec2(2.65,3.8)+.49*roll;
    float a=waterN(q+drift*1.12)-.5;
    float b=waterN(q.yx*1.89+drift.yx*2.11+1.15*a)-.5;
    float c=waterN(q*3.42-drift*2.95+.76*b)-.5;
    float d=waterN(q.yx*7.96+drift*5.1+.6*c)-.5;
    float aa=1.-smoothstep(.016,.11,max(fwidth(p.x),fwidth(p.y)));
    return vec2(.093*roll+.073*b-.052*a+.029*d*aa,
      -.05*roll+.112*a+.089*c+.043*d*aa);
  }
  float web(vec2 p,float t) {
    // Focus bands with hierarchical distortion, stable in world space.
    vec2 a=p+vec2(waterN(p*1.65-t*.3),waterN(p*1.49+t*.24))*.84;
    vec2 z=a*5.5;
    float q=sin(z.x+.81*sin(z.y-t)+t*1.1)+cos(z.y+.64*cos(z.x+t*.81)-.52*t);
    float r=cos(z.x*1.41-z.y*.423-t*.34)+sin(z.y*.847+1.61*sin(z.x*.61+t*.69)+t);
    float d=min(abs(q),abs(r)+.015);
    float aa=1.-smoothstep(.045,.26,max(fwidth(p.x),fwidth(p.y)));
    return (.51*exp(-5.8*d)+.55*exp(-17.*d))*aa;
  }
  vec3 lightThroughWater(vec3 shaded,vec3 tint){
    vec3 view=normalize(cameraPosition-vSurfaceWorld);
    vec2 p=vSurfaceWorld.xz;
    float t=uWave.x;
    vec2 ripple=ripples(p,t)*uWave.y;
    vec3 n=normalize(vSurfaceNormal+vec3(ripple.x,0.,ripple.y));
    float ndv=max(0.,dot(view,n));
    float fresnel=.026+.927*pow(1.-ndv,4.55);
    vec3 flatPoint=vec3(p.x,uPlaneHeight,p.y);
    vec4 q=uMirror*vec4(flatPoint,1.);
    vec2 uv=.5+.5*q.xy/max(.0001,q.w);
    vec3 ray=reflect(-view,n);
    // Project a point above the water along the reflected direction. This
    // keeps lateral ripple distortion in perspective under orbit cameras.
    float z=texture2D(uMirrorDepth,clamp(uv,.001,.999)).x;
    vec4 h=uMirrorBack*vec4(2.*uv-1.,2.*z-1.,1.);
    float pathLength=(z>.999999||abs(h.w)<.00001)?30.:length(h.xyz/h.w-flatPoint);
    float footprint=clamp(pathLength,.015,14.);
    vec4 bent=uMirror*vec4(flatPoint+ray*footprint,1.);
    vec2 sampleUV=clamp(mix(uv,.5+.5*bent.xy/max(.001,bent.w),min(1.4,uBed.z)),.002,.998);
    vec2 excursion=sampleUV-uv;
    sampleUV=uv+clamp(excursion,vec2(-.081),vec2(.081));
    vec2 shift=(sampleUV-uv)*.024;
    vec3 reflection=texture2D(uBounce,sampleUV).rgb*.63;
    reflection+=texture2D(uBounce,clamp(sampleUV+shift,.002,.998)).rgb*.185;
    reflection+=texture2D(uBounce,clamp(sampleUV-shift,.002,.998)).rgb*.185;
    if(uRoughMirror>.0001){
      // A projected roughness cone. The blur grows with separation from
      // the receiver; it collapses back to sharp contact at the waterline.
      float scale=float(textureSize(uBounce,0).y);
      float blur=uRoughMirror*scale*min(.013,.0022+pathLength*.00165);
      float lod=max(0.,log2(max(1.,blur))-.04+.26*uCoat);
      vec2 tap=vec2(.65,1.15+4.25*uCoat)*blur/vec2(textureSize(uBounce,0));
      vec3 total=textureLod(uBounce,sampleUV,lod).rgb;
      float weights=1.;
      for(int i=0;i<12;i++){
        float x=(float(i)+.5)/12.;
        float w=exp(-x*1.3);
        vec2 direction=vec2(cos(float(i)*2.39996),sin(float(i)*2.39996));
        total+=w*textureLod(uBounce,clamp(sampleUV+direction*tap*sqrt(x),.002,.998),lod).rgb;
        weights+=w;
      }
      reflection=total/weights;
    }
    vec3 transmitted=refract(-view,normalize(mix(vec3(0.,1.,0.),n,uBed.z)),.7502);
    vec3 bedSlope=transmitted/max(.12,-transmitted.y);
    vec3 bottom=vSurfaceWorld+bedSlope*uBed.x;
    vec2 bedUv=.5+.5*(uPoolVP*vec4(bottom,1.)).xy;
    float rawDepth=texture2D(uFloorDepth,clamp(bedUv,.001,.999)).x;
    float height=rawDepth*uBed.x;
    bottom=vSurfaceWorld+bedSlope*height;
    bedUv=.5+.5*(uPoolVP*vec4(bottom,1.)).xy;
    vec2 edge=min(bedUv,1.-bedUv)*uPoolSize.xy;
    float wall=smoothstep(-.21,.058,min(edge.x,edge.y));
    vec2 surfaceEdge=min(vSurfaceUv,1.-vSurfaceUv)*uPoolSize.xy;
    float contact=smoothstep(.002,.24,min(surfaceEdge.x,surfaceEdge.y));
    vec3 below=texture2D(uBelow,clamp(bedUv,.001,.999)).rgb;
    float through=wall*(1.-step(.99999,rawDepth));
    float cut=web(bottom.xz*.86,t*1.27)*uBed.y;
    vec3 absorption=exp(-vec3(1.33,.43,.27)*height*length(bedSlope)*(1.23-uWave.z*.74));
    vec3 aqua=mix(tint,shaded,.49);
    vec3 base=below*absorption+(.12+.148*cut)*aqua;
    base*=1.+cut*vec3(.91,1.18,1.27);
    base+=vec3(.016,.041,.039)*cut;
    vec3 subsurface=mix(aqua*(.45+cut*.25),base,through*(.4+.6*uWave.z));
    subsurface*=.61+.39*contact;
    // Anchor the short, reflected contact path to the actual water line.
    subsurface*=mix(.31,1.,smoothstep(.0,.47,pathLength));
    float sparkle=pow(max(0.,dot(ray,uStar)),1450.);
    vec3 c=mix(subsurface,reflection,clamp((.071+.98*fresnel)*uWave.w,0.,.97));
    if(uCoat>0.){
      // Tinted reflective glaze on the same physically projected plane.
      // A grazing coat masks the underwater surface at the contact line.
      vec3 body=tint*.36;
      float F=mix(.41,.89,pow(1.-ndv,4.))*uWave.w;
      vec3 coatLight=mix(body,reflection,F);
      // A finite reflective sheet shouldn't leave a ruler-straight seam
      // in the distant haze. Only taper the far boundary, not the near shore.
      float fade=smoothstep(0.,.21,min(min(vSurfaceUv.x,vSurfaceUv.y),min(1.-vSurfaceUv.x,1.-vSurfaceUv.y)));
      fade=mix(1.,fade,smoothstep(60.,125.,length(cameraPosition-vSurfaceWorld)));
      c=mix(c,mix(uFarColor,coatLight,fade),uCoat);
    }
    float glimmer=pow(max(0.,dot(ray,uStar)),262.);
    c+=uGlint*(sparkle*(.4+5.8*uBed.w)+glimmer*.42*uBed.w)*smoothstep(.1,1.,pathLength);
    return c;
  }
`;
