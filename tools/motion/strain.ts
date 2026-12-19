// Bounded Gauss-Seidel correction of overextended skin seams. The
// topology and bind-space points come from strainTopology(), and are
// shared with its JS reference implementation. Keep f64 arithmetic and
// explicitly round each write to the original f32 position streams.
@inline function f(a:usize):f64 { return <f64>load<f32>(a); }
@inline function point(m:usize,x:f64,y:f64,z:f64):f64 {
  return load<f64>(m)*x+load<f64>(m+32)*y+load<f64>(m+64)*z+load<f64>(m+96);
}

// A node is 64 bytes: immutable bind point, first/last influence,
// current position, uncorrected position, solve generation (u16),
// last queued sweep (u8), and the first output in a welded chain.
function transform(node:usize,inverse:usize,generation:u16):void {
  if(load<u16>(node+56)==generation)return;
  const x=load<f64>(node),y=load<f64>(node+8),z=load<f64>(node+16);
  const end=load<u32>(node+28);
  let u=0.0,v=0.0,w=0.0;
  for(let a=load<u32>(node+24);a<end;a+=16){
    const m=load<u32>(a),weight=load<f64>(a+8);
    u+=weight*point(m,x,y,z);
    v+=weight*point(m+8,x,y,z);
    w+=weight*point(m+16,x,y,z);
  }
  const q=1.0/point(inverse+24,u,v,w);
  const px=<f32>(point(inverse,u,v,w)*q);
  const py=<f32>(point(inverse+8,u,v,w)*q);
  const pz=<f32>(point(inverse+16,u,v,w)*q);
  store<f32>(node+32,px);store<f32>(node+36,py);store<f32>(node+40,pz);
  store<f32>(node+44,px);store<f32>(node+48,py);store<f32>(node+52,pz);
  store<u16>(node+56,generation);store<u8>(node+58,0);
}
@inline function queue(offsets:usize,i:usize,seen:usize,pass:u32,push:usize):usize{
  const end=load<u32>(offsets+i*4+4);
  for(let n=load<u32>(offsets+i*4);n<end;n+=4){
    const k=load<u32>(n),flag=seen+k;
    if(load<u8>(flag)==pass)continue;
    store<u8>(flag,<u8>pass);
    store<u32>(push,k);push+=4;
  }
  return push;
}
// All vertices sharing a weld receive the same delta. Write only
// touched welds (and clear the prior pose's list) rather than scanning
// every original vertex irrespective of motion.
@inline function scatter(node:usize,links:usize,out:usize,dirty:usize,x:f32,y:f32,z:f32):void {
  for(let e=load<u32>(node+60);e!=0;e=load<u32>(e)){
    // One link per original vertex (4 bytes). Keep all pages touched
    // since the previous GPU upload, including cleared old welds.
    store<u8>(dirty+((<usize>e-links)>>10),1);
    const target=out+(<usize>e-links)*3;
    store<f32>(target,x);store<f32>(target+4,y);store<f32>(target+8,z);
  }
}
export function strain(nodes:usize,count:usize,inverse:usize,edges:usize,nEdges:usize,offsets:usize,
                      seams:usize,nSeams:usize,seen:usize,scan:usize,next:usize,links:usize,
                      active:usize,out:usize,height:f64,stats:usize,dirty:usize):void {
  let generation=<u16>(load<u16>(stats+20)+1);
  if(generation==0){
    for(let i:usize=0;i<count;i++)store<u16>(nodes+i*64+56,0);
    generation=1;
  }
  store<u16>(stats+20,generation);
  const before=load<u32>(stats);
  for(let i:u32=0;i<before;i++){
    scatter(load<u32>(active+i*4),links,out,dirty,0.,0.,0.);
  }
  memory.fill(seen,0,nEdges);
  memory.copy(scan,seams,nSeams*4);
  const tolerance=height*.00003;
  let last=scan+nSeams*4,changed:u32=0,steps:u32=0;
  for(let pass:u32=1;pass<=36&&last>scan;pass++){
    let push=next;
    for(let slot=scan;slot<last;slot+=4){
      const edge=edges+load<u32>(slot)*16;
      const i=load<u32>(edge),j=load<u32>(edge+4);
      const a=nodes+i*64,b=nodes+j*64;
      transform(a,inverse,generation);transform(b,inverse,generation);
      const ax=f(a+32),ay=f(a+36),az=f(a+40),bx=f(b+32),by=f(b+36),bz=f(b+40);
      const dx=ax-bx,dy=ay-by,dz=az-bz,d=dx*dx+dy*dy+dz*dz;
      const limit=load<f64>(edge+8);
      if(d<=(limit+tolerance)*(limit+tolerance))continue;
      const move=.82*(1.-limit/Math.sqrt(d));
      store<f32>(a+32,<f32>(ax-dx*move));store<f32>(a+36,<f32>(ay-dy*move));store<f32>(a+40,<f32>(az-dz*move));
      store<f32>(b+32,<f32>(bx+dx*move));store<f32>(b+36,<f32>(by+dy*move));store<f32>(b+40,<f32>(bz+dz*move));
      // Each incident edge is already tagged after the first visit to
      // a node in this sweep. Keep the reference queue's traversal order.
      if(load<u8>(a+58)!=pass){
        if(!load<u8>(a+58)){store<u32>(active+changed*4,a);changed++;}
        store<u8>(a+58,<u8>pass);push=queue(offsets,i,seen,pass,push);
      }
      if(load<u8>(b+58)!=pass){
        if(!load<u8>(b+58)){store<u32>(active+changed*4,b);changed++;}
        store<u8>(b+58,<u8>pass);push=queue(offsets,j,seen,pass,push);
      }
      steps++;
    }
    const tmp=scan;scan=next;next=tmp;last=push;
  }
  let mx:f32=0.,my:f32=0.,mz:f32=0.;
  for(let i:u32=0;i<changed;i++){
    const a=load<u32>(active+i*4);
    const x=<f32>(f(a+32)-f(a+44)),y=<f32>(f(a+36)-f(a+48)),z=<f32>(f(a+40)-f(a+52));
    mx=max<f32>(mx,abs<f32>(x));my=max<f32>(my,abs<f32>(y));mz=max<f32>(mz,abs<f32>(z));
    scatter(a,links,out,dirty,x,y,z);
  }
  store<f32>(stats+8,mx);store<f32>(stats+12,my);store<f32>(stats+16,mz);
  store<u32>(stats,changed);store<u32>(stats+4,steps);
}
