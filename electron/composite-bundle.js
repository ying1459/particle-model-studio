import {createHash, randomUUID} from 'node:crypto';
import {createReadStream, createWriteStream} from 'node:fs';
import {mkdtemp, rename, rm, rmdir, stat, writeFile} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import path from 'node:path';
import yazl from 'yazl';
import {CompositeVideoExport} from './live-composite-export.js';

async function fileDigest(file,signal){
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file,{signal}))hash.update(chunk);
  return hash.digest('hex');
}

function notes(job){
  const {width,height,fps,frames}=job.options;
  return [
    '实景合成 · 交接说明','',
    '01_成片.mp4  /  '+width+' × '+height+'  /  '+Number(fps.toFixed(3))+' fps  /  '+frames+' 帧  /  '+(job.audio?'保留底片声音（如有）':'静音'),
    '02_合成工程.pms  /  内嵌底片、已连接的素材、合成图与参数。',
    '该工程只保存实景合成工作区，不包含独立的三维场景。',
    '',
    '解压后启动 Particle Model Studio，按 Ctrl+O 打开工程。',
    '在实景合成中选中手势水流节点，用定位、动作、水光和交付四个面板继续修改。',
    '原片对比、白底、黑底、遮挡检查和编辑标记都不写入成片。',
    job.player?'随包附 Windows 便携应用，位于“工作室”目录。':'请使用支持手势合成的 Particle Model Studio 版本。',
    job.alpha?'03_透明层.mov 为同帧 ProRes 4444 直通 Alpha。直接叠在原始底片上，勿重复叠在成片上。':'',
    job.recipe?'04_水光配方.json 只保存水光参数和相对节奏。新片建好后，到「水光 → 导入配方」复用。':'',
    'SHA256.txt 记录文件校验值，可用于检查复制结果。',''
  ].join('\r\n');
}

async function writeArchive(job){
  const signal=job.abort.signal;
  const list=job.files;
  const checks=[];
  for(const [name,file] of list) {
    signal.throwIfAborted();
    checks.push((await fileDigest(file,signal))+'  '+name);
  }
  const zip=new yazl.ZipFile();
  const output=createWriteStream(job.partial,{flags:'wx'});
  const complete=pipeline(zip.outputStream,output,{signal});
  zip.on('error',error=>zip.outputStream.destroy(error));
  try{
    for(const [name,file] of list)zip.addFile(file,'实景合成/'+name,{compress:name.endsWith('.pms')||name.endsWith('.txt')});
    zip.addBuffer(Buffer.from(checks.join('\r\n')+'\r\n'),'实景合成/SHA256.txt');
    zip.end();await complete;
  }catch(e){
    zip.outputStream.destroy();await complete.catch(()=>{});throw e;
  }
}

