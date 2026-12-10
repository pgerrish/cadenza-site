import {SaxesParser,unzipSync} from "./vendor/musicxml-tools.js";

const limit=64*1024*1024;
export const children=(node,name)=>(node?.children||[]).filter(child=>child.name===name);
export const child=(node,name)=>node?.children.find(item=>item.name===name);
export const value=(node,name)=>child(node,name)?.text||"";

function decode(bytes){
  let charset="utf-8";
  if(bytes[0]===255&&bytes[1]===254||bytes[0]===60&&bytes[1]===0)charset="utf-16le";
  else if(bytes[0]===254&&bytes[1]===255||bytes[0]===0&&bytes[1]===60)charset="utf-16be";
  else charset=/^\s*<\?xml[^>]*encoding\s*=\s*["']([^"']+)/i.exec(new TextDecoder().decode(bytes.subarray(0,200)))?.[1]||charset;
  return new TextDecoder(charset).decode(bytes);
}
function parse(bytes){
  if(bytes.length>limit)throw Error("This MusicXML file is too large. Export one movement at a time.");
  const parser=new SaxesParser(),stack=[];
  let root,count=0;
  parser.on("opentag",tag=>{
    if(++count>1300000||stack.length>220)throw Error("This MusicXML file is too complex. Export one movement at a time.");
    const el={name:tag.name.split(":").pop(),attrs:tag.attributes,children:[],text:""};
    if(stack.length)stack.at(-1).children.push(el);else root=el;
    stack.push(el);
  });
  const addText=t=>{if(stack.length)stack.at(-1).text+=t;};
  parser.on("text",addText);parser.on("cdata",addText);
  parser.on("closetag",()=>{const t=stack.pop();t.text=t.text.trim();});
  try{parser.write(decode(bytes)).close();}catch(e){throw Error("Could not read the MusicXML. "+e.message.slice(0,180));}
  return root;
}
function archivePath(base,path){
  if(!path||path.includes("\\")||/^(?:\/|[A-Za-z][\w+.-]*:)/.test(path))throw Error("The score refers to a file outside its MXL archive.");
  const out=base?base.split("/").slice(0,-1):[];
  for(const part of path.split("/")){
    if(part===".."){if(!out.length)throw Error("The MXL contains an invalid score path.");out.pop();}
    else if(part&&part!==".")out.push(part);
  }
  return out.join("/");
}
export async function readMusicFile(file){
  if(file.size>limit)throw Error("Choose a MusicXML or MXL file under 64 MB, or export one movement at a time.");
  const data=new Uint8Array(await file.arrayBuffer()),documents=[];
  const add=(root,name)=>{
    if(!["score-partwise","score-timewise"].includes(root?.name))throw Error("Choose an exported MusicXML score (.mxl, .musicxml or .xml). In Audiveris use Book → Export book.");
    documents.push({root,name});
  };
  if(data[0]!==0x50||data[1]!==0x4b){add(parse(data),file.name);return documents;}
  let readBytes=0;
  const entry=name=>{
    let count=0;
    const files=unzipSync(data,{filter:e=>{
      if(++count>10000)throw Error("The MXL archive contains too many files.");
      if(e.name!==name)return false;
      readBytes+=e.originalSize;if(readBytes>limit)throw Error("Export a smaller movement from this MXL file.");
      return true;
    }});
    if(!files[name])throw Error(name==="META-INF/container.xml"?"This ZIP is missing its MusicXML container. Choose the .mxl exported by Audiveris.":"The MXL is missing its score file.");
    return parse(files[name]);
  };
  const container=entry("META-INF/container.xml"),roots=children(child(container,"rootfiles"),"rootfile");
  const primary=roots.find(r=>!r.attrs["media-type"]||/musicxml/.test(r.attrs["media-type"]));
  if(!primary)throw Error("The MXL container does not identify a MusicXML score.");
  const seen=new Set();
  function load(name){
    if(seen.has(name))return;
    if(seen.size>=128)throw Error("Export the movements of this book separately.");
    seen.add(name);
    const root=entry(name);
    if(root.name!=="opus"){add(root,name);return;}
    function walk(opus){
      for(const e of opus.children){
        if(e.name==="opus")walk(e);
        else if(e.name==="score"||e.name==="opus-link")load(archivePath(name,e.attrs["xlink:href"]||e.attrs.href));
      }
    }
    walk(root);
  }
  load(archivePath("",primary.attrs["full-path"]));
  if(!documents.length)throw Error("This book has no embedded movements. Export a movement from Audiveris.");
  return documents;
}
