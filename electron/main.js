import { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell } from 'electron';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, readdirSync, statSync, rmSync } from 'node:fs';
import { textureMemory } from './texture-memory.js';
import { rigAssets } from './rig-assets.js';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile, open as openStreamHeader } from 'node:fs/promises';
import { homedir, tmpdir, freemem, totalmem } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ffmpegStaticPath from 'ffmpeg-static';
import { injectSphericalMetadata } from './spatial-metadata.js';
import { documentScope } from '../src/core/studio-session.js';
import { importBlendScene } from '../automation/blend-scene.js';
import { localPmx } from '../automation/motion-source.js';
import { bakeBlendLight } from '../automation/blend-light.js';
import { normalizeModelingRecipe } from '../src/core/modeling-recipe.js';
import { compositeTimeline } from '../src/core/live-composite-timeline.js';
import { exportResolution, normalizeExportFormat } from '../src/core/export-resolution.js';
import { startAutomationServer } from '../automation/server.js';
import { absoluteArtifactPath, writeAutomationArtifact } from '../automation/files.js';
import { CompositeVideoExport, decodeCompositePng, modelingNvencArgs,detailNvencArgs } from './live-composite-export.js';
import { CompositeBundle } from './composite-bundle.js';
import { CompositeSampler, inspectMovie } from './composite-sampler.js';
import { SceneJobs } from './scene-jobs.js';
import { readShotOptions, runShot } from '../automation/shot-runner.js';
import { runPlanarTrack } from './live-composite-tracking.js';
import { createReelBatch } from './reel-session.js';
import { REEL_FORMAT, REEL_LIMITS } from '../src/core/reel.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const distDir = path.join(appRoot, 'dist');
const preloadPath = path.join(__dirname, 'preload.cjs');
const appIconPath = path.join(appRoot, 'build', 'app-icon.png');
let exportModelDir = '';
const runtimeAssetDirs = new Set();
const runtimeAssetMap = new Map();
const rigFiles=rigAssets(registerRuntimeAsset,runtimeAssetDirs);
const videoProxyCache = new Map();
const projectPaths = new Map();
const sceneJobs = new SceneJobs();
// Batch authoring uses isolated batch storage. Never
// announce a second control pipe over the user's running interactive editor.
const reelMode=process.argv.includes('--studio-reel');
const batchMode=reelMode||process.argv.includes('--studio-shot');
let reelBatch;
const batchPartition='studio-shot-batch';
const presentArg=process.argv.indexOf('--present');
const requestedProject=process.argv[presentArg+1];
const launchFile=!batchMode&&presentArg>=0&&/\.pms$/i.test(requestedProject||'')
  ?path.resolve(process.env.PORTABLE_EXECUTABLE_DIR||process.cwd(),requestedProject):null;
// Explorer passes a positional filename. Keep it out of the page URL and
// separate from --present (unlinked exhibition) and --studio-shot (batch).
const editProject = !batchMode && presentArg < 0
  ? process.argv.slice(1).find(arg => !arg.startsWith('-') && /\.pms(?:reel)?$/i.test(arg))
  : null;
const LARGE_PROJECT_STREAM_THRESHOLD_BYTES = 480 * 1024 * 1024;
const PROJECT_DATA_URL_PATTERN = Buffer.from('"dataUrl":"data:', 'utf8');
const MIN_SHARP_CHECKPOINT_BYTES = 1024 * 1024 * 1024;
let mainWindow;
let automationServer;
let compositeExporter;
let bundleExporter;
let drainingCompositeExports = false;
const compositeReaders=[];

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'particle',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true
    }
  }
]);

app.whenReady().then(async () => {
  const webSession=batchMode?session.fromPartition(batchPartition,{cache:false}):session.defaultSession;
  webSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(!batchMode && (permission === 'media' || permission === 'camera'));
  });
  registerAppProtocol(webSession);
  registerIpc();
  const ready=createMainWindow();
  if (batchMode) {
    try {
      if(reelMode){
        if(process.argv.includes('--studio-shot'))throw Error('请选择单镜头或组片模式。');
        reelBatch=await createReelBatch(process.argv);
        await ready;
        await reelBatch.run(mainWindow.webContents);
        app.quit();return;
      }
      const options=readShotOptions(process.argv);
      await ready;
      const report=await runShot(options,dispatchAutomation);
      console.log(JSON.stringify(report));
      app.quit();
    } catch(error) {
      console.error('Shot:',error.message);
      app.exit(1);
    }
    return;
  }
  if (process.env.PARTICLE_STUDIO_AUTOMATION !== '0') {
    try { automationServer = await startAutomationServer(dispatchAutomation); }
    catch (error) { console.error('Local automation startup failed:', error.message); }
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  const active = [compositeExporter,bundleExporter,...compositeReaders].filter(queue=>queue?.jobs.size);
  if (!drainingCompositeExports && active.length) {
    event.preventDefault();drainingCompositeExports = true;
    const pending=active.flatMap(queue=>[...new Set([...queue.jobs.values()].map(job=>job.owner))].map(owner=>queue.cancelOwner(owner)));
    Promise.allSettled(pending).finally(()=>app.quit());
  }
});

app.on('will-quit', () => {
  void automationServer?.close().catch(() => {});
  // will-quit does not await promises. Only remove private, per-session
  // directories created by this process, and finish before Electron exits.
  for(const dir of runtimeAssetDirs){
    if(path.dirname(path.resolve(dir))!==path.resolve(tmpdir())||
       !/^(?:particle-(?:project-open|video-runtime|blend-runtime|sharp-runtime)|studio-(?:motion|rig))-[a-zA-Z0-9]{6}$/.test(path.basename(dir)))continue;
    try{rmSync(dir,{recursive:true,force:true,maxRetries:2,retryDelay:40});}
    catch(e){console.warn('Temporary files are still in use:',e.code);}
  }
  runtimeAssetDirs.clear();
  runtimeAssetMap.clear();
  videoProxyCache.clear();
});

