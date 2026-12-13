import { neuralHistory, predictNeural } from './neural-step.js';
import { clothRows } from '../core/form-tools.js';

export const HZ=60;
export const DT=1/HZ;
const norm=(p,i,j)=>Math.hypot(p[i]-p[j],p[i+1]-p[j+1],p[i+2]-p[j+2]);
const key=(a,b)=>Math.min(a,b)*8192+Math.max(a,b);

// Indexed structural, shear and bend rows. Stretch and shear have a stored
// rest distance; a second-neighbour bend chord resists folding. Accumulated
// multipliers reset each fixed step, not each Gauss-Seidel iteration.
export function constraints(o,p,triangles,mass){
  const count=p.length/3,pairs=[],lengths=[],compliance=[],types=[],neighbors=Array.from({length:count},()=>[]);
  const {stiffness,bend,tear,solver}=o.sim;
  const alpha=[Math.pow(10,-3.75*(stiffness-.52)),Math.pow(10,-3.4*(stiffness-.57)),Math.pow(10,3.6-5.1*bend)];
  const ids=new Map(),crossings=new Map();
  const add=(a,b,type)=>{
    if(a===b)return;
    const id=key(a,b);if(ids.has(id))return;
    ids.set(id,lengths.length);
    pairs.push(a*3,b*3);types.push(type);
    lengths.push(norm(p,3*a,3*b));compliance.push(alpha[type]);
    if(type!==2){neighbors[a].push(b);neighbors[b].push(a);}
  };
  if(o.type==='cloth'){
    const nx=o.sim.resolution,ny=clothRows(o),row=nx+1;
    for(let y=0;y<=ny;y++)for(let x=0;x<=nx;x++){
      const a=row*y+x;
      if(x<nx)add(a,a+1,0);
      if(y<ny)add(a,a+row,0);
      if(x<nx&&y<ny){add(a,a+row+1,1);add(a+1,a+row,1);}
      if(x+2<=nx)add(a,a+2,2);
      if(y+2<=ny)add(a,a+2*row,2);
    }
    if(tear){
      // A broken structural edge releases shear and bend constraints across
      // the cut. Do not leave invisible elastic bridges through an open hole.
      for(let k=0;k<lengths.length;k++)if(types[k]===0){
        const a=pairs[2*k]/3,b=pairs[2*k+1]/3,d=b-a;
        const across=d===1?row:1,others=[];
        const push=(u,v)=>{
          const i=ids.get(key(u,v));if(i!==undefined&&types[i]!==0)others.push(i);
        };
        push(a-d,b);push(a,b+d);
        for(const j of [-across,across]){push(a,b+j);push(a+j,b);}
        crossings.set(k,others);
      }
    }
  } else {
    const opposite=new Map();
    for(let i=0;i<triangles.length;i+=3)for(let j=0;j<3;j++){
      const a=triangles[i+j],b=triangles[i+(j+1)%3],c=triangles[i+(j+2)%3];
      const id=key(a,b);
      add(a,b,0);
      if(opposite.has(id))add(opposite.get(id),c,2);
      else opposite.set(id,c);
    }
  }
  const starts=new Int32Array(lengths.length),ends=starts.slice();
  for(let i=0;i<lengths.length;i++){starts[i]=pairs[i*2];ends[i]=pairs[i*2+1];}
  const rows={starts,ends,rest:Float64Array.from(lengths),alpha:Float64Array.from(compliance),
    type:Uint8Array.from(types),lambda:new Float64Array(lengths.length),broken:new Uint8Array(lengths.length),crossings,
    neighbors,ids,count:lengths.length,tear,triangles,faces:triangles,cuts:0};
  rows.mean=lengths.reduce((a,b)=>a+b,0)/lengths.length;
  if(solver==='nedo') {
    rows.neural={state:neuralHistory(count),gradient:p.slice(),candidate:p.slice(),change:p.slice(),
      predictions:0,accepted:0,energySaved:0};
  }
  return rows;
}

