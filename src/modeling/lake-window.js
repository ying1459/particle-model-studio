import { Matrix4,Vector3 } from 'three';

// An opaque height surface is continuous on the diagonals of the actual
// tessellated grid. Prove that a whole beam has crossed this surface before
// reaching the water. Testing just its centre ray misses thin inlets.
const bounds=new WeakMap();
export function registerElevation(mesh,heights,nx,nz,width,length){
  bounds.set(mesh,{heights,nx,nz,width,length});
}

function pyramid(tile){
  let w=tile.nx+1,h=tile.nz+1;
  // Level zero is shared with the terrain sampler (no copy).
  const levels=[{w,h,low:tile.heights,high:tile.heights}];
  while(w>1||h>1){
    const prev=levels.at(-1);
    w=(w+1)>>1;h=(h+1)>>1;
    const low=new Float32Array(w*h),high=new Float32Array(w*h);
    for(let j=0,k=0;j<h;j++)for(let i=0;i<w;i++,k++){
      const a=(j*prev.w+i)*2,b=a+(2*i+1<prev.w?1:0),dz=2*j+1<prev.h?prev.w:0;
      low[k]=Math.min(prev.low[a],prev.low[b],prev.low[a+dz],prev.low[b+dz]);
      high[k]=Math.max(prev.high[a],prev.high[b],prev.high[a+dz],prev.high[b+dz]);
    }
    levels.push({w,h,low,high});
  }
  return levels;
}

// The footprint of the eye beam is enclosed by the axis-aligned interval
// of each of the three local coordinates, including for tilted terrain.
function occludes({grid,eye,axes},x,y,dx,dy,near,far){
  const {nx,nz}=grid,e=axes.elements;
  const a=x*e[0]+y*e[4]-e[8],b=x*e[1]+y*e[5]-e[9],c=x*e[2]+y*e[6]-e[10];
  const u=Math.abs(dx*e[0])+Math.abs(dy*e[4]);
  const v=Math.abs(dx*e[1])+Math.abs(dy*e[5]);
  const w=Math.abs(dx*e[2])+Math.abs(dy*e[6]);
  // Reject tiles by the complete horizontal sweep of the ray bundle.
  if(eye.x+Math.max(0,a+u)*far<=0||eye.x+Math.min(0,a-u)*far>=nx||
     eye.z+Math.max(0,c+w)*far<=0||eye.z+Math.min(0,c-w)*far>=nz)return false;
  const levels=grid.levels??=pyramid(grid);
  let above=false;
  for(let t=Math.min(far,Math.max(near*1.1,.05));;){
    const left=eye.x+t*(a-u),right=eye.x+t*(a+u);
    const front=eye.z+t*(c-w),back=eye.z+t*(c+w);
    if(left>.001&&front>.001&&right<nx-.001&&back<nz-.001){
      const x0=Math.floor(left),x1=Math.ceil(right),z0=Math.floor(front),z1=Math.ceil(back);
      const k=31-Math.clz32(Math.max(1,x1-x0,z1-z0));
      const {w:stride,low,high}=levels[k];
      let lo=Infinity,hi=-Infinity;
      for(let j=z0>>k;j<=z1>>k;j++){
        for(let i=x0>>k;i<=x1>>k;i++){
          const index=j*stride+i;
          lo=Math.min(lo,low[index]);hi=Math.max(hi,high[index]);
        }
      }
      if(above&&eye.y+t*(b+v)<lo-.003)return t;
      if(eye.y+t*(b-v)>hi+.003)above=true;
    }
    if(t>=far)break;
    // Sparse sampling is conservative: uncertainty only enlarges the area.
    t=Math.min(far,t*1.171+.32);
  }
  return false;
}

function receiver(mesh,camera){
  const grid=bounds.get(mesh);
  if(!grid||!mesh.visible||mesh.material.transparent||mesh.material.alphaTest>0||
      !mesh.material.visible||!mesh.material.depthWrite||mesh.material.wireframe)return;
  mesh.updateWorldMatrix(true,false);
  if(Math.abs(mesh.matrixWorld.determinant())<1e-11)return;
  const axes=new Matrix4().makeScale(grid.nx/grid.width,1,grid.nz/grid.length)
    .multiply(mesh.matrixWorld.clone().invert()).multiply(camera.matrixWorld);
  const eye=new Vector3().setFromMatrixPosition(axes);
  eye.x+=grid.nx*.5;eye.z+=grid.nz*.5;
  return {grid,eye,axes};
}

