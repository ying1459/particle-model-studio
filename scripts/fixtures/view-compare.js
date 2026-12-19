// Separate from timing: a readback forces GPU synchronization. Never
// persist the pixels, just measure the same-time errors vs the native pass.
// The subject region follows projected handles, not a saved camera crop.
export async function compareViews({fps,frames}){
  const canvas=document.querySelector('.mw-stage canvas'),gl=canvas.getContext('webgl2');
  const read=()=>particleStudio.getModelingStats(),tick=()=>new Promise(requestAnimationFrame);
  const slider=document.querySelector('#modelTimeline'),play=document.querySelector('[data-studio-action="model-play"]');
  const {width:w,height:h}=canvas,draw=gl.drawElements;
  let pixels,requested=false;
  gl.drawElements=function(...args){
    const result=draw.apply(this,args);
    if(requested&&!gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)){
      if(w!==canvas.width||h!==canvas.height)throw Error('Preview size changed during comparison');
      pixels=new Uint8Array(w*h*4);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      requested=false;
    }
    return result;
  };
  async function capture(){
    requested=true;
    for(let i=0;i<100&&requested;i++)await tick();
    const {preview,error,posePoints}=read();
    if(requested||error||preview.live||preview.cached||!Number.isFinite(preview.time))throw Error(error||'Missing native-size draw');
    return {pixels,...preview,posePoints};
  }
  function framing(points){
    if(!points?.length)return;
    const box=canvas.getBoundingClientRect(),x=[],y=[];
    for(const p of points){
      x.push(w*(p.x-box.left)/box.width);
      y.push(h*(box.bottom-p.y)/box.height);
    }
    const pad=Math.max(8,(Math.max(...y)-Math.min(...y))*.17);
    const left=Math.max(0,Math.floor(Math.min(...x)-pad)),bottom=Math.max(0,Math.floor(Math.min(...y)-pad));
    const right=Math.min(w,Math.ceil(Math.max(...x)+pad)),top=Math.min(h,Math.ceil(Math.max(...y)+pad));
    if(right>left&&top>bottom)return [left,bottom,right,top];
  }
  function compare(a,b,[x0,y0,x1,y1]){
    let sum=0,sumSq=0,count=0,max=0,changed=0,g0=0,g1=0,blocks=0,total=0;
    const hist=new Uint32Array(256);
    for(let j=y0;j<y1;j+=8)for(let i=x0;i<x1;i+=8){
      let l=0,r=0,ll=0,rr=0,lr=0,n=0;
      const endX=Math.min(x1,i+8),endY=Math.min(y1,j+8);
      for(let y=j;y<endY;y++)for(let x=i;x<endX;x++){
        const k=4*(x+w*y);
        const u=.2126*a[k]+.7152*a[k+1]+.0722*a[k+2];
        const v=.2126*b[k]+.7152*b[k+1]+.0722*b[k+2];
        l+=u;r+=v;ll+=u*u;rr+=v*v;lr+=u*v;n++;
        for(let z=k;z<k+3;z++){
          const d=Math.abs(a[z]-b[z]);
          if(d)changed++;
          if(x>x0){g0+=Math.abs(a[z-4]-a[z]);g1+=Math.abs(b[z-4]-b[z]);}
          if(y>y0){g0+=Math.abs(a[z-4*w]-a[z]);g1+=Math.abs(b[z-4*w]-b[z]);}
          count++;max=Math.max(max,d);sum+=d;sumSq+=d*d;hist[d]++;
        }
      }
      l/=n;r/=n;lr=lr/n-l*r;ll=ll/n-l*l;rr=rr/n-r*r;
      total+=n*(2*l*r+6.5025)*(2*lr+58.5225)/((l*l+r*r+6.5025)*(ll+rr+58.5225));
      blocks+=n;
    }
    const quant=p=>{let s=0;for(let i=0;i<256;i++)if((s+=hist[i])>=p*count)return i;};
    const number=v=>+v.toFixed(6);
    return {mae:number(sum/count),rms:number(Math.sqrt(sumSq/count)),max,p95:quant(.95),p99:quant(.99),
      fraction:number(changed/count),lumaSSIM8:number(total/blocks),gradientRatio:g1?number(g0/g1):null};
  }
  const pairs=[],batch=[];
  try{
    play.click();
    for(const fraction of [.043,.049,.059,.076,.094]){
      const time=Math.min(13,fraction*frames/fps);
      const start=performance.now();
      while(read().preview.time<time){
        if(performance.now()-start>18000||!read().playing)throw Error('Interrupted playback');
        await tick();
      }
      const shot=await capture();
      if(!shot.stage)throw Error('Expected live scene transport');
      batch.push(shot);
    }
    play.click();await tick();await tick();
    for(const shot of batch){
      slider.value=Math.round(shot.time*fps)+1;
      slider.dispatchEvent(new Event('input',{bubbles:true}));
      const still=await capture();
      if(still.stage||Math.abs(still.time-shot.time)>1e-6)throw Error('Different reference sample');
      const region=framing(shot.posePoints);
      pairs.push({frame:+slider.value,time:shot.time,all:compare(shot.pixels,still.pixels,[0,0,w,h]),
        region,subject:region&&compare(shot.pixels,still.pixels,region)});
    }
    return {w,h,pairs,glError:gl.getError()};
  }finally{
    gl.drawElements=draw;
    slider.dispatchEvent(new Event('change',{bubbles:true}));
  }
}
