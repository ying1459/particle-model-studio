import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { absoluteArtifactPath, writeAutomationArtifact } from '../automation/files.js';
import { AutomationError } from '../src/core/studio-automation.js';

// Only the main process owns the requested path. The renderer gets a one-use
// capability for the matching job, file kind and window, never a free-form
// "save to path" IPC endpoint. Video uses the same cancellation-safe writer as UI.
export class SceneJobs {
  constructor() { this.jobs=new Map(); }
  issue(owner,params,run) {
    if ([...this.jobs.values()].some(job=>job.owner===owner&&job.status==='running')) {
      throw new AutomationError('BUSY','A modeling export is already active.');
    }
    const file=absoluteArtifactPath(params.path,['.mp4','.glb']);
    const kind=path.extname(file).slice(1).toLowerCase();
    if(kind!=='glb'&&(params.selectedOnly||params.objects||params.origin))throw new AutomationError('INVALID_PARAMS','Mesh options apply only to GLB.');
    if (!params.overwrite&&existsSync(file))throw new AutomationError('FILE_EXISTS','Choose a new file or explicitly pass overwrite=true.');
    const id=randomUUID();
    const entry={id,owner,kind,file,status:'running',created:Date.now(),started:false};
    this.jobs.set(id,entry);
    for(const [key,job] of this.jobs) {
      if(this.jobs.size<=24)break;
      if(job.status!=='running')this.jobs.delete(key);
    }
    entry.done=writeAutomationArtifact(file,params.overwrite,async temporary=>{
      if (entry.cancelled) throw Error('Cancelled');
      entry.temporary=temporary;
      const result=await run('scene_export',{ticket:id,kind,revision:params.revision,selectedOnly:!!params.selectedOnly,
        ...(params.objects&&{objects:params.objects}),...(params.origin&&{origin:params.origin})});
      if (result?.cancelled || entry.cancelled) {entry.cancelled=true;throw Error('Cancelled');}
      if (!result?.ok||!entry.started)throw Error(result?.error||'Modeling export did not complete.');
      entry.timing=result.timing;
      const bytes=(await stat(temporary)).size;
      if(bytes<20)throw Error('Empty modeling output.');
      entry.committing=true;
      return bytes;
    }).then(result=>{
      entry.bytes=result.bytes;
      entry.status='complete';
    },error=>{
      entry.status=entry.cancelled?'cancelled':'failed';
      if (!entry.cancelled)entry.error=String(error.message||error).slice(0,360);
    }).finally(()=>{entry.finished=Date.now();delete entry.temporary;});
    return this.summary(entry);
  }
  get(owner,id) {
    const job=this.jobs.get(id);
    if(!job||job.owner!==owner)throw new AutomationError('NOT_FOUND','Unknown modeling export ID.');
    return job;
  }
  claim(owner,id,kind) {
    const job=this.get(owner,id);
    if(job.kind!==kind || job.status!=='running'||job.started||job.cancelled||!job.temporary)throw Error('Modeling export no longer pending.');
    job.started=true;
    return job.temporary;
  }
  async cancel(owner,id,run) {
    const job=this.get(owner,id);
    if(job.status==='running'&&!job.committing) {
      job.cancelled=true;
      if(job.temporary)await run('scene_cancel',{ticket:id});
      await job.done;
    }
    return this.summary(job);
  }
  summary(job) {
    const {id,kind,status,error,bytes,timing}=job;
    return {id,kind,status,error,bytes,timing,elapsedMs:(job.finished||Date.now())-job.created,
      ...(status==='complete'&&{path:job.file})};
  }
}
