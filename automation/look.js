// Portable, data-only counterpart to the editor's effect shelf. No user
// scripts, automatic path discovery or reading media named by a project.
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { compareLook, lookFromFile, projectTarget } from '../src/core/effect-transfer.js';
import { applyShotPlan } from '../src/core/shot-director.js';

const usage=`node automation/look.js --extract source.pms [--part ID] --out style.pmslook
node automation/look.js --apply style.pmslook --to target.pms [--part ID] [--groups ink,grains] [--strength 0.65] --check
node automation/look.js --apply source.pms --to target.pms --out new-copy.pms
Inputs: modeling, waterbrush or free-particle projects. --check writes nothing.
Use --from-part for the source part with --apply. Existing output files are never replaced.`;
async function load(name,projectOnly=false){
  const ext=path.extname(name||'').toLowerCase();
  if(ext!=='.pms'&&(projectOnly||!['.pmslook','.json'].includes(ext)))throw Error('请选择有效的工程或效果文件。');
  const info=await stat(name);
  if(!info.isFile()||info.size>(ext==='.pms'?384*1024*1024:256*1024))throw Error('输入文件过大或不是普通文件。');
  return JSON.parse((await readFile(name,'utf8')).replace(/^\uFEFF/,''));
}
async function main([command,source,...args]){
  if(!command||command==='--help'){console.log(usage);return;}
  if(!['--extract','--apply'].includes(command)||!source)throw Error(usage);
  const writing=command==='--apply';
  const allowed=writing?['--to','--part','--from-part','--groups','--strength','--out']:['--part','--out'];
  const opts=new Map();
  while(args.length){
    const k=args.shift();
    if(opts.has(k)||!(allowed.includes(k)||k==='--check'))throw Error('重复或未知选项：'+k);
    if(k==='--check')opts.set(k,true);
    else {
      const v=args.shift();
      if(!v||v.startsWith('--'))throw Error('选项缺少值：'+k);
      opts.set(k,v);
    }
  }
  const out=opts.get('--out'),check=opts.has('--check');
  if(!check&&path.extname(out||'').toLowerCase()!==(writing?'.pms':'.pmslook')||check&&out)
    throw Error('请提供新输出文件，或单独使用 --check。');
  const look=lookFromFile(await load(source),opts.get(writing?'--from-part':'--part'));
  let artifact=look,report={kind:look.kind,count:Object.keys(look.values).length};
  if(writing){
    const project=await load(opts.get('--to'),true);
    const target=projectTarget(project,opts.get('--part'));
    const diff=compareLook(target,look,opts.get('--groups')?.split(','),Number(opts.get('--strength')??1));
    report={kind:diff.kind,count:diff.count,groups:diff.blocks,skipped:diff.skipped};
    if(!diff.count&&!check)throw Error('没有可应用的差异，请先用 --check 检查分组与目标部件。');
    if(diff.kind==='model'){
      // Validate the entire candidate; write only the selected controls so
      // all unrelated metadata and the fractional playhead survive unchanged.
      if(diff.count)applyShotPlan(target.model,diff.plan);
      Object.assign(project.modeling,diff.plan.set||{});
      for(const {id,touch} of diff.plan.objects||[])Object.assign(project.modeling.objects.find(o=>o.id===id).touch,touch);
    }else if(diff.kind==='water'){
      const brush=project.liveComposite.graph.nodes.find(n=>n.id===target.id);
      Object.assign(brush.params,diff.water);
    }else{
      for(const node of diff.graph.nodes){
        const prev=target.graph.nodes.find(n=>n.id===node.id);
        const dest=project.operatorGraph.nodes.find(n=>n.id===node.id);
        for(const [k,v] of Object.entries(node.params||{})){
          if(JSON.stringify(v)!==JSON.stringify(prev.params[k]))(dest.params??={})[k]=v;
        }
      }
    }
    artifact=project;
  }
  if(!check)await writeFile(out,JSON.stringify(artifact,null,writing?0:2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({ok:true,check,...report,...(out?{out}:{})},null,2));
}
main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
