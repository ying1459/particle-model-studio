const mix=(a,b,t)=>a+(b-a)*t;
const smooth=t=>t*t*(3-2*t);
export function rng(seed){
  let state=seed|0;
  return ()=>{
    let x=state=state+0x6D2B79F5|0;
    x=Math.imul(x^x>>>15,x|1);
    x^=x+Math.imul(x^x>>>7,x|61);
    return ((x^x>>>14)>>>0)/4294967296;
  };
}
// Permanent gradient field per seed. No wall-clock or evaluation-order state.
export function noiseField(seed){
  const random=rng(seed),gx=new Float32Array(4096),gz=new Float32Array(4096);
  for(let i=0;i<gx.length;i++){
    const a=random()*Math.PI*2;
    gx[i]=Math.cos(a);gz[i]=Math.sin(a);
  }
  function dot(i,j,x,z){
    const key=Math.imul(i,374761393)+Math.imul(j,668265263)|0;
    const n=Math.imul(key^key>>>13,1274126177)>>>20;
    return x*gx[n]+z*gz[n];
  }
  return (x,z)=>{
    const i=Math.floor(x),j=Math.floor(z),u=x-i,v=z-j;
    const a=smooth(u),b=smooth(v);
    return 1.65*mix(mix(dot(i,j,u,v),dot(i+1,j,u-1,v),a),mix(dot(i,j+1,u,v-1),dot(i+1,j+1,u-1,v-1),a),b);
  };
}
