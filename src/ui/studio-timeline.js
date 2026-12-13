import { Minus, Plus } from 'lucide';
import { button } from './studio-controls.js';

// The timeline is a scrollable view of the frame lattice. Magnification changes
// the drawing only, never authored seconds, animation duration or export fps.
export function createTimelineNavigator({ dock, wrap, markers, getGrid, getTime, seek, ticks, dragging }) {
  const scroller=document.createElement('div');
  scroller.className='studio-time-scroll';
  scroller.title='点击或拖动定位 · Alt + 滚轮缩放 · 滚轮横移';
  wrap.before(scroller);
  scroller.append(wrap);
  const nav=document.createElement('div');
  nav.className='studio-scale';
  const out=button('time-out','缩小时间轴',()=>zoomBy(.5),Minus);
  const fit=button('time-fit','适配全部帧',()=>zoomBy(0));
  const more=button('time-in','放大时间轴',()=>zoomBy(2),Plus);
  nav.append(out,fit,more);
  dock.querySelector('.workspace-current-time').before(nav);
  let zoom=1, lastFrames=0, scrub=null;
  const fraction=time=>(getGrid().frameAt(time)-1)/Math.max(1,getGrid().frames-1);
  const position=time=>14+fraction(time)*markers.clientWidth;
  const maxZoom=()=>Math.max(1,Math.ceil((getGrid().frames-1)*28/Math.max(1,scroller.clientWidth)));
  function updateButtons() {
    fit.textContent=zoom===1?'全片':Number(zoom.toFixed(1))+'×';
    more.disabled=zoom>=maxZoom();
    out.disabled=zoom<=1;
  }
  function changeZoom(value,anchor,pixel) {
    if (dragging() || !scroller.clientWidth) return;
    zoom=Math.max(1,Math.min(value,maxZoom()));
    wrap.style.width=zoom*100+'%';
    scroller.scrollLeft=14+markers.clientWidth*anchor-pixel;
    updateButtons();
    ticks();
    cluster();
  }
  function zoomBy(amount) {
    changeZoom(amount*zoom,fraction(getTime()),scroller.clientWidth/2);
  }
  function reveal(time) {
    if (zoom===1 || !scroller.clientWidth || dragging() || scrub) return;
    const x=position(time),left=scroller.scrollLeft;
    if (x<left+6 || x>left+scroller.clientWidth-6) scroller.scrollLeft=x-scroller.clientWidth/2;
  }
  function cluster() {
    if (dragging())return;
    markers.querySelectorAll('.timeline-cluster').forEach(item=>item.remove());
    const width=markers.clientWidth;
    if (!width)return;
    const grid=getGrid();
    const spacing=width/Math.max(1,grid.frames-1);
    const tracks={camera:'相机',parameter:'参数',video:'视频'};
    const buckets=new Map();
    for (const marker of markers.querySelectorAll('[data-timeline-marker-type]')) {
      marker.hidden=false;
      if(spacing>=9)continue;
      const type=marker.dataset.timelineMarkerType;
      const frame=grid.frameAt(Number(marker.dataset.timelineTime));
      if(!buckets.has(type))buckets.set(type,[]);
      buckets.get(type).push({frame,marker});
    }
    for (const [type,items] of buckets) {
      items.sort((a,b)=>a.frame-b.frame);
      for(let i=0;i<items.length;) {
        let j=i+1;
        while(j<items.length && (items[j].frame-items[j-1].frame)*spacing<9)j++;
        if(j-i>1) {
          const start=items[i].frame, last=items[j-1].frame;
          const midpoint=(start+last)/2;
          for(let k=i;k<j;k++)items[k].marker.hidden=true;
          const summary=document.createElement('button');
          summary.type='button';
          summary.dataset.timelineCluster=type;
          summary.textContent=String(j-i);
          summary.className='timeline-cluster '+type+'-cluster';
          summary.style.left=((midpoint-1)/Math.max(1,grid.frames-1))*100+'%';
          summary.title=tracks[type]+' · F'+start+'–'+last+' · 点击展开 '+(j-i)+' 个关键帧';
          summary.setAttribute('aria-label',summary.title);
          const expand=()=>{
            const target=grid.timeAt(start);
            const factor=Math.ceil((grid.frames-1)*17/scroller.clientWidth);
            seek(target);
            changeZoom(Math.max(zoom,factor),fraction(target),scroller.clientWidth*.32);
          };
          // Expand on press, before a pointer move can reach a hidden key.
          summary.addEventListener('pointerdown',event=>{
            event.stopPropagation();
            if(event.button!==0)return;
            event.preventDefault();expand();
          });
          summary.addEventListener('click',event=>{if(!event.detail)expand();});
          markers.append(summary);
        }
        i=j;
      }
    }
  }
  function refresh() {
    const n=getGrid().frames;
    if(n!==lastFrames) {
      lastFrames=n;
      zoom=1;
      wrap.style.width='100%';
      scroller.scrollLeft=0;
      ticks();
    }
    updateButtons();cluster();
    reveal(getTime());
  }
  scroller.addEventListener('wheel',e=>{
    if (e.altKey || e.ctrlKey) {
      e.preventDefault();
      const delta=e.deltaY || e.deltaX;
      if(!delta)return;
      const rect=markers.getBoundingClientRect();
      const anchor=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width));
      changeZoom(zoom*(delta<0?1.5:2/3),anchor,e.clientX-scroller.getBoundingClientRect().left);
    } else if(zoom!==1) {
      e.preventDefault();
      scroller.scrollLeft+=e.deltaX || e.deltaY;
    }
  },{passive:false});
  function scrubTo(e) {
    const rect=markers.getBoundingClientRect();
    const grid=getGrid();
    seek(grid.timeAt(1+(e.clientX-rect.left)/rect.width*(grid.frames-1)));
  }
  wrap.addEventListener('pointerdown',e=>{
    if(e.button || dragging() || e.target.closest('button, input'))return;
    e.preventDefault();
    wrap.setPointerCapture(e.pointerId);
    scrub=e.pointerId;
    scrubTo(e);
  });
  wrap.addEventListener('pointermove',e=>{if(e.pointerId===scrub)scrubTo(e);});
  wrap.addEventListener('lostpointercapture',e=>{if(e.pointerId===scrub)scrub=null;});
  new ResizeObserver(()=>{
    if(!scroller.clientWidth)return;
    ticks();refresh();
  }).observe(scroller);
  return { refresh, reveal, reset:()=>zoomBy(0) };
}
