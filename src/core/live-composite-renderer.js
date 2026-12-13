import * as THREE from 'three';
import { COMPOSITE_NODES, compileCompositeGraph, compositeMediaTime, seededRandom } from './live-composite-graph.js';
import { sampleTrack } from './live-composite-tracking.js';
import { drawOrbit } from './live-composite-orbit.js';
import { MatteCleanup } from './gesture-matte-cleanup.js';
import { LiveWaterBrush } from './live-water-brush.js';
import { waterPasses } from './water-brush-shaders.js';

const vertexShader = 'varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}';
const common = `precision highp float; varying vec2 vUv; uniform sampler2D uImage; uniform sampler2D uOther;
vec4 sampleImage(sampler2D image,vec2 uv){if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))return vec4(0.);return texture2D(image,uv);}
`;
const shaders = {
  ...waterPasses,
  proof: `uniform float uDivider,uKind,uLuma;
    void main(){
      vec4 outPixel=texture2D(uImage,vUv), source=texture2D(uOther,vUv);
      if(uKind<.5) gl_FragColor=mix(source,outPixel,step(uDivider,vUv.x));
      else if(uKind<1.5)gl_FragColor=vec4(vec3(source.a*mix(1.,dot(source.rgb,vec3(.2126,.7152,.0722)),uLuma)),1.);
      else gl_FragColor=vec4(vec3(outPixel.a),1.);
    }`,
  cleanplate: `uniform float uThreshold,uFeather;uniform vec2 uGap;
    float diff(vec2 uv){
      vec3 d=texture2D(uImage,uv).rgb-texture2D(uOther,uv).rgb;
      vec3 a=abs(d);return max(max(max(a.r,a.g),a.b),1.32*abs(d.r-d.b));
    }
    void main(){
      float v=diff(vUv);
      v=max(v,.81*max(max(diff(vUv+uGap),diff(vUv-uGap)),max(diff(vUv+vec2(uGap.x,-uGap.y)),diff(vUv+vec2(-uGap.x,uGap.y)))));
      float a=smoothstep(uThreshold,uThreshold+uFeather,v);
      gl_FragColor=vec4(vec3(a),1.);
    }`,
  // Pale fabric may be almost as bright as the paper. Preserve new material
  // detail and changes of tint, but do not key the broad, dark contact shadow.
  gloveEvidence: `uniform float uThreshold,uFeather;uniform vec2 uStep;
    float detail(sampler2D img,vec3 c){
      vec3 near=texture2D(img,vUv+vec2(uStep.x,0.)).rgb+texture2D(img,vUv-vec2(uStep.x,0.)).rgb+
        texture2D(img,vUv+vec2(0.,uStep.y)).rgb+texture2D(img,vUv-vec2(0.,uStep.y)).rgb;
      return abs(dot(c-near*.25,vec3(.3333333)));
    }
    void main(){
      vec3 actual=texture2D(uImage,vUv).rgb,ref=texture2D(uOther,vUv).rgb;
      vec3 d=actual-ref;
      float y=dot(d,vec3(.2126,.7152,.0722));
      float tint=max(abs(d.b-d.r),abs(d.b-d.g));
      float edge=detail(uImage,actual)-detail(uOther,ref);
      float value=max(max(y,-.42*y),max(1.28*tint,1.8*edge));
      float a=smoothstep(.37*uThreshold,.37*uThreshold+.60*uFeather,value);
      gl_FragColor=vec4(vec3(a),1.);
    }`,
  gloveEdge: `uniform vec2 uStep,uGap;
    float crossMask(vec2 stepSize){
      vec2 x=vec2(stepSize.x,0.),y=vec2(0.,stepSize.y);
      return .25*(texture2D(uImage,vUv+x).r+texture2D(uImage,vUv-x).r+
                  texture2D(uImage,vUv+y).r+texture2D(uImage,vUv-y).r);
    }
    void main(){
      float a=.48*texture2D(uImage,vUv).r+.52*crossMask(uStep);
      gl_FragColor=vec4(vec3(max(a,.9*crossMask(uGap))),1.);
    }`,
  cornerpin: `uniform mat3 uInverse;void main(){vec3 p=uInverse*vec3(vUv.x,1.-vUv.y,1.);gl_FragColor=abs(p.z)<.00001?vec4(0.):sampleImage(uImage,vec2(p.x/p.z,1.-p.y/p.z));}`,
  mask: `uniform float uInvert,uOpacity,uLuma;
    void main(){
      vec4 c=texture2D(uImage,vUv),m=texture2D(uOther,vUv);
      float a=m.a*mix(1.,dot(m.rgb,vec3(.2126,.7152,.0722)),uLuma);
      a=mix(a,1.-a,uInvert);c.a*=mix(1.,a,uOpacity);gl_FragColor=c;
    }`,
  unpremultiply: 'void main(){vec4 c=texture2D(uImage,vUv);gl_FragColor=vec4(c.rgb/max(c.a,.00001),c.a);}',
  finish: `uniform float uGrain,uVignette,uContrast,uTime;uniform vec2 uResolution;void main(){vec4 c=texture2D(uImage,vUv);float n=fract(sin(dot(floor(vUv*uResolution),vec2(12.9898,78.233))+uTime*19.19)*43758.5453)-.5;float v=smoothstep(.15,.72,length(vUv-.5))*uVignette;c.rgb=max(vec3(0.),(c.rgb-.18)*uContrast+.18)*(1.-v)+n*uGrain;gl_FragColor=c;}`,
  copy: 'void main(){gl_FragColor=texture2D(uImage,vUv);}',
  source: `uniform vec2 uScale; void main(){gl_FragColor=sampleImage(uImage,(vUv-.5)/uScale+.5);}`,
  transform: `uniform vec2 uResolution;uniform vec2 uPosition;uniform float uScale,uAngle;
    void main(){vec2 p=(vUv-.5-uPosition)*uResolution;float c=cos(uAngle),s=sin(uAngle);p=mat2(c,-s,s,c)*p/uScale;gl_FragColor=sampleImage(uImage,p/uResolution+.5);}`,
  key: `uniform float uHue,uTolerance,uSoftness,uMinSaturation,uMinBrightness,uMode;
    vec3 hsv(vec3 c){vec4 K=vec4(0.,-1./3.,2./3.,-1.);vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g));vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r));float d=q.x-min(q.w,q.y);return vec3(abs(q.z+(q.w-q.y)/(6.*d+1e-6)),d/(q.x+1e-6),q.x);}
    void main(){vec4 c=texture2D(uImage,vUv);vec3 h=hsv(c.rgb);float d=abs(h.x-uHue);d=min(d,1.-d);float m=1.-smoothstep(uTolerance,uTolerance+uSoftness,d);m*=smoothstep(uMinSaturation,min(1.,uMinSaturation+.05),h.y)*smoothstep(uMinBrightness,min(1.,uMinBrightness+.05),h.z);if(uMode>1.5)m=1.-m;if(uMode>.5)c.a*=m;gl_FragColor=c;}`,
  alpha: `uniform float uBlack,uWhite,uOpacity;void main(){vec4 c=texture2D(uImage,vUv);c.a=clamp((c.a-uBlack)/max(.0001,uWhite-uBlack),0.,1.)*uOpacity;gl_FragColor=c;}`,
  grade: `uniform float uExposure,uSaturation;uniform vec3 uTint;void main(){vec4 c=texture2D(uImage,vUv);float l=dot(c.rgb,vec3(.2126,.7152,.0722));c.rgb=max(vec3(0.),mix(vec3(l),c.rgb,uSaturation))*exp2(uExposure)*uTint;gl_FragColor=c;}`,
  blur: `uniform vec2 uStep;uniform float uPremultiplied;void main(){vec4 sum=vec4(0.);float wsum=0.;for(int i=-8;i<=8;i++){float f=float(i),w=exp(-f*f/18.);vec4 c=sampleImage(uImage,vUv+uStep*f);if(uPremultiplied<.5)c.rgb*=c.a;sum+=c*w;wsum+=w;}gl_FragColor=sum/wsum;}`,
  glow: `uniform float uStrength;void main(){vec4 a=texture2D(uImage,vUv),b=texture2D(uOther,vUv);float alpha=clamp(a.a+b.a*uStrength*(1.-a.a),0.,1.);vec3 rgb=(a.rgb*a.a+b.rgb*uStrength)/max(alpha,.00001);gl_FragColor=vec4(rgb,alpha);}`,
  merge: `uniform float uOpacity,uMode,uLinear;vec3 linearize(vec3 c){return mix(c/12.92,pow(max((c+.055)/1.055,vec3(0.)),vec3(2.4)),step(vec3(.04045),c));}vec3 encode(vec3 c){return mix(c*12.92,1.055*pow(max(c,vec3(0.)),vec3(1./2.4))-.055,step(vec3(.0031308),c));}void main(){vec4 b=texture2D(uImage,vUv),f=texture2D(uOther,vUv);if(uLinear>.5){b.rgb=linearize(b.rgb);f.rgb=linearize(f.rgb);}f.a*=uOpacity;float a=f.a+b.a*(1.-f.a);vec3 blend=f.rgb;if(uMode>.5&&uMode<1.5)blend=min(vec3(1.),b.rgb+f.rgb);else if(uMode>1.5)blend=1.-(1.-b.rgb)*(1.-f.rgb);vec3 rgb=((1.-f.a)*b.a*b.rgb+(1.-b.a)*f.a*f.rgb+b.a*f.a*blend)/max(a,.00001);if(uLinear>.5)rgb=encode(rgb);gl_FragColor=vec4(rgb,a);}`
};

