// Only the worker requests payloads. The editor can read the byte ledger,
// disable future writes or explicitly release these derived records. It
// keeps a small, replaceable cache of Float32 local transforms only.
// No file paths, PMX vertex streams, VMD keys, bitmaps or audio are stored.
const dbName='pms-motion-poses',limit=80*1048576;
function open(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(dbName,2);
    request.onupgradeneeded=()=>{
      for(const name of ['poses','usage','preferences'])if(!request.result.objectStoreNames.contains(name))request.result.createObjectStore(name);
    };
    request.onblocked=request.onerror=()=>reject(Error('本地动作缓存不可用。'));
    request.onsuccess=()=>resolve(request.result);
  });
}
function transaction(db,mode,work){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(['poses','usage','preferences'],mode);
    let value;
    tx.oncomplete=()=>resolve(value);
    tx.onerror=tx.onabort=()=>reject(tx.error);
    work(tx.objectStore('poses'),tx.objectStore('usage'),v=>value=v,tx.objectStore('preferences'));
  });
}
export async function motionStorage({enabled,clear=false}={}){
  let db;
  try{
    db=await open();
    const update=clear||typeof enabled==='boolean';
    return await transaction(db,update?'readwrite':'readonly',(poses,usage,done,prefs)=>{
      const prior=prefs.get('policy');
      prior.onsuccess=()=>{
        const policy=prior.result||{enabled:true,epoch:0};
        if(typeof enabled==='boolean')policy.enabled=enabled;
        if(clear){poses.clear();usage.clear();}
        if(update){policy.epoch++;prefs.put(policy,'policy');}
        const rows=usage.getAll();
        rows.onsuccess=()=>done({...policy,limit,bytes:rows.result.reduce((n,row)=>n+row.bytes,0)});
      };
    });
  }catch{return {enabled:false,limit,epoch:-1,bytes:0,unavailable:true};}
  finally{db?.close();}
}
export async function recall(key,expected){
  if(!key)return;
  let db;
  try{
    db=await open();
    return await transaction(db,'readwrite',(poses,usage,done)=>{
      const read=poses.get(key);
      read.onsuccess=()=>{
        const buffer=read.result;
        if(buffer instanceof ArrayBuffer&&buffer.byteLength===expected){
          usage.put({key,bytes:expected,time:Date.now()},key);
          done(new Float32Array(buffer));
        }
      };
    });
  }catch{/* Private browsing or a denied quota is a normal cache miss. */}
  finally{db?.close();}
}
export async function remember(key,view,epoch){
  if(!key||view.byteLength>limit)return;
  let db;
  try{
    db=await open();
    await transaction(db,'readwrite',(poses,usage,done,prefs)=>{
      const settings=prefs.get('policy'),read=usage.getAll();
      read.onsuccess=()=>{
        // A clear/disable during a long bake must also win against the
        // finishing worker. Never quietly recreate an erased cache.
        const current=settings.result||{enabled:true,epoch:0};
        if(!current.enabled||current.epoch!==epoch)return;
        let size=view.byteLength,n=1;
        for(const e of read.result.sort((a,b)=>b.time-a.time)){
          if(e.key===key)continue;
          if(size+e.bytes>limit||n>=16){
            usage.delete(e.key);poses.delete(e.key);
          }else{size+=e.bytes;n++;}
        }
        poses.put(view.buffer,key);
        usage.put({key,bytes:view.byteLength,time:Date.now()},key);
      };
    });
  }catch{/* Best effort; the transferred memory cache is authoritative. */}
  finally{db?.close();}
}
