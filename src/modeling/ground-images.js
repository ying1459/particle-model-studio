// These files ship with the editor. The .pms carries strength and scale
// only. No network request, no copy per layer and no decode in projects
// which do not opt into scanned ground.
const files={
  soil:[
    new URL('../vendor/polyhaven/stony_dirt_path_diff_2k.jpg',import.meta.url),
    new URL('../vendor/polyhaven/stony_dirt_path_nor_gl_2k.jpg',import.meta.url),
    new URL('../vendor/polyhaven/stony_dirt_path_arm_2k.jpg',import.meta.url)
  ],
  sward:[
    new URL('../vendor/polyhaven/leafy_grass_diff_2k.jpg',import.meta.url),
    new URL('../vendor/polyhaven/leafy_grass_nor_gl_2k.jpg',import.meta.url),
    new URL('../vendor/polyhaven/leafy_grass_arm_2k.jpg',import.meta.url)
  ],
  rock:[
    new URL('../vendor/polyhaven/mossy_rock_diff_2k.jpg',import.meta.url),
    new URL('../vendor/polyhaven/mossy_rock_nor_gl_2k.jpg',import.meta.url),
    new URL('../vendor/polyhaven/mossy_rock_arm_2k.jpg',import.meta.url)
  ]
};
const loaded=new Map(),tasks=new Map();
async function load(name){
  const images=await Promise.all(files[name].map(async file=>{
    const image=new Image();
    image.src=file.href;
    await image.decode();
    return image;
  }));
  loaded.set(name,images);
}
export function groundMaps(kind){return loaded.get(kind);}
export async function prepareGround(scene){
  if(typeof Image==='undefined')return;
  const kinds=new Set();
  for(const {terrain} of scene.objects||[]){
    if(!(terrain?.microDetail>0))continue;
    kinds.add('soil');
    if(terrain.layers?.some(l=>l.kind==='meadow'))kinds.add('sward');
    if(terrain.layers?.some(l=>l.kind==='crag'))kinds.add('rock');
  }
  await Promise.all([...kinds].map(async name=>{
    if(loaded.has(name))return;
    if(!tasks.has(name))tasks.set(name,load(name).finally(()=>tasks.delete(name)));
    try{await tasks.get(name);}
    catch{throw Error('本地地表贴图读取失败：'+({rock:'岩石',soil:'土壤',sward:'草地'}[name])+'。请检查软件资源是否完整。');}
  }));
}
