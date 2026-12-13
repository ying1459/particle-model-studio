import {spawnSync} from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, readFile, readdir, rm, rmdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CompositeVideoExport } from '../electron/live-composite-export.js';

function run(args) {
  const r=spawnSync(ffmpeg,['-loglevel','error','-nostdin','-y',...args],{timeout:20000,windowsHide:true});
  if(r.status!==0)throw Error(r.stderr?.toString()||r.error?.message);
  return r.stdout;
}
test('embedded AAC survives MP4 export and cleanup; source video is not replaced',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'pms-water-audio-'));
  const source=path.join(dir,'plate.mp4'), output=path.join(dir,'output.mp4');
  const enc=new CompositeVideoExport(ffmpeg);
  t.after(async()=>{
    await enc.cancelOwner('audio-test');
    for(const file of await readdir(dir))await rm(path.join(dir,file));
    await rmdir(dir);
  });
  run(['-f','lavfi','-i','color=blue:s=32x32:d=1:r=4','-f','lavfi','-i','sine=frequency=440:duration=1',
    '-c:v','libx264','-c:a','aac','-shortest',source]);
  const plate=await readFile(source), dataUrl='data:video/mp4;base64,'+plate.toString('base64');
  const png='data:image/png;base64,'+run(['-i',source,'-frames:v','1','-f','image2pipe','-c:v','png','pipe:1']).toString('base64');
  const options={width:32,height:32,frames:4,fps:4,format:'mp4',path:output};
  await assert.rejects(enc.beginWithAudio('audio-test',options,{dataUrl:'data:video/mp4;base64,aW52YWxpZA=='}));
  await assert.rejects(enc.beginWithAudio('audio-test',{...options,path:source},{registeredPath:source}));
  const {id}=await enc.beginWithAudio('audio-test',options,{dataUrl});
  const temp=enc.get('audio-test',id).temporaryAudio;
  for(let index=0;index<4;index++)await enc.write('audio-test',{id,index,dataUrl:png});
  await enc.finish('audio-test',{id});
  const audio=f=>run(['-i',f,'-map','0:a:0','-c:a','copy','-f','adts','pipe:1']);
  assert.deepEqual(audio(output),audio(source));assert.deepEqual(await readFile(source),plate);
  await assert.rejects(readFile(temp),{code:'ENOENT'});
  const again=await enc.beginWithAudio('audio-test',options,{dataUrl});
  const temp2=enc.get('audio-test',again.id).temporaryAudio;
  await enc.cancel('audio-test',again);
  await assert.rejects(readFile(temp2),{code:'ENOENT'});
  assert.deepEqual((await readdir(dir)).sort(),['output.mp4','plate.mp4']);
});
