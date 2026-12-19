// Three uploads an entire stream when no update ranges are given.
// Page indices are *vertex* indices; the attributes here contain XYZ.
// Coalesce small holes so a scattered seam never issues hundreds of GL
// calls. Spans can include unchanged vertices, never omit a dirty one.
export const vertexPage=256;

export function contactPages(count,items){
  const pages=new Uint8Array(Math.ceil(count/vertexPage));
  for(const vertex of items)pages[Math.floor(vertex/vertexPage)]=1;
  return pages;
}

export function spans(pages,count){
  if(!pages||count<4096)return [];
  const result=[];
  for(let gap=4;gap<=pages.length;gap*=4){
    let start=-1,last=-1,total=0;
    result.length=0;
    for(let i=0;i<=pages.length;i++){
      if(!pages[i]&&i<pages.length)continue;
      if(start>=0&&(i===pages.length||i-last>gap)){
        const a=start*vertexPage,b=Math.min(count,(last+1)*vertexPage);
        result.push({start:3*a,count:3*(b-a)});total+=b-a;start=-1;
      }
      if(start<0)start=i;
      last=i;
    }
    if(total*5>=count*4)return [];
    if(result.length<=10)return result;
  }
  return [];
}

export function updateDisplacements(attribute,ranges){
  attribute.clearUpdateRanges();
  for(const {start,count} of ranges)attribute.addUpdateRange(start,count);
  attribute.needsUpdate=true;
}
