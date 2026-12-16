import { Color, Matrix4, Quaternion, Euler, Vector3, MathUtils } from 'three';
import { outerTransforms, localMatrix } from './array-transforms.js';
import { drawings } from './legacy-drawings.js';
import { resolveAssembly } from '../core/assembly-kit.js';
import { MODEL_LIMIT, makeModelObject, normalizeModelingRecipe } from '../core/modeling-recipe.js';
import { objectLinks } from '../core/scene-links.js';

const clean=n=>+n.toFixed(8);
const colorHex=c=>'#'+new Color(c).getHexString();
const v3=point=>new Vector3(...point);
const message='部件存在非均匀缩放与旋转产生的剪切，无法保持形状。请先使用等比缩放。';
export function unpackMode(o){
  if(!o)return '';
  if(o.repeat?.length||o.scatter||o.along)return 'array';
  if(o.type==='assembly')return 'component';
  if(Object.hasOwn(drawings,o.type))return 'drawing';
  return '';
}
export function canExtractOne(o){
  return !o.along&&!o.scatter&&o.repeat?.length===1&&!o.repeat[0].angle&&o.repeat[0].count>1;
}
// Reject shear instead of flattening it into a silently different model.
function withTransform(o,matrix){
  const p=new Vector3(),q=new Quaternion(),s=new Vector3();
  matrix.decompose(p,q,s);
  const trs=new Matrix4().compose(p,q,s);
  if(trs.elements.some((v,i)=>!Number.isFinite(v)||Math.abs(v-matrix.elements[i])>1e-6))throw Error(message);
  const position=p.toArray().map(clean),scale=s.toArray().map(clean);
  if(position.some(v=>Math.abs(v)>500)||scale.some(v=>v<.03||v>100))throw Error('展开后的部件超出位置或缩放范围。');
  const rotation=new Euler().setFromQuaternion(q).toArray().slice(0,3).map(t=>clean(MathUtils.radToDeg(t)));
  return {...o,position,scale,rotation};
}
function independentCopies(o,model,copy){
  if(o.along?.align==='span')throw Error('跨距支撑请先改为不拉伸的排列。');
  const moves=outerTransforms(o,model),root=localMatrix(o);
  const {repeat,scatter,along,...part}=o;
  const scale=o.type==='assembly'?o.shape:1;
  function at(i){
    const m=root.clone().multiply(moves[i]);
    if(scale!==1)m.setPosition(v3(o.position).lerp(new Vector3().setFromMatrixPosition(m),scale));
    const item=withTransform(part,m);
    const row=scatter||along,palette=row?.tints;
    if(palette?.length)item.color=colorHex(new Color(o.color).multiply(new Color(palette[Math.floor(i*row.count/moves.length)%palette.length])));
    item.name=o.name.slice(0,31)+' · '+(i+1);
    return item;
  }
  if(copy==null){
    if(moves.length>MODEL_LIMIT-model.objects.length+1)throw Error('拆开后超过部件上限，请提取单件或减少阵列数量。');
    return moves.map((_,i)=>at(i));
  }
  if(!canExtractOne(o)||!Number.isInteger(copy)||copy<1||copy>moves.length)throw Error('单件提取需要有效的单层直线阵列序号。');
  const items=[at(copy-1)];
  // Preserve both remaining runs as editable arrays.
  for(const [start,end] of [[0,copy-1],[copy,moves.length]]){
    if(start>=end)continue;
    const run=at(start);
    if(end-start>1){
      run.repeat=[{...repeat[0],count:end-start}];
      run.name=o.name.slice(0,24)+' · '+(start+1)+'–'+end;
    }
    items.push(run);
  }
  return items;
}
function members(o,model){
  const def=model.components.find(d=>d.id===o.source);
  const parts=resolveAssembly(def,o,makeModelObject);
  const parent=localMatrix(o).scale(new Vector3().setScalar(o.shape));
  const result=[];
  for(const child of parts){
    const item=withTransform(child,parent.clone().multiply(localMatrix(child)));
    if(child.repeat?.some(r=>r.space==='assembly')){
      if(child.repeat.some(r=>r.space==='assembly'&&r.angle))throw Error('组件内部含父坐标系旋转阵列，请先在定义中调整。');
      const inv=new Quaternion().setFromEuler(new Euler(...item.rotation.map(MathUtils.degToRad))).invert();
      const origin=new Vector3().setFromMatrixPosition(parent);
      item.repeat=child.repeat.map(r=>r.space!=='assembly'?r:{...r,
        step:v3(r.step).applyMatrix4(parent).sub(origin).applyQuaternion(inv).toArray().map(clean)});
    }
    if(o.finish)item.finish=o.finish;
    item.color=colorHex(new Color(o.color).multiply(new Color(child.color)));
    result.push(item);
  }
  return result;
}
// Recognise straight, equal-spaced runs in an arbitrary stream of elementary
// solids. This is based solely on measured geometry, not an asset name or ID.
function regularRuns(items){
  const groups=new Map();
  for(const item of items){
    const {position,color,...body}=item;
    const key=JSON.stringify(body);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(item);
  }
  const out=[];
  for(const set of groups.values()){
    const left=new Set(set);
    for(const axis of [0,2,1]){
      const lines=new Map();
      for(const item of left){
        const key=item.position.filter((_,i)=>i!==axis).map(x=>Math.round(x*100)).join(',');
        if(!lines.has(key))lines.set(key,[]);
        lines.get(key).push(item);
      }
      for(const line of lines.values()){
        line.sort((a,b)=>a.position[axis]-b.position[axis]);
        for(let i=0;i+2<line.length;){
          const step=line[i+1].position[axis]-line[i].position[axis];
          let j=i+2;
          if(step>.0001)while(j<line.length&&Math.abs(line[j].position[axis]-line[i].position[axis]-(j-i)*step)<.00001)j++;
          if(j-i<3){i++;continue;}
          const run=line.slice(i,j),start=run[0];
          const item={...start,position:[...start.position]};
          const color=new Color(0,0,0);
          for(const entry of run){left.delete(entry);color.add(new Color(entry.color));}
          item.color=colorHex(color.multiplyScalar(1/run.length));
          for(const k of [0,1,2])if(k!==axis)item.position[k]=clean(run.reduce((n,p)=>n+p.position[k],0)/run.length);
          item.repeat=[{space:'assembly',count:run.length,step:new Vector3().setComponent(axis,step).toArray().map(clean)}];
          out.push(item);i=j;
        }
      }
    }
    out.push(...left);
  }
  return out;
}
function construction(o){
  const items=[];
  function emit(type,name,color,position,values,angle=[0,0,0]){
    items.push({type,name,color:colorHex(color),position:position.map(clean),
      rotation:angle.map(v=>clean(MathUtils.radToDeg(v))),scale:[1,1,1],...values});
  }
  const kit={
    box(size,position,color,angle){
      const [x,y,z]=size.map(n=>clean(n/2));
      const label=y<x&&y<z?'板件':y>x&&y>z?'立件':'横件';
      if(size.every(n=>n>=.03))
        emit('box',label,color,position,{shape:0,anchor:'center',scale:size.map(clean)},angle);
      else emit('extrude','薄片',color,position,{shape:2*z,profile:'M'+(-x)+' '+(-y)+'H'+x+'V'+y+'H'+(-x)+'Z'},angle);
    },
    rod(a,b,r,color,end=r){
      const delta=b.map((v,i)=>clean(v-a[i]));
      emit('sweep','杆件',color,a,{shape:r,rail:[[0,0,0],delta],smooth:false,endScale:end/r});
    },
    tube(points,r,color){
      emit('sweep','弯管',color,points[0],{shape:r,rail:points.map(p=>p.map((v,i)=>clean(v-points[0][i])))});
    },
    ring(pos,r,tube,color,angle){
      emit('torus','环件',color,pos,{anchor:'center',shape:.68*tube/r,scale:[r/.68,r/.68,r/.68]},angle);
    },
    orb(scale,pos,color,angle){
      emit('sphere','椭球',color,pos,{anchor:'center',scale:scale.map(x=>x/.57)},angle);
    }
  };
  drawings[o.type].build(o,kit,(c,f)=>new Color(c).multiplyScalar(f));
  const parts=regularRuns(items);
  const def={id:'drawing',parts:parts.map((p,i)=>({...p,id:'member-'+i})),controls:[]};
  return members({...o,shape:1,color:'#ffffff',source:def.id},{components:[def]}).map((p,i)=>({
    ...p,name:p.name+' '+(i+1)
  }));
}

