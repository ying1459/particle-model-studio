// Pure DOM overlay, never part of the rendered shot or the project.
export function viewCompass(stage,align){
  const el=document.createElement('div');
  el.className='mw-compass';
  el.setAttribute('role','group');
  el.setAttribute('aria-label','查看方向');
  const axes=[];
  for(let i=0;i<3;i++){
    const ray=document.createElement('span');
    ray.className='mw-compass-ray';
    const dots=[-1,1].map(side=>{
      const dot=document.createElement('button');
      dot.type='button';
      dot.title=dot.ariaLabel=[['左视','右视'],['仰视','俯视'],['后视','正视']][i][side>0?1:0]+' · 保持当前中心';
      if(side>0)dot.textContent='XYZ'[i];
      dot.dataset.side=side;
      dot.onclick=()=>align(i,side);
      el.append(dot);
      return dot;
    });
    el.append(ray);
    const color=['#f38888','#89d99f','#77b6fc'][i];
    for(const part of [ray,...dots])part.style.setProperty('--axis',color);
    axes.push({ray,dots});
  }
  el.hidden=true;
  stage.append(el);
  return {
    show(visible){el.hidden=!visible;},
    update(matrix){
      for(let i=0;i<3;i++){
        const {ray,dots}=axes[i];
        const x=matrix[i]*28,y=-matrix[4+i]*28,z=matrix[8+i];
        ray.style.transform='rotate('+Math.atan2(y,x)+'rad) scaleX('+Math.hypot(x,y)+')';
        for(const [index,button] of dots.entries()){
          const side=index?1:-1;
          button.style.transform='translate('+side*x+'px,'+side*y+'px)';
          button.style.zIndex=String(12+Math.round(10*z*side));
        }
      }
    }
  };
}
