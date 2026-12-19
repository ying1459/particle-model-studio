// Native confirmations have their own HWND, even when the editor
// itself is hidden. Never auto-accept them in a timing run.
export function quietEnv(){
  const env={...process.env,PARTICLE_STUDIO_BACKGROUND:'1',PARTICLE_STUDIO_NO_DIALOGS:'1',PARTICLE_STUDIO_AUTOMATION:'0'};
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

export async function quietWindow(instance,page,size){
  const version=await instance.evaluate(({BrowserWindow,app,dialog},size)=>{
    const win=BrowserWindow.getAllWindows()[0];
    if(win.isVisible())throw Error('Expected an isolated background window');
    if(size)win.setContentSize(size.width,size.height);
    win.webContents.setAudioMuted(true);
    if(process.platform==='win32'){
      win.setSkipTaskbar(true);win.setIgnoreMouseEvents(true);win.setFocusable(false);
    }
    // Export checks explicitly install their own destination later.
    dialog.showOpenDialog=async()=>({canceled:true,filePaths:[]});
    dialog.showSaveDialog=async()=>({canceled:true});
    return app.getVersion();
  },size);
  // Fail the check rather than approving any destructive action. This
  // also keeps profiling older builds quiet, before disableDialogs.
  await page.evaluate(()=>{
    for(const kind of ['alert','prompt','confirm']){
      window[kind]=()=>{throw Error('Unexpected '+kind+' in background playback');};
    }
  });
  return version;
}