function waitMedia(element, event, ready, timeout = 20000) {
  if (ready()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const finish = error => { clearTimeout(timer); element.removeEventListener(event, loaded); element.removeEventListener('error', failed); error ? reject(error) : resolve(); };
    const loaded = () => finish(), failed = () => finish(new Error('素材解码失败，请使用 PNG / JPG / MP4 H.264 / WebM。'));
    const timer = setTimeout(() => finish(new Error('等待素材解码超时。')), timeout);
    element.addEventListener(event, loaded, { once: true });element.addEventListener('error', failed, { once: true });
  });
}

function disposeMedia(record) {
  record?.texture.dispose();
  if (record?.video) { record.video.pause(); record.video.removeAttribute('src'); record.video.load(); }
}

function resizeCanvasTexture(record,width,height) {
  if(record.canvas.width===width&&record.canvas.height===height)return;
  record.canvas.width=width;record.canvas.height=height;
  // WebGL texture storage dimensions are immutable after first upload. Reusing
  // a resized CanvasTexture corrupts preview/export transitions on WebGL2.
  record.texture.dispose();record.texture=new THREE.CanvasTexture(record.canvas);
  record.texture.colorSpace=THREE.NoColorSpace;record.texture.minFilter=record.texture.magFilter=THREE.LinearFilter;record.texture.generateMipmaps=false;
}