function createMainWindow() {
  const background=process.env.PARTICLE_STUDIO_BACKGROUND==='1';
  const unattended=background&&process.env.PARTICLE_STUDIO_NO_DIALOGS==='1';
  const window = new BrowserWindow({
    show: !batchMode && !background,
    width: 1440,
    height: 920,
    minWidth: 1000,
    minHeight: 720,
    title: 'Particle Model Studio',
    icon: existsSync(appIconPath) ? appIconPath : undefined,
    backgroundColor: '#090a0c',
    webPreferences: {
      ...(batchMode && {partition:batchPartition}),
      // A hidden window's JavaScript dialog is a *separate*, visible
      // native window. Unattended profiling must never interrupt the
      // desktop. Interactive confirmations are deliberately unchanged.
      disableDialogs: unattended,
      ...(unattended&&process.platform==='win32'&&{offscreen:{useSharedTexture:true}}),
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  mainWindow = window;
  if(window.webContents.isOffscreen()){
    // Drive rAF without a transparent or focused desktop window. Return
    // the compositor surfaces immediately instead of retaining copies.
    window.webContents.on('paint',event=>event.texture?.release());
    window.webContents.setFrameRate(120);
  }
  window.on('close',event=>{
    if(batchMode||!window.reelState?.dirty&&!window.reelState?.busy)return;
    const result=dialog.showMessageBoxSync(window,{
      type:'warning',buttons:['返回工作室','退出'],defaultId:0,cancelId:0,
      message:window.reelState.busy?'组片任务正在运行，退出会停止任务。':'组片还有未保存的修改。',
      detail:'返回工作室，在「组片」中保存编排，或确认放弃本次修改后退出。'
    });
    if(result!==1)event.preventDefault();
  });
  const ownerId = window.webContents.id;
  window.webContents.once('destroyed', () => { void compositeExporter?.cancelOwner(ownerId);void bundleExporter?.cancelOwner(ownerId); });
  // The editor supplies its own localized, state-aware menu bar.
  window.setMenu(null);

  const particleStart = process.argv.find(arg => /^--particles=(point|orb|mist|smoke)$/.test(arg));
  const query = launchFile ? '?particles=point&exhibit=1'
    : editProject ? '?particles=point&openProject=1'
    : reelMode ? '?particles=point&reelBatch=1'
    : batchMode ? '?particles=point' : particleStart ? '?' + particleStart.slice(2) : '';
  return window.loadURL('particle://app/index.html' + query);
}

async function dispatchAutomation(method, params) {
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error('Main window is closed.');
  const run = (name, args = {}) => mainWindow.webContents.executeJavaScript(
    `window.particleStudio.automation(${JSON.stringify(name)}, ${JSON.stringify(args)})`
  );
  const ready = await mainWindow.webContents.executeJavaScript('Boolean(window.particleStudio?.automation)');
  if (!ready) {
    if (method === 'status') return { ready: false };
    throw new Error('Renderer is starting. Poll status until ready=true.');
  }
  if (['save_project', 'open_project', 'import_model'].includes(method) && !(await run('status')).ready) {
    throw new Error('Renderer is still loading. Poll status until ready=true.');
  }
  const owner=mainWindow.webContents.id;
  if (method === 'scene_export') {
    const info = await run('scene_read');
    if (!info.active || info.busy) throw Error('Run scene_apply or open a modeling project first; wait for any output to finish.');
    if (params.revision!=null && params.revision!==info.revision) throw Error('The modeling shot changed. Read it again.');
    return sceneJobs.issue(owner,{...params,revision:info.revision},run);
  }
  if (method === 'scene_job') {
    const job=sceneJobs.get(owner,params.id);
    const result=sceneJobs.summary(job);
    if (job.status==='running') result.progress=await run('scene_progress',{ticket:job.id});
    return result;
  }
  if (method === 'scene_cancel') return sceneJobs.cancel(owner,params.id,run);
  if (method === 'scene_import') {
    const source=absoluteArtifactPath(params.path,['.glb']);
    const stats=statSync(source);
    if(!stats.isFile()||stats.size>32*1024*1024)throw Error('Choose a self-contained GLB of at most 32 MiB.');
    const {path:ignored,...options}=params;
    return run('scene_import',{...options,url:registerRuntimeAsset(source),name:path.basename(source)});
  }
  if (method === 'save_project') {
    const destination = absoluteArtifactPath(params.path, ['.pms']);
    const snapshot = await mainWindow.webContents.executeJavaScript('window.particleStudio.captureRecoveryProject()');
    const { document, streamedAssets } = await prepareProjectDocumentForSave(snapshot);
    return writeAutomationArtifact(destination, params.overwrite, (temporary) => writeProjectDocument(temporary, document, streamedAssets));
  }
  if (method === 'open_project') {
    const source = absoluteArtifactPath(params.path, ['.pms']);
    const { document } = await readProjectDocument(source);
    validateProjectDocument(document);
    materializeProjectAssetPaths(document);
    await mainWindow.webContents.executeJavaScript(`window.particleStudio.applyProject(${JSON.stringify(document)},${JSON.stringify(path.basename(source))})`);
    projectPaths.set(mainWindow.webContents.id, { file: source, scope: documentScope(document) });
    mainWindow.setTitle(`${path.basename(source)} - Particle Model Studio`);
    return run('status');
  }
  if (method === 'import_model') {
    const source = absoluteArtifactPath(params.path, ['.glb', '.obj', '.stl', '.fbx']);
    const stats = statSync(source);
    if (!stats.isFile() || stats.size > 256 * 1024 * 1024) throw new Error('Model must be a file no larger than 256 MiB.');
    return run('import_model', { url: registerRuntimeAsset(source), name: path.basename(source), extension: path.extname(source).slice(1) });
  }
  const result = await run(method, params);
  if (['scene_preview','render_frame'].includes(method) && params.outputPath) {
    const destination = absoluteArtifactPath(params.outputPath, ['.png']);
    const bytes = Buffer.from(result.dataUrl.split(',')[1], 'base64');
    const file = await writeAutomationArtifact(destination, params.overwrite, async (temporary) => {
      await writeFile(temporary, bytes); return bytes.length;
    });
    const {dataUrl,...metadata}=result;
    return { ...file, ...metadata, mimeType: 'image/png' };
  }
  return result;
}

function registerAppProtocol(webSession) {
  webSession.protocol.handle('particle', async (request) => {
    const url = new URL(request.url);
    const pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    let filePath;
    let rootDir;

    if (pathname.startsWith('/__export-model/')) {
      filePath = path.join(exportModelDir, path.basename(pathname));
      rootDir = exportModelDir;
    } else if (pathname.startsWith('/__runtime-asset/')) {
      const [, , token] = pathname.split('/');
      const runtimePath = runtimeAssetMap.get(token);
      filePath = runtimePath && path.basename(runtimePath) === path.basename(pathname)
        ? runtimePath
        : '';
      rootDir = filePath ? path.dirname(filePath) : '';
    } else {
      filePath = path.join(distDir, pathname);
      rootDir = distDir;
    }

    if (!filePath || !isInside(rootDir, filePath)) {
      return new Response('Forbidden', { status: 403 });
    }

    if (!existsSync(filePath)) {
      return new Response('Not found', { status: 404 });
    }

    if (pathname.startsWith('/__runtime-asset/') || pathname.startsWith('/__export-model/')) {
      return createRangedFileResponse(request, filePath);
    }

    return net.fetch(pathToFileURL(filePath).toString());
  });
}

function createRangedFileResponse(request, filePath) {
  const stats = statSync(filePath);
  const size = stats.size;
  const extension = path.extname(filePath).slice(1).toLowerCase();
  const headers = {
    'Accept-Ranges': 'bytes',
    'Content-Type': projectAssetMime(extension),
    'Content-Length': String(size)
  };

  if (request.method === 'HEAD') {
    return new Response(null, { status: 200, headers });
  }

  const range = request.headers.get('range');
  if (!range) {
    return new Response(Readable.toWeb(createReadStream(filePath)), {
      status: 200,
      headers
    });
  }

  const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
  if (!match || size <= 0) {
    return new Response(null, {
      status: 416,
      headers: {
        ...headers,
        'Content-Range': `bytes */${size}`
      }
    });
  }

  let start;
  let end;
  if (match[1] === '' && match[2] !== '') {
    const suffixLength = Math.max(0, Number.parseInt(match[2], 10) || 0);
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Math.max(0, Number.parseInt(match[1], 10) || 0);
    end = match[2] === ''
      ? size - 1
      : Math.min(size - 1, Number.parseInt(match[2], 10) || size - 1);
  }

  if (start >= size || end < start) {
    return new Response(null, {
      status: 416,
      headers: {
        ...headers,
        'Content-Range': `bytes */${size}`
      }
    });
  }

  const chunkSize = end - start + 1;
  return new Response(Readable.toWeb(createReadStream(filePath, { start, end })), {
    status: 206,
    headers: {
      ...headers,
      'Content-Length': String(chunkSize),
      'Content-Range': `bytes ${start}-${end}/${size}`
    }
  });
}

const encoderChecks = new Map();
async function canEncodeModel(width, height,detail=false) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width<16 || height<16 ||
      width>4096 || height>4096 || width*height>3840*2160 || width%2 || height%2) return false;
  const size = width + 'x' + height;
  const key=detail?size+'-detail':size;
  if (!encoderChecks.has(key)) {
    // The binary can list an encoder even when the hardware/driver is absent.
    const probe = runProcess(getFfmpegPath(), ['-nostdin','-hide_banner','-v','error','-f','lavfi',
      '-i','color=c=black:s='+size+':r=30','-frames:v','2','-an',...(detail?detailNvencArgs:modelingNvencArgs),'-f','null','-'],
      {timeoutMs:6500}).then(()=>true,()=>false);
    if (encoderChecks.size>12) encoderChecks.clear();
    encoderChecks.set(key, probe);
  }
  return encoderChecks.get(key);
}

function registerIpc() {
  ipcMain.handle('composite-track-plane',async(_event,payload)=>runPlanarTrack(app.isPackaged?path.join(process.resourcesPath,'tools','composite-track.py'):path.join(appRoot,'tools','composite-track.py'),String(payload?.path||''),payload?.roi));
  compositeExporter = new CompositeVideoExport(getFfmpegPath());
  const compositeOwner = (event) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('合成操作仅接受主编辑器请求。');
    return event.sender.id;
  };
  const localSource = asset => {
    const token=/^\/__runtime-asset\/([^/]+)\//.exec(String(asset?.url || ''))?.[1];
    const registeredPath = token ? runtimeAssetMap.get(token) : undefined;
    return {registeredPath,dataUrl:asset?.dataUrl,convertAudio:!!asset?.audioCodec&&asset.audioCodec!=='aac'};
  };
  function checkCompositeDestination(file){
    const name=p=>process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p);
    const destination=name(file);
    for(const source of runtimeAssetMap.values()){
      if(name(source)===destination)throw Error('该文件是已载入的原始素材，请改用其他输出文件名。');
    }
  }
  const player=app.isPackaged&&process.env.PORTABLE_EXECUTABLE_FILE&&existsSync(process.env.PORTABLE_EXECUTABLE_FILE)
    ?path.resolve(process.env.PORTABLE_EXECUTABLE_FILE):null;
  bundleExporter=new CompositeBundle(getFfmpegPath(),{player,writeProject:async(file,live)=>{
    // Only include media actually authorized through the editor or embedded in
    // this project. No 3D models, temporary paths or original directory names.
    const assets=live.assets.map(a=>{
      const {registeredPath,dataUrl}=localSource(a);
      if(!registeredPath&&!dataUrl)throw Error('工程素材需要重新导入：'+a.name);
      return {id:a.id,name:path.basename(String(a.name)),extension:a.extension,size:a.size,
        ...(/^[a-z0-9_]{1,32}$/.test(a.audioCodec||'')?{audioCodec:a.audioCodec}:{}),
        ...(registeredPath?{path:registeredPath}:{dataUrl})};
    });
    const {document,streamedAssets}=await prepareProjectDocumentForSave({
      format:'particle-model-studio-project',schemaVersion:1,appVersion:app.getVersion(),savedAt:new Date().toISOString(),
      scene:{model:null,sceneModels:null,options:{}},liveComposite:{...live,openOnLoad:true,standalone:true,assets}
    });
    for (const asset of document.liveComposite.assets) delete asset.sourcePath;
    return writeProjectDocument(file,document,streamedAssets);
  }});
  ipcMain.handle('composite-bundle-features',event=>{compositeOwner(event);return {player:!!player}});
  ipcMain.handle('composite-bundle-begin',async(event,payload)=>{
    const owner=compositeOwner(event);
    const {width,height,frames,fps,live,alpha,layer,recipe,player:includePlayer}=payload;
    if(compositeExporter.jobs.size||bundleExporter.jobs.size)throw Error('已有合成任务正在运行。');
    const clip=live?.graph?.nodes?.find(n=>n.id==='plate');
    const plateName=live?.assets?.find(a=>a.id===clip?.params?.asset)?.name;
    const name=plateName?sanitizeFilename(path.parse(String(plateName)).name).slice(0,72):'实景合成';
    const target=await dialog.showSaveDialog(mainWindow,{title:'打包实景合成',defaultPath:name+'_交接.zip',filters:[{name:'ZIP 交接包',extensions:['zip']}]});
    if(target.canceled||!target.filePath)return {cancelled:true};
    let source=null;
    if(live.keepAudio){
      const plate=live.graph.nodes.find(n=>n.id==='plate'), asset=live.assets.find(a=>a.id===plate?.params.asset);
      if(!asset||plate.params.speed!==1||plate.params.offset||plate.params.loop!=='hold')throw Error('底片原声需要原速、零偏移、非循环的视频。');
      source=localSource(asset);
    }
    return bundleExporter.begin(owner,{width,height,frames,fps,path:target.filePath,alpha:!!alpha,layer,recipe,player:!!includePlayer},live,source);
  });
  ipcMain.handle('composite-bundle-frame',(event,payload)=>bundleExporter.write(compositeOwner(event),payload));
  ipcMain.handle('composite-bundle-finish',(event,{id})=>bundleExporter.finish(compositeOwner(event),id));
  ipcMain.handle('composite-bundle-cancel',(event,{id})=>bundleExporter.cancel(compositeOwner(event),id));
  // Reader 0 is for interactive analysis. Readers 1 and 2 are bounded to
  // an active export and stream the plate and holdout at their native sizes.
  for(let i=0;i<3;i++)compositeReaders.push(new CompositeSampler(getFfmpegPath()));
  const reader=slot=>{
    if(!Number.isInteger(slot)||!compositeReaders[slot])throw Error('视频解码通道无效。');
    return compositeReaders[slot];
  };
  ipcMain.handle('composite-inspect-movie', (event, asset) => {
    compositeOwner(event);return inspectMovie(getFfmpegPath(),localSource(asset));
  });
  ipcMain.handle('composite-plate-proxy',(event,asset)=>{
    compositeOwner(event);
    const source=localSource(asset);
    if(!['mp4','m4v'].includes(asset?.extension)||!source.registeredPath&&!source.dataUrl)
      throw Error('需要本地 MP4 底片。');
    return prepareVideoProxy({path:source.registeredPath,dataUrl:source.dataUrl,name:asset.name,extension:asset.extension,opaquePlate:true});
  });
  ipcMain.handle('composite-sample-start', async (event, {asset,options,slot=0}) => {
    const owner=compositeOwner(event);
    if(slot&&![...compositeExporter.jobs.values(),...bundleExporter.jobs.values()].some(j=>j.owner===owner))
      throw Error('请先创建视频输出任务。');
    const sampler=reader(slot);
    const job=await sampler.start(owner,localSource(asset),options,slot!==0);
    if (event.sender.isDestroyed()) {await sampler.stop(owner,job.id);throw Error('窗口已关闭。');}
    return job;
  });
  app.on('web-contents-created',(_,contents)=>{
    const id=contents.id;
    contents.once('destroyed',()=>compositeReaders.forEach(s=>void s.stop(id).catch(()=>{})));
  });
  ipcMain.handle('composite-sample-read', (event,id,slot=0)=>reader(slot).read(compositeOwner(event),id));
  ipcMain.handle('composite-sample-stop', (event,id,slot=0)=>reader(slot).stop(compositeOwner(event),id));
  ipcMain.handle('composite-register-media', (event, payload = {}) => {
    compositeOwner(event);
    const source = path.resolve(String(payload.path || ''));
    const extension = path.extname(source).slice(1).toLowerCase();
    if (!['png','jpg','jpeg','webp','mp4','m4v','mov','webm'].includes(extension) || !statSync(source).isFile()) throw new Error('请选择图片或视频文件。');
    return { name: path.basename(source), extension, path: source, size: statSync(source).size, url: registerRuntimeAsset(source) };
  });
  ipcMain.handle('modeling-save-glb', async (event, payload = {}) => {
    compositeOwner(event);
    if (!(payload.bytes instanceof Uint8Array) || payload.bytes.byteLength > 128 * 1024 * 1024) {
      throw Error('导出模型超出大小限制。');
    }
    const data = Buffer.from(payload.bytes.buffer, payload.bytes.byteOffset, payload.bytes.byteLength);
    if (data.length < 20 || data.readUInt32LE(0) !== 0x46546c67 || data.readUInt32LE(4) !== 2 ||
        data.readUInt32LE(8) !== data.length) throw Error('模型数据不完整。');
    if (payload.ticket) {
      const destination=sceneJobs.claim(event.sender.id,payload.ticket,'glb');
      await writeFile(destination,data,{flag:'wx'});
      return {ok:true};
    }
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出建模部件', defaultPath: sanitizeFilename(payload.name || '建模场景') + '.glb',
      filters: [{name:'glTF 二进制模型',extensions:['glb']}]
    });
    if (result.canceled || !result.filePath) return { cancelled: true };
    const file = /\.glb$/i.test(result.filePath) ? result.filePath : result.filePath + '.glb';
    checkCompositeDestination(file);
    const temporary = file + '.' + Date.now() + '.partial';
    try {
      await writeFile(temporary, data, { flag:'wx' });
      await rename(temporary, file);
    } finally { await rm(temporary, { force:true }); }
    return { path: file };
  });
  ipcMain.handle('composite-save-png', async (event, payload = {}) => {
    compositeOwner(event);const png = decodeCompositePng(payload.dataUrl);
    const result = await dialog.showSaveDialog(mainWindow, { title: payload.source === 'modeling' ? '保存建模画面 PNG' : '保存合成 PNG', defaultPath: payload.source === 'modeling' ? '湖畔建模.png' : '实景合成.png', filters: [{ name: 'PNG 图像', extensions: ['png'] }] });
    if(result.canceled)return {cancelled:true};
    checkCompositeDestination(result.filePath);
    await writeFile(result.filePath,png);return {path:result.filePath};
  });
  ipcMain.on('reel-state',(event,state)=>{
    if(!batchMode&&event.sender===mainWindow?.webContents)
      mainWindow.reelState={busy:state?.busy===true,dirty:state?.dirty===true};
  });
  ipcMain.handle('save-reel',async(event,payload)=>{
    compositeOwner(event);
    const data=payload?.bytes;
    if(batchMode||!(data instanceof Uint8Array)||data.byteLength>REEL_LIMITS.file||data.byteLength<64)
      throw Error('请在主编辑器中保存有效组片。');
    const sample=Buffer.from(data.buffer,data.byteOffset,Math.min(160,data.byteLength)).toString('utf8');
    if(!sample.startsWith('{"format":"'+REEL_FORMAT+'"'))throw Error('组片内容无效。');
    const name=sanitizeFilename(path.basename(String(payload.name||'组片')).replace(/\.pmsreel$/i,''))||'组片';
    const picked=await dialog.showSaveDialog(mainWindow,{title:'保存组片副本',defaultPath:name+'.pmsreel',
      filters:[{name:'Particle Studio 组片',extensions:['pmsreel']}]});
    if(picked.canceled||!picked.filePath)return {cancelled:true};
    const file=/\.pmsreel$/i.test(picked.filePath)?picked.filePath:picked.filePath+'.pmsreel';
    if(existsSync(file)&&file!==picked.filePath)throw Error('请另选新的组片文件名。');
    const temp=file+'.'+randomUUID()+'.partial';
    try{await writeFile(temp,data,{flag:'wx'});await rename(temp,file);}
    finally{await rm(temp,{force:true}).catch(()=>{});}
    return {name:path.basename(file),path:file};
  });
  ipcMain.handle('reel-batch-input',async event=>{
    compositeOwner(event);
    if(!reelMode||!reelBatch)throw Error('未启动离线组片。');
    return reelBatch.load();
  });
  ipcMain.handle('composite-export-begin', async (event, payload = {}) => {
    const owner = compositeOwner(event), format = payload.format === 'mov' ? 'mov' : 'mp4';
    if(payload.source==='reel'){
      if(batchMode&&!reelBatch?.destination)throw Error('未指定组片输出。');
      const result=batchMode?{filePath:reelBatch.destination}:await dialog.showSaveDialog(mainWindow,{
        title:'输出组片 · 请选择新文件名',defaultPath:'组片.mp4',filters:[{name:'MP4',extensions:['mp4']}]
      });
      if(result.canceled)return {cancelled:true};
      const file=result.filePath;
      if(!file||path.extname(file).toLowerCase()!=='.mp4'||existsSync(file))throw Error('请另选未使用的 MP4 文件名，不覆盖已有作品。');
      checkCompositeDestination(file);
      const {width,height,fps,frames,fadeIn,fadeOut}=payload;
      const nvenc=payload.hardware!==false&&await canEncodeModel(width,height);
      if(event.sender.isDestroyed())return {cancelled:true};
      const job=await compositeExporter.beginReel(owner,{path:file,width,height,fps,frames,nvenc,fadeIn,fadeOut},payload.soundtrack);
      if(event.sender.isDestroyed()){
        await compositeExporter.cancel(owner,job);
        return {cancelled:true};
      }
      return job;
    }
    const result = payload.ticket && payload.source==='modeling' && format==='mp4'
      ? { filePath:sceneJobs.claim(owner,payload.ticket,'mp4') }
      : await dialog.showSaveDialog(mainWindow, { title: payload.source === 'modeling' ? '渲染建模镜头' : '渲染实景合成视频', defaultPath: `${payload.source === 'modeling' ? '建模镜头' : '实景合成'}.${format}`, filters: [{ name: format.toUpperCase(), extensions: [format] }] });
    if(result.canceled)return {cancelled:true};
    checkCompositeDestination(result.filePath);
    const {width,height,fps,frames}=payload;
    const options={width,height,fps,frames,format,path:result.filePath,raw:payload.raw===true};
    if (payload.source === 'modeling' && options.raw && format==='mp4' && !payload.plateAudio) {
      options.opaque = true;
      options.videoDetail=payload.videoDetail===true;
      options.nvenc = payload.hardware !== false && await canEncodeModel(width,height,options.videoDetail);
      if(event.sender.isDestroyed())return {cancelled:true};
    }
    if (payload.source==='modeling'&&options.opaque&&payload.soundtrack) {
      return compositeExporter.beginReel(owner,options,payload.soundtrack);
    }
    if (!payload.plateAudio) return compositeExporter.begin(owner,options);
    return compositeExporter.beginWithAudio(owner, options, localSource(payload.plateAudio));
  });
  ipcMain.handle('composite-export-frame', (event,payload) => compositeExporter.write(compositeOwner(event),payload));
  ipcMain.handle('composite-export-finish', (event,payload) => compositeExporter.finish(compositeOwner(event),payload));
  ipcMain.handle('composite-export-cancel', (event,payload) => compositeExporter.cancel(compositeOwner(event),payload));
  ipcMain.handle('export-mov', async (event, payload) => {
    return exportMov(payload || {}, (progress) => {
      if (!event.sender.isDestroyed()) event.sender.send('export-progress', progress);
    });
  });

  ipcMain.handle('save-project', async (event, payload) => {
    try {
      return await saveProjectFile(event, payload || {});
    } catch (error) {
      const formatted = formatProjectSaveError(error);
      console.error('Project save failed.', error);
      return {
        ok: false,
        error: formatted,
        code: error?.code || 'PROJECT_SAVE_FAILED'
      };
    }
  });

  ipcMain.handle('save-project-recovery', async (event, payload) => {
    try {
      return await saveProjectRecoveryFile(event, payload || {});
    } catch (error) {
      console.error('Project recovery save failed.', error);
      return {
        ok: false,
        error: formatProjectSaveError(error),
        code: error?.code || 'PROJECT_RECOVERY_SAVE_FAILED'
      };
    }
  });

  ipcMain.handle('studio-exhibit', (event, on) => {
    if (!batchMode && mainWindow && !mainWindow.isDestroyed() && event.sender===mainWindow.webContents) {
      if (process.env.PARTICLE_STUDIO_BACKGROUND!=='1') mainWindow.setFullScreen(on===true);
    }
  });
  ipcMain.handle('launch-model-project',async event=>{
    if(!launchFile||!mainWindow||event.sender!==mainWindow.webContents)throw Error('启动时未指定建模工程。');
    const {document}=await readProjectDocument(launchFile);
    validateProjectDocument(document);
    if(documentScope(document)!=='modeling')throw Error('沉浸启动需要独立建模工程。');
    return {name:path.basename(launchFile),document};
  });
  let illuminationJob=null;
  const owner=event=>mainWindow&&event.sender===mainWindow.webContents&&!batchMode;
  app.on('will-quit',()=>illuminationJob?.abort());
  ipcMain.handle('cancel-blend-light',event=>{
    if(owner(event))illuminationJob?.abort();
  });
  ipcMain.handle('bake-blend-light',async(event,payload)=>{
    if(!owner(event)||illuminationJob)throw Error('请先完成当前光照烘焙。');
    const file=payload?.path;
    if(typeof file!=='string'||!path.isAbsolute(file)||!/^.+\.blend$/i.test(file))
      throw Error('请选择原始 .blend 文件。');
    const task=new AbortController();
    illuminationJob=task;
    const stop=()=>task.abort();
    event.sender.once('destroyed',stop);
    try{
      const doc=normalizeModelingRecipe(payload.modeling);
      const cache=await bakeBlendLight(file,await findBlenderExecutable(),doc,payload.target,payload.samples,task.signal);
      return {ok:true,cache};
    }catch(e){return {ok:false,error:e.message||'光照烘焙失败。',cancelled:task.signal.aborted};}
    finally{event.sender.off('destroyed',stop);illuminationJob=null;}
  });
  ipcMain.handle('import-rig-file',async(event,file)=>{
    if(!owner(event))throw Error('请在建模工作区导入角色。');
    return rigFiles.importFile(file,/\.blend$/i.test(file)?await findBlenderExecutable():null);
  });
  ipcMain.handle('motion-source-project',async(event,file)=>{
    if(!owner(event)||typeof file!=='string'||!path.isAbsolute(file)||path.extname(file).toLowerCase()!=='.pms')
      throw Error('请选择包含动作的本机工程。');
    const {document}=await readProjectDocument(file);
    validateProjectDocument(document);
    if(!document.modeling)throw Error('工程没有可用的建模动作。');
    return {modeling:normalizeModelingRecipe(document.modeling)};
  });
  ipcMain.handle('model-rig-url',async(event,handle)=>{
    if(!mainWindow||event.sender!==mainWindow.webContents)throw Error('角色读取会话无效。');
    return (await rigFiles.resolve(handle)).url;
  });
  ipcMain.handle('preview-memory',event=>{
    if(!owner(event))return null;
    return {total:totalmem(),free:freemem(),measured:true};
  });
  ipcMain.handle('texture-memory',async event=>{
    if(!mainWindow||event.sender!==mainWindow.webContents)return null;
    return textureMemory(app);
  });
  ipcMain.handle('motion-stage',(event,message)=>{
    if(!owner(event))throw Error('请在建模工作区操作。');
    return rigFiles.storeMotion(message);
  });
  ipcMain.handle('pmx-images',async(event,file,large)=>{
    if(!mainWindow||event.sender!==mainWindow.webContents||batchMode)throw Error('请在建模工作区导入。');
    if(!file)return [];
    const pack=await localPmx(file,[],48*1048576);
    if(pack.images.some(v=>v.source)){
      if(!large)throw Error('大贴图请用桌面版的角色导入入口。');
      return {handle:await rigFiles.pmxSource(pack)};
    }
    return pack.images;
  });
  ipcMain.handle('import-blend-scene',async(event,payload)=>{
    if(!mainWindow||event.sender!==mainWindow.webContents||batchMode)throw Error('请在建模工作区导入。');
    const file=payload?.path;
    if(typeof file!=='string'||!path.isAbsolute(file)||!/\.blend$/i.test(file))throw Error('请选择本地 .blend 文件。');
    try{
      const result=await importBlendScene(file,await findBlenderExecutable());
      return {ok:true,...result};
    }catch(e){return {ok:false,error:e.message||'读取 Blender 场景失败。'};}
  });
  ipcMain.handle('open-project', async (event, payload) => {
    if (payload?.startup) {
      if (!editProject || event.sender !== mainWindow?.webContents) throw Error('未指定启动工程。');
      return openProjectFile(event, { path: path.resolve(process.env.PORTABLE_EXECUTABLE_DIR || process.cwd(), editProject) });
    }
    return openProjectFile(event, payload);
  });

  ipcMain.handle('prepare-video-proxy', async (_event, payload) => {
    return prepareVideoProxy(payload || {});
  });

  ipcMain.handle('convert-blend-to-glb', async (_event, payload) => {
    return convertBlendToGlb(payload || {});
  });

  ipcMain.handle('check-local-sharp', async () => {
    return checkLocalSharp();
  });

  ipcMain.handle('install-local-sharp', async (_event, payload) => {
    return installLocalSharp(payload || {});
  });

  ipcMain.handle('run-local-sharp', async (_event, payload) => {
    return runLocalSharp(payload || {});
  });

  ipcMain.handle('show-item-in-folder', async (_event, filePath) => {
    if (filePath && existsSync(filePath)) {
      shell.showItemInFolder(filePath);
    }
  });
}

