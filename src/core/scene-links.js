// Native scene references shared by the outliner, CLI and the live API.
// Use explicit namespaces: object, lamp and component ids can be identical.
const edge=(relation,from,to,source='object',target='object')=>({relation,from,to,source,target});
export function sceneLinks(model){
  const links=[];
  for(const object of model.objects){
    const {id,motion,along,sim,buoy,asset,source}=object;
    if(motion?.track)links.push(edge('track',id,motion.track));
    if(object.scatter?.tile)links.push(edge('ground',id,object.scatter.tile));
    if(along)links.push(edge('along',id,along.track));
    if(buoy)links.push(edge('buoy',id,buoy.water));
    const seen=new Set();
    for(const h of sim?.handles||[])if(!seen.has(h.target)){
      links.push(edge('handle',id,h.target));seen.add(h.target);
    }
    if(source)links.push(edge('instance',id,source,'object','component'));
    if(asset)links.push(edge('asset',id,asset,'object','asset'));
  }
  for(const lamp of model.fixtures||[])if(lamp.gobo)links.push(edge('gobo',lamp.id,lamp.gobo,'light'));
  if(model.camera?.follow)links.push(edge('follow','camera',model.camera.follow,'camera'));
  return links;
}
export function objectLinks(model,id,links=sceneLinks(model)){
  const object=model.objects.find(o=>o.id===id);
  if(!object)throw Error('部件不存在：'+id);
  const uses=links.filter(l=>l.source==='object'&&l.from===id);
  const usedBy=links.filter(l=>l.target==='object'&&l.to===id);
  const related=new Set();
  for(const l of uses)if(l.target==='object')related.add(l.to);
  for(const l of usedBy)if(l.source==='object')related.add(l.from);
  const siblings=model.objects.filter(o=>o.id!==id&&(
    object.source&&object.source===o.source||object.asset&&object.asset===o.asset
  )).map(o=>o.id);
  return {id,uses,usedBy,related:[...related],siblings};
}
