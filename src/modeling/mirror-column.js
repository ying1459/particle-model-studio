import {Matrix4} from 'three';

export function outsideLightColumn(map,cell,padX=0,padY=0){
  // In light coordinates every reflected clip plane is
  // a*s + b*t + c*depth + d >= 0. Eliminate depth by pairing planes
  // of opposite slope. If even the *largest* slack on the expanded
  // rectangle is negative, no receiver on any of these rays is visible.
  const m=map.elements,low=[],high=[];
  if(!(padX>=0&&padY>=0&&cell.maxX>=cell.minX&&cell.maxY>=cell.minY)||
     ![cell.minX,cell.maxX,cell.minY,cell.maxY,padX,padY].every(Number.isFinite)||
     !m.every(Number.isFinite)||Math.abs(map.determinant())<1e-12)return false;
  const empty=(a,b,d,scale)=>{
    const x=a>=0?cell.maxX+padX:cell.minX-padX;
    const y=b>=0?cell.maxY+padY:cell.minY-padY;
    const e=1e-5*(1+scale+Math.abs(a*x)+Math.abs(b*y)+Math.abs(d));
    return a*x+b*y+d < -e;
  };
  for(let i=0;i<3;i++)for(const side of [-1,1]){
    const a=m[3]+side*m[i],b=m[7]+side*m[4+i];
    const c=m[11]+side*m[8+i],d=m[15]+side*m[12+i];
    const scale=Math.abs(a)+Math.abs(b)+Math.abs(d);
    if(c===0){if(empty(a,b,d,scale))return true;}
    else (c>0?low:high).push([a,b,Math.abs(c),d,scale]);
  }
  for(const [a,b,c,d,k] of low)for(const [x,y,z,w,v] of high){
    if(empty(a*z+x*c,b*z+y*c,d*z+w*c,k*z+v*c))return true;
  }
  return false;
}

// The sheet reflects the entire scene with the same sun matrix. Include
// normal bias, blocker search, the largest PCSS filter and neighbour taps.
// Near a clamped map boundary, or on unknown projections, redraw as usual.
export function clearMirror(view,light,check,crop){
  const {domain:cell,matrix,extent,filter,bias}=check;
  if(!cell||!matrix.equals(light)||!extent||!filter||!(filter.x>0)||!(filter.y>0))return false;
  const e=matrix.elements;
  if(e[3]!==0||e[7]!==0||e[11]!==0||Math.abs(e[15]-1)>1e-10||!matrix.determinant())return false;
  const x=Math.max(filter.x*filter.z,filter.w)+6/extent.x+Math.abs(bias)*Math.hypot(e[0],e[4],e[8]);
  const y=Math.max(filter.y*filter.z,filter.w*filter.y/filter.x)+6/extent.y+Math.abs(bias)*Math.hypot(e[1],e[5],e[9]);
  if(!(cell.minX>x&&cell.minY>y&&cell.maxX<1-x&&cell.maxY<1-y))return false;
  const map=new Matrix4().multiplyMatrices(view.projectionMatrix,view.matrixWorldInverse).multiply(matrix.clone().invert());
  if(crop){
    const {width:w,height:h,scissor:s}=crop;
    // Include two neighbour pixels on either side of the water proof.
    // A derivative quad crossing a scissor edge is never the boundary.
    const a=s.z+4,b=s.w+4;
    map.premultiply(new Matrix4().set(w/a,0,0,(w-s.z-2*s.x)/a,
      0,h/b,0,(h-s.w-2*s.y)/b,0,0,1,0,0,0,0,1));
  }
  return outsideLightColumn(map,cell,x,y);
}
