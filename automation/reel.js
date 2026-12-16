// Pack, inspect, split or render a sequence without operating on the user's
// active window. Input project files are always read-only.
import {readFile,writeFile,stat,readdir,mkdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {REEL_LIMITS,clipFromProject,clipProject,conformTimeline,shareReel,packReel,readReel,reelPlan,audioSource} from '../src/core/reel.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const usage=`node automation/reel.js --pack "镜头目录" [--audio 配乐.wav] [--timeline 剪辑表.json] [--size 1920x1080] [--fps 30] [--fade-in 12] [--fade-out 20] --out 组片.pmsreel
node automation/reel.js --check 组片.pmsreel
node automation/reel.js --render 组片.pmsreel --out 新目录 [--app 程序.exe] [--video] [--nodes] [--cpu]
node automation/reel.js --split 组片.pmsreel --out 新目录
组片目录只读取当前目录的独立建模 .pms，按文件名自然顺序；剪辑表只匹配已列出的工程，不跟随路径。默认仅输出分镜检查图，--video 输出 MP4。淡变单位为帧。`;
const print=data=>console.log(JSON.stringify(data,null,2));
async function json(file,limit=REEL_LIMITS.file){
  const st=await stat(file);
  if(!st.isFile()||st.size>limit)throw Error('不是普通文件或超出容量上限：'+path.basename(file));
  return JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));
}
async function newFile(file,data){
  await mkdir(path.dirname(file),{recursive:true});
  await writeFile(file,data,{flag:'wx'});
}
const report=reel=>({...reelPlan(reel),storage:reel.storage,audio:reel.audio?.name||null});
async function main([cmd,input,...rest]){
  if(!cmd||cmd==='--help')return console.log(usage);
  const allowed=new Map([['--pack',['--out','--audio','--timeline','--size','--fps','--fade-in','--fade-out']],['--check',[]],
    ['--render',['--app','--out','--video','--nodes','--cpu']],['--split',['--out']]]);
  if(!allowed.has(cmd)||!input)throw Error(usage);
  const opts=new Map();
  while(rest.length){
    const key=rest.shift();
    if(!allowed.get(cmd).includes(key)||opts.has(key))throw Error('未知或重复的参数：'+key);
    if(['--video','--nodes','--cpu'].includes(key))opts.set(key,true);
    else{
      const val=rest.shift();if(!val||val.startsWith('--'))throw Error('缺少参数：'+key);opts.set(key,val);
    }
  }
  const out=opts.get('--out')&&path.resolve(opts.get('--out'));
  if(cmd!=='--check'&&(!out||existsSync(out)))throw Error('请选择不存在的新输出文件或目录。');
  const src=path.resolve(input);
  if(cmd==='--pack'){
    if(path.extname(out).toLowerCase()!=='.pmsreel')throw Error('文件扩展名应为 .pmsreel。');
    const list=(await readdir(src,{withFileTypes:true})).filter(d=>d.isFile()&&/\.pms$/i.test(d.name))
      .map(d=>d.name).sort((a,b)=>a.localeCompare(b,'zh-CN',{numeric:true}));
    if(!list.length||list.length>REEL_LIMITS.shots)throw Error('请选择包含 1–64 个 .pms 的镜头目录。');
    let clips=[];
    for(const name of list){
      try{
        const clip=clipFromProject(await json(path.join(src,name)),name);
        clips=shareReel({clips:[...clips,clip]}).clips;
      }catch(e){throw Error(name+'：'+e.message);}
    }
    let audio=null;
    if(opts.has('--audio')){
      const file=opts.get('--audio'),name=path.basename(file),type={wav:'audio/wav',mp3:'audio/mpeg',m4a:'audio/mp4'}[path.extname(file).slice(1).toLowerCase()];
      const info=await stat(file);
      if(!type||!info.isFile()||info.size>REEL_LIMITS.audio)throw Error('配乐请选择 96 MiB 以内的 WAV、MP3 或 M4A。');
      audio=audioSource(name,'data:'+type+';base64,'+await readFile(file,'base64'));
    }
    const meta=opts.has('--timeline')?await json(opts.get('--timeline'),128*1024):null;
    const reel=shareReel(conformTimeline(clips,meta,audio));
    if(opts.has('--size')){
      const match=/^(\d+)x(\d+)$/.exec(opts.get('--size'));
      if(!match)throw Error('画幅格式示例：1920x1080');
      reel.width=Number(match[1]);reel.height=Number(match[2]);
    }
    for(const [flag,key] of [['--fps','fps'],['--fade-in','fadeIn'],['--fade-out','fadeOut']]){
      if(opts.has(flag))reel[key]=Number(opts.get(flag));
    }
    const body=JSON.stringify(packReel(reel));
    if(Buffer.byteLength(body)>REEL_LIMITS.file)throw Error('组片过大，请分卷保存。');
    await newFile(out,body);
    return print({ok:true,out,...report(reel)});
  }
  if(path.extname(src).toLowerCase()!=='.pmsreel')throw Error('请选择 .pmsreel 文件。');
  if(cmd==='--render'){
    const {version}=await json(path.join(root,'package.json'));
    const portable=path.resolve(root,'..','Particle-Model-Studio-'+version+'-Windows-x64-Lite.exe');
    const app=opts.get('--app')||(!existsSync(path.join(root,'electron/main.js'))?portable:null);
    const exe=app?path.resolve(app):path.join(root,'node_modules/electron/dist/electron.exe');
    if(!existsSync(exe)||!app&&!existsSync(path.join(root,'dist/index.html')))throw Error('请使用 --app 指定工作室桌面程序，或先在源码根目录构建。');
    const env={...process.env,PARTICLE_STUDIO_BACKGROUND:'1',PARTICLE_STUDIO_AUTOMATION:'0'};
    delete env.ELECTRON_RUN_AS_NODE;
    const args=[...(app?[]:[root]),'--studio-reel',src,'--studio-out',out];
    if(opts.has('--video'))args.push('--studio-video');
    if(opts.has('--cpu'))args.push('--studio-cpu');
    if(opts.has('--nodes'))args.push('--studio-nodes');
    const child=spawn(exe,args,{env,windowsHide:true,stdio:['ignore','ignore','pipe']});
    let detail='';
    child.stderr.on('data',s=>{detail=(detail+s.toString()).slice(-900);});
    const [code]=await once(child,'close');
    let result;
    try{result=await json(path.join(out,'result.json'),1024*1024);}
    catch{throw Error('未生成组片报告。请检查是否为 1.6 以上版本。 '+detail);}
    if(code||!result.ok)throw Error(result.error||detail||'组片渲染失败。');
    return print({out,...result});
  }
  const reel=readReel(await json(src));
  if(cmd==='--split'){
    await mkdir(path.dirname(out),{recursive:true});await mkdir(out);
    for(const [i,clip] of reel.clips.entries()){
      const file=String(i+1).padStart(2,'0')+'_'+clip.name+'.pms';
      await newFile(path.join(out,file),JSON.stringify(clipProject(clip)));
    }
    if(reel.audio)await newFile(path.join(out,'audio'+path.extname(reel.audio.name)),Buffer.from(reel.audio.dataUrl.split(',')[1],'base64'));
    await newFile(path.join(out,'cuts.json'),JSON.stringify(report(reel),null,2));
  }
  print({ok:true,...report(reel)});
}
main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
