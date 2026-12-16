import * as THREE from 'three';

// Reproject the static upper-hemisphere depth observations into a sparse
// barrier volume. No extra geometry draw, synchronous readback or extra
// sampler on the receiving materials. Four Z slices share RGBA; the
// packed field fits in the fourth colour row of the existing day atlas.
// Its depth (including sky directions 19-24) is *never* overwritten.
export function barrierSize(tile){
  for(const n of [192,128,64])if(16*n+192<=tile*6&&n*n/64<=tile)return n;
  return 0;
}
const project=`
  uniform sampler2D atlas;
  uniform mat3 axes[24];
  uniform int cellCount,tileSize,views;
  flat out vec4 packedCell;
  void main(){
    // One point per 2x2 source block. Each direction has an independent
    // stagger. Above 384 texels, this still oversamples the voxel lattice.
    int edge=tileSize/2;
    int id=gl_VertexID,layer=id/(edge*edge);
    int level=layer/views;
    layer%=views;
    ivec2 cell=ivec2(id%edge,(id/edge)%edge)*2+ivec2(layer%2,(layer/2)%2);
    ivec2 texel=ivec2(layer%6,layer/6)*tileSize+cell;
    float depth=texelFetch(atlas,texel,0).r;
    vec2 ray=(vec2(cell)+.5)*(2./float(tileSize))-1.;
    vec3 point=axes[layer]*vec3(ray,(.5-depth)*3.4);
    gl_PointSize=1.;
    if(depth>=1.||any(greaterThanEqual(abs(point),vec3(1.)))){
      gl_Position=vec4(0.,0.,2.,1.);
      return;
    }
    // Splat the identical observations at three resolutions. The coarser
    // levels conservatively label empty 4^3 and 16^3 blocks for traversal.
    int n=level==0?cellCount:cellCount/(level==1?4:16);
    int rows=cellCount*cellCount/64;
    int offset=level==0?0:rows+(level==1?0:cellCount/4);
    ivec3 p=clamp(ivec3((.5+.5*point)*float(n)),ivec3(0),ivec3(n-1));
    ivec2 dst=p.xy+ivec2((p.z/4)%16,p.z/64)*n+ivec2(0,offset);
    vec2 extent=vec2(cellCount*16,rows+cellCount*5/16);
    gl_Position=vec4((vec2(dst)+.5)*2./extent-1.,0.,1.);
    packedCell=vec4(0.);
    packedCell[p.z%4]=1.;
  }
`;
const paint=`
  flat in vec4 packedCell;
  void main(){gl_FragColor=packedCell;}
`;

