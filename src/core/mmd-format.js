// PMX 2.x / VMD 0002. This reader has no DOM, filesystem or network access.
// Decode into GPU-ready streams; do not allocate a JS object per triangle,
// expand unused morphs, or hand model-supplied strings to a URL loader.
const MiB=1048576;
export const MMD_LIMITS={pmx:48*MiB,vmd:16*MiB,image:288*MiB,audio:48*MiB,inline:92*MiB};
// A structural maximum for validating declared lengths, not an allocation.
// Desktop PMSM reads the index, then one selected resource at a time.
MMD_LIMITS.package=65544+MMD_LIMITS.pmx+256*MMD_LIMITS.image+32*MMD_LIMITS.vmd+MMD_LIMITS.audio;
Object.freeze(MMD_LIMITS);
export const trackName=name=>name.normalize('NFKC').replace(/\0.*$/,'').trim();
const check=(ok,msg)=>{if(!ok)throw Error(msg);};
const utf8=new TextDecoder();
class Reader{
  constructor(bytes,kind){
    if(bytes instanceof ArrayBuffer)bytes=new Uint8Array(bytes);
    check(bytes instanceof Uint8Array&&bytes.length>15&&bytes.length<=MMD_LIMITS[kind],kind.toUpperCase()+' 文件过大或不完整。');
    this.bytes=bytes;this.view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);this.at=0;
  }
  remaining(){return this.view.byteLength-this.at;}
  skip(n){check(n>=0&&n<=this.remaining(),'文件意外结束，请检查文件是否完整。');this.at+=n;}
  i8(){return this.view.getInt8(this.at++);}
  u8(){return this.view.getUint8(this.at++);}
  u16(){const n=this.view.getUint16(this.at,true);this.at+=2;return n;}
  i32(){const n=this.view.getInt32(this.at,true);this.at+=4;return n;}
  f(){
    const n=this.view.getFloat32(this.at,true);this.at+=4;
    if(!Number.isFinite(n))throw Error('模型或动作含无效数值。');
    return n;
  }
  xyz(){return [this.f(),this.f(),-this.f()];}
  euler(){return [-this.f(),-this.f(),this.f()];}
  quat(){
    const x=-this.f(),y=-this.f(),z=this.f(),w=this.f(),l=Math.hypot(x,y,z,w);
    return l>1e-8?[x/l,y/l,z/l,w/l]:[0,0,0,1];
  }
  size(max,step=1){
    const n=this.i32();
    check(n>=0&&n<=max&&n*step<=this.remaining(),'模型或动作计数超出预算。');
    return n;
  }
  step(){
    const n=this.u8();
    check(n===1||n===2||n===4,'PMX 索引宽度无效。');return n;
  }
  index(n,unsigned=false){
    if(n===1)return unsigned?this.u8():this.i8();
    if(n===4)return this.i32();
    const k=this.u16();return unsigned?k:(k<<16)>>16;
  }
  raw(n){
    const start=this.at;this.skip(n);return this.bytes.subarray(start,this.at);
  }
  text(){return this.decoder.decode(this.raw(this.size(4*1048576))).replace(/\0.*$/,'');}
  fixed(n){
    let s=this.raw(n);
    const end=s.indexOf(0);
    if(end>=0)s=s.subarray(0,end);
    return this.decoder.decode(s).replace(/\uFFFD$/,'');
  }
}

function header(r){
  check(utf8.decode(r.raw(4))==='PMX ','请选择 PMX 2.0 / 2.1 模型。');
  const version=Math.round(10*r.f()),bytes=r.u8(),encoding=r.u8(),uv=r.u8();
  check((version===20||version===21)&&bytes>=8&&encoding<=1&&uv<=4,'暂支持 PMX 2.0 / 2.1。');
  r.decoder=encoding?utf8:new TextDecoder('utf-16le');
  const v=r.step(),t=r.step(),m=r.step(),b=r.step(),f=r.step(),a=r.step();
  r.skip(bytes-8);
  const name=r.text().slice(0,120);
  for(let i=0;i<3;i++)r.skip(r.size(4*1048576));
  return {v,t,m,b,f,a,name,uv,version};
}

export function hasGrant(bone,id,bones){
  const source=bone.grant?.source;
  return source>=0&&source<bones.length&&source!==id;
}

