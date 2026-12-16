import { reelPlan } from '../core/reel.js';
import { renderFlowPng } from './shot-flow.js';
import { timecode } from './reel-render.js';

// A single offline HTML file. A poster and a flattened node diagram are the
// entire payload. No mesh, project, disk location, audio or network request.
export async function renderNodeAtlas(renderer,reel,{signal,onShot}={}){
  const plan=reelPlan(reel),canvas=document.createElement('canvas'),items=[];
  let total=0;
  for(const cut of plan.cuts){
    signal?.throwIfAborted();
    const p=await renderer.draw(reel,plan,cut.poster,{target:canvas,max:1280});
    const model={...reel.clips[cut.index].model,seconds:p.seconds};
    const image=canvas.toDataURL('image/png');
    const nodes=await renderFlowPng(model,{dataUrl:image},renderer.stats());
    total+=image.length+nodes.length;
    if(total>168*1024*1024)throw Error('节点册超过 168 MiB，请将组片分段后再导出。');
    items.push({name:cut.name,image,nodes,frame:p.frame,sourceFps:cut.sourceFps,at:timecode(cut.poster,plan.fps)});
    onShot?.(cut);
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  signal?.throwIfAborted();
  // Only fixed program text is executable. The data block also escapes '<'
  // so a project label can never terminate the script element.
  const data=JSON.stringify(items).replaceAll('<','\\u003c');
  return `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Particle Studio · 镜头节点册</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#080d13;color:#e1eaf2;font:14px/1.45 "Segoe UI","Microsoft YaHei UI",sans-serif}
main{max-width:2300px;height:100dvh;margin:auto;display:grid;grid-template-rows:auto minmax(0,1fr) auto auto;gap:12px;padding:0 2vw 12px}
header,nav,section{display:flex;align-items:center;gap:12px}header,section{padding:11px 0;border-bottom:1px solid #293442}
h1{font-size:17px;margin:0}small{color:#94a7ba;font-size:12px}button,a{cursor:pointer;background:transparent;border:1px solid #344455;border-radius:4px;font:inherit;padding:6px 12px;color:#b2c3d2;text-decoration:none}
button:hover,a:hover{border-color:#71acb1}button[aria-pressed=true]{color:#aeead7;background:#183632;border-color:#35675e}
header a,section span{margin-left:auto}header a{color:#9ee3cd}nav{gap:4px;margin-left:18px}
#plate{border:0;padding:0;display:block;min-height:0;height:100%;cursor:zoom-in}
#plate img{width:100%;height:100%;display:block;object-fit:contain}
section span{color:#96dec8;font:15px Consolas,monospace}section strong{max-width:45%;text-overflow:ellipsis;white-space:nowrap;overflow:hidden}
#rail{display:flex;gap:10px;overflow:auto;scrollbar-color:#355766 transparent;scrollbar-width:thin;padding:2px 0}
#rail button{flex:1 0 102px;max-width:180px;background:none;text-align:left;border:none;padding:4px;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#rail img{display:block;width:100%;aspect-ratio:2;object-fit:contain;border-radius:3px;margin-bottom:6px;background:#0e1922;opacity:.65}
#rail button[aria-current=true]{color:#a2ead7}#rail button[aria-current=true] img,#rail button:hover img{opacity:1;outline:1px solid #88d3be}
@media(max-width:850px){header small,#tip{display:none}nav{margin-left:0}button,a{padding:6px 8px}header,section{gap:5px}}
@media(max-width:710px) and (orientation:portrait){main{height:auto;padding:0 8px 8px;gap:6px}#plate{height:auto;aspect-ratio:16/9}
header{flex-wrap:wrap}nav{order:3;width:100%}nav button{flex:1}#rail{display:grid;grid-template-columns:1fr 1fr}#rail button{max-width:none}
section{font-size:12px}section span{font-size:11px}section strong{max-width:29%}}
@media(max-height:590px){#rail img{display:none}main{gap:3px}header,section{padding:4px 0}}
</style></head>
<body><main>
<header><h1>镜头节点册</h1><small>Particle Studio　/　${items.length} 镜　·　${+plan.duration.toFixed(2)} 秒　·　${plan.fps} fps</small>
<nav><button id="nodes">节点布局</button><button id="image">成片帧</button></nav><a id="save" download>下载原图 ↓</a></header>
<a id="plate" title="在浏览器中查看原图"><img alt="镜头节点图"></a>
<section><strong></strong><small id="tip">← → 换镜　·　1 / 2 切换视图　·　数据为导出时的快照</small>
<span></span><button id="back" aria-label="上一镜">‹</button><button id="next" aria-label="下一镜">›</button></section>
<div id="rail"></div></main>
<script id="source" type="application/json">${data}</script>
<script>
const $=id=>document.getElementById(id),items=JSON.parse($('source').textContent);$('source').remove();
let index=0,which='nodes';
const buttons=items.map((s,i)=>{
 const b=document.createElement('button'),img=new Image();img.src=s.image;img.alt='';b.append(img,s.name);b.onclick=()=>show(i);$('rail').append(b);return b;
});
function show(i,k=which){
 which=k;index=(i+items.length)%items.length;
 const shot=items[index],img=document.querySelector('#plate img');img.src=shot[k];img.alt=shot.name;
 $('save').href=img.src;$('save').download=shot.name+'·F'+shot.frame+(k==='nodes'?'·节点':'·成片')+'.png';
 document.querySelector('section strong').textContent=shot.name;
 document.querySelector('section span').textContent='F'+shot.frame+'　/　'+shot.at;
 buttons.forEach((b,j)=>b.setAttribute('aria-current',String(j===index)));
 for(const name of ['nodes','image'])$(name).setAttribute('aria-pressed',String(name===k));
 if(matchMedia('(max-width:710px) and (orientation:portrait)').matches)scrollTo(0,0);
 else buttons[index].scrollIntoView({inline:'nearest',block:'nearest'});
}
$('plate').onclick=()=>{
 const win=window.open('about:blank','_blank');
 if(win){win.opener=null;win.document.title=items[index].name;win.document.body.style.cssText='margin:0;background:#080d13';win.document.body.append(document.querySelector('#plate img').cloneNode());}
};
$('back').onclick=()=>show(index-1);$('next').onclick=()=>show(index+1);
$('nodes').onclick=()=>show(index,'nodes');$('image').onclick=()=>show(index,'image');
addEventListener('keydown',e=>{
 if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();show(index+(e.key==='ArrowRight'?1:-1));}
 if(e.key==='1'||e.key==='2')show(index,e.key==='1'?'nodes':'image');
});
show(0);
</script></body></html>`;
}