export function updateFaces(rows){
  const {triangles,broken,ids}=rows;
  if(!rows.cuts){rows.faces=triangles;return;}
  const intact=[];
  for(let i=0;i<triangles.length;i+=3){
    const a=triangles[i],b=triangles[i+1],c=triangles[i+2];
    if(!broken[ids.get(key(a,b))]&&!broken[ids.get(key(a,c))]&&!broken[ids.get(key(b,c))])intact.push(a,b,c);
  }
  rows.faces=Uint16Array.from(intact);
}
export function detectTears(rows,x){
  const {starts,ends,rest,broken,crossings,type,tear}=rows;
  if(!tear)return;
  let changed=false;
  for(let i=0;i<rest.length;i++)if(!type[i]&&!broken[i]&&norm(x,starts[i],ends[i])>rest[i]*tear){
    broken[i]=1;rows.cuts++;changed=true;
    for(const j of crossings.get(i))broken[j]=1;
  }
  if(changed)updateFaces(rows);
}

export function projectRows(rows,x,w,reverse) {
  const {starts,ends,rest,lambda,alpha,broken}=rows,n=rest.length;
  for(let k=0;k<n;k++) {
    const i=reverse?n-1-k:k;
    if(broken[i])continue;
    const a=starts[i],b=ends[i],wa=w[a/3],wb=w[b/3];
    if(wa+wb===0)continue;
    const dx=x[b]-x[a],dy=x[b+1]-x[a+1],dz=x[b+2]-x[a+2];
    const len=Math.sqrt(dx*dx+dy*dy+dz*dz);
    if(len<1e-10)continue;
    const delta=(rest[i]-len-alpha[i]*lambda[i])/(wa+wb+alpha[i]);
    lambda[i]+=delta;
    const u=delta*wa/len,v=delta*wb/len;
    x[a]-=u*dx;x[a+1]-=u*dy;x[a+2]-=u*dz;
    x[b]+=v*dx;x[b+1]+=v*dy;x[b+2]+=v*dz;
  }
}

// Dimensionless implicit Euler incremental potential (unit lumped masses).
// Its derivative is fed into the learned iteration. No trained poses or
// authored trajectories are used. The floor/contact solve runs separately.
export function potential(rows,x,target,w,g) {
  let energy=0;
  const {starts,ends,rest,alpha,broken}=rows;
  for(let i=0;i<x.length;i++) {
    const d=x[i]-target[i];
    if(g)g[i]=d;
    energy+=d*d;
  }
  for(let i=0;i<rest.length;i++) {
    if(broken[i])continue;
    const a=starts[i],b=ends[i];
    const dx=x[b]-x[a],dy=x[b+1]-x[a+1],dz=x[b+2]-x[a+2];
    const len=Math.sqrt(dx*dx+dy*dy+dz*dz),d=len-rest[i];
    energy+=d*d/alpha[i];
    if(g&&len>1e-10) {
      const q=d/(alpha[i]*len);
      g[a]-=q*dx;g[a+1]-=q*dy;g[a+2]-=q*dz;
      g[b]+=q*dx;g[b+1]+=q*dy;g[b+2]+=q*dz;
    }
  }
  if(g)for(let i=0;i<w.length;i++)if(!w[i])g.fill(0,i*3,i*3+3);
  return .5*energy;
}

export function learnedIteration(rows,x,inertial,w){
  const net=rows.neural;
  const {state,change,gradient,candidate}=net;
  const before=potential(rows,x,inertial,w,gradient);
  if(before<1e-18)return;
  predictNeural(gradient,w,rows.neighbors,state,change);
  net.predictions++;
  const max=rows.mean*.22,limit=Math.log(max);
  for(let i=0;i<3;i++)state.log[i]=Math.min(limit,state.log[i]);
  // Unlike a free-running learned simulator, accept only a finite descending
  // proposal; use the accepted step, not the proposed one, in history.
  for(let scale=1;scale>=1/32;scale*=.5){
    for(let i=0;i<x.length;i++)candidate[i]=x[i]+(w[Math.floor(i/3)]?Math.min(max,Math.max(-max,change[i]*scale)):0);
    const after=potential(rows,candidate,inertial,w);
    if(after<before){
      for(let i=0;i<x.length;i++)state.last[i]=candidate[i]-x[i];
      x.set(candidate);net.accepted++;net.energySaved+=before-after;return;
    }
  }
  state.last.fill(0);
}