export function readPmx(bytes,{materialsOnly=false}={}){
  const r=new Reader(bytes,'pmx');
  const {name,uv,v,t,m,b,f,a,version}=header(r);
  const n=r.size(850000,38);
  check(n>0,'PMX 没有顶点。');
  const positions=materialsOnly?null:new Float32Array(n*3),normals=materialsOnly?null:new Float32Array(n*3);
  const texcoords=materialsOnly?null:new Float32Array(n*2),joints=materialsOnly?null:new Uint16Array(n*4);
  const weights=materialsOnly?null:new Float32Array(n*4);
  const skinTypes=[0,0,0,0,0];
  let sdef;
  const strides=[b,b*2+4,b*4+16,b*2+40,b*4+16];
  for(let i=0;i<n;i++){
    if(materialsOnly){
      r.skip(32+uv*16);
      const stride=strides[r.u8()];check(stride,'不支持的 PMX 蒙皮类型。');
      r.skip(stride+4);continue;
    }
    const off=i*3,at=i*4;
    positions[off]=r.f();positions[off+1]=r.f();positions[off+2]=-r.f();
    normals[off]=r.f();normals[off+1]=r.f();normals[off+2]=-r.f();
    texcoords[i*2]=r.f();texcoords[i*2+1]=r.f();
    r.skip(uv*16);
    const k=r.u8();
    check(k<=4,'不支持的 PMX 蒙皮类型。');
    skinTypes[k]++;
    if(k===3||k===4){
      sdef??={center:new Float32Array(n*4),left:new Float32Array(n*3),right:new Float32Array(n*3)};
      // Share the per-vertex mode tag: 0 ordinary, 1 spherical, 2 dual.
      sdef.center[at+3]=k-2;
    }
    const count=k===0?1:k===1||k===3?2:4;
    for(let j=0;j<count;j++){
      const index=r.index(b);
      check(index>=-1&&index<4096,'PMX 骨骼索引无效。');
      joints[at+j]=Math.max(0,index);
    }
    if(count===1)weights[at]=1;
    else if(count===2){
      const w=Math.max(0,Math.min(1,r.f()));weights[at]=w;weights[at+1]=1-w;
      if(k===3){
        const c=r.xyz(),a=r.xyz(),b=r.xyz();
        sdef.center.set(c,at);
        for(let k=0;k<3;k++){
          const d=(a[k]-b[k])*.5;
          sdef.left[off+k]=c[k]+d*(1-w);
          sdef.right[off+k]=c[k]-d*w;
        }
      }
    }else{
      let sum=0;
      for(let j=0;j<4;j++)sum+=weights[at+j]=Math.max(0,r.f());
      if(sum<1e-8)weights[at]=1;
      // BDEF4 source values are already Float32. Leave valid palettes
      // bit-identical; normalizing again would change their authored values.
      else if(Math.abs(sum-1)>1e-6)for(let j=0;j<4;j++)weights[at+j]/=sum;
    }
    r.skip(4);
  }
  const count=r.size(7500000,v);
  check(count>0&&count%3===0,'PMX 面索引无效。');
  const indices=materialsOnly?null:(n<=65535?new Uint16Array(count):new Uint32Array(count));
  if(materialsOnly)r.skip(v*count);
  else for(let i=0;i<count;i+=3){
    const x=r.index(v,true),y=r.index(v,true),z=r.index(v,true);
    check(x>=0&&y>=0&&z>=0&&x<n&&y<n&&z<n,'PMX 面引用了不存在的顶点。');
    indices[i]=z;indices[i+1]=y;indices[i+2]=x;
  }
  const textures=Array.from({length:r.size(4096,4)},()=>r.text().slice(0,1024));
  const materials=[];
  let start=0;
  for(let j=0,l=r.size(2048,70);j<l;j++){
    const label=r.text().slice(0,100);r.text();
    const diffuse=[r.f(),r.f(),r.f(),r.f()];
    r.skip(28);
    const flags=r.u8();r.skip(20);
    const map=r.index(t);r.skip(t+1);
    const shared=r.u8();check(shared<=1,'PMX Toon 索引无效。');r.skip(shared?1:t);
    r.skip(r.size(4*1048576));
    const length=r.i32();
    check(length>=0&&length%3===0&&length<=count-start,'PMX 材质面范围无效。');
    materials.push({label,diffuse,flags,map,start,count:length});start+=length;
  }
  check(start===count,'PMX 材质面总数不匹配。');
  if(materialsOnly)return {name,textures,materials};
  const total=r.size(4096,24);
  for(let i=0;i<joints.length;i++)if(joints[i]>=total){
    check(weights[i]<1e-5,'PMX 蒙皮引用了不存在的骨骼。');joints[i]=0;
  }
  const bones=[],ik=[];
  for(let i=0;i<total;i++){
    const label=r.text().slice(0,120);r.text();
    const position=r.xyz(),parent=r.index(b),layer=r.i32(),flags=r.u16();
    check(parent>=-1&&parent<total&&parent!==i,'PMX 骨骼父级无效。');
    const bone={name:label,parent,position,layer,flags};
    if(flags&1)bone.tailIndex=r.index(b);
    else bone.tailOffset=r.xyz();
    if(flags&0x300){
      const source=r.index(b),ratio=r.f();
      // A source of -1 is an unassigned grant slot, not bone zero.
      // Preserve the record, but never give it a substitute driver.
      bone.grant={source,ratio,rotation:!!(flags&256),translation:!!(flags&512),local:!!(flags&128)};
    }
    if(flags&0x400)bone.axis=r.xyz();
    if(flags&0x800)bone.localAxes={x:r.xyz(),z:r.xyz()};
    if(flags&0x2000)bone.externalKey=r.i32();
    if(flags&32){
      const effector=r.index(b),iterations=r.i32(),angle=r.f(),links=[];
      for(let j=0,k=r.size(64,b+1);j<k;j++){
        const index=r.index(b),limited=r.u8();
        check(index>=0&&index<total&&limited<=1,'PMX IK 关节无效。');
        const link={index};
        if(limited){
          const lo=r.euler(),hi=r.euler();
          link.min=[hi[0],hi[1],lo[2]];link.max=[lo[0],lo[1],hi[2]];
        }
        links.push(link);
      }
      if(effector>=0&&effector<total&&links.length)ik.push({target:i,effector,iterations:Math.max(1,Math.min(64,iterations)),angle,links});
    }
    bones.push(bone);
  }
  // Keep a topological order even with parents listed after children.
  const order=[],visited=new Uint8Array(total);
  function visit(i,depth=0){
    if(i<0||visited[i]===2)return;
    check(!visited[i]&&depth<512,'PMX 骨架层级成环或过深。');
    visited[i]=1;visit(bones[i].parent,depth+1);visited[i]=2;order.push(i);
  }
  for(let i=0;i<total;i++)visit(i);
  const morphs=[];
  let entries=0;
  for(let i=0,l=r.size(2048,14);i<l;i++){
    const name=r.text().slice(0,120);r.text();r.skip(1);
    const type=r.u8(),size=r.size(1500000);entries+=size;
    check(type<=10&&entries<=2500000,'PMX 表情数据超出预算。');
    const morph={name,type};
    if(type===1){
      const ids=new Uint32Array(size),values=new Float32Array(size*3);
      for(let j=0;j<size;j++){
        const id=r.index(v,true);
        check(id>=0&&id<n,'PMX 表情引用了不存在的顶点。');
        ids[j]=id;values[j*3]=r.f();values[j*3+1]=r.f();values[j*3+2]=-r.f();
      }
      Object.assign(morph,{ids,values});
    }else if(type===0||type===2||type===9){
      check(size<=16384,'PMX 组合表情过大。');
      morph.items=Array.from({length:size},()=>type===2?
        {id:r.index(b),position:r.xyz(),quaternion:r.quat()}:{id:r.index(f),weight:r.f()});
    }else r.skip(size*(type===8?m+113:type===10?a+25:v+16));
    morphs.push(morph);
  }
  for(let i=0,l=r.size(4096,13);i<l;i++){
    r.text();r.text();r.skip(1);
    for(let j=0,k=r.size(32768);j<k;j++)r.skip(r.u8()?f:b);
  }
  const bodies=[],constraints=[];
  for(let i=0,l=r.size(4096,68);i<l;i++){
    r.text();r.text();
    const boneIndex=r.index(b),groupIndex=r.u8(),groupTarget=r.u16(),shapeType=r.u8();
    const width=r.f(),height=r.f(),depth=r.f(),position=r.xyz(),rotation=r.euler();
    const weight=r.f(),positionDamping=r.f(),rotationDamping=r.f(),restitution=r.f(),friction=r.f(),type=r.u8();
    check(boneIndex>=-1&&boneIndex<total&&type<=2&&shapeType<=2&&groupIndex<16,'PMX 刚体数据无效。');
    bodies.push({boneIndex,groupIndex,groupTarget,shapeType,width,height,depth,position,rotation,weight,positionDamping,rotationDamping,restitution,friction,type});
  }
  for(let i=0,l=r.size(16384,105);i<l;i++){
    r.text();r.text();
    const type=r.u8(),left=r.index(a),right=r.index(a);
    const position=r.xyz(),rotation=r.euler();
    const p=r.xyz(),q=r.xyz(),low=r.euler(),high=r.euler();
    const springPosition=[r.f(),r.f(),r.f()],springRotation=[r.f(),r.f(),r.f()];
    if(type===0&&bodies[left]&&bodies[right]&&left!==right)constraints.push({
      rigidBodyIndex1:left,rigidBodyIndex2:right,position,rotation,
      translationLimitation1:[p[0],p[1],q[2]],translationLimitation2:[q[0],q[1],p[2]],
      rotationLimitation1:[high[0],high[1],low[2]],rotationLimitation2:[low[0],low[1],high[2]],
      springPosition,springRotation
    });
  }
  // A PMX joint constrains rigid bodies, not the authored bone hierarchy.
  // Preserve root bones, parent indices and the full rest-space vertex set.
  return {name,version,positions,normals,texcoords,joints,weights,indices,skinTypes,sdef,textures,materials,bones,order,ik,morphs,bodies,constraints};
}