// Pixel window in the ORIGINAL mirror. The reflected camera has opposite
// horizontal handedness and the reflected (possibly rolled) up vector.
export function waterWindow(camera,level,occluders,waves,width,height){
  const full={x:0,y:0,width,height};
  if(!camera.isPerspectiveCamera||camera.position.y<=level+.01)return full;
  const tiles=[];
  for(const mesh of occluders){
    const entry=receiver(mesh,camera);
    if(entry)tiles.push(entry);
  }
  const g=camera.projectionMatrix.elements,e=camera.matrixWorld.elements;
  if(g[1]||g[4]||g[11]!==-1)return full;
  const cols=34,rows=29;
  let x0=cols,y0=rows,x1=0,y1=0;
  const dx=1/(cols*g[0]),dy=1/(rows*g[5]);
  const tilt=Math.abs(e[1]*dx)+Math.abs(e[5]*dy);
  for(let j=0;j<rows;j++){
    for(let i=0;i<cols;i++){
      if(x0<=i&&x1>i&&y0<=j&&y1>j)continue;
      const x=(1-(2*i+1)/cols+g[8])/g[0],y=((2*j+1)/rows-1+g[9])/g[5];
      const down=e[9]-e[1]*x-e[5]*y+tilt;
      if(down<=0)continue;
      // Grazing beams also see the distant sheet, even if their water
      // intersection lies beyond the ordinary finite-object far plane.
      const end=Math.min(camera.far,(camera.position.y-level)/down);
      if(tiles.some(t=>occludes(t,x,y,dx,dy,camera.near,end)))continue;
      x0=Math.min(x0,i);x1=Math.max(x1,i+1);
      y0=Math.min(y0,j);y1=Math.max(y1,j+1);
    }
  }
  if(x1<=x0||y1<=y0)return null;
  // Upper bounds of the ripple, diffusion, clamp and bilinear footprint in
  // shore.js. The same undistorted UV and texel size are used after clipping.
  const padx=Math.ceil(width*(.004+.012*waves))+2;
  const pady=Math.ceil(height*(.009+.117*waves))+2;
  const x=Math.max(0,Math.floor(width*x0/cols)-padx),y=Math.max(0,Math.floor(height*y0/rows)-pady);
  return {x,y,width:Math.min(width,Math.ceil(width*x1/cols)+padx)-x,
    height:Math.min(height,Math.ceil(height*y1/rows)+pady)-y};
}

// Screen tiles are *upper bounds* on the first opaque intersection,
// not HZB samples at tile centres. This makes a proof reusable for all
// animation phases inside a plant's complete swept box.
export function hillHorizon(camera,meshes,cols=64,rows=36){
  const g=camera.projectionMatrix.elements;
  if(!camera.isPerspectiveCamera||g[1]||g[4]||g[2]||g[6]||g[11]!==-1||g[0]<=0||g[5]<=0)return null;
  const tiles=meshes.map(m=>receiver(m,camera)).filter(Boolean);
  if(!tiles.length)return null;
  const near=camera.near,far=camera.far;
  const dx=1/(cols*g[0]),dy=1/(rows*g[5]);
  const limit=new Float64Array(rows*cols);
  for(let j=0,k=0;j<rows;j++){
    const y=((2*j+1)/rows-1+g[9])/g[5];
    for(let i=0;i<cols;i++,k++){
      const x=((2*i+1)/cols-1+g[8])/g[0];
      let depth=Infinity;
      for(const tile of tiles){
        const crossing=occludes(tile,x,y,dx,dy,near,Math.min(depth,far));
        if(crossing)depth=Math.min(depth,crossing);
      }
      // Keep a depth-buffer and floating-point margin behind every ridge.
      limit[k]=depth+.06+depth*depth/Math.max(.001,near)/1500000;
    }
  }
  return function hidden(x0,y0,x1,y1,w){
    if(!(w>near))return false;
    const left=Math.max(0,Math.floor((.5+.5*x0)*cols-.01));
    const top=Math.max(0,Math.floor((.5+.5*y0)*rows-.01));
    const right=Math.min(cols-1,Math.floor((.5+.5*x1)*cols+.01));
    const bottom=Math.min(rows-1,Math.floor((.5+.5*y1)*rows+.01));
    if(!(left<=right&&top<=bottom))return false;
    for(let j=top;j<=bottom;j++)for(let i=left;i<=right;i++)if(w<=limit[j*cols+i])return false;
    return true;
  };
}

export function applyMirrorWindow(camera,region,width,height){
  const {x,y,width:w,height:h}=region;
  if(width===w&&height===h)return;
  const crop=new Matrix4().set(width/w,0,0,(width-2*x)/w-1,
    0,height/h,0,(height-2*y)/h-1,
    0,0,1,0, 0,0,0,1);
  camera.projectionMatrix.premultiply(crop);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}
