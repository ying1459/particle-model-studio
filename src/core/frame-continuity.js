// A bounded streaming monitor of pre-encode frames. Keep native-pixel
// neighbourhoods, not a history of full RGBA frames. These are places for
// an editor to *inspect*, never an automatic correction or an aesthetic score.
const side=40,area=side*side;
const round=x=>Number(x.toFixed(4));

// Coarse SAD at two scales, then a subpixel search on the winning block.
// Half-pixel comparisons avoid punishing a clean translating edge
// just because a camera moves by a fraction of a pixel per frame.
function residual(current,prev,center){
  const distance=(dx,dy,coarse)=>{
    const offset=dy*side+dx;
    let sum=0;
    for(let y=-6;y<=6;y+=3){
      const start=center+y*side;
      for(let x=-6;x<=6;x+=3){
        const p=start+x,q=p+offset;
        if(coarse)sum+=Math.abs(current[p]+current[p+1]+current[p+side]+current[p+side+1]-
          (prev[q]+prev[q+1]+prev[q+side]+prev[q+side+1]));
        else sum+=Math.abs(current[p]-prev[q]);
      }
    }
    return sum*(coarse?.01:.04);
  };
  let best=distance(0,0,false),u=0,v=0;
  if(best<.85)return best;
  let coarse=distance(0,0,true);
  for(let y=-10;y<=10;y+=2)for(let x=-10;x<=10;x+=2){
    const d=distance(x,y,true);
    if(d<coarse){coarse=d;u=x;v=y;}
  }
  const i0=u,j0=v;
  u=v=0;
  for(let j=j0-1;j<=j0+1;j++)for(let i=i0-1;i<=i0+1;i++){
    const d=distance(i,j,false);
    if(d<best){best=d;u=i;v=j;}
  }
  if(best<.85)return best;
  for(let iy=-1;iy<=1;iy++)for(let ix=-1;ix<=1;ix++){
    if(!ix&&!iy)continue;
    let sum=0;
    for(let y=-6;y<=6;y+=3)for(let x=-6;x<=6;x+=3){
      const p=center+y*side+x,q=p+u+v*side;
      sum+=Math.abs(current[p]*4-(prev[q]+prev[q+ix]+prev[q+iy*side]+prev[q+ix+iy*side]));
    }
    best=Math.min(best,sum*.01);
  }
  return best;
}

export function frameContinuity(width,height,fps,{channels=4,bottomUp=true}={}){
  if(![width,height,fps].every(Number.isInteger)||width<side||height<side||fps<1||![1,4].includes(channels))
    throw Error('画幅或采样格式无效。');
  const nx=Math.min(14,Math.floor(width/side)),ny=Math.min(9,Math.floor(height/side));
  const boxes=[];
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
    const x=Math.floor((i+.5)*width/nx),y=Math.floor((j+.5)*height/ny);
    boxes.push({x,y});
  }
  let current=new Uint8Array(boxes.length*area),previous=new Uint8Array(current.length);
  let frames=0,prior=0,change=0,nearBlack=0,nearWhite=0,firstBlack=0,firstWhite=0;
  let held=0,longest=0,heldEnd=0,flashes=0,flashFrame=0,flashDelta=0;
  let max=-1,peakFrame=0,worst,accumulated=0;
  const local=new Float64Array(boxes.length),highest=new Float64Array(boxes.length);
  const scores=[];
  function push(data){
    if(data.length!==width*height*channels)throw Error('逐帧检查尺寸不符。');
    let ySum=0,diff=0,score=0,high=-1;
    let location;
    for(let i=0;i<boxes.length;i++){
      const {x,y}=boxes[i];
      let k=i*area;
      for(let j=y-side/2;j<y+side/2;j++){
        let index=((bottomUp?height-j-1:j)*width+x-side/2)*channels;
        for(let b=0;b<side;b++,index+=channels){
          const l=channels===1?data[index]:(54*data[index]+183*data[index+1]+19*data[index+2]+128)>>8;
          ySum+=l;diff+=Math.abs(previous[k]-l);current[k++]=l;
        }
      }
      if(frames){
        const d=residual(current,previous,i*area+(side+1)*(side>>1));
        score+=d;local[i]+=d;highest[i]=Math.max(highest[i],d);
        if(d>high){high=d;location=[round(x/width),round(y/height)];}
      }
    }
    const mean=ySum/(255*current.length),delta=mean-prior;
    diff/=current.length;score/=boxes.length;
    frames++;
    if(mean<.02){nearBlack++;firstBlack||=frames;}
    if(mean>.98){nearWhite++;firstWhite||=frames;}
    if(frames>1){
      held=diff<.07?held+1:0;
      if(held>longest){longest=held;heldEnd=frames;}
      if(frames>2&&delta*change<0&&Math.min(Math.abs(change),Math.abs(delta))>.032){
        const swing=Math.min(Math.abs(change),Math.abs(delta));
        flashes++;
        if(swing>flashDelta){flashDelta=swing;flashFrame=frames-1;}
      }
      if(score>max){max=score;peakFrame=frames;worst=location;}
      accumulated+=score;scores.push(score);
    }
    const tmp=current;current=previous;previous=tmp;
    prior=mean;change=delta;
    return {frame:frames,mean:round(mean),change:frames>1?round(diff):0,residual:round(score)};
  }
  function summary(){
    const sorted=scores.slice().sort((a,b)=>a-b);
    const n=Math.max(1,scores.length);
    return {frames,patches:boxes.length,nearBlack,firstBlack,nearWhite,firstWhite,
      longestHold:longest?{start:heldEnd-longest,end:heldEnd,seconds:round(longest/fps)}:null,
      brightnessReversals:flashes,flashFrame,
      residual:{mean:round(accumulated/n),p95:round(sorted[Math.floor(.95*sorted.length)]||0),
        peak:round(Math.max(0,max)),frame:peakFrame,region:worst||null}};
  }
  function regions(){
    return boxes.map(({x,y},i)=>({uv:[round(x/width),round(y/height)],
      mean:round(local[i]/Math.max(1,frames-1)),peak:round(highest[i])}));
  }
  return {push,summary,regions};
}
