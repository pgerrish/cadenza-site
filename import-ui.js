import {compareFile,guidePlan,replaceGuideNote} from "./reference-import.js";
import {engrave} from "./notation.js";
import {shiftedFifths,timeline} from "./music.js";
import {icon} from "./icons.js";
import {escapeHtml as esc} from "./dialogs.js";
import {openPdf,readPages,inspectPage} from "./pdf-read.js";
import {parts,partNames,keyNames,clefBottom,noteText,parseLine,soundingLine,buildImportedBar,buildImportedScore,settingsFor,saveImport,importedReview} from "./import-score.js";

const meterOptions=[[2,4],[3,4],[4,4],[2,2],[3,2],[6,8],[9,8],[12,8],[3,8],[5,4],[7,8]];
const shown = n=>String(Math.round(n*1000)/1000);
function selectedOptions(values,current,label=v=>v){
  return values.map(v=>`<option value="${esc(v)}" ${String(v)===String(current)?"selected":""}>${esc(label(v))}</option>`).join("");
}
function pdfNote(text){return `<p class="import-feedback" role="alert">${esc(text)}</p>`;}
function initialText(m,s) {
  const fifths=m.fifths??s.fifths,soloKey=s.soloShift?shiftedFifths(fifths,-s.soloShift):fifths;
  return Object.fromEntries(parts.map(p=>[p,noteText(m.raw[p],s.clefs[p],p==="solo"?soloKey:fifths,p==="solo"?s.soloShift:0)]));
}
export function mountImport(root,{id,notify,onSave,sound}){
  let active=true,job=new AbortController(),opened=null,file=null,draft=null,settings=null,measure=0,listenToken=0,working=false,preview=null,firstPage=1,lastPage=1;
  const $=s=>root.querySelector(s);
  const heading=(title,sub)=>`<div class="page-head"><div><h1>${title}</h1><p>${sub}</p></div></div>`;
  const error=e=>{if(active && e.name!=="AbortError"){const el=$("#import-error");if(el){el.textContent=e.message;el.hidden=false;el.focus();}else notify(e.message);}};
  const errorBox='<p id="import-error" class="import-feedback" tabindex="-1" role="alert" hidden></p>';
  function hush(){listenToken++;sound.hush();}

  let referenceFile=null,referenceUrl="",scope="ensemble",audioJob=null,guideMessage="";
  function selectAudio(f){
    audioJob?.abort();audioJob=null;
    if(referenceUrl)URL.revokeObjectURL(referenceUrl);
    referenceFile=f;referenceUrl=f?URL.createObjectURL(f):"";guideMessage="";
  }
  function referenceFields(){
    return '<label class="field">Reference recording (optional MP3)<input id="reference-file" type="file" accept=".mp3,audio/mpeg,audio/mp3"></label>'+
      select("Recording contains","scope",selectedOptions(["ensemble","solo","piano"],scope,v=>({ensemble:"Solo and piano",solo:"Solo only",piano:"Piano only"})[v]));
  }
  function bindAudioFields(){
    $("#reference-file").onchange=e=>{if(e.target.files[0])selectAudio(e.target.files[0]);if(draft)drawGuide();};
    $("#imp-scope").onchange=e=>{scope=e.target.value;audioJob?.abort();audioJob=null;if(draft)drawGuide();};
  }
  async function analyzeReference(){
    if(!referenceFile||!draft)return;
    try{commitMeasure();}catch(e){error(e);return;}
    audioJob?.abort();const controller=new AbortController();audioJob=controller;
    const recording=referenceFile,mode=scope;
    guideMessage="Decoding recording…";drawGuide();
    try{
      const result=await compareFile(recording,guidePlan(draft.measures,mode),controller.signal,f=>{
        if(active&&!controller.signal.aborted&&$("#guide-status"))$("#guide-status").textContent=f===1?"Aligning the performance to the score…":"Reading pitches · "+Math.round(f*100)+"%";
      });
      if(!active||controller.signal.aborted)return;
      draft.guide={...result,name:recording.name,scope:mode};
      guideMessage="";
    }catch(e){if(active&&!controller.signal.aborted)guideMessage=e.message+" You can continue reviewing the score.";}
    finally{if(active&&audioJob===controller){audioJob=null;drawGuide();}}
  }
  function drawGuide(){
    const box=$("#guide-box");if(!box)return;
    const g=draft.guide,changes=g?.changes||[];
    const status=guideMessage||(g?(g.matched?g.checked+" notes checked. "+(changes.length?changes.length+" suggested accidental "+(changes.length===1?"correction.":"corrections."):"No clear accidental corrections."):
      "The recording could not be matched confidently to this passage."):"");
    box.innerHTML='<h2>Reference recording</h2><p>Compare the printed pitches with a performance of the same passage. The audio stays in this browser.</p><div class="import-fields">'+referenceFields()+'</div>'+
      (referenceFile?'<p>'+esc(referenceFile.name)+'</p>':'')+
      '<div class="import-actions">'+(audioJob?'<button class="btn" id="cancel-guide">Cancel analysis</button>':referenceFile?'<button class="btn" id="analyze-guide">Check accidentals with recording</button>':'')+'</div>'+
      '<p id="guide-status" role="status">'+esc(status)+'</p>'+
      (g?'<p class="recognition-note">Pitch comparison · '+esc(g.name)+'</p>':'')+
      (changes.length?'<div class="guide-list">'+changes.map((c,i)=>'<div><button class="text-btn" data-guide-bar="'+i+'">Measure '+(c.bar+1)+'</button> · '+esc(partNames[c.part])+' · beat '+shown(c.beat+1)+' · <strong>'+esc(c.from)+' → '+esc(c.to)+'</strong> <button class="btn" data-guide-change="'+i+'">'+(c.applied?"Undo":"Apply")+'</button></div>').join("")+'</div>':'')+
      (referenceUrl?'<audio controls preload="metadata" aria-label="Reference recording playback"></audio>':'');
    bindAudioFields();
    if(referenceUrl){const player=box.querySelector("audio");player.src=referenceUrl;}
    if($("#analyze-guide"))$("#analyze-guide").onclick=analyzeReference;
    if($("#cancel-guide"))$("#cancel-guide").onclick=()=>{audioJob?.abort();audioJob=null;guideMessage="Analysis cancelled.";drawGuide();};
    for(const btn of box.querySelectorAll("[data-guide-bar]"))btn.onclick=()=>{
      try{commitMeasure();hush();const c=changes[+btn.dataset.guideBar];measure=c.bar;drawMeasure();
        const player=box.querySelector("audio");if(player&&referenceFile?.name===g.name)player.currentTime=Math.max(0,c.seconds-.15);
        $("#measure-body").scrollIntoView({block:"nearest"});}catch(e){error(e);}
    };
    for(const btn of box.querySelectorAll("[data-guide-change]"))btn.onclick=()=>{
      try{commitMeasure();const c=changes[+btn.dataset.guideChange];
        if(!replaceGuideNote(draft.measures[c.bar],c,!!c.applied))throw Error("This note has been edited. Compare the recording again to update its suggestion.");
        c.applied=!c.applied;measure=c.bar;hush();drawMeasure();drawGuide();
      }catch(e){error(e);}
    };
  }
  function choose(message=""){
    job.abort();job=new AbortController();opened?.close();opened=null;draft=null;selectAudio(null);
    root.innerHTML=heading("Import a score","Bring your solo part and piano accompaniment into rehearsal.")+
      `<section class="import-card import-choice"><div class="import-icon">${icon("book",27)}</div><h2>Import from Audiveris</h2>
      <p>Open your PDF in Audiveris. From the <strong>Book</strong> menu, choose <strong>Transcribe book</strong>, then <strong>Export book</strong>. Open the resulting MusicXML file here.</p>
      <div class="import-buttons"><label class="btn primary file-button">Choose MusicXML or MXL<input type="file" accept=".musicxml,.mxl,.xml,application/vnd.recordare.musicxml+xml,application/vnd.recordare.musicxml" id="xml-file"></label>
      <button class="btn" id="xml-example">Try an Audiveris example</button></div><span class="file-hint">or drop your score here</span>
      <a class="audiveris-link" href="https://github.com/Audiveris/audiveris/releases/latest" target="_blank" rel="noopener">Download Audiveris</a></section>
      <section class="import-card pdf-alternative"><div><h2>Read a PDF in Cadenza</h2><p>Use the built-in reader for a printed solo staff above both piano staves.</p></div>
      <label class="btn file-button">Choose PDF<input type="file" accept="application/pdf,.pdf" id="pdf-file"></label></section>
      <p class="local-note">${icon("info",15)} Score files and reference recordings stay in this browser.</p>${message?pdfNote(message):""}${errorBox}`;
    for(const id of ["#xml-file","#pdf-file"])$(id).onchange=e=>{if(e.target.files[0])open(e.target.files[0]);};
    $("#xml-example").onclick=async e=>{
      const button=e.currentTarget,signal=job.signal;button.disabled=true;
      try{
        const response=await fetch("./assets/courtyard-air.mxl",{signal});
        if(!response.ok)throw Error("The example could not be loaded.");
        const blob=await response.blob();
        if(active&&!signal.aborted)open(new File([blob],"Courtyard Air.mxl"));
      }catch(err){if(active&&!signal.aborted){button.disabled=false;error(err);}}
    };
    for(const drop of root.querySelectorAll(".import-choice,.pdf-alternative")){
      drop.ondragover=e=>{e.preventDefault();drop.classList.add("drag");};
      drop.ondragleave=()=>drop.classList.remove("drag");
      drop.ondrop=e=>{e.preventDefault();drop.classList.remove("drag");if(e.dataTransfer.files[0])open(e.dataTransfer.files[0]);};
    }
  }
  function progress(text,sub){
    root.innerHTML=heading("Import a score",esc(file.name))+
      `<section class="import-card"><h2 id="import-progress" role="status">${esc(text)}</h2><p>${esc(sub)}</p>
      <progress aria-label="Import progress"></progress><div><button class="btn" id="cancel-read">Cancel</button></div></section>`;
    $("#cancel-read").onclick=()=>choose();
  }
  async function open(f){
    job.abort();job=new AbortController();
    if(/\.(mxl|musicxml|xml)$/i.test(f.name))return openXML(f);
    if(/\.omr$/i.test(f.name)){choose("In Audiveris choose Book → Export book, then open the exported .mxl here.");return;}
    if(!f.name.toLowerCase().endsWith(".pdf")&&f.type!=="application/pdf"){choose("Choose a PDF, MusicXML or MXL score.");return;}
    selectAudio(null);draft=null;file=f;settings=settingsFor(f.name);preview=null;firstPage=1;
    progress("Opening PDF…","Checking the page count.");
    const signal=job.signal;
    try{
      const pdf=await openPdf(f,signal);
      if(!active||signal.aborted){pdf.close();return;}
      opened=pdf;lastPage=pdf.doc.numPages;
      try{preview=await inspectPage(pdf.doc,firstPage,signal);}catch{preview=null;}
      if(!active||signal.aborted)return;
      if(preview?.hint?.meter&&meterOptions.some(m=>m.join("/")===preview.hint.meter.join("/")))settings.meter=preview.hint.meter;
      if(preview?.hint)settings.fifths=preview.hint.fifths;
      setup();
    }catch(e){if(active&&!signal.aborted)choose(e.message);}
  }
  async function openXML(f){
    selectAudio(null);draft=null;file=f;const signal=job.signal;
    progress("Opening MusicXML…","Reading the parts, staves and measures.");
    try{
      const [{readMusicFile},music]=await Promise.all([import("./musicxml-file.js"),import("./musicxml-score.js")]);
      const documents=await readMusicFile(f);
      if(!active||signal.aborted)return;
      assignParts(documents,music);
    }catch(e){if(active&&!signal.aborted)choose(e.message);}
  }
  function assignParts(documents,music){
    const indexes=documents.map((_,i)=>i),cache=new Map();
    root.innerHTML=heading("Assign score parts",esc(file.name))+
      `<form id="xml-form" class="import-card"><h2>Solo and piano</h2>
      <p>Choose the staff Cadenza should follow and the two staves the piano should play.</p>
      ${documents.length>1?select("Movement","movement",selectedOptions(indexes,0,i=>documents[i].name)):""}
      <div id="xml-staves" class="import-fields"></div><div id="xml-options"></div>
      <div class="import-fields reference-setup">${referenceFields()}</div>${errorBox}
      <div class="import-actions"><button class="btn" type="button" id="change-score">Choose another file</button><button class="btn primary" id="xml-review">Review measures</button></div></form>`;
    let doc=null;
    const staffMap=()=>Object.fromEntries(parts.map(p=>[p,$("#imp-xml-"+p).value]));
    function options(){
      const mapping=staffMap(),source=doc.sources.find(s=>s.key===mapping.solo),pairs=music.pairedLayout(doc,mapping);
      const voices=source?.voices||[];
      $("#xml-options").innerHTML=(voices.length>1?select("Solo voice","voice",selectedOptions(["",...voices],"",v=>v?"Voice "+v:"All voices (upper note of each chord)")):"")+
        (pairs?`<div class="layout-option"><p>Audiveris placed the solo and piano in successive systems with matching bar widths.</p><label class="note-tie"><input type="checkbox" id="xml-pair">Play matching solo and piano systems together (${pairs.length} measures)</label></div>`:"");
    }
    function movement(){
      const idx=Number($("#imp-movement")?.value||0),entry=documents[idx];doc=null;
      $("#xml-options").replaceChildren();$("#xml-staves").replaceChildren();$("#import-error").hidden=true;
      try{
        if(!cache.has(idx))cache.set(idx,music.inspectMusicXML(entry.root,documents.length===1?file.name:entry.name.split("/").pop()));
        doc=cache.get(idx);const keys=doc.sources.map(source=>source.key),labels=new Map(doc.sources.map(source=>[source.key,source.label]));
        $("#xml-staves").innerHTML=parts.map(p=>select(p==="solo"?"Solo staff":partNames[p],"xml-"+p,
          selectedOptions(p==="solo"?keys:["",...keys],doc.defaults[p],k=>labels.get(k)||"Unused"))).join("");
        for(const p of parts)$("#imp-xml-"+p).onchange=options;
        options();$("#xml-review").disabled=false;
      }catch(err){$("#xml-review").disabled=true;error(err);}
    }
    movement();bindAudioFields();
    if($("#imp-movement"))$("#imp-movement").onchange=movement;
    $("#change-score").onclick=()=>choose();
    $("#xml-form").onsubmit=e=>{
      e.preventDefault();if(!doc)return;
      try{
        draft=music.musicXMLDraft(doc,staffMap(),file.name,{voice:$("#imp-voice")?.value||"",pair:!!$("#xml-pair")?.checked});
        measure=0;review();if(referenceFile)void analyzeReference();
      }catch(err){error(err);}
    };
  }
  function field(label,name,type,value,attributes=""){
    return `<label class="field">${label}<input id="imp-${name}" type="${type}" value="${esc(value)}" ${attributes}></label>`;
  }
  function select(label,name,options){
    return `<label class="field">${label}<select id="imp-${name}">${options}</select></label>`;
  }
  function setup(){
    const pages=opened.doc.numPages;
    root.innerHTML=heading("Read the score",esc(file.name)+` · ${pages} ${pages===1?"page":"pages"}`)+
      `<form class="import-card" id="read-form"><h2>Score settings</h2>
      <p>Confirm the opening time signature, the piano’s key signature and the clefs against the print.</p>
      ${preview?`<figure class="opening-preview"><figcaption>PDF page ${preview.page||1}</figcaption><img src="${preview.image}" alt="Opening notation on the selected PDF page"></figure>`:""}
      <div class="import-fields">
      ${select("Time signature","meter",selectedOptions(meterOptions.map(x=>x.join("/")),settings.meter.join("/")))}
      ${select("Key signature","key",selectedOptions(keyNames.map((_,i)=>i-7),settings.fifths,n=>keyNames[+n+7]))}
      ${field("First PDF page","first","number",firstPage,`required min="1" max="${pages}"`)}
      ${field("Last PDF page","last","number",lastPage,`required min="1" max="${pages}"`)}</div>
      <details class="import-details"><summary>Clefs and transposing instruments</summary><div class="import-fields">
      ${parts.map(p=>select(partNames[p]+" clef",p,selectedOptions(Object.keys(clefBottom),settings.clefs[p],v=>v[0].toUpperCase()+v.slice(1)))).join("")}
      ${select("Solo written-to-sounding transposition","shift",selectedOptions([-24,-14,-12,-9,-7,-5,-3,-2,0,2,3,5,7,12],0,
        v=>v===0?"Concert pitch":(v>0?"+":"")+v+" semitones"))}
      </div></details><div class="import-fields reference-setup">${referenceFields()}</div><p class="recognition-note">A recording of the same passage can help check accidentals. Audio is processed locally.</p>${errorBox}<div class="import-actions"><button class="btn" id="change-pdf" type="button">Choose another PDF</button><button class="btn primary">Read music</button></div></form>`;
    bindAudioFields();
    $("#imp-first").onchange=async e=>{
      const n=+e.target.value;if(!Number.isInteger(n)||n<1||n>pages)return;
      const doc=opened?.doc,signal=job.signal;if(!doc)return;
      try{const image=await inspectPage(doc,n,signal);
        if(!active||signal.aborted||!$("#read-form")||+$("#imp-first").value!==n)return;
        preview={...image,page:n};
        const box=$(".opening-preview");if(box){box.querySelector("figcaption").textContent="PDF page "+n;box.querySelector("img").src=image.image;}
      }catch{}
    };
    $("#change-pdf").onclick=()=>{opened?.close();opened=null;choose();};
    $("#read-form").onsubmit=async e=>{
      e.preventDefault();const first=+$("#imp-first").value,last=+$("#imp-last").value;
      if(last<first){error(Error("The last page must come after the first page."));return;}
      firstPage=first;lastPage=last;
      settings.meter=$("#imp-meter").value.split("/").map(Number);settings.fifths=+$("#imp-key").value;
      for(const p of parts)settings.clefs[p]=$("#imp-"+p).value;
      settings.soloShift=+$("#imp-shift").value;
      const signal=job.signal;
      progress("Reading music…","Finding each solo staff and both piano staves.");
      try{
        const result=await readPages(opened.doc,first,last,settings.meter,signal,n=>{
          $("#import-progress").textContent="Reading page "+n+" of "+last+"…";const bar=$("progress");bar.max=last-first+1;bar.value=n-first;
        });
        if(!active||signal.aborted)return;
        opened.close();opened=null;
        let current=settings.fifths,observed=result.measures[0].detectedFifths;
        for(const [index,m] of result.measures.entries()){
          if(index&&Number.isInteger(m.detectedFifths)&&m.detectedFifths!==observed){current=m.detectedFifths;observed=current;}
          m.fifths=current;m.text=initialText(m,settings);delete m.raw;
        }
        draft={...result,fileName:file.name,settings,range:[first,last]};measure=0;review();if(referenceFile)void analyzeReference();
      }catch(err){if(active&&!signal.aborted){setup();error(err);}}
    };
  }
  function commitMeasure(){
    if(!draft||!$("#part-solo"))return;
    const m=draft.measures[measure];
    for(const p of parts)m.text[p]=$("#part-"+p).value;
    m.length=Number($("#measure-length").value);
    if(!Number.isFinite(m.length)||m.length<.125||m.length>64)throw Error("Choose a measure length between 0.125 and 64 quarter-note beats.");
    for(const p of parts)try{soundingLine(m,p);}catch(e){throw Error(partNames[p]+". "+e.message);}
    $("#import-error").hidden=true;
  }
  function listen(part=null){
    try{commitMeasure();}catch(e){error(e);return;}
    hush();const token=listenToken,m=draft.measures[measure],s=draft.settings;
    const events=(part?[part]:parts).flatMap(k=>soundingLine(m,k).map(n=>({...n,part:k})));
    if(!events.length){notify("This part rests through the measure.");return;}
    sound.ready().then(async ctx=>{
      await sound.warm(events.map(n=>n.pitch));if(!active||token!==listenToken)return;
      const unit=60/s.bpm,t=ctx.currentTime+.035;
      for(const n of events)sound.voice(n.pitch,t+unit*n.beat,unit*n.duration,n.part==="solo"?.75:.55,n.part==="solo"?"guide":"piano");
    }).catch(error);
  }
  function review(){
    const s=draft.settings,xml=draft.sourceFormat==="musicxml";
    const source=xml?(draft.engine==="Audiveris"?"Audiveris MusicXML":"MusicXML"):draft.systems+" "+(draft.systems===1?"system":"systems");
    root.innerHTML=heading("Review the score",esc(draft.fileName)+` · ${draft.measures.length} measures · ${source}`)+
      `<div class="review-shell"><div class="import-card">
      <h2>Score details</h2><div class="import-fields details-fields">
      ${field("Title","title","text",s.title,'maxlength="160" required')}
      ${field("Composer","composer","text",s.composer,'maxlength="100" placeholder="Optional"')}
      ${field("Solo instrument","instrument","text",s.instrument,'maxlength="60"')}
      ${field("Practice tempo (BPM)","bpm","number",s.bpm,'min="25" max="240" required')}
      </div></div>
      ${xml&&(draft.reduced||draft.grace||draft.paired)?`<p class="import-feedback">${draft.paired?"The matching solo and piano systems are paired for playback. ":""}${draft.reduced?"Follow me uses one melody, taking the upper note of solo chords and shortening overlapping solo notes. ":""}${draft.grace?"Grace notes are omitted from rehearsal playback.":""}</p>`:""}
      ${(draft.skipped.length||draft.unread.length)?`<p class="import-feedback" role="status">${draft.skipped.length?"No staves found on PDF "+(draft.skipped.length===1?"page ":"pages ")+draft.skipped.join(", ")+". ":""}${draft.unread.length?"Pages with an unrecognized staff layout were left out: "+draft.unread.join(", ")+".":""}</p>`:""}
      <section class="import-card measure-review" aria-label="Measure review">
      <div class="measure-tools"><h2>Measure review</h2><div class="measure-switch"><button class="btn" id="prev-m">Previous</button><label class="field"><span class="sr-only">Select measure</span><select id="which-m"></select></label><button class="btn" id="next-m">Next</button></div></div>
      <div id="measure-body"></div></section><section class="import-card" id="guide-box" aria-label="Reference recording"></section>${errorBox}
      <div class="import-actions"><button class="btn" id="cancel-review">${id?"Back to score":"Cancel import"}</button><button class="btn primary" id="save-import">${id?"Save corrections":"Save and open score"}</button></div></div>`;
    for(const key of ["title","composer","instrument","bpm"])$("#imp-"+key).oninput=e=>{s[key]=key==="bpm"?Number(e.target.value):e.target.value;};
    $("#which-m").innerHTML=draft.measures.map((_,i)=>`<option value="${i}">Measure ${i+1}</option>`).join("");
    const switchTo=n=>{
      try{commitMeasure();hush();measure=n;drawMeasure();$("#import-error").hidden=true;}
      catch(e){$("#which-m").value=measure;error(e);}
    };
    $("#prev-m").onclick=()=>switchTo(measure-1);$("#next-m").onclick=()=>switchTo(measure+1);$("#which-m").onchange=e=>switchTo(+e.target.value);
    $("#cancel-review").onclick=()=>{location.hash=id?"#score/"+id:"#library";};
    $("#save-import").onclick=async()=>{
      if(working)return;
      try{
        commitMeasure();if(!$("#imp-title").reportValidity()||!$("#imp-bpm").reportValidity())return;
        const piece=buildImportedScore(draft,id||(xml?"xml-":"pdf-")+crypto.randomUUID());
        working=true;$("#save-import").disabled=true;hush();
        const stored=await saveImport(piece,draft);if(active)onSave(piece,stored);
      }catch(e){
        working=false;$("#save-import").disabled=false;
        if(Number.isInteger(e.measureIndex)&&e.measureIndex!==measure){measure=e.measureIndex;drawMeasure();}
        error(e);
      }
    };
    drawMeasure();drawGuide();
  }

  function bindNoteEditor(m){
    const role=$("#edit-part"),choice=$("#edit-choice"),pitch=$("#edit-pitch"),start=$("#edit-start"),duration=$("#edit-duration"),tie=$("#edit-tie");
    function values(){return parseLine($("#part-"+role.value).value,m.length,role.value==="solo");}
    function showNote(){
      const index=choice.value===""?-1:Number(choice.value);
      const n=index<0?null:values()[index];pitch.value=n?.spelling||"";start.value=n?shown(n.beat):"0";duration.value=n?shown(n.duration):"1";tie.checked=!!n?.tied;
      $("#write-note").textContent=n?"Update note":"Add note";$("#remove-note").disabled=!n;
    }
    function refresh(){
      try{
        const events=values();
        choice.innerHTML='<option value="">New note</option>'+events.map((n,i)=>`<option value="${i}">${esc(n.spelling)} · beat ${shown(n.beat+1)}</option>`).join("");
        showNote();
      }catch(e){error(e);}
    }
    function apply(remove){
      try{
        const events=values(),index=choice.value===""?-1:Number(choice.value);
        if(index>=0)events.splice(index,1);
        const token=n=>shown(n.beat)+":"+n.spelling+(n.tied?"~":"")+"/"+shown(n.duration);
        const tokens=events.map(token);
        if(!remove)tokens.push(start.value+":"+pitch.value.trim()+(tie.checked?"~":"")+"/"+duration.value);
        const sorted=parseLine(tokens.join(" "),m.length,role.value==="solo");
        $("#part-"+role.value).value=sorted.map(token).join("  ");m.text[role.value]=$("#part-"+role.value).value;$("#part-"+role.value).dispatchEvent(new Event("input"));
        $("#import-error").hidden=true;refresh();
      }catch(e){error(e);}
    }
    $("#note-editor").ontoggle=()=>{if($("#note-editor").open)refresh();};
    role.onchange=refresh;choice.onchange=showNote;$("#write-note").onclick=()=>apply(false);$("#remove-note").onclick=()=>apply(true);
  }

  function drawMeasure(){
    const m=draft.measures[measure];$("#which-m").value=measure;$("#prev-m").disabled=measure===0;$("#next-m").disabled=measure===draft.measures.length-1;
    const xml=draft.sourceFormat==="musicxml";
    const figure=xml?`<figure class="pdf-measure xml-measure"><figcaption>Solo part · score measure ${esc(m.number||measure+1)} · ${esc(m.meter.join("/"))} · ${keyNames[7+m.fifths]}</figcaption><div id="xml-staff"></div>
      <dl>${parts.map(p=>`<dt>${partNames[p]}</dt><dd>${esc(draft.sourceParts[p])}</dd>`).join("")}</dl></figure>`:
      `<figure class="pdf-measure"><figcaption>Original PDF · page ${m.page}, system ${m.system} · ${keyNames[7+(m.fifths??draft.settings.fifths)]}</figcaption>
      <img src="${m.image}" alt="Printed solo and piano staves for measure ${measure+1}"></figure>`;
    $("#measure-body").innerHTML=`<div class="review-columns">${figure}
      <div class="recognized"><div class="recognized-title"><h3>${xml?"Imported notes":"Recognized notes"}</h3><button class="btn" id="hear-measure">${icon("play",13)} Hear measure</button></div>
      ${m.uncertain?'<p class="review-flag">Check the timing and solo line in this measure.</p>':""}
      ${parts.map(p=>`<label class="part-label" for="part-${p}">${partNames[p]}</label><div class="part-edit"><textarea id="part-${p}" spellcheck="false" rows="2" placeholder="Full-measure rest">${esc(m.text[p])}</textarea><button class="icon-btn" data-hear="${p}" aria-label="Hear ${partNames[p]}" title="Hear ${partNames[p]}">${icon("play",13)}</button></div>`).join("")}</div></div>
      <details class="import-details" id="note-editor"><summary>Edit an individual note</summary>
      <div class="import-fields">
      <label class="field">Part<select id="edit-part">${parts.map(p=>`<option value="${p}">${partNames[p]}</option>`).join("")}</select></label>
      <label class="field">Note<select id="edit-choice"></select></label>
      <label class="field">Pitch<input id="edit-pitch" placeholder="e.g. Bb4"></label>
      <label class="field">Start in quarter beats from zero<input id="edit-start" type="number" min="0" step="any"></label>
      <label class="field">Duration in quarter beats<input id="edit-duration" type="number" min=".001" step="any"></label>
      <label class="note-tie"><input type="checkbox" id="edit-tie"> Tied from previous note</label></div>
      <div class="import-actions"><button class="btn" id="remove-note">Remove note</button><button class="btn" id="write-note">Add note</button></div></details>
      <details class="import-details"><summary>How to edit notes and pickups</summary><p>Write each note as <code>start:pitch/duration</code> in quarter-note beats, counting from zero. <code>1:Bb4/2</code> begins on the second beat and lasts two beats. A piano chord can be written <code>0:C4+E4+G4/1</code>. Gaps are rests. Mark a tied continuation with <code>~</code>, as in <code>0:C4~/1</code>. Use one melody for the solo.</p>
      <label class="field length-field">Length of this measure in quarter-note beats<input id="measure-length" type="number" step="any" min=".125" max="64" value="${shown(m.length)}"></label></details>
      <p class="recognition-note">Check accidentals, ties, voices and rhythms against the print. Measures play in printed order. Use Loop in rehearsal for repeated passages.</p>`;
    if(xml){
      const drawSolo=()=>{
        const previewMeasure={...m,text:{...m.text,solo:$("#part-solo").value}};
        try{
          const bar=buildImportedBar(previewMeasure,draft.settings,measure);
          const piece={meter:m.meter,clef:m.clef,fifths:m.fifths,bars:[bar]};
          $("#xml-staff").innerHTML=engrave(piece,timeline(piece),0,400);
          const barNumber=m.number||String(measure+1);
          $("#xml-staff .bar-number").textContent=barNumber;
          const region=$("#xml-staff .measure");
          region.removeAttribute("role");region.removeAttribute("tabindex");region.setAttribute("aria-label","Measure "+barNumber);
        }catch{$("#xml-staff").textContent="Edit the solo notes to update the preview.";}
      };
      drawSolo();$("#part-solo").oninput=drawSolo;
    }
    bindNoteEditor(m);$("#hear-measure").onclick=()=>listen();for(const b of root.querySelectorAll("[data-hear]"))b.onclick=()=>listen(b.dataset.hear);
  }
  if(id){
    root.innerHTML=heading("Review the score","Loading your saved measures…");
    importedReview(id).then(saved=>{if(!active)return;if(!saved)throw Error("The saved review is unavailable in this browser.");draft=saved;review();})
      .catch(e=>{if(active)root.innerHTML=heading("Review the score","")+pdfNote(e.message)+'<a class="btn" href="#library">Music library</a>';});
  }else choose();
  return ()=>{active=false;job.abort();selectAudio(null);opened?.close();hush();};
}
