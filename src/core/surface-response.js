import {createGrainHistory, EMISSION_HZ, MAX_FLIGHT} from './grain-history.js';

// Reusable model-space controls. Distances are metres in the part's rest space;
// a recording is attached to a part, not a screen resolution or a camera.
export const AIR_FIELDS={
  filmShiftX:['镜头水平移轴',-2,2,.001,0],filmShiftY:['镜头垂直移轴',-2,2,.001,0],
  filmRoll:['镜头滚转 / °',-180,180,.05,0],
  sunTilt:['主光仰角 / °',-89,90,.01,50.52754],
  rayLight:['原镜头光照',0,1,.01,1],
  agx:['AgX 显示混合',0,1,.01,0],
  wash:['水墨混合',0,1,.01,0],
  washBlack:['玄底白墨',0,1,1,1],
  washRelief:['白墨受光',0,1,.01,.92],
  washKey:['主体着墨',0,2,.01,1],
  washEdge:['勾线力度',0,2,.01,1],
  washSpace:['雾留白',0,1,.01,.57],
  washBleed:['湿笔洇化',0,2,.01,.83],
  washPaper:['宣纸肌理',0,2,.01,.74],
  washPlane:['实景距离 / 米',0,1000,.01,0],
  washHills:['远岫浓淡',0,2,.01,0],
  washAzimuth:['远岫方位 / °',-180,180,.1,0],
  washRise:['远岫仰角 / °',-45,45,.1,0],
  washWater:['倒影着墨',0,2,.01,1],
  washDrift:['烟水流速',0,2,.01,0],
  washVeil:['烟岚浓淡',0,2,.01,.68],
  washShade:['明暗塑形',0,1,.01,.76],
  washClouds:['云海浓度',0,2,.01,0],
  washHeight:['云底高度 / 米',-120,120,.01,0],
  washSpan:['云海尺度 / 米',.2,150,.01,5],
  washWind:['云流方位 / °',-180,180,.5,0],
  washSilk:['云丝浓淡',0,2,.01,1],
  bounceLight:['屏幕漫反射反弹',0,2,.01,0],
  bounceReach:['反弹半径 / 米',.05,10,.01,1.35],
  airDensity:['高度雾密度',0,.8,.0001,0],
  airCurve:['距离渐变',.55,2.5,.01,1],airBanks:['远雾斑驳',0,1,.01,0],
  airSky:['天空混雾',0,1,.01,1],
  airStart:['近处留清 / 米',0,1200,.1,0],airReach:['雾程 / 米',.1,1450,.1,250],
  shadowSpan:['投影宽度 / 米',0,800,.1,0],shadowLead:['向镜头平移 / 米',-500,500,.1,0],
  cloudShade:['云影强度',0,1,.01,0],shadeSize:['云影尺度 / 米',.2,500,.1,55],
  shadeBias:['云影覆盖',0,1,.01,.5],shadeShift:['云影偏移',-500,500,.1,0],
  airLevel:['雾底高度 / 米',-80,120,.05,0],
  airHeight:['密度衰减高度',.1,500,.01,1.4],
  airRipple:['云层起伏',0,2,.01,.4],
  airScale:['云团跨度 / 米',.25,240,.25,9],
  airSpeed:['云层漂移 / 米每秒',-5,5,.01,.07],
  skyDepth:['天幕渐变',0,2,.01,0],
  nightStars:['星尘密度',0,1,.01,0],
  moonRadius:['月亮半径 / °',0,16,.01,0],
  moonYaw:['月亮方位 / °',-180,180,.05,-8],
  moonElevation:['月亮仰角 / °',-80,88,.05,5],
  moonPower:['月光强度',0,6,.01,1]
};
export const VOLUME_FIELDS={
  density:['消光密度',0,20,.01,1.6],billow:['噪声尺度',.02,12,.01,1.45],
  cover:['覆盖',0,1,.01,.54],turbulence:['翻卷',0,2,.01,.57],
  wisps:['云丝细节',0,1,.01,0],speed:['风速 / 米每秒',-4,4,.01,.12],phase:['散射方向',-.85,.85,.01,.18],
  scatter:['散射强度',0,4,.01,.64],seed:['噪声种子',1,999,1,37]
};
export const VOLUME_LIMIT=12;
export const TOUCH_MOTIONS={vortex:'涡旋 · 环绕散开',silk:'飞流 · 牵丝成潮',dust:'风蚀 · 表面化尘'};
export const TOUCH_FIELDS={
  radius:['感应半径 / 米',.005,80,.005,.48],
  count:['表面采样数',1000,900000,1,126000],
  attack:['散开时间 / 秒',.045,2,.005,.24],
  release:['回弹时间 / 秒',.12,5,.01,1.15],
  depth:['穿透厚度',.08,3,.01,1],
  erosion:['消散深度',0,1,.01,.98],
  inertia:['惯性牵引',0,1.5,.01,.52],
  damping:['回弹阻尼比',.12,1,.01,.56],
  twist:['旋卷 / 圈',-2,2,.01,.58],
  scatter:['飞散距离',0,3,.01,.86],
  lift:['上浮',-2,2,.01,.33],
  flow:['时流速度',0,3,.01,.72],
  noise:['破碎纹理',0,1,.01,.63],
  softness:['交界柔化',0,1,.01,.22],
  size:['颗粒大小',.15,5,.01,1.13],
  glow:['粒子光强',0,6,.01,1.72],
  threads:['光丝强度',0,2,.01,.72],
  bearing:['流向 / °',-180,180,.5,0],
  framing:['画内回风',0,1,.01,.5],
  breadth:['起伏与展宽',0,2,.01,1],
  eddy:['回流涡度',0,2,.01,.81],
  balance:['分流偏向',-1,1,.01,-.32],
  unfold:['铺展时间 / 秒',.08,4,.01,.84],
  imprint:['轮廓留形',0,2,.01,.5],
  ink:['墨影浓度',0,2,.01,0],
  tear:['顺流剥离',0,2,.01,.66],
  strata:['时层分身',0,4,1,0],
  inheritance:['原光保留',0,1,.01,.86],
  shards:['碎片占比',0,1,.01,.24],
  cohesion:['随流凝聚',0,1,.01,.73],
  lifetime:['飘散寿命 / 秒',.35,MAX_FLIGHT,.01,3.35],
  seed:['随机种子',1,65535,1,137]
};
export const TOUCH_COLORS={fire:'#ffb758',echo:'#79e3e7'};

