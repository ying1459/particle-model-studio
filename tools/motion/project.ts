// Same projection as contactField.project in rig-contact.js, batched for
// the two complete contact passes. One 48-byte node carries XYZ correction
// followed by the sampled skinned point. No mesh or motion is baked here.
const HAIR:i32=1,SLEEVE:i32=2,DRAPE:i32=3;
@inline function sat(x:f64):f64 { return min<f64>(1.,max<f64>(0.,x)); }
@inline function at(p:usize,i:usize):f64 { return load<f64>(p+(i<<3)); }

// Component X of Vector3.applyQuaternion. Rotate the arguments cyclically
// for the other two components. Operation order must match the JS solver.
@inline function turn(x:f64,y:f64,z:f64,a:f64,b:f64,c:f64,w:f64):f64 {
  return x+w*(2.*(b*z-c*y))+b*(2.*(a*y-b*x))-c*(2.*(c*x-a*z));
}
export function project(field:usize,end:usize,rule:usize,basis:usize,count:i32,leg:i32,h:f64,second:bool):void {
  const segments=basis+32;
  const qx=at(basis,0),qy=at(basis,1),qz=at(basis,2),qw=at(basis,3);
  for(let n=field;n<end;n+=48,rule+=88){
    // Identical point and shape, both sweeps in the same solve. A clear
    // first projection is still clear when relaxation did not move it.
    if(second&&load<u8>(rule+80)&&(load<u64>(n)|load<u64>(n+8)|load<u64>(n+16))==0)continue;
    const kind=<i32>at(rule,0),weight=at(rule,1);
    const vx=at(rule,2),vy=at(rule,3),vz=at(rule,4);
    const px=turn(vx,vy,vz,qx,qy,qz,qw);
    const py=turn(vy,vz,vx,qy,qz,qx,qw);
    const pz=turn(vz,vx,vy,qz,qx,qy,qw);
    const seam=<i32>at(rule,5);
    const start:i32=kind==SLEEVE||kind==HAIR?0:2;
    const limb:f64=kind==HAIR?1.98:kind==DRAPE?1.3:kind==SLEEVE?1.5:1.75;
    const body:f64=kind==HAIR?1.22:kind==DRAPE?1.27:1.;
    const ox=at(n,3),oy=at(n,4),oz=at(n,5);
    let x=ox,y=oy,z=oz;
    if(second){x+=at(n,0);y+=at(n,1);z+=at(n,2);}
    for(let pass=0;pass<2;pass++){
      const bx=x,by=y,bz=z;
      for(let j=start;j<count;j++){
        if(j==1&&kind!=SLEEVE)continue;
        const wrap=kind==DRAPE&&j>=leg&&((j-leg)&1)==0;
        const s=segments+<usize>j*160;
        if(!wrap&&(x<at(s,9)||x>at(s,10)||y<at(s,11)||y>at(s,12)||z<at(s,13)||z>at(s,14)))continue;
        const radius=at(s,3);
        if(radius<=0.)continue;
        const dx=at(s,4),dy=at(s,5),dz=at(s,6);
        let ax=x-at(s,0),ay=y-at(s,1),az=z-at(s,2);
        const u=(ax*dx+ay*dy+az*dz)/at(s,7),t=sat(u);
        ax-=dx*t;ay-=dy*t;az-=dz*t;
        const arm=j>=2&&j<leg,cuff=arm&&kind==SLEEVE&&j==seam;
        let r=(radius+(at(s,8)-radius)*t)*(arm?limb:body);
        if(j==0&&kind==HAIR)r=min<f64>(r,at(rule,9)+h*.009);
        if(cuff)r=min<f64>(r,at(rule,9));
        if(arm&&kind==DRAPE){
          const d=ax*px+ay*py+az*pz,span=ax*ax+ay*ay+az*az-d*d;
          if(span<r*r&&d<r*1.8){
            const target=-Math.sqrt(max<f64>(0.,r*r-span));
            if(d>target){
              const fade=sat((r*1.8-d)/r)*sat((r*r-span)/(r*r*.32));
              const amount=(target-d)*fade*weight;
              x+=px*amount;y+=py*amount;z+=pz*amount;
            }
          }
        }else if(cuff){
          const rx=at(rule,6),ry=at(rule,7),rz=at(rule,8);
          const a=at(s,15),b=at(s,16),c=at(s,17),w=at(s,18);
          const nx=turn(rx,ry,rz,a,b,c,w),ny=turn(ry,rz,rx,b,c,a,w),nz=turn(rz,rx,ry,c,a,b,w);
          const d=ax*nx+ay*ny+az*nz;
          if(d<r){
            const amount=min<f64>(h*.026,r-d)*weight;
            x+=nx*amount;y+=ny*amount;z+=nz*amount;
          }
        }else if(wrap){
          const d=ax*px+ay*py+az*pz;
          if(d<r){
            const fade=sat(1.-max<f64>(0.,max<f64>(-u,u-1.))*6.);
            const lateral=sat((h*.2-Math.sqrt(ax*ax+ay*ay+az*az))/(h*.075));
            const amount=min<f64>(h*.07,r-d)*weight*lateral*fade;
            x+=px*amount;y+=py*amount;z+=pz*amount;
          }
        }else{
          const d=ax*ax+ay*ay+az*az;
          if(d>=r*r)continue;
          if(d>1.e-12){
            const amount=weight*(r/Math.sqrt(d)-1.);
            x+=ax*amount;y+=ay*amount;z+=az*amount;
          }else{
            const amount=weight*r;
            x+=px*amount;y+=py*amount;z+=pz*amount;
          }
        }
      }
      if(bx==x&&by==y&&bz==z)break;
    }
    if(!second)store<u8>(rule+80,<u8>(x==ox&&y==oy&&z==oz));
    x-=ox;y-=oy;z-=oz;
    if(second){
      x=at(n,0)+(x-at(n,0))*.55;
      y=at(n,1)+(y-at(n,1))*.55;
      z=at(n,2)+(z-at(n,2))*.55;
    }
    const length=Math.sqrt(x*x+y*y+z*z),inv=length==0.?1.:1./length;
    const reach:f64=second?(kind==DRAPE?.104:.058):(kind==DRAPE?.097:.052);
    const size=min<f64>(length,h*reach);
    store<f64>(n,x*inv*size);store<f64>(n+8,y*inv*size);store<f64>(n+16,z*inv*size);
  }
}
