// Version 1 recipe compatibility only. Never run these object lists on
// startup, when changing the sky, or when adding or opening user geometry.
export const legacyDefaults={backdrop:'#526272',travel:1.9,cameraHeight:4.76,distance:24,fov:22,height:960,horizon:'lake'};
export function resolveLegacy(preset,defaults,makeModelObject){
  const model={...defaults,...legacyDefaults,preset,environment:true,selected:'pier',objects:[]};
  if(preset==='studio'){
    return {...model,environment:false,selected:'',travel:0,cameraHeight:1.6,distance:6,fov:36};
  }
  const add = (type,id,x,y,z,options) => model.objects.push(makeModelObject(type,id,{position:[x,y,z],...options}));
  add('pier','pier',0,1.19,0);
  add('lamp','lamp',-7.08,1.19,-.95);
  add('bicycle','bicycle',-7.39,1.19,-.74,{rotation:[-7,4,0]});
  add('walker','walk-a',-4.89,1.19,.27,{name:'行人 A',color:'#858c93'});
  add('walker','walk-b',-5.76,1.19,-.12,{name:'行人 B',color:'#965a47',variant:1,scale:[.94,.94,.94]});
  add('sailboat','boat-main',15.4,0,-47,{rotation:[0,-18,0]});
  add('skiff','boat-2',-10.1,0,-66,{name:'远舟',rotation:[0,21,0]});
  add('skiff','boat-3',-16.6,0,-37,{name:'系泊小艇',rotation:[0,-26,0],shape:3.8});
  add('pier','jetty',24.8,.48,-35,{name:'对岸浮台',shape:14,scale:[1,.4,.9],variant:1});
  if (preset === 'blue') Object.assign(model,{mountains:1.4,branch:.46,wind:.53,seed:59,travel:-1.3});
  if (preset === 'mist') Object.assign(model,{mountains:.86,branch:.52,seed:138,waves:.48,travel:0});
  return model;
}