async function saveProjectFile(event, payload) {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const ownerId = event.sender.id;
  const previous = projectPaths.get(ownerId);
  const scope = documentScope(payload.document);
  let outputPath = !payload.saveAs && previous?.scope === scope ? previous.file : '';
  const suggestedName = sanitizeFilename(payload.suggestedName || 'untitled-project');

  if (!outputPath) {
    const result = await dialog.showSaveDialog(owner || undefined, {
      title: '保存 Particle Model Studio 工程',
      defaultPath: `${suggestedName}.pms`,
      filters: [
        { name: 'Particle Model Studio Project', extensions: ['pms'] },
        { name: 'JSON', extensions: ['json'] }
      ]
    });
    if (result.canceled || !result.filePath) {
      return { ok: false, canceled: true };
    }
    outputPath = result.filePath.toLowerCase().endsWith('.pms') ? result.filePath : `${result.filePath}.pms`;
  }

  const { document, streamedAssets } = await prepareProjectDocumentForSave(payload.document || {});
  const bytes = await writeProjectDocument(outputPath, document, streamedAssets);
  projectPaths.set(ownerId, { file: outputPath, scope });
  if (owner && !owner.isDestroyed()) {
    owner.setTitle(`${path.basename(outputPath)} - Particle Model Studio`);
  }
  return {
    ok: true,
    path: outputPath,
    name: path.basename(outputPath),
    bytes
  };
}