// Respect both the size of the model and the field of view: a close shot
// should not erase a complete façade the first time a brush is enabled.
export function contactRadius(span,viewHeight){
  const size=Math.max(.005,span);
  const view=Number.isFinite(viewHeight)&&viewHeight>0?viewHeight:size;
  const radius=Math.min(.123*size,.207*view,.098*view+.018*size);
  return Math.max(.005,Math.min(80,Math.round(radius*200)/200));
}
// Initial contact size belongs to the target's geometry, not to the item
// from which a look was collected. Shared by the inspector and the look shelf.
export function suggestContact(object,objects,dimensions,viewHeight){
  if(object.touch)return {...object.touch,enabled:true};
  const span=dimensions?Math.max(...dimensions.map((v,i)=>v/object.scale[i])):1;
  const available=TOUCH_BUDGET-objects.reduce((n,item)=>n+(item.touch?.enabled?item.touch.count:0),0);
  return touchSettings({enabled:true,motion:'dust',radius:contactRadius(span,viewHeight),
    count:Math.min(320000,Math.max(1000,available)),depth:1.84,scatter:1.98,twist:.26,size:1.07,glow:1.48,
    bearing:147,lift:.08,breadth:1.09,eddy:1.17,cohesion:.91,ink:1.17,imprint:.46,softness:.08,unfold:1.78,lifetime:3.95});
}
// Absolute world-space Y, not the object's pivot: imported architecture
// frequently has its origin several metres outside the actual geometry.
export function fitCloudBank({min,max}){
  const [x,y,z]=max.map((v,i)=>v-min[i]);
  const span=Math.max(y*.75,.24*Math.max(x,z));
  const snap=(k,v)=>Math.min(AIR_FIELDS[k][2],Math.max(AIR_FIELDS[k][1],Math.round(v*100)/100));
  return {washSpan:snap('washSpan',span),washHeight:snap('washHeight',min[1]+.19*y)};
}
export const SCULPT_FIELDS={
  angle:['硬边夹角 / °',0,180,1,47],weight:['大面加权',0,1,.01,.72],
  size:['分件基准 / 米',.002,200,.002,1],grain:['风化纹理',0,1,.01,.54],
  roughness:['粗糙度',.04,1,.01,.69],metalness:['金属度',0,1,.01,.08],
  inlay:['透光强度',0,5,.01,.8],edge:['边缘磨亮',0,2,.01,.65]
};
export const SCULPT_COLORS={body:'#ae9078',trim:'#943f29',cap:'#30484e',edgeTint:'#efc88d',window:'#ffa84a'};
export const SCULPT_STYLES={source:'保留原材质',solid:'整体着色',strata:'岩层与坡面',structure:'按分件比例着色',crystal:'透射与掠光',sheet:'透明云片'};
const defaults=fields=>Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v[4]]));
export const airDefaults=defaults(AIR_FIELDS);
export const TRACK_LIMIT=720;
export const TOUCH_BUDGET=1200000;
export const CONTACTS=10;
export const canRespond=o=>!!o&&!['cloth','cushion','walker','water','grove','terrain'].includes(o.type);
function settings(input,fields,colors,keys){
  if(typeof input!=='object'||Array.isArray(input)||!input)throw Error('表面参数格式无效。');
  const result={...defaults(fields),...colors};
  for(const [key,value] of Object.entries(input)){
    if(keys.includes(key))continue;
    if(Object.hasOwn(colors,key)){
      if(typeof value!=='string'||!/^#[0-9a-f]{6}$/i.test(value))throw Error('颜色值无效：'+key);
    }else if(Object.hasOwn(fields,key)){
      const [,low,high,step]=fields[key];
      if(!Number.isFinite(value)||value<low||value>high||step===1&&!Number.isInteger(value))
        throw Error(key+' 应在 '+low+' 到 '+high+' 之间。');
    }else throw Error('不支持的表面参数：'+key);
    result[key]=value;
  }
  if('enabled' in input&&typeof input.enabled!=='boolean')throw Error('开关必须为布尔值。');
  return {enabled:input.enabled!==false,...result};
}

export function normalizeVolumes(input){
  if(!Array.isArray(input)||input.length>VOLUME_LIMIT)throw Error('局部体积雾上限为 '+VOLUME_LIMIT+' 组。');
  const ids=new Set();
  return input.map(item=>{
    const opts=settings(item,VOLUME_FIELDS,{color:'#f6f7fa'},['enabled','id','name','position','extent','rotation']);
    if(typeof item.id!=='string'||!/^[-\w]{1,80}$/.test(item.id)||ids.has(item.id))throw Error('雾体编号无效或重复。');
    ids.add(item.id);
    const vector=(v,lo,hi)=>{
      if(!Array.isArray(v)||v.length!==3||!v.every(x=>Number.isFinite(x)&&x>=lo&&x<=hi))throw Error('雾体坐标或尺寸超出范围。');
      return v.slice();
    };
    return {...opts,id:item.id,name:String(item.name||'体积雾').slice(0,40),
      position:vector(item.position??[0,1,0],-500,500),
      rotation:vector(item.rotation??[0,0,0],-3600,3600),
      extent:vector(item.extent??[4,2,3],.005,500)};
  });
}

export function sculptSettings(input={}){
  const style=input.style??'source';
  if(!Object.hasOwn(SCULPT_STYLES,style))throw Error('未知的表面分层模式。');
  return {...settings(input,SCULPT_FIELDS,SCULPT_COLORS,['enabled','style']),style};
}
export function touchSettings(input={}){
  // Keep files made before directional transport pixel-compatible.
  const motion=input.motion??'vortex';
  if(typeof motion!=='string'||!Object.hasOwn(TOUCH_MOTIONS,motion))throw Error('未知的粒子运动方式。');
  const value={...settings(input,TOUCH_FIELDS,TOUCH_COLORS,['enabled','track','motion']),motion};
  if(motion==='dust'&&input.ink===undefined)value.ink=1;
  if(input.track!=null){
    if(!Array.isArray(input.track)||input.track.length>TRACK_LIMIT)throw Error('感应轨迹超出记录上限。');
    let last=-1;
    const track=input.track.map(key=>{
      if(!key||typeof key!=='object'||Object.keys(key).some(k=>k!=='time'&&k!=='point')||
        !Number.isFinite(key.time)||key.time<=last||key.time<0||key.time>120)
        throw Error('感应轨迹需要按时间递增，范围为 0–120 秒。');
      last=key.time;
      if(key.point===undefined)return {time:last};
      if(!Array.isArray(key.point)||key.point.length!==3||!key.point.every(n=>Number.isFinite(n)&&Math.abs(n)<=500))
        throw Error('触点应为部件坐标中的三维位置。');
      return {time:last,point:key.point.slice()};
    });
    if(track.length)value.track=track;
  }
  return value;
}

export function surfaceOptions(type,options){
  if(options.sculpt&&type!=='asset')throw Error('网格修改器只接受导入的静态网格。');
  if(options.touch&&options.touch.enabled!==false&&options.sculpt?.enabled!==false&&options.sculpt?.style==='sheet')
    throw Error('透明云片不作为粒子感应源。请先关闭感应，或改用实体材质。');
  if(options.touch&&!canRespond({type}))throw Error('感应消散可用于刚性部件；请先把变形姿态导出为静态 GLB。');
  return {
    ...(options.sculpt&&{sculpt:sculptSettings(options.sculpt)}),
    ...(options.touch&&{touch:touchSettings(options.touch)})
  };
}
export function verifyResponseBudget(objects){
  let count=0,tracked=0;
  for(const o of objects){
    if(o.touch?.enabled)count+=o.touch.count;
    tracked+=o.touch?.track?.length||0;
  }
  if(count>TOUCH_BUDGET)throw Error('感应采样总量超过 120 万。请降低采样数或关闭其他部件的感应。');
  if(tracked>TRACK_LIMIT*3)throw Error('感应轨迹总量过大，请缩短录制。');
}
// During recording a long stationary hold needs one down key and one
// release, not hundreds of identical samples. Retain the last dwell key
// before a move so interpolation does not start sliding across the hold.
export function appendContactKey(points,key){
  const a=points.at(-2)?.point,b=points.at(-1)?.point;
  const same=(p,q)=>p.every((x,i)=>x===q[i]);
  if(a&&b&&same(a,b)&&(!key.point||same(b,key.point)))points.pop();
  points.push(key);
}
export function trackAt(track,time){
  if(!track?.length||time<track[0].time)return null;
  let i=0,j=track.length;
  while(i+1<j){const mid=(i+j)>>1;if(track[mid].time<=time)i=mid;else j=mid;}
  const start=track[i],end=track[i+1];
  if(!start.point)return null;
  if(!end?.point)return start.point;
  const u=(time-start.time)/(end.time-start.time);
  return start.point.map((v,k)=>v*(1-u)+end.point[k]*u);
}

// Exact integration of a unit mass critically damped spring for piecewise
// constant targets. No frame-count easing, and no energy added on repeated
// events at the same time. Position and velocity survive a reversal.
export function advanceSpring(s,goal,seconds,duration){
  const w=4.74/duration;
  const delta=s.x-goal, speed=s.v+w*delta, e=Math.exp(-seconds*w);
  s.x=goal+(delta+speed*seconds)*e;
  s.v=(s.v-w*speed*seconds)*e;
  return s;
}

// Closed solution of m*y'' + c*y' + k*(y-target) = 0, m=1,
// k=omega^2, c=2*zeta*omega. Carries signed momentum through a brush
// reversal. The visual exposure still uses critical damping so an overshoot
// in the wake cannot punch a second hole in the solid.
export function advanceWake(s,goal,dt,omega,zeta){
  if(zeta>=.99999)return advanceSpring(s,goal,dt,4.74/omega);
  const decay=omega*zeta,w=Math.sqrt(1-zeta*zeta)*omega;
  const a=s.x-goal,b=(s.v+decay*a)/w,c=Math.cos(dt*w),sn=Math.sin(dt*w);
  const y=a*c+b*sn,e=Math.exp(-decay*dt);
  s.x=goal+e*y;s.v=e*((b*c-a*sn)*w-decay*y);
  return s;
}

const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
export function createContactField(){
  const nodes=[];
  let held=null,clock=0,lastPoint=null;
  const wake=Array.from({length:3},()=>({x:0,v:0}));
  let history;
  function step(input,dt,opts,subframe=false){
    dt=Math.max(0,dt);
    clock+=dt;
    const continuous=input&&lastPoint&&distance(input,lastPoint)<opts.radius*.9;
    for(let k=0;k<3;k++){
      // A fresh stroke cannot inherit the previous emitter's velocity.
      // Its airborne grains still read their own historical impulse.
      if(input&&!continuous&&opts.motion==='dust')wake[k].x=wake[k].v=0;
      const speed=continuous?(input[k]-lastPoint[k])/opts.radius/Math.max(dt,1/240):0;
      advanceWake(wake[k],Math.tanh(speed*.24),dt,14/(.4+opts.release*.43),opts.damping??.56);
    }
    lastPoint=input?.slice()??null;
    if(input){
      const span=opts.radius*.255;
      if(!held||distance(input,held.origin)>span){
        // An abrupt jump never sweeps a sphere through unvisited space.
        const old=held;
        let near=span*.66;
        held=null;
        for(const n of nodes){
          const dist=distance(input,n.p);
          if(dist<near){near=dist;held=n;}
        }
        if(!held){
          if(nodes.length===CONTACTS){
            let at=0;
            for(let i=1;i<nodes.length;i++)if(nodes[i].x<nodes[at].x)at=i;
            nodes.splice(at,1);
          }
          const carry=old&&distance(input,old.p)<opts.radius*.92;
          held={p:input.slice(),origin:input.slice(),x:carry?Math.min(old.x,.77):0,v:carry?Math.max(old.v,0):0,
            elapsed:0,front:carry?{...old.front}:{x:0,v:0}};
          nodes.push(held);
        }
        held.origin=input.slice();
      }
      const u=1-Math.exp(-dt*39);
      for(let k=0;k<3;k++)held.p[k]+=(input[k]-held.p[k])*u;
    }else held=null;
    for(let i=nodes.length-1;i>=0;i--){
      const n=nodes[i];
      // Geometry opens promptly. Transport has its own propagation time and
      // carries momentum across a stroke but never across a spatial jump.
      if(n!==held){
        if(n.v>0)n.v=0;
        if(n.front.v>0)n.front.v=0;
      }
      n.elapsed=n===held?0:n.elapsed+dt;
      advanceSpring(n.front,n===held?1:0,dt,n===held?(opts.unfold??.84):opts.release*.91);
      advanceSpring(n,n===held?1:0,dt,n===held?opts.attack:opts.release);
      if(n!==held&&n.x<.0015)nodes.splice(i,1);
    }
    if(!subframe&&opts.motion==='dust'){
      history??=createGrainHistory();
      history.push(clock,dt,held,wake,opts);
    }else if(opts.motion!=='dust'&&history)history=null;
  }
  function reset(){
    held=null;nodes.length=0;clock=0;lastPoint=null;
    history?.clear();
    for(const s of wake)s.x=s.v=0;
  }
  // Replay on a fixed integration grid; fractional shutter samples advance a
  // private copy. Seeking backwards always produces the same surface state.
  let serial='',tick=0,restored=null;
  function replay(time,opts){
    const sig=JSON.stringify([opts.track,opts.radius,opts.attack,opts.release,opts.damping,opts.unfold,opts.lifetime,opts.motion]);
    const end=Math.floor(time*EMISSION_HZ+1e-7);
    if(sig!==serial||tick>end){reset();tick=0;serial=sig;restored=null;}
    if(restored){
      nodes.splice(0,nodes.length,...restored.list);held=nodes[restored.at]||null;
      lastPoint=restored.lastPoint;
      restored.wake.forEach((v,i)=>Object.assign(wake[i],v));
      restored=null;
    }
    // A shutter sample moves the display clock but owns no history slot.
    // Always resume on a whole tick, even after repeated fractional draws.
    clock=tick/EMISSION_HZ;
    while(tick<end){
      step(trackAt(opts.track,(tick+.5)/EMISSION_HZ),1/EMISSION_HZ,opts);
      tick++;
    }
    const extra=time-end/EMISSION_HZ;
    if(extra>1e-7){
      restored={at:nodes.indexOf(held),lastPoint,wake:wake.map(v=>({...v})),list:nodes.map(n=>({...n,p:n.p.slice(),front:{...n.front}}))};
      step(trackAt(opts.track,end/EMISSION_HZ+.5*extra),extra,opts,true);
    }
    clock=time;
  }
  return {nodes,wake,step,replay,clear(){reset();serial='';tick=0;restored=null;},
    get clock(){return clock;},get history(){return history;},
    get active(){return !!nodes.length||!!history?.active;}};
}
