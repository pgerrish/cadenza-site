import {soundingLine,parts} from "./import-score.js";
export function guidePlan(measures,scope){
  const notes=[];let total=0;
  for(const [bar,m] of measures.entries()){
    for(const part of parts){
      if(scope==="solo"&&part!=="solo"||scope==="piano"&&part==="solo")continue;
      for(const n of soundingLine(m,part))notes.push({...n,at:total+n.beat,bar,part});
    }
    total+=m.length;
  }
  return {total,notes:notes.sort((a,b)=>a.at-b.at)};
}
export function replaceGuideNote(m,c,undo=false){
  const from=undo?c.to:c.from,to=undo?c.from:c.to;
  let changed=false;
  const line=m.text[c.part].replace(/\S+/g,token=>{
    const match=/^([^:]+):([^/]+)\/(.+)$/.exec(token);
    if(changed||!match||Math.abs(+match[1]-c.beat)>.001||Math.abs(+match[3]-c.duration)>.001)return token;
    const names=match[2].split("+"),normalize=n=>n.replaceAll("♭","b").replaceAll("♯","#").toUpperCase();
    const idx=names.findIndex(n=>normalize(n)===normalize(from));
    if(idx<0||names.some(n=>normalize(n.replace(/~$/,""))===normalize(to)))return token;
    changed=true;names[idx]=to;return match[1]+":"+names.join("+")+"/"+match[3];
  });
  if(changed)m.text[c.part]=line;
  return changed;
}
export async function compareFile(file,plan,signal,onProgress){
  const stopped=()=>signal.throwIfAborted();
  if(file.size>150*1024*1024)throw Error("Choose a recording under 150 MB or trim it to the imported passage.");
  const Decoder=globalThis.OfflineAudioContext||globalThis.webkitOfflineAudioContext;
  if(!Decoder)throw Error("This browser cannot decode reference audio.");
  const rate=11025,decoder=new Decoder(1,1,rate);
  const bytes=await file.arrayBuffer();stopped();
  let decoded;
  try{decoded=await decoder.decodeAudioData(bytes);}catch{throw Error("The recording could not be decoded. Choose a playable MP3.");}
  stopped();
  const samples=decoded.getChannelData(0).slice();
  // Use one channel if the stereo mix largely cancels in mono.
  if(decoded.numberOfChannels>1){
    const right=decoded.getChannelData(1);let leftEnergy=0,rightEnergy=0,sumEnergy=0;
    for(let i=0;i<samples.length;i+=32){leftEnergy+=samples[i]**2;rightEnergy+=right[i]**2;sumEnergy+=(samples[i]+right[i])**2;}
    if(sumEnergy>.2*(leftEnergy+rightEnergy)){for(let i=0;i<samples.length;i++)samples[i]=(samples[i]+right[i])/2;}
    else if(rightEnergy>leftEnergy)samples.set(right);
  }
  const sampleRate=decoded.sampleRate;decoded=null;
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL("./reference-worker.js",import.meta.url),{type:"module"});
    const close=()=>{worker.terminate();signal.removeEventListener("abort",cancel);};
    const cancel=()=>{close();reject(new DOMException("Cancelled","AbortError"));};
    signal.addEventListener("abort",cancel,{once:true});
    worker.onerror=()=>{close();reject(Error("The recording analysis could not finish. Try a shorter excerpt."));};
    worker.onmessage=({data})=>{
      if("progress" in data){onProgress(data.progress);return;}
      close();if(data.error)reject(Error(data.error));else resolve(data.result);
    };
    worker.postMessage({samples,rate:sampleRate,plan},[samples.buffer]);
  });
}
