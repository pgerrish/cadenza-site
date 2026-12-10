let dbPromise;
function db(){
  return dbPromise??=new Promise((resolve,reject)=>{
    const req=indexedDB.open("cadenza-library-link",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("link");
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  }).catch(error=>{dbPromise=null;throw error;});
}
async function access(mode,operation){
  const database=await db();
  return new Promise((resolve,reject)=>{
    const tx=database.transaction("link",mode),req=operation(tx.objectStore("link"));
    tx.oncomplete=()=>resolve(req.result);tx.onerror=tx.onabort=()=>reject(tx.error);
  });
}
const readLink=()=>access("readonly",s=>s.get("active"));
const saveLink=link=>access("readwrite",s=>link?s.put(link,"active"):s.delete("active"));
const same=(file,stamp)=>file.size===stamp?.size&&file.lastModified===stamp?.time;
const stamp=file=>({size:file.size,time:file.lastModified});
const permission={mode:"readwrite"};
const fileTypes=[{description:"Cadenza library",accept:{"application/zip":[".zip"]}}];
const lock=fn=>globalThis.navigator?.locks?globalThis.navigator.locks.request("cadenza-library-backup",fn):fn();
const message=error=>error?.name==="NotFoundError"?"The linked file moved or was removed. Restore it or link a new ZIP.":error?.message||"Unable to save the disk backup.";

export function diskBackup(makeZip,onChange=()=>{}){
  const supported=typeof globalThis.showSaveFilePicker==="function";
  let entry=null,lazy,chain=Promise.resolve(),status="",problem=false;
  const snapshot=()=>({linked:!!entry,supported,status,problem});
  function set(text,isProblem=false){status=text;problem=isProblem;onChange(snapshot());}
  const load=()=>lazy??=(async()=>{
    try{entry=await readLink()??null;if(entry){
      if(await entry.handle.queryPermission(permission)==="granted")set("Linked: "+entry.handle.name+(entry.pending?" · backup needed":" · last saved "+new Date(entry.stamp.time).toLocaleString()),!!entry.pending);
      else set("The ZIP is on disk. Click Back up now to renew access.",true);
    }}catch{set("Automatic disk backup is unavailable. You can still export a ZIP.",true);}
  })();
  const enqueue=fn=>{const run=chain.then(()=>lock(fn));chain=run.catch(()=>{});return run;};
  async function write(link){
    if(await link.handle.queryPermission(permission)!=="granted")throw Error("Disk access paused. Click Back up now to renew access.");
    let current=await link.handle.getFile();
    if(!same(current,link.stamp))throw Error("The linked ZIP changed outside this tab. It was not overwritten. Restore it or link a new ZIP.");
    const blob=await makeZip();
    // Recheck immediately before opening the writable stream.
    current=await link.handle.getFile();
    if(!same(current,link.stamp))throw Error("The linked ZIP changed on disk. It was not overwritten.");
    const stream=await link.handle.createWritable();
    try{await stream.write(blob);await stream.close();}
    catch(error){try{await stream.abort();}catch{}throw error;}
    const written=await link.handle.getFile();
    entry={handle:link.handle,stamp:stamp(written),pending:false};
    await saveLink(entry);
    set("Backed up to "+entry.handle.name+" · "+new Date(entry.stamp.time).toLocaleString());
  }
  return {snapshot,load,
    async choose(){
      try{
        // Call the picker directly in the click, before a database operation.
        const handle=await globalThis.showSaveFilePicker({suggestedName:"Cadenza-Library-Backup.zip",
          types:fileTypes});
        await load();
        await enqueue(async()=>{
          const file=await handle.getFile();
          if(file.size!==0)throw Error("Choose a new filename. To reconnect an existing backup, use Reconnect backup ZIP.");
          const next={handle,stamp:stamp(file),pending:true};await write(next);
        });
      }catch(error){if(error?.name!=="AbortError")set(message(error),true);}
    },
    async reconnect(restore){
      try{
        const [handle]=await globalThis.showOpenFilePicker({types:fileTypes,multiple:false});
        if(!handle)return;
        const file=await handle.getFile();
        const result=await restore(file);
        await load();
        await enqueue(async()=>{
          const next={handle,stamp:stamp(file),pending:true};
          await saveLink(next);entry=next;
          set("Reconnected "+handle.name+". Click Back up now to resume writing.");
        });
        return result;
      }catch(error){if(error?.name!=="AbortError")set(message(error),true);}
    },
    async now(){
      try{
        if(!entry)return;
        const handle=entry.handle;
        if(await handle.requestPermission(permission)!=="granted")throw Error("Disk access was not granted. Export ZIP still works.");
        await enqueue(async()=>{
          const latest=await readLink();if(!latest||!await handle.isSameEntry(latest.handle))return;
          await write(latest);
        });
      }catch(error){set(message(error),true);}
    },
    changed(){
      void load().then(()=>enqueue(async()=>{
        const latest=await readLink();if(!latest)return;
        entry={...latest,pending:true};await saveLink(entry);
        await write(entry);
      })).catch(error=>set(message(error),true));
    },
    async forget(){
      try{await enqueue(async()=>{await saveLink(null);entry=null;set("Automatic backup is off. The ZIP remains on disk.");});}
      catch(error){set(message(error),true);}
    }
  };
}
