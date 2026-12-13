// Studio CPU SIMD kernel. All buffers are owned and bounded by neural-step.js.
// Process a tile of four vertices by eight channels, reusing each set of
// network weights immediately. The 3-channel heads use a small scalar tail.
export function linear(
  src:usize, weights:usize, bias:usize, dst:usize, rows:i32, inputs:i32, outputs:i32
):void {
  const strideIn:usize=inputs*4, strideOut:usize=outputs*4;
  let row:i32=0;
  if((outputs&7)==0) {
    for(;row+3<rows;row+=4) {
      const a=src+<usize>row*strideIn, b=a+strideIn,c=b+strideIn,d=c+strideIn;
      const o=dst+<usize>row*strideOut;
      for(let j:usize=0;j<strideOut;j+=32) {
        let a0=v128.load(bias+j),a1=v128.load(bias+j+16);
        let b0=a0,b1=a1,c0=a0,c1=a1,d0=a0,d1=a1;
        let w=weights+j;
        for(let k:usize=0;k<strideIn;k+=4){
          const left=v128.load(w), right=v128.load(w+16);
          const fa=f32x4.splat(load<f32>(a+k)), fb=f32x4.splat(load<f32>(b+k));
          const fc=f32x4.splat(load<f32>(c+k)), fd=f32x4.splat(load<f32>(d+k));
          a0=f32x4.add(a0,f32x4.mul(left,fa));a1=f32x4.add(a1,f32x4.mul(right,fa));
          b0=f32x4.add(b0,f32x4.mul(left,fb));b1=f32x4.add(b1,f32x4.mul(right,fb));
          c0=f32x4.add(c0,f32x4.mul(left,fc));c1=f32x4.add(c1,f32x4.mul(right,fc));
          d0=f32x4.add(d0,f32x4.mul(left,fd));d1=f32x4.add(d1,f32x4.mul(right,fd));
          w+=strideOut;
        }
        v128.store(o+j,a0);v128.store(o+j+16,a1);
        v128.store(o+j+strideOut,b0);v128.store(o+j+16+strideOut,b1);
        v128.store(o+j+strideOut*2,c0);v128.store(o+j+16+strideOut*2,c1);
        v128.store(o+j+strideOut*3,d0);v128.store(o+j+16+strideOut*3,d1);
      }
    }
  }
  for(;row<rows;row++){
    const s=src+<usize>row*strideIn;
    for(let j:usize=0;j<strideOut;j+=4){
      let value=load<f32>(bias+j);
      for(let k:usize=0;k<strideIn;k+=4)
        value+=load<f32>(s+k)*load<f32>(weights+(k>>2)*strideOut+j);
      store<f32>(dst+<usize>row*strideOut+j,value);
    }
  }
}