export function enclosedVolume(x,faces,g) {
  if(g)g.fill(0);
  let six=0;
  // Translate to the first vertex for accuracy far from the world origin.
  const x0=x[0],y0=x[1],z0=x[2];
  for(let k=0;k<faces.length;k+=3) {
    const a=faces[k]*3,b=faces[k+1]*3,c=faces[k+2]*3;
    const ax=x[a]-x0,ay=x[a+1]-y0,az=x[a+2]-z0;
    const bx=x[b]-x0,by=x[b+1]-y0,bz=x[b+2]-z0;
    const cx=x[c]-x0,cy=x[c+1]-y0,cz=x[c+2]-z0;
    const u=by*cz-bz*cy,v=bz*cx-bx*cz,w=bx*cy-by*cx;
    six+=ax*u+ay*v+az*w;
    if(g){
      g[a]+=u/6;g[a+1]+=v/6;g[a+2]+=w/6;
      g[b]+=(cy*az-cz*ay)/6;g[b+1]+=(cz*ax-cx*az)/6;g[b+2]+=(cx*ay-cy*ax)/6;
      g[c]+=(ay*bz-az*by)/6;g[c+1]+=(az*bx-ax*bz)/6;g[c+2]+=(ax*by-ay*bx)/6;
    }
  }
  return six/6;
}
export function projectVolume(body){
  const {x,volume,rows,gradient:g}=body;
  const current=enclosedVolume(x,rows.triangles,g);
  let sum=0;
  for(let i=0;i<x.length;i++)sum+=g[i]*g[i];
  const alpha=volume.alpha;
  const delta=(volume.target-current-alpha*volume.lambda)/(sum+alpha+1e-18);
  volume.lambda+=delta;
  for(let i=0;i<x.length;i++)x[i]+=delta*g[i];
}

export function aerodynamicForces(x,velocity,faces,wind,t,gust,forces){
  // Integrate pressure against the actual deformed facets; per-vertex
  // contributions vary across the sheet, even with constant wind input.
  forces.fill(0);
  const flow=1+.36*gust*Math.sin(t*3.71)+.19*gust*Math.sin(t*5.31-.7);
  for(let k=0;k<faces.length;k+=3){
    const a=3*faces[k],b=3*faces[k+1],c=3*faces[k+2];
    const dx=x[b]-x[a],dy=x[b+1]-x[a+1],dz=x[b+2]-x[a+2];
    const ex=x[c]-x[a],ey=x[c+1]-x[a+1],ez=x[c+2]-x[a+2];
    let u=dy*ez-dz*ey,v=dz*ex-dx*ez,w=dx*ey-dy*ex;
    const len=Math.sqrt(u*u+v*v+w*w);
    if(len<1e-10)continue;
    u/=len;v/=len;w/=len;
    const pulse=flow+.16*gust*Math.sin(x[a]*4.21-x[b+1]*3.2+t*4.83);
    const vx=wind[0]*pulse-velocity[a],vy=wind[1]*pulse-velocity[a+1],vz=wind[2]*pulse-velocity[a+2];
    const speed=vx*u+vy*v+vz*w;
    const p=Math.max(-20,Math.min(20,speed*Math.abs(speed)*.16));
    for(let j=0;j<3;j++){
      const i=j===0?a:j===1?b:c;
      forces[i]+=p*u+.046*vx;forces[i+1]+=p*v+.046*vy;forces[i+2]+=p*w+.046*vz;
    }
  }
}
