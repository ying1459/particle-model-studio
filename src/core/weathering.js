import { rng } from './field-noise.js';

// A deterministic sediment pass on the actual elevation lattice. Height,
// all brush distances and the angle of repose are in scene units. Droplets
// carry material between cells, not a dark noise pattern painted on ridges.
export function weatherLattice(grid,nx,nz,sx,sz,{seed,erosion,talus}){
  if(!(erosion>0))return grid;
  const row=nx+1,spacing=Math.min(sx,sz)*.89;
  const drops=Math.ceil(nx*nz*(.105+.32*erosion));
  const random=rng(seed^0x75bc2bc1);
  let gx=0,gz=0;
  function sample(x,z){
    const i=x|0,j=z|0,k=j*row+i,u=x-i,v=z-j;
    const a=grid[k],b=grid[k+1],c=grid[k+row],d=grid[k+row+1];
    gx=((b-a)*(1-v)+(d-c)*v)/sx;
    gz=((c-a)*(1-u)+(d-b)*u)/sz;
    return (a+(b-a)*u)*(1-v)+(c+(d-c)*u)*v;
  }
  function transfer(x,z,amount){
    const i=x|0,j=z|0,k=j*row+i,u=x-i,v=z-j;
    grid[k]+=amount*(1-u)*(1-v);
    grid[k+1]+=amount*u*(1-v);
    grid[k+row]+=amount*(1-u)*v;
    grid[k+row+1]+=amount*u*v;
  }
  // No flux through the outer ring. Every drop gives its remaining load
  // back to the surface, including in a basin or at the tile boundary.
  for(let i=0;i<drops;i++){
    let x=1+random()*(nx-2),z=1+random()*(nz-2);
    let dx=0,dz=0,speed=.63,water=1,load=0;
    for(let n=0;n<27;n++){
      const height=sample(x,z);
      dx=dx*.274-gx*.726;dz=dz*.274-gz*.726;
      const mag=Math.sqrt(dx*dx+dz*dz);
      if(mag<1.e-8)break;
      dx/=mag;dz/=mag;
      const xx=x+dx*spacing/sx,zz=z+dz*spacing/sz;
      if(xx<1||zz<1||xx>=nx-1||zz>=nz-1)break;
      const descent=height-sample(xx,zz);
      const cap=Math.min(3.4*spacing,Math.max(0,descent)*water*speed*2.77);
      if(descent<0||load>cap){
        const deposit=descent<0?Math.min(load,-descent):(load-cap)*.38;
        transfer(x,z,deposit);load-=deposit;
        if(descent<-.01*spacing&&load<1.e-8)break;
      }else{
        const cut=Math.min(descent*.61,(cap-load)*.206)*erosion;
        transfer(x,z,-cut);load+=cut;
      }
      speed=Math.sqrt(Math.min(5.7,Math.max(.016,speed*speed*.83+descent/spacing*.74)));
      x=xx;z=zz;water*=.932;
    }
    if(load>0)transfer(x,z,load);
  }
  // Talus relaxation is double-buffered so a row sweep cannot favor one
  // direction. Keep the original seam vertices on every edge.
  if(talus<90){
    const maxSlope=Math.tan(talus*Math.PI/180),changes=new Float64Array(grid.length);
    const relax=(a,b,limit)=>{
      const d=grid[a]-grid[b];
      if(Math.abs(d)<=limit)return;
      const amount=erosion*.18*(d-Math.sign(d)*limit);
      changes[a]-=amount;changes[b]+=amount;
    };
    for(let n=0;n<3;n++){
      changes.fill(0);
      for(let j=1;j<nz;j++)for(let i=1;i<nx;i++){
        const k=j*row+i;
        if(i<nx-1)relax(k,k+1,maxSlope*sx);
        if(j<nz-1)relax(k,k+row,maxSlope*sz);
      }
      for(let i=0;i<grid.length;i++)grid[i]+=changes[i];
    }
  }
  return grid;
}

// The height solver is upstream of grading, material, and population. A
// three-million-vertex LRU lets preview, editor and draped objects reuse a
// solution without retaining unbounded undo states or serializing a mesh.
const cache=new Map();
let size=0;
export function weatheredSurface(t,width,nx,nz,base){
  if(!t.erosion)return base;
  const key=JSON.stringify([nx,nz,width,t.length,t.seed,t.erosion,t.talus,t.heights,
    t.relief,t.period,t.persistence,t.ridge,t.octaves,t.warp,t.bearing,t.stretch]);
  let grid=cache.get(key);
  if(grid)cache.delete(key);
  else{
    grid=new Float64Array((nx+1)*(nz+1));
    for(let j=0,k=0;j<=nz;j++)for(let i=0;i<=nx;i++)grid[k++]=base((i/nx-.5)*width,(j/nz-.5)*t.length);
    weatherLattice(grid,nx,nz,width/nx,t.length/nz,t);
    while(cache.size&&(size+grid.length>3000000||cache.size>=24)){
      const p=cache.keys().next().value;
      size-=cache.get(p).length;cache.delete(p);
    }
    size+=grid.length;
  }
  cache.set(key,grid);
  return (x,z)=>{
    const u=Math.min(nx,Math.max(0,(x/width+.5)*nx));
    const v=Math.min(nz,Math.max(0,(z/t.length+.5)*nz));
    const i=Math.min(nx-1,Math.floor(u)),j=Math.min(nz-1,Math.floor(v)),a=u-i,b=v-j;
    const k=i+j*(nx+1);
    return a+b<=1?grid[k]*(1-a-b)+grid[k+1]*a+grid[k+nx+1]*b:
      grid[k+nx+2]*(a+b-1)+grid[k+1]*(1-b)+grid[k+nx+1]*(1-a);
  };
}