// A private staging directory and an atomic rename ensure that cancellation,
// a failed encoder or a full disk never replaces a previous delivery.
export class CompositeBundle {
  constructor(ffmpeg,{writeProject,player=null}){
    this.encoder=new CompositeVideoExport(ffmpeg);
    this.writeProject=writeProject;
    this.player=player;
    this.jobs=new Map();
  }
  get(owner,id){
    const j=this.jobs.get(id);
    if(!j||j.owner!==owner)throw Error('交接任务不存在。');
    return j;
  }
  async begin(owner,options,doc,source){
    if([...this.jobs.values()].some(j=>j.owner===owner))throw Error('当前已有交接任务。');
    const {width,height,fps,frames}=options;
    if(!doc||doc.schemaVersion!==1||!Array.isArray(doc.assets)||!Array.isArray(doc.graph?.nodes)||
      doc.width!==width||doc.height!==height||doc.fps!==fps||Math.round(doc.duration*fps)!==frames)
      throw Error('交接工程和输出时间轴不一致。');
    if(options.alpha&&!doc.graph.nodes.some(n=>n.type==='waterbrush'&&n.id===(options.layer||'fx-preview')))throw Error('合成图缺少独立的透明粒子输出。');
    const recipe=options.recipe?JSON.stringify(options.recipe,null,2):null;
    if(recipe&&(options.recipe.format!=='pms-gesture-look-1'||recipe.length>32768))throw Error('水光配方格式不正确。');
    const id=randomUUID(),destination=path.resolve(options.path);
    if(path.extname(destination).toLowerCase()!=='.zip')throw Error('请使用 .zip 作为交接包扩展名。');
    const j={id,owner,destination,partial:destination+'.'+id+'.partial',phase:'starting',files:new Map(),
      player:options.player?this.player:null,recipe,audio:!!source,abort:new AbortController(),options:{width,height,fps,frames}};
    this.jobs.set(id,j);
    try {
      j.start=this.setup(j,doc,source,options.alpha);
      await j.start;
      j.abort.signal.throwIfAborted();
      j.phase='rendering';return {id,alpha:!!j.alpha};
    }catch(e){await this.cleanup(j);throw e;}
  }
  async setup(j,doc,source,alpha){
    j.dir=await mkdtemp(path.join(path.dirname(j.destination),'.pms-'));
    const add=(name,local)=>{const file=path.join(j.dir,local);j.files.set(name,file);return file;};
    const mp4=add('01_成片.mp4','composite.mp4'),pms=add('02_合成工程.pms','composite.pms');
    await this.writeProject(pms,doc);
    j.abort.signal.throwIfAborted();
    const video={...j.options,raw:true,path:mp4,format:'mp4'};
    j.color=source?await this.encoder.beginWithAudio(j.id+'-film',video,source):this.encoder.begin(j.id+'-film',video);
    if(alpha)j.alpha=this.encoder.begin(j.id+'-alpha',{...j.options,raw:true,path:add('03_透明层.mov','particles.mov'),format:'mov'});
    await writeFile(add('交接说明.txt','notes.txt'),'\uFEFF'+notes(j));
    if(j.recipe)await writeFile(add('04_水光配方.json','look.json'),j.recipe);
    if(j.player)j.files.set('工作室/Particle Model Studio.exe',j.player);
  }
  async write(owner,{id,index,color,alpha}){
    const j=this.get(owner,id);
    if(j.phase!=='rendering'||j.writing)throw Error('当前无法写入交接帧。');
    j.writing=true;
    try{
      await Promise.all([
        this.encoder.write(j.id+'-film',{id:j.color.id,index,raw:color}),
        j.alpha&&this.encoder.write(j.id+'-alpha',{id:j.alpha.id,index,raw:alpha})
      ]);
    } finally {j.writing=false;}
  }
  async finish(owner,id){
    const j=this.get(owner,id);
    if(j.finishing)return j.finishing;
    if(j.phase!=='rendering'||j.writing)throw Error('交接帧尚未写入完成。');
    j.phase='finishing';
    j.finishing=(async()=>{
      try{
        await Promise.all([
          this.encoder.finish(id+'-film',j.color),
          j.alpha&&this.encoder.finish(id+'-alpha',j.alpha)
        ]);
        j.abort.signal.throwIfAborted();
        await writeArchive(j);
        j.abort.signal.throwIfAborted();
        j.phase='committing';
        await rename(j.partial,j.destination);
        return {path:j.destination,frames:j.options.frames,bytes:(await stat(j.destination)).size};
      }finally{await this.cleanup(j);}
    })();
    return j.finishing;
  }
  async cleanup(j){
    if(!j.cleaning) j.cleaning=(async()=>{
      await Promise.all([this.encoder.cancelOwner(j.id+'-film'),this.encoder.cancelOwner(j.id+'-alpha')]);
      await rm(j.partial,{force:true}).catch(()=>{});
      if(j.dir){
        for(const file of j.files.values())if(path.dirname(file)===j.dir)
          await rm(file,{force:true,maxRetries:3}).catch(()=>{});
        await rmdir(j.dir).catch(()=>{});
      }
      this.jobs.delete(j.id);
    })();
    return j.cleaning;
  }
  async cancel(owner,id){
    const j=this.get(owner,id);
    if(j.phase==='committing'){const result=await j.finishing;return {cancelled:false,...result};}
    j.phase='cancelled';j.abort.abort();
    await j.start?.catch(()=>{});
    await Promise.all([this.encoder.cancelOwner(id+'-film'),this.encoder.cancelOwner(id+'-alpha')]);
    await j.finishing?.catch(()=>{});
    await this.cleanup(j);return {cancelled:true};
  }
  async cancelOwner(owner){
    await Promise.all([...this.jobs.values()].filter(j=>j.owner===owner).map(j=>this.cancel(owner,j.id).catch(()=>{})));
  }
}