export class LiveCompositeRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1); this.renderer.setClearColor(0, 0); this.renderer.autoClear = true;
    this.camera = new THREE.Camera();this.scene = new THREE.Scene();
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false;this.scene.add(this.quad);
    this.materials = new Map();this.targets = new Map();this.media = new Map();this.particleTextures = new Map();this.waterBrushes = new Map();
    this.nodeCache = new Map();this.outputRevision = 0;this.presentedOutput = '';this.passCount = 0;
    this.empty = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);this.empty.needsUpdate = true;
    this.width = 0;this.height = 0;this.lastStats = null;
  }

  async prepare(graph, assets) {
    const required = new Set(graph.nodes.filter(n => n.type === 'media').map(n => n.id));
    for (const [id, record] of this.media) if (!required.has(id)) { disposeMedia(record);this.media.delete(id); }
    for (const node of graph.nodes.filter(n => n.type === 'media')) {
      const descriptor = assets.find(a => a.id === node.params.asset);
      if (!node.params.asset) { disposeMedia(this.media.get(node.id));this.media.delete(node.id);continue; }
      if (!descriptor) throw new Error(`${node.name} 的素材丢失，请重新导入。`);
      const signature = descriptor;
      if (this.media.get(node.id)?.signature === signature) continue;
      let url = descriptor.url || descriptor.dataUrl;
      if (descriptor.extension === 'mov' && window.electronAPI?.prepareVideoProxy) {
        const proxy = await window.electronAPI.prepareVideoProxy(descriptor);
        if (proxy?.url) url = proxy.url;
      }
      if (!url) throw new Error(`${descriptor.name} 缺少可读取的素材地址。`);
      const isVideo = /^(mp4|m4v|webm|mov)$/i.test(descriptor.extension);
      const element = document.createElement(isVideo ? 'video' : 'img');element.crossOrigin = 'anonymous';
      if (isVideo) { element.muted = true;element.playsInline = true;element.preload = 'auto'; }
      element.src = url;
      try {
        if (isVideo) await waitMedia(element, 'loadeddata', () => element.readyState >= 2);
        else await element.decode();
      } catch (error) {
        if (isVideo) { element.removeAttribute('src');element.load(); }
        // A camera MP4 can contain HEVC even on a PC without a HEVC decoder.
        // Keep the source asset for tracking, project saves, audio and export.
        if(!['mp4','m4v'].includes(descriptor.extension)||!window.electronAPI?.prepareCompositePlate)
          throw new Error(`${descriptor.name}：${error.message}`);
        const proxy=await window.electronAPI.prepareCompositePlate(descriptor);
        if(!proxy?.url)throw Error(descriptor.name+'：'+(proxy?.error||error.message));
        element.src=proxy.url;
        await waitMedia(element,'loadeddata',()=>element.readyState>=2);
      }
      const texture = isVideo ? new THREE.VideoTexture(element) : new THREE.Texture(element);
      texture.colorSpace = THREE.NoColorSpace;texture.minFilter = THREE.LinearFilter;texture.magFilter = THREE.LinearFilter;texture.generateMipmaps = false;texture.needsUpdate = true;
      const record = { signature, texture, revision: 0, video: isVideo ? element : null, width: element.videoWidth || element.naturalWidth, height: element.videoHeight || element.naturalHeight, duration: isVideo ? element.duration : 0 };
      disposeMedia(this.media.get(node.id));this.media.set(node.id, record);
    }
  }

  stopPlayback() {
    for (const record of this.streams || []) {
      record.video.pause();
      record.video.playbackRate = 1;
      record.texture.needsUpdate = true;
      record.revision++;
    }
    this.streams = null;
  }

  // Start the plate and its matte together. Do not force a long-GOP seek on
  // every preview frame. Pausing, scrubbing and export always return to seek().
  async preview(graph, time, fps, onStart) {
    const videos = graph.nodes.filter(n => this.media.get(n.id)?.video);
    const streams = videos.map(n => this.media.get(n.id));
    if (!streams.length || videos.some(n => n.params.speed !== 1 || n.params.offset !== 0 || n.params.loop !== 'hold')
        || streams.some(s => time >= s.duration - .5 / fps)) {
      await this.seek(graph, time);
      return time;
    }
    const master = streams[0].video;
    if (!this.streams || streams.length !== this.streams.length || streams.some((r,i) => r !== this.streams[i])
        || master.paused || Math.abs(master.currentTime - time) > .22) {
      await this.seek(graph, time);
      this.streams = streams;
      try {
        await Promise.all(streams.map(({ video }) => video.play()));
        onStart?.(master.currentTime);
      } catch (error) {
        this.stopPlayback();
        if (error.name !== 'AbortError') throw error;
      }
    }
    const mediaTime = master.currentTime;
    for (const r of streams) {
      const drift = mediaTime - r.video.currentTime;
      if (r.video !== master && Math.abs(drift) > 1.5 / fps && !r.video.seeking) {
        r.video.currentTime = mediaTime;
      } else if (r.video !== master && !r.video.seeking) {
        const rate = Math.abs(drift) < .007 ? 1 : 1 + Math.max(-.05, Math.min(.05, drift));
        if (Math.abs(rate - r.video.playbackRate) > .004) r.video.playbackRate = rate;
      }
      r.revision++;
      r.texture.needsUpdate = true;
    }
    return Math.floor(mediaTime * fps + 1e-7) / fps;
  }

  // Sequential native decoding avoids repeatedly walking back to the previous
  // keyframe. Leave the HTMLVideoElements and their textures intact for scrubbing.
  async beginSequence(graph,assets,fps,start,count){
    const api=window.electronAPI;
    if(!api?.startCompositeScan||count<4)return 0;
    await this.prepare(graph,assets);
    this.stopPlayback();
    const records=this.sequential=[];
    for(const node of graph.nodes){
      const record=this.media.get(node.id),asset=record?.signature;
      if(!record?.video||!['mp4','m4v'].includes(asset?.extension)||node.params.loop!=='hold'||
        node.params.speed!==1||node.params.offset||record.width*record.height>3840*2160||
        Math.max(record.width,record.height)>3840||record.width<16||record.height<16)continue;
      const source=asset.url?.startsWith('/__runtime-asset/')?{url:asset.url}:asset.dataUrl?{dataUrl:asset.dataUrl}:null;
      if(!source)continue;
      const slot=records.length+1;
      const job=await api.startCompositeScan({slot,asset:source,options:{width:record.width,height:record.height,fps,start,count,step:1}});
      if(job.fallback)continue;
      record.reader={slot,id:job.id,original:record.texture};
      records.push(record);
      const tex=new THREE.DataTexture(null,record.width,record.height,THREE.RGBAFormat);
      tex.flipY=true;tex.magFilter=tex.minFilter=THREE.LinearFilter;
      tex.colorSpace=THREE.NoColorSpace;tex.generateMipmaps=false;
      record.texture=tex;
      if(records.length===2)break;
    }
    return records.length;
  }

  async endSequence(){
    const records=this.sequential||[];
    this.sequential=null;
    await Promise.all(records.map(record=>{
      const {slot,id,original}=record.reader;
      record.texture.dispose();record.texture=original;record.revision++;
      delete record.reader;
      return window.electronAPI.stopCompositeScan(id,slot).catch(()=>{});
    }));
  }

  async seek(graph, time) {
    this.stopPlayback();
    await Promise.all(graph.nodes.filter(n => n.type === 'media').map(async node => {
      const record = this.media.get(node.id); if (!record?.video) return;
      if(record.reader){
        const {id,slot}=record.reader,bytes=await window.electronAPI.readCompositeScan(id,slot);
        if(!bytes||bytes.byteLength!==record.width*record.height*4)throw Error(node.name+' 在当前帧提前结束，请核对帧率与时长。');
        record.texture.image.data=bytes;record.texture.needsUpdate=true;record.revision++;
        return;
      }
      const target = compositeMediaTime(time, node.params, record.duration), video = record.video;
      // Chromium rounds seek positions to microseconds. A timestamp on the
      // boundary (notably frame 2 of each three at 30 fps) can otherwise land
      // on the previous frame and detach a holdout from the photographed hand.
      const value = target > 0 ? Math.min(target + .00025, record.duration - .0001) : 0;
      if (Math.abs(video.currentTime - value) > .0005) {
        const ready = waitMedia(video, 'seeked', () => false);
        video.currentTime = value;await ready;
        record.revision++;record.texture.needsUpdate = true;
      }
    }));
  }

  target(ownerId, slot = 'output', scale = 1, type = THREE.UnsignedByteType, count = 1) {
    const key = JSON.stringify([ownerId, slot]), width = Math.max(1, Math.round(this.width * scale)), height = Math.max(1, Math.round(this.height * scale));
    if (!this.targets.has(key)) {
      const rt = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false, stencilBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat, type, count });
      rt.texture.colorSpace = THREE.NoColorSpace;rt.userData = { ownerId };this.targets.set(key, rt);
    }
    const target = this.targets.get(key);if(target.width !== width || target.height !== height)target.setSize(width,height);
    return target;
  }

  pass(kind, uniforms, target) {
    if (!this.materials.has(kind)) this.materials.set(kind, new THREE.ShaderMaterial({ vertexShader, fragmentShader: common + shaders[kind], uniforms: {}, depthTest: false, depthWrite: false, blending: THREE.NoBlending }));
    const material = this.materials.get(kind);
    for (const [key, value] of Object.entries(uniforms)) {
      if (material.uniforms[key]) material.uniforms[key].value = value;
      else material.uniforms[key] = { value };
    }
    this.quad.material = material;this.renderer.setRenderTarget(target);this.renderer.render(this.scene, this.camera);
    this.passCount++;
    return target?.texture;
  }

  blur(id, image, radius) {
    if (!radius) return image;
    const px = radius * this.height / 1080, scale = px >= 4 ? .5 : 1;
    const stepX = new THREE.Vector2(px / (4*this.width),0), stepY = new THREE.Vector2(0,px / (4*this.height));
    const h = this.pass('blur', {uImage:image,uStep:stepX,uPremultiplied:0}, this.target(id,'blur-x',scale));
    const v = this.pass('blur', {uImage:h,uStep:stepY,uPremultiplied:1}, this.target(id,'blur-y',scale));
    return this.pass('unpremultiply', {uImage:v}, this.target(id));
  }

  particles(node, time) {
    if(node.params.count < .5 || node.params.opacity === 0)return this.empty;
    let record = this.particleTextures.get(node.id);
    if (!record) { const canvas = document.createElement('canvas');record = { canvas, context: canvas.getContext('2d'), texture: new THREE.CanvasTexture(canvas) };record.texture.colorSpace = THREE.NoColorSpace;record.texture.minFilter = THREE.LinearFilter;record.texture.magFilter = THREE.LinearFilter;record.texture.generateMipmaps = false;this.particleTextures.set(node.id, record); }
    const canvas = record.canvas;
    resizeCanvasTexture(record,this.width,this.height);
    const ctx = record.context, p = node.params, count = Math.round(p.count), seedKey = `${p.seed}/${count}`;
    if(record.seedKey !== seedKey){
      const random = seededRandom(p.seed), samples = new Float64Array(count * 5);
      for(let i=0;i<count;i++){const j=i*5;samples[j]=random();samples[j+1]=random()-.5;samples[j+2]=random();samples[j+3]=.3+random()*1.4;samples[j+4]=random()*Math.PI*2;}
      record.samples=samples;record.seedKey=seedKey;
    }
    ctx.clearRect(0, 0, this.width, this.height);ctx.fillStyle = p.color;
    for (let i = 0; i < count; i++) {
      const j=i*5,phase=record.samples[j],x0=record.samples[j+1],y0=record.samples[j+2],size=record.samples[j+3]*p.size*this.height/1080,wind=record.samples[j+4];
      const age = ((time / p.lifetime + phase) % 1 + 1) % 1;
      const x = (.5 + x0 * p.spread + Math.sin(time * .6 + y0 * 8 + wind) * p.turbulence * .18) * this.width;
      const y = ((y0 - time * p.speed / p.lifetime) % 1 + 1) % 1 * this.height;
      ctx.globalAlpha = Math.sin(age * Math.PI) * p.opacity;
      ctx.beginPath();ctx.arc(x, y, size, 0, Math.PI * 2);ctx.fill();
    }
    ctx.globalAlpha = 1;record.texture.needsUpdate = true;return record.texture;
  }

  canvasSource(node,time) {
    let r=this.particleTextures.get(node.id);
    if(!r){const canvas=document.createElement('canvas');r={canvas,context:canvas.getContext('2d'),texture:new THREE.CanvasTexture(canvas)};r.texture.colorSpace=THREE.NoColorSpace;r.texture.minFilter=r.texture.magFilter=THREE.LinearFilter;r.texture.generateMipmaps=false;this.particleTextures.set(node.id,r);}
    resizeCanvasTexture(r,this.width,this.height);
    if(node.type==='orbit')return node.params.count<.5||node.params.opacity===0?this.empty:drawOrbit(r,node.params,time,this.width,this.height);
    const c=r.context;c.clearRect(0,0,this.width,this.height);c.fillStyle='white';c.beginPath();node.params.points.forEach(([x,y],i)=>c[i?'lineTo':'moveTo'](x*this.width,y*this.height));c.closePath();c.fill();r.texture.needsUpdate=true;return r.texture;
  }

  cleanPlate(id,p,image,reference){
    const gap=r=>new THREE.Vector2(r/1280,r/720);
    const values={uImage:image,uOther:reference,uThreshold:p.threshold,uFeather:p.softness};
    if(p.method!=='glove')return this.pass('cleanplate',{...values,uGap:gap(p.expand)},this.target(id));
    // Only the matte is reduced. Share the scratch storage across passes and
    // release the old texture when changing between portrait and landscape.
    const scale=Math.min(1,960/Math.max(this.width,this.height));
    const target=this.target(id,'glove-mask',scale);
    const {width,height}=target;
    if(this.cleanup?.width!==width||this.cleanup.height!==height){
      this.cleaned?.dispose();
      this.cleanup=new MatteCleanup(width,height);
      this.cleaned=new THREE.DataTexture(this.cleanup.mask,width,height,THREE.RedFormat);
      this.cleaned.minFilter=this.cleaned.magFilter=THREE.LinearFilter;
    }
    this.pass('gloveEvidence',{...values,uStep:gap(2.6)},target);
    this.renderer.readRenderTargetPixels(target,0,0,width,height,this.cleanup.rgba);
    this.cleanup.process();
    this.cleaned.needsUpdate=true;
    return this.pass('gloveEdge',{uImage:this.cleaned,uStep:new THREE.Vector2(1/width,1/height),uGap:gap(p.expand)},this.target(id));
  }

  render(graph, time = 0, width = 960, height = 540, targetId = 'output', preparedPlan = null, proof = null) {
    const start = performance.now(), plan = preparedPlan || compileCompositeGraph(graph, targetId);
    if(!Number.isFinite(time))throw new Error('渲染时间必须是有限数值。');
    this.passCount=0;let computedNodes=0,cacheHits=0;
    width = Math.round(width);height = Math.round(height);
    const limit = Math.min(4096, this.renderer.capabilities.maxTextureSize);
    if (![width,height].every(Number.isFinite) || width < 16 || height < 16 || width > limit || height > limit || width * height > 3840 * 2160) throw new Error('输出画幅超出本机支持范围，最大 3840 × 2160。');
    if (this.width !== width || this.height !== height) {
      this.targets.forEach(t => t.dispose());this.targets.clear();this.nodeCache.clear();this.presentedOutput='';this.width = width;this.height = height;this.renderer.setSize(width, height, false);
    }
    const activeIds = new Set(plan.order.map(n => n.id));
    for (const [id,t] of this.targets) if (!activeIds.has(t.userData.ownerId)) { t.dispose();this.targets.delete(id); }
    for (const id of this.nodeCache.keys()) if (!activeIds.has(id))this.nodeCache.delete(id);
    for (const [id,r] of this.particleTextures) if (!activeIds.has(id)) { r.texture.dispose();this.particleTextures.delete(id); }
    const waterIds = new Set(plan.order.filter(n => n.type === 'waterbrush').map(n => n.id));
    for (const [id, brush] of this.waterBrushes) if (!waterIds.has(id)) { brush.dispose();this.waterBrushes.delete(id); }
    const outputs = new Map(), resolution = new THREE.Vector2(width, height);
    for (const n of plan.order) {
      const p = n.params, image = outputs.get(plan.input(n.id, 'image')) || this.empty;
      const source=this.media.get(n.id);
      const inputs=COMPOSITE_NODES[n.type].inputs.map(port=>{const id=plan.input(n.id,port);return [id,this.nodeCache.get(id)?.revision||0];});
      const clock=(['particles','orbit'].includes(n.type)&&p.count>=.5&&p.opacity>0)||n.type==='cornerpin'||n.type==='waterbrush'||(n.type==='finish'&&p.grain>0)?time:null;
      const mediaKey=n.type==='media'?[source?.texture.uuid||'',source?.revision||0]:null;
      const previous=this.nodeCache.get(n.id);
      // A compiled plan owns an immutable snapshot of its parameters. In particular,
      // avoid serializing every landmark of a two-minute clip on every video frame.
      const paramsKey=previous?.params===p && preparedPlan?previous.paramsKey:JSON.stringify(p);
      const signature=JSON.stringify([n.type,Boolean(n.bypass),inputs,clock,mediaKey]);
      if(previous?.signature===signature && previous.paramsKey===paramsKey){
        previous.params=p;outputs.set(n.id,previous.texture);cacheHits++;continue;
      }
      const publish=texture=>{outputs.set(n.id,texture);this.nodeCache.set(n.id,{signature,params:p,paramsKey,texture,revision:++this.outputRevision});computedNodes++;};
      if ((n.bypass || image === this.empty) && !['media', 'particles', 'orbit', 'waterbrush', 'polygon', 'output', 'merge'].includes(n.type)) { publish(image);continue; }
      let result;
      if (n.type === 'media') {
        if(!source){publish(this.empty);continue;}
        const ratio = (source.width / source.height) / (width / height);
        const scale = p.fit === 'stretch' ? [1, 1] : p.fit === 'cover' ? ratio > 1 ? [ratio, 1] : [1, 1 / ratio] : ratio > 1 ? [1, 1 / ratio] : [ratio, 1];
        result = this.pass('source', { uImage: source?.texture || this.empty, uScale: new THREE.Vector2(...scale) }, this.target(n.id));
      } else if (n.type === 'particles') result = this.particles(n, time);
      else if (n.type === 'orbit'||n.type==='polygon') result=this.canvasSource(n,time);
      else if (n.type === 'waterbrush') {
        if (!this.waterBrushes.has(n.id)) this.waterBrushes.set(n.id, new LiveWaterBrush());
        const maskId=plan.input(n.id,'mask');
        result = this.waterBrushes.get(n.id).draw(this, n, time,
          outputs.get(plan.input(n.id, 'background')) || this.empty, outputs.get(maskId) || this.empty,
          plan.order.some(n=>n.id===maskId&&n.type==='cleanplate'));
      }
      else if (n.type === 'output') result = image;
      else if(n.type==='cornerpin') {const h=sampleTrack(p.track,time+p.offset),inverse=new THREE.Matrix3().set(...h);if(Math.abs(inverse.determinant())<1e-10)throw new Error('当前跟踪矩阵不可逆。');inverse.invert();result=this.pass('cornerpin',{uImage:image,uInverse:inverse},this.target(n.id));}
      else if(n.type==='cleanplate')result=this.cleanPlate(n.id,p,image,outputs.get(plan.input(n.id,'background')));
      else if(n.type==='mask')result=this.pass('mask',{uImage:image,uOther:outputs.get(plan.input(n.id,'mask')),uInvert:p.invert==='remove'?1:0,uLuma:p.channel==='luma'?1:0,uOpacity:p.opacity},this.target(n.id));
      else if(n.type==='finish')result=this.pass('finish',{uImage:image,uGrain:p.grain,uVignette:p.vignette,uContrast:p.contrast,uTime:time,uResolution:resolution},this.target(n.id));
      else if(n.type==='blur') result=this.blur(n.id,image,p.radius);
      else if (n.type === 'transform') result = this.pass('transform', { uImage: image, uResolution: resolution, uPosition: new THREE.Vector2(p.x, -p.y), uScale: p.scale, uAngle: p.rotation * Math.PI / 180 }, this.target(n.id));
      else if (n.type === 'key') result = this.pass('key', { uImage: image, uHue: p.hue / 360, uTolerance: p.tolerance / 360, uSoftness: p.softness / 360, uMinSaturation: Math.min(.999, p.minSaturation), uMinBrightness: Math.min(.999, p.minBrightness), uMode: { off: 0, keep: 1, remove: 2 }[p.mode] }, this.target(n.id));
      else if (n.type === 'alpha') result = this.pass('alpha', { uImage: image, uBlack: p.black, uWhite: p.white, uOpacity: p.opacity }, this.target(n.id));
      else if (n.type === 'grade') result = this.pass('grade', { uImage: image, uExposure: p.exposure, uSaturation: p.saturation, uTint: new THREE.Vector3(...p.tint.slice(1).match(/../g).map(c => parseInt(c, 16) / 255)) }, this.target(n.id));
      else if (n.type === 'glow') {
        if (!p.radius || !p.strength) result = image;
        else {
          const radius = p.radius * height / 1080 / 4;
          const blurScale = p.radius * height / 1080 >= 4 ? .5 : 1;
          const horizontal = this.pass('blur', { uImage: image, uStep: new THREE.Vector2(radius / width, 0), uPremultiplied: 0 }, this.target(n.id,'blur-x',blurScale));
          const vertical = this.pass('blur', { uImage: horizontal, uStep: new THREE.Vector2(0, radius / height), uPremultiplied: 1 }, this.target(n.id,'blur-y',blurScale));
          result = this.pass('glow', { uImage: image, uOther: vertical, uStrength: p.strength }, this.target(n.id));
        }
      } else if (n.type === 'merge') {
        const background = outputs.get(plan.input(n.id, 'background')), foreground = outputs.get(plan.input(n.id, 'foreground'));
        result = n.bypass || foreground === this.empty || p.opacity === 0 ? background : background === this.empty && p.opacity === 1 ? foreground : this.pass('merge', { uImage: background, uOther: foreground, uOpacity: p.opacity, uMode: { over: 0, add: 1, screen: 2 }[p.mode],uLinear:p.space==='linear'?1:0 }, this.target(n.id));
      }
      if (!result) throw new Error(`节点 ${n.name} 没有产生图像。`);
      publish(result);
    }
    const outputKey=JSON.stringify([targetId,this.nodeCache.get(targetId).revision,proof]);
    if(this.presentedOutput!==outputKey){
      if(proof) {
        const brush=plan.order.find(n=>n.type==='waterbrush'&&(!proof.id||proof.id===n.id));
        const other=proof.mode==='mask'?this.waterBrushes.get(brush?.id)?.currentHoldout:outputs.get('plate');
        this.pass('proof',{uImage:outputs.get(targetId),uOther:other||this.empty,uDivider:proof.x,
          uKind:proof.mode==='mask'?1:proof.mode==='alpha'?2:0,uLuma:brush?.params.channel==='luma'?1:0},null);
      } else this.pass('copy', { uImage: outputs.get(targetId) }, null);
      this.presentedOutput=outputKey;
    }
    const renderTargetBytes=[...this.targets.values()].reduce((sum,t)=>sum+t.width*t.height*t.textures.length*(t.texture.type===THREE.HalfFloatType?8:4),0);
    this.lastStats = { milliseconds: performance.now() - start, nodes: plan.order.length, computedNodes, cacheHits, gpuPasses:this.passCount, renderTargetBytes, width, height, time, target: targetId };
    return this.lastStats;
  }

  // Both outputs come from the same evaluated frame. Read bottom-up RGBA;
  // FFmpeg flips it once, avoiding PNG encoding, base64 and a second GPU pass.
  readDelivery(alphaId=null) {
    const size=this.width*this.height*4;
    const gl=this.renderer.getContext();
    if(gl.isContextLost())throw Error('显卡上下文已丢失，请降低导出分辨率。');
    const color=new Uint8Array(size);
    this.renderer.setRenderTarget(null);
    gl.readPixels(0,0,this.width,this.height,gl.RGBA,gl.UNSIGNED_BYTE,color);
    let alpha=null;
    if(alphaId){
      const texture=this.nodeCache.get(alphaId)?.texture;
      alpha=new Uint8Array(size);
      if(texture!==this.empty){
        const target=[...this.targets.values()].find(t=>t.texture===texture);
        if(!target||target.width!==this.width||target.height!==this.height)throw Error('独立透明层未连接到最终合成，或其尺寸与输出不匹配。');
        this.renderer.readRenderTargetPixels(target,0,0,this.width,this.height,alpha);
      }
    }
    if(gl.getError()!==gl.NO_ERROR)throw Error('读取显卡合成帧失败。');
    return {color,alpha};
  }

  png() { return this.canvas.toDataURL('image/png'); }
  dispose() {
    this.stopPlayback();
    this.media.forEach(disposeMedia);this.media.clear();this.targets.forEach(t => t.dispose());this.targets.clear();
    this.cleaned?.dispose();this.cleanup=null;
    this.waterBrushes.forEach(brush => brush.dispose());this.waterBrushes.clear();
    this.nodeCache.clear();
    this.materials.forEach(m => m.dispose());this.particleTextures.forEach(r => r.texture.dispose());this.empty.dispose();this.quad.geometry.dispose();this.renderer.dispose();
  }
}
