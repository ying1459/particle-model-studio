import path from 'node:path';
import { readFile, mkdir, stat, writeFile } from 'node:fs/promises';
import { REEL_LIMITS } from '../src/core/reel.js';
import { decodeCompositePng } from './live-composite-export.js';

// The process owns the output directory. No path is read from a reel.
export async function createReelBatch(args){
  const arg=key=>{
    const i=args.indexOf(key),value=args[i+1];
    if(i===-1||!value||!path.isAbsolute(value)||args.lastIndexOf(key)!==i)
      throw Error(key+' 请提供一个绝对路径。');
    return path.resolve(value);
  };
  const source=arg('--studio-reel'),out=arg('--studio-out');
  const video=args.includes('--studio-video'),nodes=args.includes('--studio-nodes');
  const st=await stat(source);
  if(!st.isFile()||path.extname(source).toLowerCase()!=='.pmsreel'||st.size>REEL_LIMITS.file)throw Error('请选择有效的组片文件。');
  await mkdir(path.dirname(out),{recursive:true});
  await mkdir(out);
  const save=(name,value)=>writeFile(path.join(out,name),value,{flag:'wx'});
  return {
    destination:video?path.join(out,'film.mp4'):null,
    async load(){
      return {document:JSON.parse((await readFile(source,'utf8')).replace(/^\uFEFF/,'')),video,nodes,hardware:!args.includes('--studio-cpu')};
    },
    async run(web){
      try{
        const {proof,atlas,report}=await web.executeJavaScript('window.particleStudio.renderReelBatch()');
        await save('proof.png',decodeCompositePng(proof));
        if(nodes)await save('nodes.html',atlas);
        const result={ok:true,...report,artifacts:{proof:'proof.png',...(nodes&&{nodes:'nodes.html'}),...(video&&{video:'film.mp4'})}};
        await save('result.json',JSON.stringify(result,null,2)+'\n');
        return result;
      }catch(e){
        await save('result.json',JSON.stringify({ok:false,error:String(e.message).slice(0,900)})+'\n').catch(()=>{});
        throw e;
      }
    }
  };
}
