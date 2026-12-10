export function read(key,defaultValue){try{const v=localStorage.getItem("cadenza.v1."+key);return v==null?defaultValue:JSON.parse(v);}catch{return defaultValue;}}
export function write(key,value){try{localStorage.setItem("cadenza.v1."+key,JSON.stringify(value));return true;}catch{return false;}}
let dbReady;const session=new Map();
function database(){if(!dbReady)dbReady=new Promise((res,rej)=>{const q=indexedDB.open("cadenza-studio-recordings",1);q.onupgradeneeded=()=>q.result.createObjectStore("takes",{keyPath:"id"});q.onsuccess=()=>res(q.result);q.onerror=()=>{dbReady=null;rej(q.error);};});return dbReady;}
async function op(mode,run){const db=await database();return new Promise((res,rej)=>{const tx=db.transaction("takes",mode),r=run(tx.objectStore("takes"));tx.oncomplete=()=>res(r.result);tx.onerror=tx.onabort=()=>rej(tx.error||Error("The recording store is unavailable."));});}
export async function saveTake(t){try{await op("readwrite",s=>s.put(t));return true;}catch{session.set(t.id,t);return false;}}
export async function listTakes(){let a=[];try{a=await op("readonly",s=>s.getAll());}catch{}return [...a,...session.values()].sort((a,b)=>b.created-a.created);}
export async function removeTake(id){if(!session.delete(id))await op("readwrite",s=>s.delete(id));}
