const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  exportMov: (payload) => ipcRenderer.invoke('export-mov', payload),
  registerCompositeMedia: (payload) => ipcRenderer.invoke('composite-register-media', payload),
  inspectCompositeMovie: (source) => ipcRenderer.invoke('composite-inspect-movie',source),
  prepareCompositePlate: (asset) => ipcRenderer.invoke('composite-plate-proxy',asset),
  startCompositeScan: (payload) => ipcRenderer.invoke('composite-sample-start',payload),
  readCompositeScan: (id,slot=0) => ipcRenderer.invoke('composite-sample-read',id,slot),
  stopCompositeScan: (id,slot=0) => ipcRenderer.invoke('composite-sample-stop',id,slot),
  trackCompositePlane: (payload) => ipcRenderer.invoke('composite-track-plane', payload),
  saveModelGlb: (payload) => ipcRenderer.invoke('modeling-save-glb', payload),
  saveCompositePng: (payload) => ipcRenderer.invoke('composite-save-png', payload),
  compositeBundleFeatures: () => ipcRenderer.invoke('composite-bundle-features'),
  beginCompositeBundle: (payload) => ipcRenderer.invoke('composite-bundle-begin',payload),
  writeCompositeBundleFrame: (payload) => ipcRenderer.invoke('composite-bundle-frame',payload),
  finishCompositeBundle: (payload) => ipcRenderer.invoke('composite-bundle-finish',payload),
  cancelCompositeBundle: (payload) => ipcRenderer.invoke('composite-bundle-cancel',payload),
  beginCompositeExport: (payload) => ipcRenderer.invoke('composite-export-begin', payload),
  reelBatchInput: () => ipcRenderer.invoke('reel-batch-input'),
  saveReel: payload => ipcRenderer.invoke('save-reel',payload),
  reelState: state => ipcRenderer.send('reel-state',state),
  writeCompositeFrame: (payload) => ipcRenderer.invoke('composite-export-frame', payload),
  finishCompositeExport: (payload) => ipcRenderer.invoke('composite-export-finish', payload),
  cancelCompositeExport: (payload) => ipcRenderer.invoke('composite-export-cancel', payload),
  onExportProgress: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('export-progress', listener);
    return () => ipcRenderer.removeListener('export-progress', listener);
  },
  saveProject: (payload) => ipcRenderer.invoke('save-project', payload),
  saveProjectRecovery: (payload) => ipcRenderer.invoke('save-project-recovery', payload),
  openProject: (payload) => ipcRenderer.invoke('open-project', payload),
  prepareVideoProxy: (payload) => ipcRenderer.invoke('prepare-video-proxy', payload),
  bakeBlendLight: payload => ipcRenderer.invoke('bake-blend-light',payload),
  cancelBlendLight: () => ipcRenderer.invoke('cancel-blend-light'),
  importRigFile: file => ipcRenderer.invoke('import-rig-file',webUtils.getPathForFile(file)),
  motionSource: file => ipcRenderer.invoke('motion-source-project',webUtils.getPathForFile(file)),
  modelRigURL: handle => ipcRenderer.invoke('model-rig-url',handle),
  importBlendScene: payload => ipcRenderer.invoke('import-blend-scene',payload),
  previewMemory: () => ipcRenderer.invoke('preview-memory'),
  textureMemory: () => ipcRenderer.invoke('texture-memory'),
  stageMotion: message => ipcRenderer.invoke('motion-stage',message),
  readPmxImages: (file,large=false) => ipcRenderer.invoke('pmx-images',webUtils.getPathForFile(file),!!large),
  launchModelProject: () => ipcRenderer.invoke('launch-model-project'),
  setExhibit: enabled => ipcRenderer.invoke('studio-exhibit',enabled),
  convertBlendToGlb: (payload) => ipcRenderer.invoke('convert-blend-to-glb', payload),
  checkLocalSharp: () => ipcRenderer.invoke('check-local-sharp'),
  installLocalSharp: (payload) => ipcRenderer.invoke('install-local-sharp', payload),
  runLocalSharp: (payload) => ipcRenderer.invoke('run-local-sharp', payload),
  showItemInFolder: (filePath) => ipcRenderer.invoke('show-item-in-folder', filePath),
  getPathForFile: (file) => {
    try {
      return webUtils?.getPathForFile?.(file) || file?.path || '';
    } catch {
      return file?.path || '';
    }
  },
  isDesktop: true
});
