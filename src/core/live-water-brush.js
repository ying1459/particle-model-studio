import * as THREE from 'three';
import { evaluatedGesture, activeRepairs } from './gesture-authoring.js';
import { handAt, JointMatte, RepairMatte } from './gesture-joint-matte.js';
import { palmSample, waterSample, waterScoreTime, waterSourceTime, waterStroke } from './water-gesture.js';
import { waterVertex, waterFragment } from './water-brush-shaders.js';

const rgb = hex => new THREE.Vector3(...hex.slice(1).match(/../g).map(x => parseInt(x, 16) / 255));
const smooth = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);

// Off-screen, additive optical density. The resolve pass returns *straight* alpha,
// as required by all other compositor nodes. No scenes, meshes or video sprites
// are used as particle sources.
export class LiveWaterBrush {
  constructor() {
    this.scene = new THREE.Scene();
    this.geometry = new THREE.BufferGeometry();
    // WebGL2 supplies the particle index. Only a vertex count is required.
    this.geometry.setAttribute('position', new THREE.BufferAttribute(new Uint8Array(1224000), 1));
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);
    this.material = new THREE.ShaderMaterial({
      uniforms: {}, glslVersion:THREE.GLSL3, vertexShader:waterVertex, fragmentShader:waterFragment,
      depthTest:false, depthWrite:false, transparent:true,
      blending:THREE.CustomBlending, blendEquation:THREE.AddEquation,
      blendSrc:THREE.OneFactor, blendDst:THREE.OneFactor
    });
    const points = new THREE.Points(this.geometry, this.material);
    points.frustumCulled = false;
    this.scene.add(points);
  }

  loadTrack(raw, follow) {
    if (this.input === raw && this.free === follow) return;
    const key = JSON.stringify(raw);
    if (this.trackKey === key && this.free === follow) { this.input = raw;return; }
    const track = this.evaluated = evaluatedGesture(raw);
    const stroke = waterStroke(track, 2048, follow);
    this.path?.dispose();
    this.path = new THREE.DataTexture(stroke.data, stroke.data.length/4, 1, THREE.RGBAFormat, THREE.FloatType);
    this.path.minFilter = this.path.magFilter = THREE.LinearFilter;
    this.path.needsUpdate = true;
    this.stroke = stroke;
    this.input = raw;
    this.free = follow;
    this.trackKey = key;
    this.taps = [24.2, 25.6, 26.6].map(t => new THREE.Vector2(...waterSample(track, 'tip', waterSourceTime(track, t))));
  }

  draw(engine, node, time, plate, holdout, cleanPlate=false) {
    const { id, params:p } = node;
    const now=time+p.offset, follow=p.mode==='follow';
    this.loadTrack(p.gesture,follow);
    const g=this.evaluated, plane=new THREE.Vector4(...waterSample(g,'plane',now));
    const sx=engine.width/1280,sy=engine.height/720,uniformScale=Math.min(sx,sy);
    const mx=uniformScale/sx,my=uniformScale/sy;
    if(holdout===engine.empty && p.autoHand!=='off'){
      const hand=handAt(g.outlines,now)||handAt(g.hands,now);
      if(hand)holdout=(this.joints ||= new JointMatte()).render(hand,plane.toArray());
    }
    const repairs=activeRepairs(g,now);
    const crop=!!g.stage&&cleanPlate;
    if(repairs.length||crop){
      const edit=repairs.length?(this.repair ||= new RepairMatte()).paint(repairs,g,now,plane.toArray(),mx,my):engine.empty;
      holdout=engine.pass('repairMask',{uImage:holdout,uOther:edit,uLuma:cleanPlate||p.channel==='luma'?1:0,
        uCrop:crop?1:0,uPlane:plane,uBounds:new THREE.Vector4(...g.bounds)},engine.target(id,'water-repair'));
    }
    this.currentHoldout=holdout;
    const t=follow?now:p.mode==='tide'?50+now:p.mode==='palm'?44.13+((now%4.6)+4.6)%4.6:waterScoreTime(g,now);
    const first=g.tipStart/g.fps,last=(g.tipStart+g.tip.length-1)/g.fps;
    if(node.bypass||!p.opacity||(p.mode==='sequence'&&t<=22.30))return engine.empty;
    if(follow&&(now<first||now>last+p.trail||(g.tipManual&&!g.tipKeys?.length)))return engine.empty;
    const contact=g.gaps?.some(([a,b])=>now>=a&&now<=b)?0:1-smooth(last,last+.29,now);
    if (!engine.renderer.extensions.has('EXT_color_buffer_float') || !engine.renderer.extensions.has('OES_texture_float_linear'))
      throw new Error('水流粒子需要支持浮点纹理过滤和浮点渲染目标的 WebGL 2 显卡。');
    const adjust=follow||p.mode==='palm',scale=adjust?uniformScale:sy;
    const anisotropic=adjust&&Math.abs(sx-sy)>.002;
    if(anisotropic!==Boolean(this.material.defines.NON_SQUARE_PLATE)){
      if(anisotropic)this.material.defines.NON_SQUARE_PLATE=1;
      else delete this.material.defines.NON_SQUARE_PLATE;
      this.material.needsUpdate=true;
    }
    const bounds = new THREE.Vector4(...g.bounds);
    const uniforms = this.material.uniforms;
    const values = {
      uT:t, uFree:follow?1:0, uContact:contact, uSea:new THREE.Vector4(...(g.stage||[1,1,0,0])), uSeed:p.seed, uScale:scale, uArc:this.stroke.length, uHead:this.stroke.at(now),
      uMetric:adjust?new THREE.Vector2(mx,my):new THREE.Vector2(1,1),
      uStart:this.stroke.at(waterSourceTime(g,26.54)),
      uTrail:p.trail, uWidth:p.width, uDepth:p.depth, uCurl:p.curl, uMist:p.mist, uRipple:p.ripple,
      uSpeed:p.speed, uSwell:p.swell, uOrbit:new THREE.Vector4(...g.orbit),
      uTip:new THREE.Vector2(...waterSample(g, 'tip', now)), uPalm:new THREE.Vector2(...palmSample(g, now)),
      uTap1:this.taps[0], uTap2:this.taps[1], uTap3:this.taps[2], uPath:this.path,
      uPlane:plane, uBounds:bounds
    };
    for (const [name, value] of Object.entries(values)) {
      if (uniforms[name]) uniforms[name].value = value;
      else uniforms[name] = { value };
    }

    const start = t >= 48.69 ? 632000 : t >= 45.27 ? 484000 : 0;
    const end = t < 23.43 ? 15000 : t < 26.12 ? 56000 : t < 30.16 ? 294000 :
      t < 35.43 ? 484000 : t < 37.65 ? 775000 : 1224000;
    if(follow)this.geometry.setDrawRange(0,294000);
    else if(p.mode==='palm')this.geometry.setDrawRange(484000,148000);
    else if(p.mode==='tide')this.geometry.setDrawRange(632000,592000);
    else this.geometry.setDrawRange(start, end - start);
    const raw = engine.target(id, 'water-raw', 1, THREE.HalfFloatType, 3);
    engine.renderer.setRenderTarget(raw);
    engine.renderer.render(this.scene, engine.camera);
    engine.passCount++;

    // Two bands of scattered light. Use a constant screen-space extent rather
    // than scaling the brightness of an individual particle with resolution.
    const smoothLayer = (input, slot, factor, radius) => {
      const x = engine.target(id, slot+'-x', factor, THREE.HalfFloatType);
      const y = engine.target(id, slot+'-y', factor, THREE.HalfFloatType);
      const dx = new THREE.Vector2(radius*(adjust?mx:1)/1280, 0), dy = new THREE.Vector2(0, radius*(adjust?my:1)/720);
      const texture = engine.pass('waterSmooth', {uImage:input, uStep:dx}, x);
      return engine.pass('waterSmooth', {uImage:texture, uStep:dy}, y);
    };
    const layers = {uImage:raw.textures[0], uOther:raw.textures[1], uFront:raw.textures[2]};
    const density = engine.pass('waterPack',layers,engine.target(id,'water-pack',.5,THREE.HalfFloatType));
    const near = smoothLayer(density, 'water-near', .5, 1.11);
    const halo = smoothLayer(near, 'water-halo', .2, 5.4);
    const closeup = p.mode==='sequence'?smooth(48.59, 52.3, t) * (1 - smooth(66.87, 68.95, t)):0;
    const focus = closeup * (.29 + .71 * smooth(52.48, 60.87, t));
    const strength = p.opacity * (1 + (p.detail - 1) * closeup);
    const source = engine.pass('waterResolve', {
      ...layers, uNear:near, uHalo:halo, uPlane:plane, uBounds:bounds,
      uHoldout:holdout, uPlate:plate, uLuma:p.channel === 'luma' ? 1 : 0,
      uOver:p.front, uWrap:p.wrap * (1 - closeup*.9), uCaustics:p.caustics,
      uCursor:values.uTip, uPalmCenter:follow?new THREE.Vector2(-10000,-10000):values.uPalm.clone().add(new THREE.Vector2(-58*mx,8*my)),
      uCursorPower:p.mode==='sequence'&&p.reticle!=='off'?smooth(22.3,22.74,t)*(1 - smooth(43.6,44.1,t)):0, uClip:g.stage?1:0,
      uBloom:p.bloom, uTime:t, uHand:follow?1:1 - smooth(47.84,48.54,t),
      uDeep:rgb(p.deep), uCrest:rgb(p.crest), uStrength:strength, uGlint:p.glint
    }, engine.target(id, 'water-resolve'));
    if (focus * p.defocus < .03) return source;
    return engine.blur(id, source, focus * p.defocus * 2);
  }

  dispose() {
    this.path?.dispose();
    this.joints?.dispose();
    this.repair?.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
