// Bundle the same read-only UI used by Help → 能力核对 into one file.
// It must work on file: URLs without Node, a local server or a CDN.
import { rolldown } from 'rolldown';
import { readFile,writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { collection } from './forge-collection.js';

export async function packCapabilities(folder,{examples=true}={}){
  const source=p=>fileURLToPath(new URL('../'+p,import.meta.url));
  const browser=await rolldown({input:source('src/ui/capability-browser.js'),platform:'browser'});
  let script;
  try{
    const {output}=await browser.generate({format:'iife',name:'StudioReference',codeSplitting:false,minify:true});
    if(output.length!==1||output[0].type!=='chunk')throw Error('Expected self-contained reference');
    script=output[0].code;
  }finally{await browser.close();}
  const css=await readFile(source('src/ui/capability-browser.css'),'utf8');
  const options={offline:true,examples:examples?collection.map(v=>'示范工程/'+v.dir+'/proof.png'):[],
    source:'https://x.com/ziwenxu_/status/2132028116604178724'};
  const html=`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; connect-src 'none'">
<title>能力核对 · Particle Studio</title>
<style>
body{margin:0;background:#eaf0ec}
main{margin:2.5vh auto;width:min(1160px,96vw);height:95vh;min-height:570px;border:1px solid #d0d9d2;border-radius:12px;overflow:hidden;background:white;box-shadow:0 10px 36px #17392409}
@media(max-width:700px){main{margin:0 auto;width:100%;height:100dvh;min-height:720px;border:0;border-radius:0}}
${css}
</style>
</head>
<body><main></main>
<script>${script.replace(/<\/script/gi,'<\\/script')}
StudioReference.mountCapabilities(document.querySelector('main'),${JSON.stringify(options)});
</script>
</body></html>`;
  await writeFile(path.join(folder,'03_能力核对.html'),html,{flag:'wx'});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
  await packCapabilities(path.resolve(process.argv[2]),{examples:!process.argv.includes('--no-examples')});
