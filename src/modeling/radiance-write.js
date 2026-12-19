import {transmittedGLSL} from './day-transport.js';

// The regular opaque shaders still evaluate every surface. An extra set
// of outputs records the DIRECT term (before the rim), wind basis and
// geometric normal. Never write these attributes to a file or a material.
export const sharedResponse=new WeakSet();
export const signal={value:0};
export const windReference={value:false};
const channels=`
  uniform int uSurfaceOutput;
  highp vec4 studioKey,studioWind,studioDetail,studioPulse;
`;
const varyings=`
  varying highp vec4 vStudioWind;
  varying highp vec2 vStudioSecond;
  varying highp vec4 vStudioPulse;
`;
// This is the differential of a projected position along the actual
// sway axis, not a noise offset or a screen-space pan. The sine carriers
// remain separate so a wind reversal need not rebuild the mesh.
const growth=`
  vStudioWind=vec4(0.);
  vStudioSecond=vec2(0.);
  vStudioPulse=vec4(0.);
  #ifdef USE_INSTANCING
    vec3 air=vec3(uWindAxis.x,0.,uWindAxis.y);
    vec2 axis=vec2(dot(normalize(instanceMatrix[0].xyz),air),dot(normalize(instanceMatrix[2].xyz),air));
    float weight=max(0.,position.y);
    float strength=uGrowthTime.y*uGust.x*weight*weight;
    vec4 stepClip=projectionMatrix*(modelViewMatrix*(instanceMatrix*vec4(axis.x,0.,axis.y,0.)));
    vec2 drift=(stepClip.xy-gl_Position.xy*(stepClip.w/gl_Position.w))*(.5*strength/gl_Position.w);
    vec2 p=instanceMatrix[3].xz;
    float along=dot(p,uWindAxis),across=dot(p,vec2(-uWindAxis.y,uWindAxis.x));
    float phase=dot(position,vec3(18.,17.,24.))+along*4.;
    // Fourier coefficients are linear under MSAA resolve. Mixing raw
    // positions of different stems instead invented unrelated wind phases.
    float a1=along*.69+across*.18,a2=across*1.03+along*.94,a3=along*2.81-across*1.7;
    float magnitude=length(drift)*1024.;
    vStudioWind=vec4(drift*1024.,vec2(sin(a1),cos(a1))*magnitude);
    vStudioSecond=vec2(sin(a2),cos(a2))*magnitude;
    vStudioPulse=vec4(sin(a3),cos(a3),vec2(sin(phase),cos(phase))*(uGust.y*weight))*magnitude;
  #endif
`;

export function writeResponse(shader){
  const wind=shader.vertexShader.includes('uGrowthTime');
  if(wind){
    shader.vertexShader=varyings+shader.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\n'+growth);
  }
  let frag=shader.fragmentShader;
  const directional=frag.includes('studioSun(');
  const begin=`
    studioKey=vec4(0.);
    studioWind=${wind?'vStudioWind':'vec4(0.)'};
    studioDetail=vec4(0.);
    studioPulse=${wind?'vStudioPulse':'vec4(0.)'};
    ${wind?'studioDetail.zw=vStudioSecond;':''}
  `;
  frag=frag.replace(/void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/,m=>m+'\n'+begin);
  if(directional){
    frag=frag.replace(transmittedGLSL,`
       if(uSurfaceOutput==1)directLight.color=directionalLight.color;
       ${transmittedGLSL}`);
    const at=frag.indexOf('getDirectionalLightInfo( directionalLight, directLight );');
    const call='RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
    const end=frag.indexOf(call,at);
    if(at<0||end<0)throw Error('当前材质缺少日光响应');
    frag=frag.slice(0,end+call.length)+`
      #if UNROLLED_LOOP_INDEX == 0
        studioKey=vec4(reflectedLight.directDiffuse+reflectedLight.directSpecular,incidentCover);
        #ifdef FLAT_SHADED
          vec3 studioN=normalize(cross(dFdx(-vViewPosition),dFdy(-vViewPosition))*mat3(viewMatrix));
        #else
          vec3 studioN=normalize(vNormal*mat3(viewMatrix));
        #endif
        studioN/=max(.00001,dot(abs(studioN),vec3(1.)));
        studioDetail.xy=studioN.z<0.?(1.-abs(studioN.yx))*sign(studioN.xy+1.e-8):studioN.xy;
      #endif
    `+frag.slice(end+call.length);
  }
  // The built-in studio floor fades into the horizon after BRDF
  // evaluation. The directional derivative must receive the same fade.
  if(frag.includes('uStudioHorizon'))frag=frag.replace(
    'outgoingLight=mix(outgoingLight,uStudioHorizon,fade);',
    'outgoingLight=mix(outgoingLight,uStudioHorizon,fade);studioKey.rgb*=1.-fade;');
  shader.uniforms.uSurfaceOutput=signal;
  const last=frag.lastIndexOf('}');
  shader.fragmentShader=channels+(wind?varyings:'')+frag.slice(0,last)+`
    if(uSurfaceOutput!=0)gl_FragColor=uSurfaceOutput==1?studioKey:(uSurfaceOutput==2?studioWind:(uSurfaceOutput==3?studioDetail:studioPulse));
  `+frag.slice(last);
}

// Limit the variant to the stationary pass. Do not change the shader
// chunks shared by normal shots, material baking or other viewports.
export function withResponse(roots,submit){
  const restore=new Map(),beforeWind=windReference.value;
  windReference.value=true;
  try{
    for(const root of roots)root.traverseVisible(node=>{
      if(!node.isMesh)return;
      for(const m of [].concat(node.material||[])){
        if(restore.has(m)||sharedResponse.has(m))continue;
        const before=m.onBeforeCompile,identity=m.customProgramCacheKey,key=identity.call(m);
        restore.set(m,{before,identity});
        m.customProgramCacheKey=()=>key+'|radiance-surface:1';
        m.onBeforeCompile=function(shader,renderer){
          before.call(this,shader,renderer);
          writeResponse(shader);
        };
        m.needsUpdate=true;
      }
    });
    return submit();
  }finally{
    windReference.value=beforeWind;
    for(const [m,{before,identity}] of restore){
      m.customProgramCacheKey=identity;m.onBeforeCompile=before;m.needsUpdate=true;
    }
  }
}
