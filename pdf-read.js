const pdfRoot=new URL("./vendor/pdfjs/",import.meta.url);
const stopped=()=>new DOMException("PDF import cancelled.","AbortError");

export async function openPdf(file,signal){
  const pdfjs=await import("./vendor/pdfjs/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc=new URL("pdf.worker.min.mjs",pdfRoot).href;
  const bytes=await file.arrayBuffer();
  if(signal.aborted)throw stopped();
  const task=pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:true,
    standardFontDataUrl:new URL("standard_fonts/",pdfRoot).href,wasmUrl:new URL("wasm/",pdfRoot).href,
    iccUrl:new URL("iccs/",pdfRoot).href});
  const dispose=()=>{task.destroy().catch(()=>{});};
  signal.addEventListener("abort",dispose,{once:true});
  try {
    const doc=await task.promise;
    return {doc,close(){signal.removeEventListener("abort",dispose);dispose();}};
  }catch(e){
    signal.removeEventListener("abort",dispose);dispose();
    if(signal.aborted)throw stopped();
    if(e.name==="PasswordException")throw Error("This PDF is password-protected. Choose an unlocked copy.");
    throw Error("This PDF could not be opened. Choose a readable PDF score.");
  }
}

function pageReader(signal){
  const worker=new Worker(new URL("./optical-worker.js",import.meta.url),{type:"module"});
  let rejectCurrent;
  const close=()=>{worker.terminate();rejectCurrent?.(stopped());};
  signal.addEventListener("abort",close,{once:true});
  return {async read(gray,width,height,length,headerOnly=false){
    if(signal.aborted)throw stopped();
    return new Promise((resolve,reject)=>{
      rejectCurrent=reject;
      worker.onmessage=e=>{rejectCurrent=null;e.data.error?reject(Error(e.data.error)):resolve(e.data.result);};
      worker.onerror=()=>{rejectCurrent=null;reject(Error("The music reader could not start. Reload the studio and try again."));};
      worker.postMessage({gray,width,height,length,headerOnly},[gray.buffer]);
    });
  },close(){signal.removeEventListener("abort",close);close();}};
}
function excerpt(canvas,left,top,right,bottom,width){
  const x=Math.max(0,left), y=Math.max(0,top),w=Math.min(canvas.width,right)-x,h=Math.min(canvas.height,bottom)-y;
  const cut=document.createElement("canvas");cut.width=Math.min(width,Math.ceil(w));cut.height=Math.max(1,Math.ceil(h*cut.width/w));
  cut.getContext("2d").drawImage(canvas,x,y,w,h,0,0,cut.width,cut.height);
  return cut.toDataURL("image/jpeg",.82);
}
async function renderGray(page,canvas,signal){
  const box=page.getViewport({scale:1});
  const scale=Math.min(1860/box.width,3100/box.height);
  const viewport=page.getViewport({scale});canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  if(signal.aborted)throw stopped();
  const task=page.render({canvasContext:ctx,canvas,viewport,background:"#ffffff"});
  const stop=()=>task.cancel();
  signal.addEventListener("abort",stop,{once:true});
  try{await task.promise;}finally{signal.removeEventListener("abort",stop);}
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
  const gray=new Uint8Array(canvas.width*canvas.height);
  for(let i=0;i<gray.length;i++)gray[i]=(pixels[i*4]*77+pixels[i*4+1]*150+pixels[i*4+2]*29)>>8;
  return gray;
}
export async function inspectPage(doc,num,signal){
  const page=await doc.getPage(num),canvas=document.createElement("canvas"),reader=pageReader(signal);
  try{
    const gray=await renderGray(page,canvas,signal);
    const result=await reader.read(gray,canvas.width,canvas.height,4,true),r=result.region;
    return {hint:result.hint,image:r?excerpt(canvas,r.x,r.y,r.right,r.bottom,760):excerpt(canvas,0,0,canvas.width,canvas.height,380)};
  }finally{reader.close();page.cleanup();canvas.width=canvas.height=0;}
}
export async function readPages(doc,first,last,meter,signal,onPage){
  const measures=[],skipped=[],unread=[];let systems=0,cover="",noteCount=0;
  const reader=pageReader(signal),length=meter[0]*4/meter[1];
  try{
    for(let n=first;n<=last;n++){
      if(signal.aborted)throw stopped();
      onPage(n);const page=await doc.getPage(n),canvas=document.createElement("canvas");
      try{
        const gray=await renderGray(page,canvas,signal);
        const pageRead=await reader.read(gray,canvas.width,canvas.height,length);
        if(pageRead.incomplete){unread.push(n);continue;}
        if(!pageRead.systems.length){skipped.push(n);continue;}
        for(const [i,system] of pageRead.systems.entries()){
          systems++;
          for(const m of system.measures){
            // The preview comes from the original, tilted page. Allow for the
            // vertical displacement at both ends of a deskewed measure.
            const l=pageRead.slope*(m.start-canvas.width/2),r=pageRead.slope*(m.end-canvas.width/2);
            const img=excerpt(canvas,m.start-6,system.top+Math.min(l,r),m.end+6,system.bottom+Math.max(l,r),800);
            measures.push({page:n,system:i+1,length,detectedFifths:m.detectedFifths,raw:m.events,uncertain:m.uncertain,image:img});
            for(const notes of Object.values(m.events))noteCount+=notes.length;
          }
          if(!cover)cover=excerpt(canvas,system.measures[0].start,system.top,system.measures.at(-1).end,system.bottom,430);
        }
      }finally{page.cleanup();canvas.width=canvas.height=0;}
    }
  }finally{reader.close();}
  if(!measures.length||!noteCount){
    if(unread.length)throw Error("The staves on page "+unread.join(", ")+" could not be grouped into solo, right hand and left hand. Try a clearer scan or select pages that have all three staves.");
    throw Error("No readable three-staff music was found on the selected pages. Try a clearer, upright copy with the solo above both piano staves.");
  }
  return {measures,systems,cover,skipped,unread};
}
