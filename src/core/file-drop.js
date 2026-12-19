const groups = {
  project: ['pms'], motion:['pmx','vmd'], model: ['blend','glb','gltf','obj','stl','fbx'],
  image: ['jpg','jpeg','png','webp'], video: ['mp4','mov','m4v','webm'],
  world: ['hdr','exr'], splat: ['ply','splat','ksplat','spz']
};
export function classifyDroppedFile(file) {
  if(file.isDirectory)return 'directory';
  const extension=String(file.name||'').split('.').pop().toLowerCase();
  return Object.keys(groups).find(key=>groups[key].includes(extension))||'unsupported';
}
export function planFileDrop(files,{workspace='layout',zone='main'}={}) {
  if(files.length>32)throw new Error('一次最多拖入 32 个文件，请分批导入。');
  const entries=files.map((file,index)=>({index,name:file.name,kind:classifyDroppedFile(file)}));
  if(entries.some(e=>e.kind==='project')){
    if(entries.length!==1)throw new Error('工程文件请单独拖入，避免覆盖刚导入的其他素材。');
    return {mode:'project',accepted:entries,rejected:[]};
  }
  if(zone==='main'&&(entries.some(e=>e.kind==='motion')||
    workspace==='modeling'&&files.length===1&&/\.wav$/i.test(files[0].name))){
    if(files.filter(f=>/\.pmx$/i.test(f.name)).length>1||files.filter(f=>/\.wav$/i.test(f.name)).length>1||
      files.some(f=>f.isDirectory||!/\.(pmx|vmd|wav|bmp|png|webp|jpe?g)$/i.test(f.name)))
      throw Error('每次选择一个 PMX，可同批添加 VMD、贴图和一份 WAV。');
    return {mode:'motion',accepted:entries.map(e=>({...e,kind:'motion'})),rejected:[]};
  }
  if(workspace==='modeling'&&zone==='main'&&entries.length>1&&files.some(f=>/\.blend$/i.test(f.name)))
    throw Error('Blender 文件包含整套场景，请单独拖入。');
  if(workspace==='modeling'&&zone==='main'&&files.some(f=>!f.isDirectory&&/\.(svg|pmskit)$/i.test(f.name))){
    if(entries.length!==1)throw Error('请单独拖入 SVG 轮廓或组件包。');
    return {mode:'form-design',accepted:[{...entries[0],kind:'design'}],rejected:[]};
  }
  if(workspace==='modeling'&&zone==='main'&&files.some(f=>!f.isDirectory&&/\.json$/i.test(f.name))) {
    if(entries.length!==1)throw Error('镜头配方请单独拖入，校验后再决定是否应用。');
    return {mode:'shot-plan',accepted:[{...entries[0],kind:'recipe'}],rejected:[]};
  }
  const accepts=zone==='world'?['world']:zone==='morph'?['model']:['model','image','video','world','splat'];
  const accepted=entries.filter(e=>accepts.includes(e.kind)),rejected=entries.filter(e=>!accepts.includes(e.kind));
  if((zone==='world'||zone==='morph')&&accepted.length>1)throw new Error('这个落点一次接收一个文件，请单独拖入。');
  if(workspace!=='composite'&&accepted.filter(e=>e.kind==='image'||e.kind==='splat').length>1)throw new Error('3D 图片 / 点云槽一次接收一个文件；多张图片请拖入实景合成工作区。');
  return {mode:zone==='main'?workspace:zone,accepted,rejected};
}
