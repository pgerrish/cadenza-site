import {keySignature} from "./music.js";

export const parts = ["solo", "right", "left"];
export const partNames = {solo:"Solo", right:"Piano · right hand", left:"Piano · left hand"};
export const clefBottom = {treble:30, bass:18, alto:24, tenor:22};
const letters = "CDEFGAB", semitones = [0,2,4,5,7,9,11];
export const keyNames = ["7 flats","6 flats","5 flats","4 flats","3 flats","2 flats","1 flat","No sharps or flats","1 sharp","2 sharps","3 sharps","4 sharps","5 sharps","6 sharps","7 sharps"];
export function writtenNote(step, clef, fifths, alteration) {
  const diatonic = clefBottom[clef] + step, degree = ((diatonic % 7) + 7) % 7;
  const octave = Math.floor(diatonic / 7), alt = alteration ?? keySignature(fifths)[degree];
  return letters[degree] + (alt < 0 ? "b".repeat(-alt) : "#".repeat(alt)) + octave;
}
const numberText = n => String(Math.round(n*1000)/1000);
export function noteText(events, clef, fifths, shift=0) {
  const chords=new Map();
  for(const n of [...events].sort((a,b)=>a.beat-b.beat||a.step-b.step)){
    const name=writtenNote(n.step,clef,fifths,n.alter),key=n.beat+" "+n.duration;
    if(!chords.has(key))chords.set(key,{beat:n.beat,duration:n.duration,names:[]});
    chords.get(key).names.push(shift?midiName(readPitch(name).midi+shift):name);
  }
  return [...chords.values()].map(g=>numberText(g.beat)+":"+g.names.join("+")+"/"+numberText(g.duration)).join("  ");
}
function midiName(midi) {
  return ["C","C#","D","Eb","E","F","F#","G","Ab","A","Bb","B"][((midi%12)+12)%12] + (Math.floor(midi/12)-1);
}
export function readPitch(name) {
  const m = /^([A-G])([#b]{0,2})(-?\d+)$/.exec(name);
  if (!m) throw Error("Use note names such as C4, F#4 or Bb3.");
  const midi = (+m[3]+1)*12 + semitones[letters.indexOf(m[1])] + (m[2][0]==="b"?-1:1)*m[2].length;
  if (midi<0 || midi>127) throw Error("A pitch is outside the playable range.");
  return {midi, spelling:name};
}
export function parseLine(value, length, solo=false) {
  const events = [];
  for (const token of value.trim().split(/\s+/).filter(Boolean)) {
    const m = /^(\d*\.?\d+):([A-Ga-g#b♯♭0-9+~\-]+)\/(\d*\.?\d+)$/.exec(token);
    if (!m) throw Error("Use start:NOTE/duration, for example 0:C4/1.");
    const beat=Number(m[1]), duration=Number(m[3]);
    if(duration===0)throw Error("“"+token+"” has zero duration. Remove the extra entry or enter its printed duration.");
    if(!Number.isFinite(beat+duration))throw Error("Use finite numbers for the start and duration of “"+token+"”.");
    if(beat+duration>length+.002)
      throw Error("“"+token+"” ends "+numberText(beat+duration)+" beats from the start of this "+length+"-beat measure. Check its start and duration.");
    for (const name of m[2].split("+")) {
      const tied=name.endsWith("~"),clean=tied?name.slice(0,-1):name;
      if(!clean)throw Error("Enter a note name before the tie.");
      const pitch = readPitch(clean[0].toUpperCase()+clean.slice(1).replaceAll("♯","#").replaceAll("♭","b"));
      events.push({beat, duration, pitch:pitch.midi, spelling:pitch.spelling, ...(tied?{tied:true}:{})});
    }
  }
  events.sort((a,b)=>a.beat-b.beat || b.pitch-a.pitch);
  if (solo && events.some((n,i)=>i && n.beat < events[i-1].beat+events[i-1].duration-.002))
    throw Error("Use a single solo melody for Follow me. Its notes must not overlap.");
  return events;
}
export function soundingLine(measure,part) {
  const notes=parseLine(measure.text[part],measure.length,part==="solo"),changes=measure.shifts?.[part];
  if(!changes?.length)return notes;
  let index=0,offset=0;
  return notes.map(note=>{
    while(index<changes.length&&changes[index].beat<=note.beat+.000001)offset=changes[index++].offset;
    if(!offset)return note;
    const pitch=note.pitch+offset;
    if(pitch<0||pitch>127)throw Error("The transposed pitch is outside the playable range.");
    return {...note,pitch,writtenPitch:note.pitch};
  });
}
export function settingsFor(fileName) {
  return {title:fileName.replace(/\.(pdf|mxl|musicxml|xml)$/i,"").replace(/[_]+/g," ").trim()||"Imported score",composer:"",instrument:"Solo",bpm:80,
    meter:[4,4],fifths:0,clefs:{solo:"treble",right:"treble",left:"bass"},soloShift:0};
}
export function buildImportedBar(measure,settings,index=0) {
  const length=measure.length, piano={}, notes=[];
  let cursor=0;
  for(const part of parts) {
    let events;
    try{events=soundingLine(measure,part);}
    catch(e){
      const error=Error("Measure "+(index+1)+", "+partNames[part]+". "+e.message);
      error.measureIndex=index;error.part=part;throw error;
    }
    // Match the printed marks to notes that survived staff selection and
    // review. Do not move marks onto another pitch or a different rhythm.
    const key=(beat,duration,pitch)=>Math.round(beat*1000)+":"+Math.round(duration*1000)+":"+pitch;
    const printed=new Map((measure.noteNotation?.[part]??[]).map(n=>[key(n.beat,n.duration,n.pitch),n.notation]));
    for(const n of events){
      const match=printed.get(key(n.beat,n.duration,n.writtenPitch??n.pitch));
      if(match)n.notation=match;
    }
    if(part!=="solo"){piano[part]=events;continue;}
    for (const n of events) {
      if(n.beat>cursor+.001) notes.push([null,n.beat-cursor]);
      notes.push([n.pitch,n.duration,n.spelling,!!n.tied,...(n.notation?[n.writtenPitch??null,n.notation]:n.writtenPitch==null?[]:[n.writtenPitch])]);
      cursor=n.beat+n.duration;
    }
    if(cursor<length-.001)notes.push([null,length-cursor]);
  }
  return {notes,piano,...(measure.pageBreak?{pageBreak:true}:{}),...(measure.systemBreak?{systemBreak:true}:{}),...(measure.barlines?{barlines:measure.barlines}:{}),pianoClefs:{right:measure.pianoClefs?.right??settings.clefs?.right??"treble",left:measure.pianoClefs?.left??settings.clefs?.left??"bass"},fifths:measure.fifths??settings.fifths,...(measure.meter?{meter:measure.meter}:{}),...(measure.clef?{clef:measure.clef}:{})};
}
export function buildImportedScore(draft, id) {
  const s=draft.settings,bars=draft.measures.map((measure,index)=>buildImportedBar(measure,s,index));
  if (!bars.some(b=>b.piano.right.length+b.piano.left.length))
    throw Error("Add at least one piano note before saving the accompaniment.");
  return {id,title:s.title.trim()||"Imported score",composer:s.composer.trim(),instrument:s.instrument.trim()||"Solo",
    bpm:s.bpm,meter:s.meter,fifths:s.fifths,clef:draft.sourceFormat==="musicxml"?s.clefs.solo:s.soloShift<=-12?"bass":s.clefs.solo==="bass"?"bass":"treble",
    key:keyNames[7+s.fifths],period:draft.sourceFormat==="musicxml"?"Imported MusicXML":"Imported PDF",
    edition:draft.sourceFormat==="musicxml"?draft.engine+" import":"Personal PDF import",sourceFormat:draft.sourceFormat||"pdf",imported:true,
    fileName:draft.fileName,cover:draft.cover,tempoWord:"",bars};
}
let dbPromise;
const session=new Map();
function db() {
  if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{
    const r=indexedDB.open("cadenza-imported-scores",1);
    r.onupgradeneeded=()=>{r.result.createObjectStore("scores",{keyPath:"id"});r.result.createObjectStore("reviews");};
    r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
  }).catch(e=>{dbPromise=null;throw e;});
  return dbPromise;
}
async function readStore(store,key) {
  const database=await db();
  return new Promise((resolve,reject)=>{
    const objectStore=database.transaction(store).objectStore(store), request=key===undefined?objectStore.getAll():objectStore.get(key);
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
  });
}
export async function importedScores() {
  let entries=[];
  try{entries=await readStore("scores");}catch{}
  const scores=new Map(entries.map(s=>[s.id,s]));
  for(const [id,item] of session)scores.set(id,item.score);
  return [...scores.values()];
}
export async function importedReview(id) {
  if(session.has(id))return structuredClone(session.get(id).draft);
  return readStore("reviews",id);
}
export async function saveImport(score,draft) {
  try {
    const database=await db();
    await new Promise((resolve,reject)=>{
      const tx=database.transaction(["scores","reviews"],"readwrite");
      tx.objectStore("scores").put(score);tx.objectStore("reviews").put(draft,score.id);
      tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error);
    });
    session.delete(score.id);return true;
  }catch{session.set(score.id,{score,draft:structuredClone(draft)});return false;}
}

// Backups contain both the rendered edition's ID and the editable review.
// Read both stores on one transaction so a revision can't be half exported.
export async function libraryReviews() {
  let entries;
  try {
    const database=await db();
    entries=await new Promise((resolve,reject)=>{
      const tx=database.transaction(["scores","reviews"]),scores=tx.objectStore("scores").getAll(),reviews=tx.objectStore("reviews");
      const rows=[];scores.onsuccess=()=>{for(const s of scores.result){
        const review=reviews.get(s.id);review.onsuccess=()=>rows.push({id:s.id,draft:review.result});
      }};
      tx.oncomplete=()=>resolve(rows);tx.onabort=tx.onerror=()=>reject(tx.error);
    });
  }catch(e){if(!session.size)throw e;entries=[];}
  const result=new Map(entries.map(row=>[row.id,row]));
  for(const [id,item] of session)result.set(id,{id,draft:item.draft});
  return [...result.values()];
}
export async function deleteImported(id) {
  const inSession=session.has(id);
  try{
    const database=await db();
    await new Promise((resolve,reject)=>{
      const tx=database.transaction(["scores","reviews"],"readwrite");
      tx.objectStore("scores").delete(id);tx.objectStore("reviews").delete(id);
      tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error);
    });
  }catch(e){if(!inSession)throw e;}
  session.delete(id);
}
export async function mergeImported(items) {
  const database=await db(),added=[];
  await new Promise((resolve,reject)=>{
    const tx=database.transaction(["scores","reviews"],"readwrite"),scores=tx.objectStore("scores"),reviews=tx.objectStore("reviews");
    for(const {id,draft,score} of items){
      if(session.has(id))continue;
      const existing=scores.get(id);
      existing.onsuccess=()=>{
        if(existing.result)return;
        scores.add(score);reviews.put(draft,id);added.push(score);
      };
    }
    tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error);
  });
  return added;
}