async function saveProjectRecoveryFile(_event, payload) {
  const recoveryDir = path.join(app.getPath('documents'), 'Particle Model Studio Recovery');
  await mkdir(recoveryDir, { recursive: true });
  const suggestedName = sanitizeFilename(payload.suggestedName || 'particle-project');
  const outputPath = path.join(recoveryDir, `${suggestedName}-recovery-${timestampName()}.pms`);
  const { document, streamedAssets } = await prepareProjectDocumentForSave(payload.document || {});
  const bytes = await writeProjectDocument(outputPath, document, streamedAssets);
  return {
    ok: true,
    path: outputPath,
    name: path.basename(outputPath),
    bytes
  };
}

async function openProjectFile(event, payload) {
  const owner = BrowserWindow.fromWebContents(event.sender);
  let inputPath;
  if (payload?.path !== undefined) {
    if (typeof payload.path !== 'string' || !path.isAbsolute(payload.path) || !['.pms','.pmsreel','.json'].includes(path.extname(payload.path).toLowerCase())) throw new Error('请拖入有效的 PMS 工程文件。');
    inputPath = path.resolve(payload.path);
    if (!statSync(inputPath).isFile()) throw new Error('请拖入工程文件，而不是目录。');
  } else {
  const result = await dialog.showOpenDialog(owner || undefined, {
    title: '打开 Particle Model Studio 工程',
    properties: ['openFile'],
    filters: [
      { name: '工作室工程与组片', extensions: ['pms','pmsreel'] },
      { name: 'JSON', extensions: ['json'] }
    ]
  });
  if (result.canceled || !result.filePaths[0]) {
    return { ok: false, canceled: true };
  }

  inputPath = result.filePaths[0];
  }
  if(path.extname(inputPath).toLowerCase()==='.pmsreel'){
    if(statSync(inputPath).size>REEL_LIMITS.file)throw Error('组片文件过大。');
    const reel=JSON.parse((await readFile(inputPath,'utf8')).replace(/^\uFEFF/,''));
    if(reel?.format!==REEL_FORMAT)throw Error('组片文件格式错误。');
    return {ok:true,name:path.basename(inputPath),reel};
  }
  const { document, largeProject } = await readProjectDocument(inputPath);
  validateProjectDocument(document);
  materializeProjectAssetPaths(document);
  projectPaths.set(event.sender.id, { file: inputPath, scope: documentScope(document) });
  if (owner && !owner.isDestroyed()) {
    owner.setTitle(`${path.basename(inputPath)} - Particle Model Studio`);
  }
  return {
    ok: true,
    path: inputPath,
    name: path.basename(inputPath),
    document,
    largeProject
  };
}

async function readProjectDocument(inputPath) {
  const size = statSync(inputPath).size;
  const file=await openStreamHeader(inputPath,'r');
  const prefix=Buffer.alloc(32);
  try{await file.read(prefix,0,prefix.length,0);}finally{await file.close();}
  const hasRigs=prefix.toString('utf8').startsWith('{"rigStreams":1,');
  if (hasRigs||size > LARGE_PROJECT_STREAM_THRESHOLD_BYTES) {
    return streamLargeProjectDocument(inputPath,hasRigs&&size<=LARGE_PROJECT_STREAM_THRESHOLD_BYTES);
  }

  try {
    return {
      document: JSON.parse((await readFile(inputPath, 'utf8')).replace(/^\uFEFF/, '')),
      largeProject: null
    };
  } catch (error) {
    if (isProjectStringTooLargeError(error)) {
      return streamLargeProjectDocument(inputPath);
    }
    throw error;
  }
}

function isProjectStringTooLargeError(error) {
  return error?.code === 'ERR_STRING_TOO_LONG' ||
    /Cannot create a string longer/i.test(String(error?.message || error));
}

