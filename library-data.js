import {buildImportedScore,parts} from "./import-score.js";

const invalid=()=>Error("This library contains an invalid score or backup format. Nothing was imported.");
const idPattern=/^[a-zA-Z0-9_-]{1,100}$/;
const isObject=v=>v&&typeof v==="object"&&!Array.isArray(v);
const oneOf=(v,options)=>options.includes(v)?v:undefined;
const num=(v,lo,hi)=>typeof v==="number"&&Number.isFinite(v)&&v>=lo&&v<=hi;
const integer=(v,lo,hi)=>num(v,lo,hi)&&Number.isInteger(v);
const pick=(v,fallback,limit)=>typeof v==="string"?v.slice(0,limit):fallback;
const clef=v=>oneOf(v,["treble","bass","alto","tenor"]);
const fifths=v=>integer(v,-7,7)?v:undefined;
const meter=v=>Array.isArray(v)&&v.length===2&&v.every(n=>integer(n,1,128))?v:undefined;
const array=(v,max)=>Array.isArray(v)&&v.length<=max?v:[];
const image=v=>typeof v==="string"&&/^data:image\/(jpeg|png|webp);base64,[a-z0-9+/]+=*$/i.test(v)&&v.length<=6000000?v:"";
const textList=(v,limit=10000)=>[...new Set(array(v,limit).filter(id=>typeof id==="string"&&idPattern.test(id)))];
const settingValues=(from,fn)=>Object.fromEntries(parts.map(part=>[part,fn(from?.[part],part)]));

