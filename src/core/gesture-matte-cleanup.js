// Clean a bounded-resolution difference key. A closed low-contrast region on
// the back of a white glove is foreground; a path through to the exterior (for
// example between two spread fingers) must stay open. A blur alone loses both.
export class MatteCleanup {
  constructor(width,height) {
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>960||height>960)
      throw Error('遮挡分析尺寸无效。');
    const n=width*height;
    this.width=width;
    this.height=height;
    this.rgba=new Uint8Array(n*4);
    this.mask=new Uint8Array(n);
    // A row can hold at most ceil(width/2) separate runs of one colour.
    this.runs=new Int32Array(n+height);
    this.scratch=new Uint8Array(n);
  }

  threshold(){
    const {width:w,height:h,rgba,mask}=this;
    const pitch=4*w;
    for(let y=0,k=0;y<h;y++){
      const top=y>0?pitch:0,down=y+1<h?pitch:0;
      const limit=.51*255*(1+(top?1:0)+(down?1:0));
      let a=0,b=0;
      for(let x=0,j=y*pitch;x<w;x++,j+=4){
        const c=rgba[j]+(top?rgba[j-top]:0)+(down?rgba[j+down]:0);
        if(x)mask[k++]=a+b+c>=limit*(x===1?2:3)?1:0;
        a=b;b=c;
      }
      mask[k++]=a+b>=limit*(w>1?2:1)?1:0;
    }
  }

  // Expand contiguous spans instead of testing a full kernel at each pixel.
  // Growing the black regions erodes white without padding the frame border.
  expand(value,radius){
    const {mask, scratch, width:w, height:h}=this;
    scratch.fill(1-value);
    for(let y=0;y<h;y++){
      const base=y*w;
      for(let x=0;x<w;){
        if(mask[base+x]!==value){x++;continue;}
        const left=Math.max(0,x-radius);
        do{x++;}while(x<w&&mask[base+x]===value);
        const right=Math.min(w,x+radius),last=Math.min(h-1,y+radius);
        for(let j=Math.max(0,y-radius);j<=last;j++)scratch.fill(value,j*w+left,j*w+right);
      }
    }
    mask.set(scratch);
  }

  // White regions use eight-connectivity. Black regions use four-connectivity,
  // so a diagonal line of solid foreground remains a closed contour.
  removeSmall(value,limit) {
    const {width:w,mask,runs,scratch:seen}=this,n=mask.length;
    seen.fill(0);
    let count,area,open;
    function visit(i){
      const row=i-i%w,end=row+w;
      let left=i,right=i+1;
      while(left>row&&mask[left-1]===value)left--;
      while(right<end&&mask[right]===value)right++;
      if(left===row||right===end||row===0||end===n)open=true;
      runs[count++]=left;runs[count++]=right;
      area+=right-left;
      seen.fill(1,left,right);
      return right;
    }
    for(let i=0;i<n;i++){
      if(seen[i]||mask[i]!==value)continue;
      count=area=0;open=false;
      visit(i);
      for(let h=0;h<count;h+=2){
        let left=runs[h],right=runs[h+1];
        if(value&&left%w)left--;
        if(value&&right%w)right++;
        for(let d=-w;d<=w;d+=2*w){
          const last=right+d;
          if(left+d<0||last>n)continue;
          for(let j=left+d;j<last;){
            if(!seen[j]&&mask[j]===value)j=visit(j);
            else j++;
          }
        }
      }
      if(area<=limit&&(value||!open)){
        for(let h=0;h<count;h+=2)mask.fill(1-value,runs[h],runs[h+1]);
      }
    }
  }

  process(){
    const {width,height,mask}=this;
    const r=Math.max(1,Math.round(4.5*Math.max(width,height)/960));
    this.threshold();
    this.expand(0,1);this.expand(1,1);
    this.removeSmall(1,Math.max(10,mask.length*.00076));
    this.expand(1,r);this.expand(0,r);
    this.removeSmall(0,mask.length*.021);
    for(let i=0;i<mask.length;i++)mask[i]*=255;
    return mask;
  }
}