async function streamLargeProjectDocument(inputPath,onlyRigs=false) {
  const runtimeDir = await mkdtemp(path.join(tmpdir(), 'particle-project-open-'));
  const slimPath = path.join(runtimeDir, 'project.slim.pms');
  const input = createReadStream(inputPath, { highWaterMark: 1024 * 1024 });
  const output = createWriteStream(slimPath);
  const extractedAssets = [];
  let buffer = Buffer.alloc(0);
  let state = 'scan';
  let recentText = '';
  let dataHeader = '';
  let activeAsset = null;

  const appendRecent = (chunk) => {
    if (!chunk?.length) {
      return;
    }
    recentText = `${recentText}${chunk.toString('utf8')}`.slice(-16384);
  };

  const writeRaw = async (chunk) => {
    if (!chunk?.length) {
      return;
    }
    await writeStreamChunk(output, chunk);
    appendRecent(chunk);
  };

  try {
    for await (const chunk of input) {
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;

      while (buffer.length) {
        if (state === 'scan') {
          const index = buffer.indexOf(PROJECT_DATA_URL_PATTERN);
          if (index < 0) {
            const safeLength = Math.max(0, buffer.length - PROJECT_DATA_URL_PATTERN.length + 1);
            if (safeLength > 0) {
              await writeRaw(buffer.subarray(0, safeLength));
              buffer = buffer.subarray(safeLength);
            }
            break;
          }

          await writeRaw(buffer.subarray(0, index));
          buffer = buffer.subarray(index + PROJECT_DATA_URL_PATTERN.length);
          dataHeader = 'data:';
          state = 'header';
        }

        if (state === 'header') {
          const commaIndex = buffer.indexOf(0x2c);
          if (commaIndex < 0) {
            dataHeader += buffer.toString('ascii');
            buffer = Buffer.alloc(0);
            break;
          }

          dataHeader += buffer.subarray(0, commaIndex + 1).toString('ascii');
          buffer = buffer.subarray(commaIndex + 1);
          const motion=dataHeader==='data:application/x-pms-motion;base64,'&&recentText.endsWith('"storage":"rig-motion",');
          const rig=motion||dataHeader==='data:model/gltf-binary;base64,'&&recentText.endsWith('"storage":"rig-glb",');
          if(!rig&&(onlyRigs||dataHeader==='data:application/x-pms-motion;base64,')){
            await writeRaw(Buffer.from('"dataUrl":"'+dataHeader,'utf8'));
            state='scan';continue;
          }
          activeAsset = createLargeProjectAsset(runtimeDir, dataHeader, motion?'{"name":"actor.pmsm"}':rig?'{"name":"rig.glb"}':recentText, extractedAssets.length);
          extractedAssets.push(activeAsset.summary);
          const replacement=rig?'"dataUrl":'+JSON.stringify(rigFiles.remember(activeAsset.summary.path,activeAsset.summary.url,motion)):
            createLargeProjectAssetReplacement(activeAsset);
          await writeStreamChunk(output, Buffer.from(replacement, 'utf8'));
          state = 'base64';
        }

        if (state === 'base64') {
          const quoteIndex = buffer.indexOf(0x22);
          if (quoteIndex < 0) {
            await writeBase64AssetChunk(activeAsset, buffer.toString('ascii'));
            buffer = Buffer.alloc(0);
            break;
          }

          await writeBase64AssetChunk(activeAsset, buffer.subarray(0, quoteIndex).toString('ascii'));
          await finishLargeProjectAsset(activeAsset);
          activeAsset = null;
          buffer = buffer.subarray(quoteIndex + 1);
          state = 'scan';
        }
      }
    }

    if (state !== 'scan') {
      throw new Error('超大工程中的内嵌素材数据不完整，无法完成流式打开。');
    }

    await writeRaw(buffer);
    output.end();
    await once(output, 'finish');
    const document = JSON.parse((await readFile(slimPath, 'utf8')).replace(/^\uFEFF/, ''));
    runtimeAssetDirs.add(runtimeDir);
    return {
      document,
      largeProject: {
        streamed: true,
        originalBytes: statSync(inputPath).size,
        slimBytes: statSync(slimPath).size,
        extractedAssets: extractedAssets.map((asset) => ({
          name: asset.name,
          extension: asset.extension,
          bytes: asset.bytes,
          path: asset.path
        }))
      }
    };
  } catch (error) {
    if (activeAsset?.stream) {
      activeAsset.stream.destroy();
    }
    output.destroy();
    await rm(runtimeDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

function createLargeProjectAsset(runtimeDir, header, recentText, index) {
  if (!/;base64,$/i.test(header)) {
    throw new Error('超大工程包含非 base64 的 dataUrl，暂时无法流式拆包。');
  }

  const mime = /^data:([^;,]+)?/i.exec(header)?.[1] || 'application/octet-stream';
  const name = inferRecentProjectString(recentText, 'name') ||
    inferRecentProjectString(recentText, 'label') ||
    `asset-${index + 1}`;
  const extension = inferLargeProjectAssetExtension(recentText, mime, name);
  const safeName = sanitizeFilename(name);
  const filename = `${String(index + 1).padStart(3, '0')}-${safeName.toLowerCase().endsWith(`.${extension}`) ? safeName : `${safeName}.${extension}`}`;
  const filePath = path.join(runtimeDir, filename);
  const url = registerRuntimeAsset(filePath, filename);
  const stream = createWriteStream(filePath);
  const summary = {
    name,
    extension,
    mime,
    path: filePath,
    url,
    bytes: 0
  };
  return {
    stream,
    summary,
    base64Remainder: ''
  };
}

function createLargeProjectAssetReplacement(asset) {
  return [
    '"dataUrl":null',
    `"path":${JSON.stringify(asset.summary.path)}`,
    `"sourcePath":${JSON.stringify(asset.summary.path)}`,
    `"url":${JSON.stringify(asset.summary.url)}`
  ].join(',');
}

async function writeBase64AssetChunk(asset, chunk) {
  if (!asset || !chunk) {
    return;
  }
  const clean = chunk.replace(/\s+/g, '');
  if (!clean) {
    return;
  }
  const combined = `${asset.base64Remainder}${clean}`;
  const flushLength = combined.length - (combined.length % 4);
  if (flushLength > 0) {
    const bytes = Buffer.from(combined.slice(0, flushLength), 'base64');
    if (bytes.length) {
      asset.summary.bytes += bytes.length;
      await writeStreamChunk(asset.stream, bytes);
    }
  }
  asset.base64Remainder = combined.slice(flushLength);
}

async function finishLargeProjectAsset(asset) {
  if (!asset) {
    return;
  }
  if (asset.base64Remainder) {
    const bytes = Buffer.from(asset.base64Remainder, 'base64');
    if (bytes.length) {
      asset.summary.bytes += bytes.length;
      await writeStreamChunk(asset.stream, bytes);
    }
    asset.base64Remainder = '';
  }
  asset.stream.end();
  await once(asset.stream, 'finish');
}

function registerRuntimeAsset(filePath, filename = path.basename(filePath)) {
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  runtimeAssetMap.set(token, filePath);
  return `/__runtime-asset/${token}/${encodeURIComponent(filename)}`;
}

function inferRecentProjectString(text, key) {
  const matches = [...String(text).matchAll(new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, 'g'))];
  const raw = matches.at(-1)?.[1];
  if (!raw) {
    return '';
  }
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return raw;
  }
}

function inferLargeProjectAssetExtension(recentText, mime, name) {
  const explicit = inferRecentProjectString(recentText, 'extension');
  const fromName = String(name || '').split('.').pop();
  const fromMime = extensionFromMime(mime);
  return sanitizeProjectAssetExtension(explicit || fromName || fromMime || 'bin');
}

function extensionFromMime(mime) {
  const values = {
    'model/gltf-binary': 'glb',
    'application/x-pms-motion': 'pmsm',
    'model/gltf+json': 'gltf',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/vnd.radiance': 'hdr',
    'image/x-exr': 'exr',
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
    'video/webm': 'webm'
  };
  return values[String(mime || '').toLowerCase()] || '';
}

function sanitizeProjectAssetExtension(value) {
  const extension = String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return extension || 'bin';
}

function materializeProjectAssetPaths(document) {
  const scene = document?.scene || {};
  const materialize = (descriptor) => {
    if (!descriptor || typeof descriptor !== 'object') {
      return descriptor;
    }
    const sourcePath = descriptor.path || descriptor.sourcePath;
    if (!sourcePath || !existsSync(String(sourcePath))) {
      return descriptor;
    }
    const absolutePath = path.resolve(String(sourcePath));
    descriptor.path = absolutePath;
    if (!descriptor.dataUrl) {
      const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      runtimeAssetMap.set(token, absolutePath);
      descriptor.url = `/__runtime-asset/${token}/${encodeURIComponent(path.basename(absolutePath))}`;
    }
    return descriptor;
  };

  scene.model = materialize(scene.model);
  scene.morphTarget = materialize(scene.morphTarget);
  scene.world = materialize(scene.world);
  scene.imageSplat = materialize(scene.imageSplat);
  if (Array.isArray(scene.videoPlanes?.items)) {
    scene.videoPlanes.items.forEach(materialize);
  }
  if (Array.isArray(scene.sceneModels?.models)) {
    scene.sceneModels.models.forEach(materialize);
  }
  if (Array.isArray(document.liveComposite?.assets)) document.liveComposite.assets.forEach(materialize);
}

function validateProjectDocument(document) {
  if (!document || document.format !== 'particle-model-studio-project' || Number(document.schemaVersion) !== 1) {
    throw new Error('这不是有效的 Particle Model Studio .pms 工程文件。');
  }
  if (!document.scene || typeof document.scene !== 'object') {
    throw new Error('工程文件缺少场景数据。');
  }
}

async function prepareProjectDocumentForSave(document) {
  const sourceScene = document?.scene || {};
  const scene = { ...sourceScene };
  const embedded = { ...document, scene };
  const streamedAssets = [];
  if (scene.model) {
    scene.model = await prepareProjectAsset(scene.model, streamedAssets);
  }
  if (scene.morphTarget) {
    scene.morphTarget = await prepareProjectAsset(scene.morphTarget, streamedAssets);
  }
  if (scene.world) {
    scene.world = await prepareProjectAsset(scene.world, streamedAssets);
  }
  if (scene.imageSplat) {
    scene.imageSplat = await prepareProjectAsset(scene.imageSplat, streamedAssets);
  }
  if (Array.isArray(scene.videoPlanes?.items)) {
    const items = [];
    for (const video of scene.videoPlanes.items) {
      items.push(await prepareProjectAsset(video, streamedAssets));
    }
    scene.videoPlanes = { ...scene.videoPlanes, items };
  }
  if (Array.isArray(scene.sceneModels?.models)) {
    const models = [];
    for (const model of scene.sceneModels.models) {
      models.push(await prepareProjectAsset(model, streamedAssets));
    }
    scene.sceneModels = { ...scene.sceneModels, models };
  }
  if (Array.isArray(document.liveComposite?.assets)) {
    const assets = [];
    for (const asset of document.liveComposite.assets) assets.push(await prepareProjectAsset(asset, streamedAssets));
    embedded.liveComposite = { ...document.liveComposite, assets };
  }
  const prepared=await rigFiles.stage(embedded,streamedAssets);
  return { document: prepared, streamedAssets };
}

async function prepareProjectAsset(descriptor, streamedAssets) {
  const embedded = { ...descriptor };
  const sourcePath = embedded.path ? path.resolve(String(embedded.path)) : '';
  if (sourcePath && existsSync(sourcePath)) {
    const extension = String(embedded.extension || path.extname(sourcePath).slice(1)).toLowerCase();
    const token = `__PMS_STREAMED_ASSET_${streamedAssets.length}_${Date.now()}__`;
    streamedAssets.push({ token, sourcePath, mime: projectAssetMime(extension) });
    embedded.dataUrl = token;
    embedded.size = embedded.size || statSync(sourcePath).size;
    embedded.sourcePath = sourcePath;
  }
  if (!embedded.dataUrl) {
    const missing = new Error(`无法读取素材“${embedded.name || sourcePath || '未命名素材'}”，请重新导入后再保存。`);
    missing.code = 'PROJECT_ASSET_MISSING';
    throw missing;
  }
  delete embedded.path;
  delete embedded.url;
  return embedded;
}

async function writeProjectDocument(outputPath, document, streamedAssets) {
  const serialized = JSON.stringify(document);
  const outputDir = path.dirname(outputPath);
  if (!existsSync(outputDir)) {
    const missingDir = new Error(`保存目录不存在：${outputDir}`);
    missingDir.code = 'ENOENT';
    throw missingDir;
  }
  const tempPath = `${outputPath}.${process.pid}.${Date.now()}.tmp`;
  const output = createWriteStream(tempPath, { encoding: 'utf8' });
  const streamError = once(output, 'error').then(([error]) => {
    throw error;
  });
  let cursor = 0;

  try {
    for (const asset of streamedAssets) {
      const quotedToken = JSON.stringify(asset.token);
      const tokenIndex = serialized.indexOf(quotedToken, cursor);
      if (tokenIndex < 0) {
        const tokenError = new Error(`工程素材占位符丢失：${path.basename(asset.sourcePath)}`);
        tokenError.code = 'PROJECT_ASSET_TOKEN_MISSING';
        throw tokenError;
      }

      await writeStreamChunk(output, serialized.slice(cursor, tokenIndex));
      await writeStreamChunk(output, `"data:${asset.mime};base64,`);
      const input = createReadStream(asset.sourcePath, { encoding: 'base64' });
      for await (const chunk of input) {
        await writeStreamChunk(output, chunk);
      }
      await writeStreamChunk(output, '"');
      cursor = tokenIndex + quotedToken.length;
    }

    await writeStreamChunk(output, serialized.slice(cursor));
    output.end();
    await Promise.race([once(output, 'finish'), streamError]);
    await replaceProjectFile(tempPath, outputPath);
    return statSync(outputPath).size;
  } catch (error) {
    output.destroy();
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

async function writeStreamChunk(stream, chunk) {
  if (!chunk || stream.write(chunk)) {
    return;
  }
  await Promise.race([
    once(stream, 'drain'),
    once(stream, 'error').then(([error]) => {
      throw error;
    })
  ]);
}

async function replaceProjectFile(tempPath, outputPath) {
  try {
    await rename(tempPath, outputPath);
  } catch (error) {
    if (!['EEXIST', 'EPERM'].includes(error?.code)) {
      throw error;
    }
    await copyFile(tempPath, outputPath);
    await rm(tempPath, { force: true });
  }
}

function formatProjectSaveError(error) {
  const code = error?.code || '';
  if (code === 'ENOSPC') {
    return '磁盘空间不足，请清理空间或选择其他磁盘。';
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return '没有写入权限，请保存到“文档”或其他可写目录。';
  }
  if (code === 'ENOENT') {
    return '保存目录或工程素材不存在，请重新选择位置或导入素材。';
  }
  if (code === 'PROJECT_ASSET_MISSING') {
    return error.message;
  }
  if (/heap|allocation|out of memory|invalid string length/i.test(error?.message || '')) {
    return '工程素材过大导致内存不足，请关闭其他程序后重试。';
  }
  return error?.message || '工程保存失败。';
}

function projectAssetMime(extension) {
  const values = {
    glb: 'model/gltf-binary',
    gltf: 'model/gltf+json',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    hdr: 'image/vnd.radiance',
    exr: 'image/x-exr',
    json: 'application/json'
  };
  return values[extension] || 'application/octet-stream';
}

async function prepareVideoProxy(payload = {}) {
  const sourceExtension = sanitizeVideoExtension(
    payload.extension ||
    path.extname(String(payload.path || payload.name || '')).slice(1)
  );
  const sourcePath = payload.path ? path.resolve(String(payload.path)) : '';
  const cacheKey = sourcePath && existsSync(sourcePath) ? getVideoProxyCacheKey(sourcePath)+(payload.opaquePlate?'|plate':'') : '';

  if (cacheKey) {
    const cached = videoProxyCache.get(cacheKey);
    if (cached) {
      const cachedResult = await Promise.resolve(cached.promise || cached).catch(() => null);
      if (cachedResult?.ok && isUsableRuntimeAsset(cachedResult.path)) {
        return {
          ...cachedResult,
          cached: true
        };
      }
      videoProxyCache.delete(cacheKey);
    }
  }

  const proxyPromise = buildVideoProxy({
    payload,
    sourceExtension,
    sourcePath
  });

  if (cacheKey) {
    videoProxyCache.set(cacheKey, { promise: proxyPromise });
  }

  const result = await proxyPromise;
  if (cacheKey) {
    if (result?.ok && isUsableRuntimeAsset(result.path)) {
      videoProxyCache.set(cacheKey, result);
    } else {
      videoProxyCache.delete(cacheKey);
    }
  }
  return result;
}

async function buildVideoProxy({ payload = {}, sourceExtension = 'mov', sourcePath = '' } = {}) {
  let runtimeDir = '';
  let inputPath = '';

  try {
    runtimeDir = await mkdtemp(path.join(tmpdir(), 'particle-video-runtime-'));
    if (sourcePath && existsSync(sourcePath)) {
      inputPath = sourcePath;
    } else if (payload.dataUrl) {
      const parsed = parseDataUrl(String(payload.dataUrl));
      const inputName = `source.${sourceExtension || 'mov'}`;
      inputPath = path.join(runtimeDir, inputName);
      await writeFile(inputPath, parsed.buffer);
    }

    if (!inputPath || !existsSync(inputPath)) {
      throw new Error('视频文件路径无效，无法生成 MOV 代理。');
    }

    const basename = sanitizeFilename(
      path.basename(String(payload.name || inputPath), path.extname(String(payload.name || inputPath))) ||
      'video'
    );
    const outputName = basename+(payload.opaquePlate?'-preview.mp4':'-proxy.webm');
    const outputPath = path.join(runtimeDir, outputName);
    const log = payload.opaquePlate
      ? await runProcess(getFfmpegPath(),[
          '-y','-nostdin','-hide_banner','-protocol_whitelist','file,pipe','-f','mov','-i',inputPath,
          '-map','0:v:0','-an','-t','120','-c:v','libx264','-preset','veryfast','-crf','15',
          '-g','24','-pix_fmt','yuv420p','-movflags','+faststart',outputPath
        ],{cwd:runtimeDir,timeoutMs:20*60*1000})
      : await transcodeVideoToWebm(inputPath, outputPath);

    if (!existsSync(outputPath) || statSync(outputPath).size <= 0) {
      throw new Error('MOV 代理转码没有生成可读取的视频。');
    }

    const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    runtimeAssetDirs.add(runtimeDir);
    runtimeAssetMap.set(token, outputPath);

    return {
      ok: true,
      path: outputPath,
      url: `/__runtime-asset/${token}/${encodeURIComponent(outputName)}`,
      name: outputName,
      extension: payload.opaquePlate?'mp4':'webm',
      sourceExtension,
      size: statSync(outputPath).size,
      cached: false,
      log: log.slice(-5000)
    };
  } catch (error) {
    if (runtimeDir) {
      await rm(runtimeDir, { recursive: true, force: true }).catch(() => {});
    }
    return {
      ok: false,
      error: error?.message || String(error)
    };
  }
}

function getVideoProxyCacheKey(inputPath) {
  try {
    const absolutePath = path.resolve(String(inputPath));
    const stats = statSync(absolutePath);
    return `${absolutePath}|${stats.size}|${stats.mtimeMs}`;
  } catch {
    return '';
  }
}

function isUsableRuntimeAsset(filePath) {
  try {
    return Boolean(filePath && existsSync(filePath) && statSync(filePath).size > 0);
  } catch {
    return false;
  }
}

function parseDataUrl(dataUrl) {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!match) {
    throw new Error('视频 dataUrl 无效。');
  }
  const isBase64 = Boolean(match[2]);
  const body = match[3] || '';
  return {
    mime: match[1] || 'application/octet-stream',
    buffer: isBase64
      ? Buffer.from(body, 'base64')
      : Buffer.from(decodeURIComponent(body), 'utf8')
  };
}

async function transcodeVideoToWebm(inputPath, outputPath) {
  return runProcess(
    getFfmpegPath(),
    [
      '-y',
      '-hide_banner',
      '-i', inputPath,
      '-map', '0:v:0',
      '-an',
      '-vf', 'format=rgba',
      '-c:v', 'libvpx-vp9',
      '-pix_fmt', 'yuva420p',
      '-auto-alt-ref', '0',
      '-deadline', 'realtime',
      '-cpu-used', '8',
      '-row-mt', '1',
      '-threads', '0',
      '-tile-columns', '2',
      '-frame-parallel', '1',
      '-lag-in-frames', '0',
      '-b:v', '0',
      '-crf', '32',
      outputPath
    ],
    {
      cwd: path.dirname(inputPath),
      timeoutMs: 20 * 60 * 1000
    }
  );
}

async function exportMov(payload, onProgress = () => {}) {
  const format = normalizeExportFormat(payload.format);
  const duration = clampNumber(payload.duration, 0.25, 120, 5);
  const fps = Math.round(clampNumber(payload.fps, 1, 60, 30));
  const { width, height } = exportResolution(format, payload.width, payload.height);
  const pixelRatio = clampNumber(payload.pixelRatio, 0.5, 2, 1);
  const startTime = clampNumber(payload.startTime, 0, 120, 0);
  const cameraStartTime = clampNumber(payload.cameraStartTime, 0, 120, startTime);
  const effectStartTime = clampNumber(payload.effectStartTime, 0, 86400, startTime);
  const frameCount = compositeTimeline(duration, fps).frames;
  onProgress({ phase: 'preparing', completed: 0, total: frameCount });
  const outputDir = path.join(app.getPath('videos'), 'Particle Model Studio');
  const extension = format === 'mov' ? 'mov' : 'mp4';
  const outputName = `${sanitizeFilename(payload.name || `particle-camera-${timestampName()}`)}.${extension}`;
  const outputPath = path.join(outputDir, outputName);
  const framesDir = await mkdtemp(path.join(tmpdir(), 'particle-desktop-mov-'));
  exportModelDir = await mkdtemp(path.join(tmpdir(), 'particle-desktop-model-'));
  let modelUrl = '';
  let morphTargetUrl = '';
  let worldUrl = '';
  let imageSplatUrl = '';
  let sceneModelsForRenderer = null;
  let videoPlanesForRenderer = null;
  let hiddenWindow;

  try {
    await mkdir(outputDir, { recursive: true });

    if (payload.model?.path && payload.model?.extension) {
      const extension = sanitizeExtension(payload.model.extension);
      const modelName = `current-model.${extension}`;
      const modelPath = path.join(exportModelDir, modelName);
      await copyFile(String(payload.model.path), modelPath);
      modelUrl = `/__export-model/${modelName}`;
    } else if (payload.model?.dataUrl && payload.model?.extension) {
      const extension = sanitizeExtension(payload.model.extension);
      const modelName = `current-model.${extension}`;
      const modelPath = path.join(exportModelDir, modelName);
      const base64 = String(payload.model.dataUrl).replace(/^data:[^;]+;base64,/, '');
      await writeFile(modelPath, Buffer.from(base64, 'base64'));
      modelUrl = `/__export-model/${modelName}`;
    } else if (!payload.particleSource && (payload.options?.effectMode || 'particles') !== 'image' && !payload.sceneModels?.models?.length && !payload.videoPlanes?.items?.length) {
      throw new Error('当前模型没有可用于导出的文件数据，请重新导入模型后再导出。');
    }

    if (Array.isArray(payload.sceneModels?.models) && payload.sceneModels.models.length) {
      sceneModelsForRenderer = {
        activeId: payload.sceneModels.activeId,
        models: []
      };

      for (let index = 0; index < payload.sceneModels.models.length; index += 1) {
        const sceneModel = payload.sceneModels.models[index];
        if (!sceneModel?.extension) {
          continue;
        }
        const extension = sanitizeExtension(sceneModel.extension);
        const modelName = `scene-model-${index}.${extension}`;
        const modelPath = path.join(exportModelDir, modelName);
        if (sceneModel.path) {
          await copyFile(String(sceneModel.path), modelPath);
        } else if (sceneModel.dataUrl) {
          const base64 = String(sceneModel.dataUrl).replace(/^data:[^;]+;base64,/, '');
          await writeFile(modelPath, Buffer.from(base64, 'base64'));
        } else {
          continue;
        }

        const url = `/__export-model/${modelName}`;
        sceneModelsForRenderer.models.push({
          ...sceneModel,
          path: undefined,
          dataUrl: undefined,
          url
        });
        if (!modelUrl) {
          modelUrl = url;
        }
      }
    }

    if (payload.morphTarget?.path && payload.morphTarget?.extension) {
      const extension = sanitizeExtension(payload.morphTarget.extension);
      const targetName = `morph-target.${extension}`;
      const targetPath = path.join(exportModelDir, targetName);
      await copyFile(String(payload.morphTarget.path), targetPath);
      morphTargetUrl = `/__export-model/${targetName}`;
    } else if (payload.morphTarget?.dataUrl && payload.morphTarget?.extension) {
      const extension = sanitizeExtension(payload.morphTarget.extension);
      const targetName = `morph-target.${extension}`;
      const targetPath = path.join(exportModelDir, targetName);
      const base64 = String(payload.morphTarget.dataUrl).replace(/^data:[^;]+;base64,/, '');
      await writeFile(targetPath, Buffer.from(base64, 'base64'));
      morphTargetUrl = `/__export-model/${targetName}`;
    }

    if (payload.world?.dataUrl && payload.world?.extension) {
      const extension = sanitizeWorldExtension(payload.world.extension);
      const worldName = `current-world.${extension}`;
      const worldPath = path.join(exportModelDir, worldName);
      const base64 = String(payload.world.dataUrl).replace(/^data:[^;]+;base64,/, '');
      await writeFile(worldPath, Buffer.from(base64, 'base64'));
      worldUrl = `/__export-model/${worldName}`;
    }

    if (payload.imageSplat?.path && payload.imageSplat?.extension) {
      const extension = sanitizeImageExtension(payload.imageSplat.extension);
      const imageSplatName = `current-image-splat.${extension}`;
      const imageSplatPath = path.join(exportModelDir, imageSplatName);
      await copyFile(String(payload.imageSplat.path), imageSplatPath);
      imageSplatUrl = `/__export-model/${imageSplatName}`;
    } else if (payload.imageSplat?.dataUrl && payload.imageSplat?.extension) {
      const extension = sanitizeImageExtension(payload.imageSplat.extension);
      const imageSplatName = `current-image-splat.${extension}`;
      const imageSplatPath = path.join(exportModelDir, imageSplatName);
      const base64 = String(payload.imageSplat.dataUrl).replace(/^data:[^;]+;base64,/, '');
      await writeFile(imageSplatPath, Buffer.from(base64, 'base64'));
      imageSplatUrl = `/__export-model/${imageSplatName}`;
    }

    if (Array.isArray(payload.videoPlanes?.items) && payload.videoPlanes.items.length) {
      videoPlanesForRenderer = {
        activeId: payload.videoPlanes.activeId,
        items: []
      };

      for (let index = 0; index < payload.videoPlanes.items.length; index += 1) {
        const videoPlane = payload.videoPlanes.items[index];
        if (!videoPlane?.extension) {
          continue;
        }
        const extension = sanitizeVideoExtension(videoPlane.extension);
        const originalVideoName = `video-plane-${index}.${extension}`;
        const originalVideoPath = path.join(exportModelDir, originalVideoName);
        if (videoPlane.path) {
          await copyFile(String(videoPlane.path), originalVideoPath);
        } else if (videoPlane.dataUrl) {
          const base64 = String(videoPlane.dataUrl).replace(/^data:[^;]+;base64,/, '');
          await writeFile(originalVideoPath, Buffer.from(base64, 'base64'));
        } else {
          continue;
        }

        let renderVideoName = originalVideoName;
        let renderVideoExtension = extension;
        let renderVideoPath = originalVideoPath;
        if (extension === 'mov') {
          renderVideoName = `video-plane-${index}-proxy.webm`;
          renderVideoExtension = 'webm';
          renderVideoPath = path.join(exportModelDir, renderVideoName);
          await transcodeVideoToWebm(originalVideoPath, renderVideoPath);
        }

        videoPlanesForRenderer.items.push({
          ...videoPlane,
          path: undefined,
          dataUrl: undefined,
          sourceExtension: extension,
          playbackExtension: renderVideoExtension,
          url: `/__export-model/${renderVideoName}`
        });
      }
    }

    hiddenWindow = new BrowserWindow({
      show: false,
      width,
      height,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        offscreen: false
      }
    });

    const params = new URLSearchParams({
      export: '1',
      transparent: format === 'mov' ? '1' : '0',
      duration: String(duration),
      pixelRatio: String(pixelRatio),
      t: String(Date.now())
    });
    if (payload.particleSource) params.set('particles', payload.particleSource.preset);
    if (modelUrl) {
      params.set('model', modelUrl);
    }
    if (morphTargetUrl) {
      params.set('morphTarget', morphTargetUrl);
    }
    if (worldUrl) {
      params.set('world', worldUrl);
    }

    await hiddenWindow.loadURL(`particle://app/index.html?${params.toString()}`);
    await waitForRendererReady(hiddenWindow);
    await hiddenWindow.webContents.executeJavaScript(
      `window.particleStudio.setExportResolution(${JSON.stringify(width)}, ${JSON.stringify(height)}, ${JSON.stringify(fps)})`
    );

    if (payload.options) {
      await hiddenWindow.webContents.executeJavaScript(
        `window.particleStudio.setOptions(${JSON.stringify(payload.options)})`
      );
    }

    if (payload.particleSource) {
      await hiddenWindow.webContents.executeJavaScript(
        `window.particleStudio.setParticleSource(${JSON.stringify(payload.particleSource)})`
      );
    } else if (sceneModelsForRenderer?.models?.length) {
      await hiddenWindow.webContents.executeJavaScript(
        `window.particleStudio.setSceneModels(${JSON.stringify(sceneModelsForRenderer)})`
      );
    }

    if (Array.isArray(payload.lights)) {
      await hiddenWindow.webContents.executeJavaScript(
        `window.particleStudio.setLights(${JSON.stringify(payload.lights)})`
      );
    }

    if (worldUrl) {
      await hiddenWindow.webContents.executeJavaScript(
        `window.particleStudio.setWorldEnvironment(${JSON.stringify({
          ...(payload.world || {}),
          dataUrl: undefined,
          url: worldUrl
        })})`
      );
    }

    if (imageSplatUrl) {
      await hiddenWindow.webContents.executeJavaScript(
        `window.particleStudio.setImageSplatObject(${JSON.stringify({
          ...(payload.imageSplat || {}),
          dataUrl: undefined,
          url: imageSplatUrl
        })})`
      );
    }

    if (videoPlanesForRenderer?.items?.length) {
      await hiddenWindow.webContents.executeJavaScript(
        `window.particleStudio.setVideoPlanes(${JSON.stringify(videoPlanesForRenderer)})`
      );
    }

    if (morphTargetUrl) {
      await hiddenWindow.webContents.executeJavaScript(
        `window.particleStudio.setMorphTargetModel(${JSON.stringify({
          ...(payload.morphTarget || {}),
          dataUrl: undefined,
          url: morphTargetUrl
        })})`
      );
    }

    const hasCameraKeyframes = Array.isArray(payload.cameraKeyframes) && payload.cameraKeyframes.length > 0;

    if (payload.cameraCurve) {
      await hiddenWindow.webContents.executeJavaScript(
        `window.particleStudio.setCameraCurve(${JSON.stringify(payload.cameraCurve.curve)}, ${JSON.stringify(payload.cameraCurve.strength)}, ${JSON.stringify({
          applyToSelected: false
        })})`
      );
      if (payload.cameraCurve.pathMode) {
        await hiddenWindow.webContents.executeJavaScript(
          `window.particleStudio.setCameraPathMode(${JSON.stringify(payload.cameraCurve.pathMode)})`
        );
      }
    }

    if (Array.isArray(payload.cameraKeyframes)) {
      await hiddenWindow.webContents.executeJavaScript(
        `window.particleStudio.setCameraKeyframes(${JSON.stringify(payload.cameraKeyframes)})`
      );
    }

    if (Array.isArray(payload.parameterKeyframes)) {
      await hiddenWindow.webContents.executeJavaScript(
        `window.particleStudio.setParameterKeyframes(${JSON.stringify(payload.parameterKeyframes)})`
      );
    }

    const cameraSnapshot = format === 'mp4-360'
      ? { ...(payload.cameraSnapshot || {}), cameraType: 'panorama', dofEnabled: false, cameraDofEnabled: false }
      : payload.cameraSnapshot;
    if (cameraSnapshot) {
      await hiddenWindow.webContents.executeJavaScript(
        `window.particleStudio.setCameraSnapshot(${JSON.stringify(cameraSnapshot)}, ${JSON.stringify({
          pose: !hasCameraKeyframes
        })})`
      );
    }

    if (payload.operatorGraph?.metadata?.mode === 'graph') {
      await hiddenWindow.webContents.executeJavaScript(
        `window.particleStudio.setOperatorGraph(${JSON.stringify(payload.operatorGraph)})`
      );
    }
    await hiddenWindow.webContents.executeJavaScript(
      `window.particleStudio.prepareExportFrame(${JSON.stringify(effectStartTime)}, ${JSON.stringify(cameraStartTime)})`
    );

    for (let frame = 0; frame < frameCount; frame += 1) {
      const frameOffset = frame / fps;
      const effectTime = effectStartTime + frameOffset;
      const cameraTime = cameraStartTime + frameOffset;
      const dataUrl = await hiddenWindow.webContents.executeJavaScript(
        `window.particleStudio.renderFrameAsync(${JSON.stringify(effectTime)}, undefined, ${JSON.stringify(cameraTime)})`
      );
      const png = String(dataUrl).replace(/^data:image\/png;base64,/, '');
      await writeFile(path.join(framesDir, `frame_${String(frame).padStart(5, '0')}.png`), png, 'base64');
      onProgress({ phase: 'rendering', completed: frame + 1, total: frameCount });
    }

    onProgress({ phase: 'encoding', completed: frameCount, total: frameCount });
    if (format === 'mov') {
      await encodeMov(framesDir, outputPath, fps);
    } else if (format === 'mp4-360') {
      const encodedPath = path.join(framesDir, 'encoded-panorama.mp4');
      await encodeMp4(framesDir, encodedPath, fps);
      await injectSphericalMetadata(encodedPath, outputPath);
    } else {
      await encodeMp4(framesDir, outputPath, fps);
    }
    return {
      ok: true,
      path: outputPath,
      relativePath: outputPath,
      format,
      width,
      height
    };
  } finally {
    if (hiddenWindow && !hiddenWindow.isDestroyed()) {
      hiddenWindow.destroy();
    }

    await rm(framesDir, { recursive: true, force: true });
    await rm(exportModelDir, { recursive: true, force: true });
    exportModelDir = '';
  }
}

async function convertBlendToGlb(payload) {
  const blendPath = path.resolve(String(payload.path || ''));
  if (!blendPath.toLowerCase().endsWith('.blend') || !existsSync(blendPath)) {
    return {
      ok: false,
      error: 'Blend 文件路径无效。'
    };
  }

  const blenderPath = await findBlenderExecutable();
  if (!blenderPath) {
    return {
      ok: false,
      error: '未找到 Blender。请安装 Blender，或把 BLENDER_PATH 指向 blender.exe。'
    };
  }

  const nextRuntimeDir = await mkdtemp(path.join(tmpdir(), 'particle-blend-runtime-'));
  const outputName = `${sanitizeFilename(path.basename(blendPath, '.blend') || 'blend-model')}.glb`;
  const outputPath = path.join(nextRuntimeDir, outputName);
  const scriptPath = path.join(nextRuntimeDir, 'particle_blend_export.py');

  const exporterScript = await readFile(path.join(__dirname, 'blend-exporter.py'), 'utf8');
  await writeFile(scriptPath, exporterScript, 'utf8');

  try {
    const log = await runProcess(
      blenderPath,
      ['--factory-startup', '--background', '--disable-autoexec', blendPath, '--python-exit-code', '4', '--python', scriptPath, '--', outputPath],
      {
        cwd: path.dirname(blenderPath),
        timeoutMs: 20 * 60 * 1000
      }
    );

    if (!existsSync(outputPath) || statSync(outputPath).size <= 0) {
      throw new Error('Blender 没有生成可读取的 GLB 文件。');
    }

    const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    runtimeAssetDirs.add(nextRuntimeDir);
    runtimeAssetMap.set(token, outputPath);

    return {
      ok: true,
      path: outputPath,
      url: `/__runtime-asset/${token}/${encodeURIComponent(outputName)}`,
      name: outputName,
      extension: 'glb',
      size: statSync(outputPath).size,
      blenderPath,
      log: log.slice(-5000)
    };
  } catch (error) {
    await rm(nextRuntimeDir, { recursive: true, force: true });
    return {
      ok: false,
      error: error.message || String(error)
    };
  }
}

async function runLocalSharp(payload) {
  const source = payload.source || {};
  const extension = sanitizeImageExtension(source.extension || path.extname(source.name || '').slice(1) || 'png');
  if (!['jpg', 'jpeg', 'png', 'webp', 'hdr', 'exr'].includes(extension)) {
    return {
      ok: false,
      error: 'SHARP input must be an image or panorama file.'
    };
  }

  const runtimeDir = await mkdtemp(path.join(tmpdir(), 'particle-sharp-runtime-'));
  const inputDir = path.join(runtimeDir, 'input');
  const outputDir = path.join(runtimeDir, 'output');
  const inputName = `${sanitizeFilename(path.basename(source.name || `sharp-source.${extension}`, path.extname(source.name || '')) || 'sharp-source')}.${extension}`;
  const inputPath = path.join(inputDir, inputName);

  try {
    await mkdir(inputDir, { recursive: true });
    await mkdir(outputDir, { recursive: true });

    if (source.path && existsSync(String(source.path))) {
      await copyFile(String(source.path), inputPath);
    } else if (source.dataUrl) {
      const base64 = String(source.dataUrl).replace(/^data:[^;]+;base64,/, '');
      await writeFile(inputPath, Buffer.from(base64, 'base64'));
    } else {
      throw new Error('No readable source image was provided.');
    }

    const sharpCommand = findSharpCommand();
    const args = [
      ...(sharpCommand.argsPrefix || []),
      ...buildSharpPredictArgs(inputDir, outputDir, payload)
    ];
    const log = await runProcess(sharpCommand.command, args, {
      cwd: sharpCommand.cwd,
      timeoutMs: clampNumber(payload.timeoutMs, 60000, 90 * 60 * 1000, 30 * 60 * 1000),
      env: sharpCommand.env
    });

    const outputPath = findNewestFile(outputDir, new Set(['ply', 'splat', 'ksplat', 'spz']));
    if (!outputPath) {
      throw new Error(`SHARP finished but no readable splat file was found.\n${log}`.trim());
    }

    const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const outputName = path.basename(outputPath);
    runtimeAssetDirs.add(runtimeDir);
    runtimeAssetMap.set(token, outputPath);

    return {
      ok: true,
      path: outputPath,
      url: `/__runtime-asset/${token}/${encodeURIComponent(outputName)}`,
      name: outputName,
      extension: path.extname(outputPath).slice(1).toLowerCase() || 'ply',
      log: log.slice(-10000),
      command: `${sharpCommand.label} ${args.join(' ')}`
    };
  } catch (error) {
    await rm(runtimeDir, { recursive: true, force: true });
    return {
      ok: false,
      error: formatSharpError(error),
      log: error?.message || String(error)
    };
  }
}

async function checkLocalSharp() {
  const installDir = getSharpInstallRoot();
  const commandInfo = findSharpCommand();

  try {
    const log = await runProcess(commandInfo.command, [
      ...(commandInfo.argsPrefix || []),
      '--help'
    ], {
      cwd: commandInfo.cwd,
      timeoutMs: 20000,
      allowNonZero: true,
      env: commandInfo.env
    });
    const checkpointPath = findSharpCheckpoint();
    const checkpointProblem = describeSharpCheckpointProblem();
    return {
      ok: true,
      available: Boolean(checkpointPath),
      command: commandInfo.command,
      label: commandInfo.label,
      installDir,
      checkpointPath,
      hasCheckpoint: Boolean(checkpointPath),
      checkpointProblem,
      error: checkpointPath ? '' : checkpointProblem,
      log: log.slice(-4000)
    };
  } catch (error) {
    const checkpointPath = findSharpCheckpoint();
    return {
      ok: true,
      available: false,
      command: commandInfo.command,
      installDir,
      checkpointPath,
      hasCheckpoint: Boolean(checkpointPath),
      error: formatSharpError(error)
    };
  }
}

async function installLocalSharp(payload) {
  if (!payload.acceptResearchLicense) {
    return {
      ok: false,
      error: '请先确认 apple/ml-sharp 模型许可。'
    };
  }

  const installDir = path.resolve(String(payload.installDir || getSharpInstallRoot()));
  const runtimeDir = await mkdtemp(path.join(tmpdir(), 'particle-sharp-installer-'));
  const scriptPath = path.join(runtimeDir, 'setup-ml-sharp.ps1');

  try {
    const script = await readFile(path.join(__dirname, 'setup-ml-sharp.ps1'), 'utf8');
    await writeFile(scriptPath, script, 'utf8');
    const args = [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
      '-InstallDir',
      installDir,
      '-AcceptResearchLicense'
    ];
    if (payload.downloadCheckpoint !== false) {
      args.push('-DownloadCheckpoint');
    }

    const log = await runProcess('powershell.exe', args, {
      cwd: getProcessCwd(),
      timeoutMs: 3 * 60 * 60 * 1000
    });
    const check = await checkLocalSharp();
    return {
      ok: check.available,
      ...check,
      installDir,
      log: `${log}\n${check.log || ''}`.trim().slice(-12000),
      error: check.available ? '' : (check.error || 'SHARP 安装完成但未能通过检测。')
    };
  } catch (error) {
    return {
      ok: false,
      available: false,
      installDir,
      error: error.message || String(error),
      log: error.message || String(error)
    };
  } finally {
    await rm(runtimeDir, { recursive: true, force: true });
  }
}

function getSharpInstallRoot() {
  return path.resolve(
    process.env.PARTICLE_SHARP_HOME ||
    process.env.ML_SHARP_HOME ||
    path.join(app.getPath('userData'), 'ml-sharp')
  );
}

function getSharpRuntimeRoots() {
  const installRoot = getSharpInstallRoot();
  const portableRoot = process.execPath ? path.dirname(process.execPath) : '';
  const resourceRoot = process.resourcesPath || '';
  return [
    path.join(resourceRoot, 'tools', 'ml-sharp'),
    path.join(portableRoot, 'tools', 'ml-sharp'),
    path.join(appRoot, 'tools', 'ml-sharp'),
    path.join(appRoot, 'ml-sharp'),
    installRoot
  ].filter((value, index, list) => value && list.indexOf(value) === index);
}

function findSharpCommand() {
  const explicit =
    process.env.PARTICLE_SHARP_EXE ||
    process.env.ML_SHARP_EXE ||
    process.env.SHARP_EXE ||
    '';
  const cwd = process.env.PARTICLE_SHARP_DIR || process.env.ML_SHARP_DIR || getProcessCwd();
  const env = { ...process.env };

  if (process.env.PARTICLE_SHARP_PYTHON || process.env.ML_SHARP_PYTHON) {
    env.PYTHON = process.env.PARTICLE_SHARP_PYTHON || process.env.ML_SHARP_PYTHON;
  }

  if (explicit) {
    return {
      command: explicit,
      cwd,
      env,
      label: path.basename(explicit)
    };
  }

  const sharpRoots = getSharpRuntimeRoots();
  const bundledPython = sharpRoots
    .map((root) => {
      const pythonExe = path.join(root, 'python', 'python.exe');
      const runner = path.join(root, 'run-sharp.py');
      const sitePackages = path.join(root, '.venv', 'Lib', 'site-packages');
      const sourcePath = path.join(root, 'source', 'src');
      if (!existsSync(pythonExe) || !existsSync(runner) || !existsSync(sitePackages) || !existsSync(sourcePath)) {
        return null;
      }
      const portableEnv = { ...env };
      portableEnv.PYTHONPATH = [
        sitePackages,
        sourcePath,
        portableEnv.PYTHONPATH || ''
      ].filter(Boolean).join(path.delimiter);
      portableEnv.PATH = [
        path.dirname(pythonExe),
        path.join(root, '.venv', 'Scripts'),
        sitePackages,
        portableEnv.PATH || ''
      ].filter(Boolean).join(path.delimiter);
      return {
        command: pythonExe,
        argsPrefix: [runner],
        cwd: root,
        env: portableEnv,
        label: 'bundled-python sharp'
      };
    })
    .find(Boolean);
  if (bundledPython) {
    return bundledPython;
  }

  const localCandidates = sharpRoots.flatMap((root) => [
    path.join(root, '.venv', 'Scripts', 'sharp.exe'),
    path.join(root, '.venv', 'Scripts', 'sharp.cmd'),
    path.join(root, '.venv', 'Scripts', 'sharp.bat'),
    path.join(root, 'venv', 'Scripts', 'sharp.exe'),
    path.join(root, 'venv', 'Scripts', 'sharp.cmd'),
    path.join(root, 'venv', 'Scripts', 'sharp.bat'),
    path.join(root, 'Scripts', 'sharp.exe'),
    path.join(root, 'Scripts', 'sharp.cmd'),
    path.join(root, 'Scripts', 'sharp.bat')
  ]);
  const local = localCandidates.find((candidate) => existsSync(candidate));
  if (local) {
    return {
      command: local,
      cwd: path.dirname(path.dirname(local)),
      env,
      label: path.basename(local)
    };
  }

  return {
    command: 'sharp',
    cwd,
    env,
    label: 'sharp'
  };
}

function buildSharpPredictArgs(inputDir, outputDir, payload = {}) {
  const args = ['predict', '-i', inputDir, '-o', outputDir];
  const checkpoint = payload.checkpoint ||
    process.env.PARTICLE_SHARP_CHECKPOINT ||
    process.env.ML_SHARP_CHECKPOINT ||
    findSharpCheckpoint();
  if (!isValidSharpCheckpoint(checkpoint)) {
    throw new Error(describeSharpCheckpointProblem());
  }
  args.push('-c', String(checkpoint));
  return args;
}

function getSharpCheckpointCandidates() {
  const runtimeCandidates = getSharpRuntimeRoots().flatMap((root) => [
    path.join(root, 'checkpoints', 'sharp_2572gikvuh.pt'),
    path.join(root, 'source', 'checkpoints', 'sharp_2572gikvuh.pt')
  ]);
  return [
    process.env.PARTICLE_SHARP_CHECKPOINT,
    process.env.ML_SHARP_CHECKPOINT,
    ...runtimeCandidates,
    path.join(homedir(), '.cache', 'torch', 'hub', 'checkpoints', 'sharp_2572gikvuh.pt')
  ].filter(Boolean);
}

function findSharpCheckpoint() {
  return getSharpCheckpointCandidates().find((candidate) => isValidSharpCheckpoint(candidate)) || '';
}

function isValidSharpCheckpoint(candidate) {
  if (!candidate || !existsSync(candidate)) {
    return false;
  }
  return statSync(candidate).size >= MIN_SHARP_CHECKPOINT_BYTES;
}

function describeSharpCheckpointProblem() {
  const existing = getSharpCheckpointCandidates()
    .filter((candidate) => candidate && existsSync(candidate))
    .map((candidate) => ({ path: candidate, size: statSync(candidate).size }))
    .sort((a, b) => b.size - a.size)[0];

  if (existing) {
    const sizeMb = Math.round(existing.size / (1024 * 1024));
    return `SHARP checkpoint 不完整：${path.basename(existing.path)} 只有 ${sizeMb}MB。请在软件内安装/修复 SHARP，或重新打包完整 tools/ml-sharp/checkpoints/sharp_2572gikvuh.pt。`;
  }

  return '未找到完整 SHARP checkpoint。请在软件内安装/修复 SHARP，或把完整 tools/ml-sharp 运行时一起打包进 exe。';
}

function findNewestFile(root, extensions, newest = null) {
  if (!existsSync(root)) {
    return newest?.path || '';
  }

  const entries = readdirSync(root, { withFileTypes: true });
  for (const entry of entries) {
    const nextPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      const nestedPath = findNewestFile(nextPath, extensions, newest);
      if (nestedPath) {
        const nestedStat = statSync(nestedPath);
        if (!newest || nestedStat.mtimeMs > newest.mtimeMs) {
          newest = { path: nestedPath, mtimeMs: nestedStat.mtimeMs };
        }
      }
      continue;
    }

    const extension = path.extname(entry.name).slice(1).toLowerCase();
    if (!extensions.has(extension)) {
      continue;
    }
    const fileStat = statSync(nextPath);
    if (fileStat.size <= 0) {
      continue;
    }
    if (!newest || fileStat.mtimeMs > newest.mtimeMs) {
      newest = { path: nextPath, mtimeMs: fileStat.mtimeMs };
    }
  }

  return newest?.path || '';
}