function musicNotation(n){
  const type=oneOf(n?.type,["whole","half","quarter","eighth","16th","32nd","64th","128th"]);
  const beams={};
  for(let level=1;level<=5;level++){
    const mark=oneOf(n?.beams?.[level],["begin","continue","end","forward hook","backward hook"]);if(mark)beams[level]=mark;
  }
  return {voice:pick(n?.voice,"1",80),type,dots:integer(n?.dots,0,3)?n.dots:0,
    stem:oneOf(n?.stem,["up","down"]),beams,
    slurs:array(n?.slurs,64).filter(s=>integer(s?.number,1,16)&&oneOf(s.type,["start","stop","continue"]))
      .map(s=>({number:s.number,type:s.type,placement:oneOf(s.placement,["above","below"])}))};
}
function edge(v){
  if(!isObject(v))return undefined;
  const ending=v.ending,type=oneOf(ending?.type,["start","stop","discontinue"]),number=ending?.number;
  return {repeat:oneOf(v.repeat,["forward","backward"]),times:integer(v.times,1,Number.MAX_SAFE_INTEGER)?v.times:undefined,
    ending:type&&typeof number==="string"&&/^[0-9, .–-]{1,24}$/.test(number)&&/\d/.test(number)?{type,number}:undefined};
}
function cleanMeasure(m,settings,imageAllowed){
  if(!isObject(m)||!num(m.length,.01,64))throw invalid();
  const text=settingValues(m.text,v=>{if(typeof v!=="string"||v.length>120000)throw invalid();return v;});
  return {text,length:m.length,number:pick(m.number,"",64),meter:meter(m.meter)??settings.meter,
    fifths:fifths(m.fifths)??settings.fifths,clef:clef(m.clef)??settings.clefs.solo,
    pianoClefs:{left:clef(m.pianoClefs?.left)??settings.clefs.left,right:clef(m.pianoClefs?.right)??settings.clefs.right},
    pageBreak:!!m.pageBreak,systemBreak:!!m.systemBreak,
    barlines:{left:edge(m.barlines?.left),right:edge(m.barlines?.right)},
    shifts:settingValues(m.shifts,v=>array(v,2048).filter(a=>num(a?.beat,0,64)&&integer(a?.offset,-127,127))
      .map(a=>({beat:a.beat,offset:a.offset}))),
    noteNotation:settingValues(m.noteNotation,v=>array(v,10000).filter(n=>num(n?.beat,0,64)&&num(n?.duration,0,64)&&integer(n?.pitch,0,127))
      .map(n=>({beat:n.beat,duration:n.duration,pitch:n.pitch,notation:musicNotation(n.notation)}))),
    uncertain:!!m.uncertain,
    ...(imageAllowed?{image:image(m.image),page:integer(m.page,1,100000)?m.page:1,system:integer(m.system,1,100000)?m.system:1}:{})};
}
export function cleanDraft(raw,{starter=false}={}){
  if(!isObject(raw?.settings)||!Array.isArray(raw.measures)||!raw.measures.length||raw.measures.length>5000)throw invalid();
  const s=raw.settings;
  if(!num(s.bpm,25,240)||!meter(s.meter)||!Number.isInteger(fifths(s.fifths)))throw invalid();
  const settings={title:pick(s.title,"Imported score",160),composer:pick(s.composer,"",100),instrument:pick(s.instrument,"Solo",60),
    bpm:s.bpm,meter:s.meter,fifths:s.fifths,clefs:settingValues(s.clefs,(v,part)=>clef(v)??(part==="left"?"bass":"treble")),
    soloShift:integer(s.soloShift,-36,36)?s.soloShift:0};
  const sourceFormat=raw.sourceFormat==="musicxml"?"musicxml":"pdf";
  const measures=raw.measures.map(m=>cleanMeasure(m,settings,!starter&&sourceFormat==="pdf"));
  return {settings,measures,sourceFormat,engine:raw.engine==="Audiveris"?"Audiveris":"MusicXML",
    ...(starter?{fileName:"Bundled score"}:{fileName:pick(raw.fileName,"Imported score",500),cover:sourceFormat==="pdf"?image(raw.cover):"",
      systems:integer(raw.systems,0,100000)?raw.systems:0,
      skipped:array(raw.skipped,5000).filter(n=>integer(n,1,100000)),unread:array(raw.unread,5000).filter(n=>integer(n,1,100000)),
      sourceParts:settingValues(raw.sourceParts,v=>pick(v,"Unused",200)),paired:!!raw.paired,
      reduced:!!raw.reduced,grace:integer(raw.grace,0,100000)?raw.grace:0})};
}
export function backupData(rows,bookmarks,hidden) {
  return {kind:"cadenza-personal-library",version:1,scores:rows.map(x=>({id:x.id,draft:cleanDraft(x.draft)})),
    bookmarks:textList(bookmarks),hidden:textList(hidden)};
}
export function parseBackup(raw){
  if(raw?.kind!=="cadenza-personal-library"||raw.version!==1||!Array.isArray(raw.scores)||raw.scores.length>2000)throw invalid();
  const ids=new Set();
  const scores=raw.scores.map(item=>{
    const id=item?.id;
    if(typeof id!=="string"||!/^(?:xml|pdf)-[a-z0-9-]{1,90}$/i.test(id)||ids.has(id))throw invalid();
    ids.add(id);
    const draft=cleanDraft(item.draft);
    return {id,draft,score:buildImportedScore(draft,id)};
  });
  return {scores,bookmarks:textList(raw.bookmarks),hidden:textList(raw.hidden)};
}
export function starterData(items){
  return {kind:"cadenza-starter-library",version:1,items:items.map(item=>
    item.builtin?{builtin:item.builtin}:{id:item.id,draft:cleanDraft(item.draft,{starter:true})})};
}
export function parseStarter(raw,factory){
  if(raw?.kind!=="cadenza-starter-library"||raw.version!==1)throw invalid();
  if(raw.items===null)return {pieces:[...factory],custom:new Map()};
  if(!Array.isArray(raw.items)||raw.items.length>2000)throw invalid();
  const builtin=new Map(factory.map(s=>[s.id,s])),ids=new Set(),custom=new Map();
  const pieces=raw.items.map(item=>{
    if(!isObject(item))throw invalid();
    const id=item.builtin??item.id;
    if(typeof id!=="string"||!idPattern.test(id)||ids.has(id))throw invalid();
    ids.add(id);
    if(item.builtin!==undefined){if(!builtin.has(id))throw invalid();return builtin.get(id);}
    if(!/^(?:xml|pdf)-[a-z0-9-]{1,90}$/i.test(id))throw invalid();
    const draft=cleanDraft(item.draft,{starter:true}),piece=buildImportedScore(draft,"starter-"+id);
    custom.set(piece.id,{id,draft});
    return {...piece,imported:false,fileName:undefined,edition:"Bundled repertoire",period:"Starter repertoire"};
  });
  return {pieces,custom};
}
export async function loadStarterLibrary(factory){
  try{
    const response=await fetch("./assets/starter-library.json",{cache:"no-store"});
    if(!response.ok)throw Error("Starter library unavailable");
    return parseStarter(await response.json(),factory);
  }catch{return {pieces:[...factory],custom:new Map()};}
}
