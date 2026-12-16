// Build the offline guide and a fresh delivery bundle, never overwriting a
// previous application, shot, guide or archive. No network or publication.
import assert from 'node:assert/strict';
import { createReadStream,createWriteStream,existsSync,constants } from 'node:fs';
import { lstat,readdir,readFile,writeFile,copyFile,mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZipFile } from 'yazl';
import { packCapabilities } from './pack-capabilities.js';
import { checkCollection } from './forge-verification.js';
import { collection,shotArgs } from './forge-collection.js';

const args=process.argv.slice(2);
const [mode,dir,flag,reference]=args;
if(!['--render','--stage','--bundle'].includes(mode)||!dir||args.length>2&&
   !(mode==='--stage'&&flag==='--study'&&reference&&args.length===4)){
  console.log('node scripts/pack-forge.js --render|--stage|--bundle RELEASE_DIR [--study FOLDER]');
  process.exit(mode==='--help'?0:1);
}
const release=path.resolve(dir),inRelease=name=>path.join(release,name);
const root=fileURLToPath(new URL('../',import.meta.url)),source=name=>path.join(root,name);
const version=JSON.parse(await readFile(source('package.json'),'utf8')).version;
const exe='Particle-Model-Studio-'+version+'-Windows-x64-Lite.exe';
const zipName='Particle-Studio-'+version+'-Windows-x64-Toolkit.zip';
const tool='AI镜头工具包';
const directorName='Particle-Model-Studio-'+version+'-Director.zip';
const sample='示范工程';
const artifacts=new Set(['plan.json','scene.pms','frame.png','proof.png','result.json','model.glb',
  'components.pmskit','dynamics.json','looks.json','looks.png','shot.mp4']);
const study=['01_初稿.png','01_初稿数据.json','02_试光.png','02_光材差量.json',
  '03_重建.png','03_原机位.json','04_关联操作.png','05_触水九帧.png'];
const copy=(from,to)=>copyFile(from,inRelease(to),constants.COPYFILE_EXCL);
const write=(name,text)=>writeFile(inRelease(name),text,{encoding:'utf8',flag:'wx'});
const sha=async name=>{
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(inRelease(name)))hash.update(chunk);
  return hash.digest('hex');
};
async function node(...entries){
  const child=spawn(process.execPath,entries,{cwd:root,windowsHide:true,stdio:'inherit'});
  const [code]=await once(child,'close');assert.equal(code,0,'build step failed');
}
async function verifyApp(){
  assert((await lstat(inRelease(exe))).isFile());
  const meta=JSON.parse(await readFile(inRelease(tool+'/package.json'),'utf8'));
  assert.equal(meta.version,version);
}
async function render(){
  assert(!existsSync(inRelease(sample)),'samples already present, choose a fresh folder');
  if(!existsSync(inRelease(tool)))await node(source('scripts/pack-director-tools.js'),inRelease(tool));
  await verifyApp();
  const app=inRelease('win-unpacked/Particle Model Studio.exe');
  for(const [i,item] of collection.entries()){
    const args=shotArgs(item,inRelease(sample),inRelease(tool+'/examples/forge'),inRelease(sample+'/'+item.dir));
    if(i>0&&existsSync(app))args.push('--app',app);
    await node(inRelease(tool+'/automation/director.js'),...args);
  }
}