function formatSharpError(error) {
  const message = error?.message || String(error);
  if (/ENOENT|not found|not recognized|spawn sharp/i.test(message)) {
    return [
      '未找到本地 SHARP 命令。',
      '可把完整运行时放到 exe 资源目录的 tools/ml-sharp，或在软件内安装到用户数据目录。',
      '也可以设置 PARTICLE_SHARP_EXE / ML_SHARP_EXE 指向 sharp.exe；未安装时内置图片点云仍可直接使用。'
    ].join('\n');
  }
  return message;
}

async function waitForRendererReady(window) {
  await window.webContents.executeJavaScript(`
    new Promise((resolve, reject) => {
      const startedAt = Date.now();
      const tick = () => {
        if (window.particleStudio?.isReady?.()) {
          resolve(true);
          return;
        }
        if (Date.now() - startedAt > 60000) {
          reject(new Error('Renderer did not become ready for export.'));
          return;
        }
        setTimeout(tick, 100);
      };
      tick();
    })
  `);
}

async function encodeMov(framesDir, outputPath, fps) {
  const inputPattern = path.join(framesDir, 'frame_%05d.png');
  const ffmpegPath = getFfmpegPath();
  const args = [
    '-y',
    '-framerate',
    String(fps),
    '-i',
    inputPattern,
    '-vf',
    'format=rgba',
    '-c:v',
    'prores_ks',
    '-profile:v',
    '4',
    '-pix_fmt',
    'yuva444p10le',
    '-vendor',
    'apl0',
    '-alpha_bits',
    '16',
    outputPath
  ];

  const child = spawn(ffmpegPath, args, {
    cwd: app.isPackaged ? path.dirname(ffmpegPath) : appRoot,
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  const [code] = await once(child, 'exit');

  if (code !== 0) {
    throw new Error(stderr || `FFmpeg exited with code ${code}`);
  }
}

async function encodeMp4(framesDir, outputPath, fps) {
  const inputPattern = path.join(framesDir, 'frame_%05d.png');
  const ffmpegPath = getFfmpegPath();
  const args = [
    '-y',
    '-framerate',
    String(fps),
    '-i',
    inputPattern,
    '-c:v',
    'libx264',
    '-profile:v',
    'main',
    '-preset',
    'medium',
    '-crf',
    '18',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(fps),
    outputPath
  ];

  const child = spawn(ffmpegPath, args, {
    cwd: app.isPackaged ? path.dirname(ffmpegPath) : appRoot,
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  const [code] = await once(child, 'exit');

  if (code !== 0) {
    throw new Error(stderr || `FFmpeg exited with code ${code}`);
  }
}

function getFfmpegPath() {
  if (!ffmpegStaticPath) {
    throw new Error('FFmpeg binary was not found.');
  }

  if (app.isPackaged) {
    return ffmpegStaticPath.replace('app.asar', 'app.asar.unpacked');
  }

  return ffmpegStaticPath;
}

async function findBlenderExecutable() {
  const directCandidates = [
    process.env.BLENDER_PATH,
    process.env.BLENDER_EXE,
    path.join(appRoot, 'blender', 'blender.exe'),
    path.join(process.resourcesPath || '', 'blender', 'blender.exe')
  ].filter(Boolean);

  for (const candidate of directCandidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  const fromPath = await findExecutableInPath('blender.exe');
  if (fromPath) {
    return fromPath;
  }

  const fromRegistry = await findBlenderFromRegistry();
  if (fromRegistry) {
    return fromRegistry;
  }
  const steam=[process.env['PROGRAMFILES(X86)']&&path.join(process.env['PROGRAMFILES(X86)'],'Steam'),
    ...['C','D','E','F','G','H'].map(drive=>drive+':/SteamLibrary')].filter(Boolean);
  for(const root of steam){
    const exe=path.join(root,'steamapps','common','Blender','blender.exe');
    if(existsSync(exe))return exe;
  }

  const roots = [
    process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Blender Foundation'),
    process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Blender Foundation'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Blender Foundation'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Blender')
  ].filter(Boolean);

  for (const root of roots) {
    const found = findFileByName(root, 'blender.exe', 4);
    if (found) {
      return found;
    }
  }

  return '';
}

async function findBlenderFromRegistry() {
  if (process.platform !== 'win32') {
    return '';
  }

  // Portable installs can register the .blend handler without creating
  // an uninstall entry. Read the directory only; never execute the handler.
  const command = [
    "$classes = 'Registry::HKEY_CLASSES_ROOT';",
    "$prog = (Get-ItemProperty -LiteralPath ($classes + '\\.blend') -ErrorAction SilentlyContinue).'(default)';",
    "if($prog -match '^Blender([.][0-9]+)*$'){",
    "  $handler=(Get-ItemProperty -LiteralPath ($classes+'\\'+$prog+'\\shell\\open\\command') -ErrorAction SilentlyContinue).'(default)';",
    "  if($handler -match '^\"([A-Za-z]:\\\\[^\"]+\\\\)blender(-launcher)?[.]exe\"'){",
    "    Join-Path $Matches[1] 'blender.exe';",
    "  }",
    "};",
    "$roots = @(",
    "'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',",
    "'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',",
    "'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'",
    ");",
    "foreach ($root in $roots) {",
    "  Get-ItemProperty $root -ErrorAction SilentlyContinue |",
    "    Where-Object { $_.DisplayName -like '*Blender*' } |",
    "    ForEach-Object {",
    "      if ($_.InstallLocation) { Join-Path $_.InstallLocation 'blender.exe' }",
    "      if ($_.DisplayIcon) { ($_.DisplayIcon -replace ',\\d+$','') }",
    "    }",
    "}"
  ].join(' ');

  try {
    const output = await runProcess('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], {
      cwd: getProcessCwd(),
      timeoutMs: 12000,
      allowNonZero: true
    });
    return output
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/^"|"$/g, ''))
      .find((line) => line.toLowerCase().endsWith('blender.exe') && existsSync(line)) || '';
  } catch {
    return '';
  }
}

async function findExecutableInPath(executableName) {
  if (process.platform !== 'win32') {
    return '';
  }

  try {
    const output = await runProcess('where.exe', [executableName], {
      cwd: getProcessCwd(),
      timeoutMs: 8000,
      allowNonZero: true
    });
    return output.split(/\r?\n/).map((line) => line.trim()).find((line) => line && existsSync(line)) || '';
  } catch {
    return '';
  }
}

function findFileByName(root, filename, maxDepth) {
  if (!root || maxDepth < 0 || !existsSync(root)) {
    return '';
  }

  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return '';
  }

  for (const entry of entries) {
    const fullPath = path.join(root, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === filename.toLowerCase()) {
      return fullPath;
    }
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const lowerName = entry.name.toLowerCase();
    if (
      maxDepth <= 1 &&
      !lowerName.includes('blender') &&
      !lowerName.includes('foundation')
    ) {
      continue;
    }
    const found = findFileByName(path.join(root, entry.name), filename, maxDepth - 1);
    if (found) {
      return found;
    }
  }

  return '';
}

async function runProcess(command, args, options = {}) {
  const {
    cwd = getProcessCwd(),
    timeoutMs = 120000,
    allowNonZero = false,
    env = process.env
  } = options;

  const child = spawn(command, args, {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(command)
  });

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  const timeout = setTimeout(() => {
    child.kill();
  }, timeoutMs);

  try {
    const [code] = await Promise.race([
      once(child, 'exit'),
      once(child, 'error').then(([error]) => {
        throw error;
      })
    ]);
    const output = `${stdout}\n${stderr}`.trim();
    if (code !== 0 && !allowNonZero) {
      throw new Error(output || `${path.basename(command)} exited with code ${code}`);
    }
    return output;
  } finally {
    clearTimeout(timeout);
  }
}

function getProcessCwd() {
  return app.isPackaged ? path.dirname(process.execPath) : appRoot;
}

function isInside(root, target) {
  if (!root) {
    return false;
  }

  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, number));
}

function sanitizeFilename(value) {
  return String(value)
    .trim()
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'particle-camera';
}

function sanitizeExtension(value) {
  const extension = String(value).toLowerCase().replace(/[^a-z0-9]/g, '');
  return ['glb', 'gltf', 'obj', 'stl', 'fbx'].includes(extension) ? extension : 'glb';
}

function sanitizeWorldExtension(value) {
  const extension = String(value).toLowerCase().replace(/[^a-z0-9]/g, '');
  return ['hdr', 'exr'].includes(extension) ? extension : 'hdr';
}

function sanitizeImageExtension(value) {
  const extension = String(value).toLowerCase().replace(/[^a-z0-9]/g, '');
  return ['jpg', 'jpeg', 'png', 'webp', 'hdr', 'exr', 'ply', 'splat', 'ksplat', 'spz'].includes(extension) ? extension : 'png';
}

function sanitizeVideoExtension(value) {
  const extension = String(value).toLowerCase().replace(/[^a-z0-9]/g, '');
  return ['mp4', 'mov', 'm4v', 'webm'].includes(extension) ? extension : 'mp4';
}

function timestampName() {
  return new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
}
