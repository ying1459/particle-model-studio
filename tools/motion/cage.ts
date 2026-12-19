export {strain} from './strain';
export {project} from './project';

// The palette and surface data are authored by JS. Only the numeric loops
// run here. Coordinates/intermediates are f64 (no fast-math, no fused
// products); store f32 only where the original BufferAttribute rounded.
@inline function asDouble(a:usize):f64 { return <f64>load<f32>(a); }
@inline function write(a:usize,v:f64):void { store<f32>(a,<f32>v); }

// Gauss-Seidel order matters. Do not parallelise connected edges.
export function relax(field:usize,edges:usize,end:usize,first:i32,limit:i32):void {
  for(let it=first;it<limit;it++){
    for(let e=edges;e<end;e+=24){
      const a=field+load<u32>(e),b=field+load<u32>(e+4);
      const ax=load<f64>(a),ay=load<f64>(a+8),az=load<f64>(a+16);
      const bx=load<f64>(b),by=load<f64>(b+8),bz=load<f64>(b+16);
      if((ax*ax+ay*ay+az*az)+(bx*bx+by*by+bz*bz)<1.e-12){
        if(it==0)store<f64>(e+16,0.0);
        continue;
      }
      const x=load<f64>(a+24)-load<f64>(b+24),y=load<f64>(a+32)-load<f64>(b+32),z=load<f64>(a+40)-load<f64>(b+40);
      let bound=load<f64>(e+16);
      if(it==0||bound==0.0){
        bound=max<f64>(load<f64>(e+8),Math.sqrt(x*x+y*y+z*z))*1.12;
        store<f64>(e+16,bound);
      }
      let dx=ax-bx,dy=ay-by,dz=az-bz;
      const px=x+dx,py=y+dy,pz=z+dz;
      const squared=px*px+py*py+pz*pz;
      dx*=.055;dy*=.055;dz*=.055;
      if(squared>=bound*bound){
        const d=Math.sqrt(squared);
        if(d>bound){
          const m=.37*(d-bound)/d;
          dx+=px*m;dy+=py*m;dz+=pz*m;
        }
      }
      store<f64>(a,ax-dx);store<f64>(a+8,ay-dy);store<f64>(a+16,az-dz);
      store<f64>(b,bx+dx);store<f64>(b+8,by+dy);store<f64>(b+16,bz+dz);
    }
  }
}

export function interpolate(field:usize,slots:usize,end:usize,out:usize):void {
  for(let p=slots;p<end;p+=36){
    const o=out+load<u32>(p);
    const a=field+load<u32>(p+4),b=field+load<u32>(p+8),c=field+load<u32>(p+12),d=field+load<u32>(p+16);
    const f=asDouble(p+20),g=asDouble(p+24),h=asDouble(p+28),k=asDouble(p+32);
    write(o,  load<f64>(a)*f+load<f64>(b)*g+load<f64>(c)*h+load<f64>(d)*k);
    write(o+4,load<f64>(a+8)*f+load<f64>(b+8)*g+load<f64>(c+8)*h+load<f64>(d+8)*k);
    write(o+8,load<f64>(a+16)*f+load<f64>(b+16)*g+load<f64>(c+16)*h+load<f64>(d+16)*k);
  }
}

@inline function push(slot:usize,edges:usize,links:usize,next:usize,stamp:u32):usize {
  // Revisiting a vertex in the same sweep cannot append a new edge.
  if(load<u32>(slot+24)==stamp)return next;
  store<u32>(slot+24,stamp);
  const end=links+load<u32>(slot+20);
  for(let u=links+load<u32>(slot+16);u<end;u+=4){
    const j=edges+load<u32>(u);
    if(load<u32>(j+12)==stamp)continue;
    store<u32>(j+12,stamp);
    store<u32>(next,j);next+=4;
  }
  return next;
}

// Signed pinned endpoint, variable adjacency, exact original sweep order.
export function constrain(out:usize,points:usize,edges:usize,end:usize,links:usize,wave:usize,next:usize,
                          stamp:u32,copies:usize,copyEnd:usize,pointEnd:usize,box:usize):void {
  let last=end;
  for(let it=0;it<14;it++){
    const first=it==0?edges:wave;
    if(first==last)break;
    let head=next;
    stamp++;
    for(let e=first;e<last;e+=it==0?16:4){
      const edge=it==0?e:load<u32>(e);
      // Pinned edges address the always-zero sentinel. This is read only:
      // neither the correction nor the queue writes to pinned endpoints.
      const a=points+load<u32>(edge);
      const second=load<i32>(edge+4);
      const pinned=second<0,b=points+<usize>second;
      const x=asDouble(a),y=asDouble(a+4),z=asDouble(a+8);
      const dx=x-asDouble(b),dy=y-asDouble(b+4),dz=z-asDouble(b+8);
      const mag=dx*dx+dy*dy+dz*dz,lim=asDouble(edge+8);
      if(mag<=lim*lim)continue;
      const t=1.0-lim/Math.sqrt(mag);
      const u=pinned?t:t*1.27*asDouble(a+12)/(asDouble(a+12)+asDouble(b+12));
      write(a,x-u*dx);write(a+4,y-u*dy);write(a+8,z-u*dz);
      head=push(a,edges,links,head,stamp);
      if(!pinned){
        const v=t*1.27-u;
        write(b,asDouble(b)+v*dx);write(b+4,asDouble(b+4)+v*dy);write(b+8,asDouble(b+8)+v*dz);
        head=push(b,edges,links,head,stamp);
      }
    }
    const swap=wave;wave=next;next=swap;last=head;
  }
  // Only the unique, movable welds contribute to this padding. UV
  // copies share their correction; all remaining vertices stay at zero.
  let mx:f32=0.,my:f32=0.,mz:f32=0.;
  for(let a=points;a<pointEnd;a+=32){
    const i=out+load<u32>(a+28);
    store<u64>(i,load<u64>(a));store<u32>(i+8,load<u32>(a+8));
    mx=max<f32>(mx,abs<f32>(load<f32>(a)));my=max<f32>(my,abs<f32>(load<f32>(a+4)));mz=max<f32>(mz,abs<f32>(load<f32>(a+8)));
  }
  store<f32>(box,mx);store<f32>(box+4,my);store<f32>(box+8,mz);
  for(let n=copies;n<copyEnd;n+=8){
    const i=out+load<u32>(n),j=out+load<u32>(n+4);
    store<u64>(i,load<u64>(j));store<u32>(i+8,load<u32>(j+8));
  }
}