function insert(map,name,key){
  const id=trackName(name);
  if(!id)return;
  if(!map.has(id))map.set(id,[]);
  map.get(id).push(key);
}
function tidy(keys){
  keys.sort((a,b)=>a.frame-b.frame);
  let i=0;
  for(const key of keys){
    if(i&&keys[i-1].frame===key.frame)i--;
    keys[i++]=key;
  }
  keys.length=i;
  return keys;
}
export function readVmd(bytes){
  const r=new Reader(bytes,'vmd');
  r.decoder=new TextDecoder('shift_jis');
  const signature=r.fixed(30);
  check(signature==='Vocaloid Motion Data 0002'||signature==='Vocaloid Motion Data file','请选择 VMD 动作文件。');
  const name=r.fixed(signature.endsWith('0002')?20:10),tracks=new Map(),expressions=new Map(),toggles=new Map(),cameras=[];
  const frame=()=>{
    const n=r.i32();check(n>=0&&n<=10_000_000,'VMD 时间超出范围。');return n;
  };
  const count=r.size(150000,111);
  for(let i=0;i<count;i++){
    const label=r.fixed(15),at=frame(),position=r.xyz(),quaternion=r.quat();
    const curve=r.raw(16).slice();r.skip(48);
    insert(tracks,label,{frame:at,position,quaternion,curve});
  }
  const morphCount=r.remaining()?r.size(180000,23):0;
  for(let i=0;i<morphCount;i++)insert(expressions,r.fixed(15),{frame:frame(),weight:r.f()});
  const cameraCount=r.remaining()?r.size(80000,61):0;
  for(let i=0;i<cameraCount;i++){
    cameras.push({frame:frame(),distance:r.f(),target:r.xyz(),rotation:r.euler(),curve:r.raw(24).slice(),fov:r.i32(),orthographic:!!r.u8()});
  }
  if(r.remaining())r.skip(r.size(150000,28)*28); // Light keys
  if(r.remaining())r.skip(r.size(150000,9)*9); // Self shadow
  if(r.remaining()){
    for(let i=0,l=r.size(150000,9);i<l;i++){
      const at=frame();r.skip(1);
      for(let j=0,k=r.size(4096,21);j<k;j++)insert(toggles,r.fixed(20),{frame:at,enabled:!!r.u8()});
    }
  }
  let last=0;
  for(const map of [tracks,expressions,toggles])for(const keys of map.values()){
    tidy(keys);
    last=Math.max(last,keys.at(-1).frame);
  }
  tidy(cameras);
  return {name,count,morphCount,tracks,expressions,toggles,cameras,last};
}