async function generate(){
  await verifyApp();
  for(const file of ['00_开始.html','01_验证记录.md','02_质检.json','03_能力核对.html',...(reference?['复核']:[])])
    assert(!existsSync(inRelease(file)),file+' exists');
  const checked=await checkCollection(release);
  const items=[];
  for(const [i,item] of collection.entries()){
    const {size,frames,stillFrame,fps}=checked.results[i];
    const args=shotArgs(item,'../示范工程','examples/forge',item.title+'-重建01');
    const command='node automation/director.js '+args.map(v=>v.startsWith('--')?v:JSON.stringify(v)).join(' ');
    const hasKit=existsSync(inRelease(sample+'/'+item.dir+'/components.pmskit'));
    items.push({...item,size,frames,stillFrame,fps,command,hasKit});
  }
  const data=JSON.stringify({items,study:!!reference}).replaceAll('<','\\u003c');
  const doc=await readFile(source('scripts/forge-guide.html'),'utf8');
  if(reference){
    await mkdir(inRelease('复核'));
    for(const name of study)await copy(path.join(path.resolve(reference),name),'复核/'+name);
  }
  const notes=await readFile(source('docs/releases/v'+version+'-local.md'),'utf8');
  await write('01_验证记录.md',notes.replaceAll('](../',']('+tool+'/docs/'));
  await write('02_质检.json',JSON.stringify(checked,null,2)+'\n');
  await packCapabilities(release);
  await write('00_开始.html',doc.replaceAll('__VERSION__',version).replace('__STUDIO__',()=>data));
  console.log(JSON.stringify({guide:inRelease('00_开始.html'),projects:items.length,decoded:checked.decoded}));
}
async function bundle(){
  await verifyApp();
  for(const file of [zipName,directorName,'SHA256SUMS-'+version+'.txt','SHA256SUMS.txt','SHA256-下载校验.txt'])assert(!existsSync(inRelease(file)),file+' exists');
  const files=[exe,'00_开始.html','01_验证记录.md','02_质检.json','03_能力核对.html'];
  for(const item of collection){
    const prefix=sample+'/'+item.dir+'/';
    const r=JSON.parse(await readFile(inRelease(prefix+'result.json'),'utf8'));
    assert(r.ok);
    // plan.json is written unconditionally, including when it is only a
    // delta. It is an input snapshot and older reports omit it in artifacts.
    const required=new Set(['result.json','plan.json',...Object.values(r.artifacts)]);
    for(const name of required){
      assert(artifacts.has(name),name);
      files.push(prefix+name);
    }
  }
  if(existsSync(inRelease('复核')))for(const name of study)files.push('复核/'+name);
  async function collect(folder){
    assert((await lstat(inRelease(folder))).isDirectory());
    for(const entry of await readdir(inRelease(folder),{withFileTypes:true})){
      const key=folder+'/'+entry.name;
      assert(!entry.isSymbolicLink()&&!/(^|\/)(node_modules|profile|credentials|\.git|tokens?|\.env|connection\.json)(\/|$)|\.(log|tmp|bak|db|key|sqlite)$/i.test(key),key);
      if(entry.isDirectory())await collect(key);
      else{
        assert(key===tool+'/electron/blend-static.py'||key===tool+'/electron/blend-light.py'||/\.(md|txt|yaml|json|js|svg|pmskit)$|\/LICENSE$/i.test(key),key);
        files.push(key);
      }
    }
  }
  await collect(tool);
  assert(files.includes(tool+'/.agents/skills/particle-studio-director/SKILL.md'));
  assert.equal(files.filter(n=>n.endsWith('.pms')).length,collection.length);
  assert.equal(files.filter(n=>n.endsWith('.mp4')).length,collection.filter(d=>d.video).length);
  assert.equal(files.filter(n=>n.endsWith('.glb')).length,collection.filter(d=>d.glb).length);
  assert.equal(new Set(files).size,files.length);
  // Decode once more just before sealing; don't silently archive stale reports.
  const checked=await checkCollection(release);
  assert.deepEqual(checked,JSON.parse(await readFile(inRelease('02_质检.json'),'utf8')));
  const sums=[];
  for(const name of files.sort()){
    const st=await lstat(inRelease(name));
    assert(st.isFile()&&st.size>0,name);
    if(/\.(pms|pmskit|json|md|html|js|py|txt|yaml)$/i.test(name)){
      const text=await readFile(inRelease(name),'utf8');
      assert(!/wxid_|AppData[\\/]+Local|PARTICLE_STUDIO_CONNECTION=.{6,}|[a-z]:[\\/]+(?:Users[\\/]+|[^"\r\n]*[\\/]+verification[\\/]+)|\/(?:home|Users)\/[^/]+\//i.test(text),name);
    }
    sums.push((await sha(name))+'  '+name);
  }
  await write('SHA256SUMS.txt',sums.join('\n')+'\n');
  const zip=new ZipFile();
  const done=pipeline(zip.outputStream,createWriteStream(inRelease(zipName),{flags:'wx'}));
  for(const name of [...files,'SHA256SUMS.txt']){
    zip.addFile(inRelease(name),'Particle Studio '+version.split('.').slice(0,2).join('.')+'/'+name,
      {compress:!(/\.(exe|mp4|png)$/i.test(name))});
  }
  zip.end();await done;
  // One audited input list for both distributions. Existing desktop users
  // can fetch the offline CLI/MCP tools without any example video or EXE.
  const director=new ZipFile();
  const toolsDone=pipeline(director.outputStream,createWriteStream(inRelease(directorName),{flags:'wx'}));
  for(const name of files)if(name.startsWith(tool+'/'))director.addFile(inRelease(name),name);
  director.end();await toolsDone;
  const hashes=[sums.find(s=>s.endsWith(exe)),(await sha(zipName))+'  '+zipName,(await sha(directorName))+'  '+directorName];
  await write('SHA256-下载校验.txt',hashes.join('\n')+'\n');
  const setup=exe.replace('-Lite.exe','-Setup.exe');
  if(existsSync(inRelease(setup))){
    assert((await lstat(inRelease(setup))).isFile());
    const published=[hashes[0],(await sha(setup))+'  '+setup,...hashes.slice(1)];
    await write('SHA256SUMS-'+version+'.txt',published.join('\n')+'\n');
  }
  console.log(JSON.stringify({zipName,bytes:(await lstat(inRelease(zipName))).size,files:files.length+1,hashes}));
}
if(mode==='--render')await render();
if(mode==='--stage')await generate();
if(mode==='--bundle')await bundle();