export function createBarrierCapture(tileSize,basis){
  const n=barrierSize(tileSize);
  if(!n)return;
  const width=16*n,height=n*n/64;
  const rows=height+n*5/16;
  const scratch=new THREE.WebGLRenderTarget(width,rows,{depthBuffer:false,generateMipmaps:false,
    minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter});
  scratch.texture.name='Daylight • static visibility scratch';
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const scene=new THREE.Scene();
  const cloud=new THREE.Points(new THREE.BufferGeometry(),new THREE.ShaderMaterial({
    uniforms:{atlas:{value:null},tileSize:{value:tileSize},axes:basis,cellCount:{value:n},views:{value:0}},
    depthWrite:false,depthTest:false,toneMapped:false,vertexShader:project,fragmentShader:paint,
    blending:THREE.CustomBlending,blendEquation:THREE.MaxEquation,blendSrc:THREE.OneFactor,blendDst:THREE.OneFactor
  }));
  cloud.frustumCulled=false;
  const copy=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms:{grid:{value:scratch.texture},offset:{value:3*tileSize},cells:{value:n}},
    blending:THREE.NoBlending,depthWrite:false,depthTest:false,toneMapped:false,
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:`uniform sampler2D grid;uniform int offset,cells;
      float getCoarse(ivec3 p,int n,int row){
        ivec2 uv=p.xy+ivec2((p.z/4)*n,row);
        return texelFetch(grid,uv,0)[p.z%4];
      }
      void main(){
        ivec2 at=ivec2(gl_FragCoord.xy)-ivec2(0,offset);
        ivec3 p=ivec3(at.x%cells,at.y%cells,4*(at.x/cells+16*(at.y/cells)));
        int h=cells*cells/64;
        float v=getCoarse(p/4,cells/4,h)+getCoarse(p/16,cells/16,h+cells/4);
        gl_FragColor=max(texelFetch(grid,at,0),vec4(v/3.));
      }`
  }));
  scene.add(cloud,copy);
  // The caller owns the surrounding render-target / clear / scissor state.
  function capture(renderer,atlas,count){
    cloud.material.uniforms.views.value=count;
    cloud.geometry.setDrawRange(0,Math.floor(tileSize/2)**2*count*3);
    cloud.material.uniforms.atlas.value=atlas.depthTexture;
    cloud.visible=true;copy.visible=false;
    renderer.setRenderTarget(scratch);
    renderer.setViewport(0,0,width,rows);renderer.setScissor(0,0,width,rows);
    renderer.clear(true,false,false);
    renderer.render(scene,camera);
    // WebGL disallows sampling a texture attached to the current framebuffer.
    // Only after the splat, switch targets and copy the used rectangle.
    cloud.visible=false;copy.visible=true;
    renderer.setRenderTarget(atlas);
    renderer.setViewport(0,3*tileSize,width,height);
    renderer.setScissor(0,3*tileSize,width,height);
    renderer.setScissorTest(true);
    renderer.render(scene,camera);
  }
  return {n,capture,queue:renderer=>renderer.compile(scene,camera),dispose(){
    for(const node of [cloud,copy]){node.geometry.dispose();node.material.dispose();}
    scratch.dispose();
  }};
}

export const barrierGLSL=`
  uniform vec3 uBarrier; // strength, cells per axis, row origin
  float occupiedCell(ivec3 p,int n){
    if(any(lessThan(p,ivec3(0)))||any(greaterThanEqual(p,ivec3(n))))return .0;
    ivec2 texel=p.xy+ivec2((p.z/4)%16,p.z/64)*n+ivec2(0,int(uBarrier.z));
    return texelFetch(uDayAlbedo,texel,0)[p.z%4];
  }
  float returnVisibility(vec3 pos,vec3 delta,vec3 normalA,vec3 normalB){
    if(uBarrier.x<=.001)return 1.;
    float units=.5*uBarrier.y*uSkyField.x;
    vec3 ray=delta*units;
    float extent=length(ray);
    if(extent<=2.35)return 1.;
    // Offset the two endpoints into free space. Neither the emitting
    // floor nor the receiving wall should shadow its own contact edge.
    vec3 a=(pos-uSkyOrigin)*units+.5*uBarrier.y;
    vec3 b=a+ray+.84*normalB;
    a+=.84*normalA;
    vec3 d=b-a;
    // Traverse boundaries rather than probing a fixed number of evenly
    // spaced points: a thin divider must not cast a comb of stripes.
    vec3 inc=step(vec3(0.),d);
    vec3 inv=(2.*inc-1.)/max(abs(d),vec3(.000001));
    vec3 start=-a*inv,finish=(uBarrier.y-a)*inv;
    vec3 lo=min(start,finish),hi=max(start,finish);
    float t=max(1.15/extent,max(max(lo.x,lo.y),lo.z));
    float end=min(1.-1.15/extent,min(min(hi.x,hi.y),hi.z));
    int n=int(uBarrier.y);
    for(int i=0;i<384;i++){
      t+=.00001;
      if(t>=end)break;
      vec3 cell=floor(a+d*t);
      float occ=occupiedCell(ivec3(cell),n);
      if(occ>.83)return 1.-uBarrier.x*smoothstep(2.35,4.6,extent);
      float span=occ>.5?1.:occ>.16?4.:16.;
      vec3 next=((floor(cell/span)+inc)*span-a)*inv;
      t=min(min(next.x,next.y),next.z);
    }
    return 1.;
  }
`;