export function unpackParts(model,{id,copy}){
  const index=model.objects.findIndex(o=>o.id===id),o=model.objects[index];
  const mode=unpackMode(o);
  if(!mode)throw Error('请选择可拆分的组件、阵列或多件构造。');
  if(copy!==undefined&&mode!=='array')throw Error('只有直线阵列支持提取一件。');
  if(!o.visible||o.motion||o.touch||o.buoy||o.collider||objectLinks(model,id).usedBy.length)
    throw Error('请先显示部件并解除其整体动作、碰撞、感应或外部引用。');
  const rows=mode==='component'?members(o,model):mode==='array'?independentCopies(o,model,copy):construction(o);
  if(!rows.length||model.objects.length+rows.length-1>MODEL_LIMIT)throw Error('拆分后超过 '+MODEL_LIMIT+' 个部件。');
  const used=new Set(model.objects.map(p=>p.id));
  let serial=1;
  const parts=rows.map((part,i)=>{
    let key=id;
    if(i)do{key=id.slice(0,70)+'-'+(++serial);}while(used.has(key));
    used.add(key);
    if(o.pbr&&mode==='drawing')part.pbr=o.pbr;
    return makeModelObject(part.type,key,part);
  });
  const objects=model.objects.slice();
  objects.splice(index,1,...parts);
  return normalizeModelingRecipe({...model,objects,selected:id});
}
