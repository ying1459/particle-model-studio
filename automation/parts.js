import {readFile,writeFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {readPartsSource,takeParts,LAYER_LABELS} from '../src/core/scene-parts.js';
import {sceneLinks} from '../src/core/scene-links.js';
import {clipProject} from '../src/core/reel.js';

const help=`node automation/parts.js --list "来源.pms"
node automation/parts.js --take "来源.pms" --objects a,b [--lights key] [--volumes air] [--layers sky,surface]
  [--to "目标.pms"] [--offset 0,0,2] (--check | --out "独立副本.pms")
--all-objects 取全部部件及其引用，不含全局设置。环境层可选 ${Object.keys(LAYER_LABELS).join(',')}。
不带 --to 时写入新空场景。仅支持独立建模工程，按 ID 取件，不替换已有文件。`;
const print=x=>console.log(JSON.stringify(x,null,2));
async function open(file){
  if(!file||path.extname(file).toLowerCase()!=='.pms')throw Error('请选择 .pms 建模工程。');
  const data=await stat(file);
  if(!data.isFile()||data.size>384*1024*1024)throw Error('工程文件过大或格式无效。');
  const doc=JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));
  return {doc,model:readPartsSource(doc)};
}
const list=items=>(items||[]).map(({id,name,type,kind,visible})=>({id,name,type:type||kind,visible}));
async function main([cmd,file,...args]){
  if(!cmd||cmd==='--help')return console.log(help);
  if(!['--list','--take'].includes(cmd)||!file||cmd==='--list'&&args.length)throw Error(help);
  const opts=new Map();
  while(args.length){
    const key=args.shift();
    if(opts.has(key))throw Error('重复参数：'+key);
    if(['--all-objects','--check'].includes(key))opts.set(key,true);
    else{
      const value=args.shift();
      if(!['--objects','--lights','--volumes','--layers','--offset','--to','--out'].includes(key)||!value||value.startsWith('--'))
        throw Error('选项无效或缺少参数：'+key);
      opts.set(key,value);
    }
  }
  const {model}=await open(file);
  if(cmd==='--list')return print({ok:true,objects:list(model.objects),lights:list(model.fixtures),volumes:list(model.volumes),
    links:sceneLinks(model),layers:LAYER_LABELS});
  const check=!!opts.get('--check'),out=opts.get('--out');
  if(check===!!out||out&&path.extname(out).toLowerCase()!=='.pms')throw Error('请选择 --check 或用 --out 指定新 .pms。');
  if(opts.has('--all-objects')&&opts.has('--objects'))throw Error('请选择 --objects 或 --all-objects。');
  const dest=opts.has('--to')?await open(opts.get('--to')):null;
  const csv=key=>opts.get(key)?.split(',').map(v=>v.trim())||[];
  const {scene,report}=takeParts(dest?.model,model,{
    ids:opts.has('--all-objects')?model.objects.map(o=>o.id):csv('--objects'),
    lights:csv('--lights'),volumes:csv('--volumes'),layers:csv('--layers'),
    offset:opts.has('--offset')?csv('--offset').map(v=>v?Number(v):NaN):undefined
  });
  if(out){
    const doc=clipProject({model:scene});
    await writeFile(out,JSON.stringify({...dest?.doc,...doc})+'\n',{flag:'wx'});
  }
  print({ok:true,check,...report,out});
}
main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
