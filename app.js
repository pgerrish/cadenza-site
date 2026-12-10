import {scores as factoryScores} from "./scores.js";
import {backupData,loadStarterLibrary} from "./library-data.js";
import {encodeLibraryZip} from "./library-zip.js";
import {diskBackup} from "./library-disk.js";
import {manageLibrary} from "./library-ui.js";
import {importedScores,libraryReviews,mergeImported,deleteImported} from "./import-score.js";
import {mountImport} from "./import-ui.js";
import {clamp,timeline,barAt,playbackBar,restorePlaybackPosition,pitchName,durationText} from "./music.js";
import {PhoneMic} from "./phone-mic.js";
import {PhoneMotion} from "./phone-motion.js";
import {GestureObserver} from "./gesture-observer.js";
import {MotionRehearsal} from "./motion-rehearsal.js";
import {mountPhonePanel} from "./phone-ui.js";
import {Sound,Transport} from "./audio.js";
import {instruments,laneInstrument} from "./instruments.js";
import {chaosPercent,heartbeatPercent,maxChaosPercent} from "./tempo-variation.js";
import {defaultSensitivity,normalizeSensitivity} from "./follower.js";
import {PracticeMemory,minNotes,maxPasses} from "./practice-memory.js";
import {engrave} from "./notation.js";
import {icon,logo} from "./icons.js";
import {read,write,saveTake,listTakes,removeTake} from "./storage.js";
import {createDialogs,escapeHtml as esc,taps} from "./dialogs.js";
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const starter=await loadStarterLibrary(factoryScores);
const scores=starter.pieces,builtInIds=new Set(scores.map(s=>s.id));
const hidden=new Set(read("hidden-built-ins",[]).filter(id=>builtInIds.has(id)));
const visible=s=>s&&!hidden.has(s.id);
const byId=new Map(scores.map(s=>[s.id,s])),tracks=new Map(scores.map(s=>[s.id,timeline(s)]));
const saved=new Set(read("saved",[])),recent=read("recent",[]),screenNames={library:"Music library",saved:"Saved scores",recordings:"Recordings",import:"Import score"};
const sound=new Sound();sound.volume=clamp(Number(read("output",.82)),0,1);sound.guide=clamp(Number(read("guide",.76)),0,1);
const practiceMemory=new PracticeMemory();
let algorithm=read("follow-algorithm","classic")==="neural"?"neural":"classic";
let sensitivity=normalizeSensitivity(read("tempo-sensitivity",defaultSensitivity));
const dialogs=createDialogs(sound),player=new Transport(sound,onFrame,finished,onPitch,practiceMemory);
practiceMemory.onChange=id=>{if(id===score?.id)updateMemoryStatus();};
const main=$("#main");
async function makeLibraryZip(){
  const rows=await libraryReviews();
  return encodeLibraryZip(backupData(rows,read("saved",[...saved]),read("hidden-built-ins",[...hidden])));
}
let lastDiskProblem="";
const disk=diskBackup(makeLibraryZip,state=>{
  libraryManager.diskStatus();
  if(state.linked&&state.problem&&state.status!==lastDiskProblem)notify(state.status);
  lastDiskProblem=state.problem?state.status:"";
});
const libraryManager=manageLibrary(dialogs,{
  disk,makeZip:makeLibraryZip,scores:()=>[...scores],hidden:id=>hidden.has(id),
  toggle(id){
    if(!builtInIds.has(id))return false;
    const hide=!hidden.has(id);
    if(hide)hidden.add(id);else hidden.delete(id);
    write("hidden-built-ins",[...hidden]);refreshLibrary();disk.changed();
    return hide;
  },
  async remove(id){
    if(!byId.get(id)?.imported)throw Error("Only a personal import can be deleted here.");
    await deleteImported(id);
    const index=scores.findIndex(s=>s.id===id);if(index>=0)scores.splice(index,1);
    byId.delete(id);tracks.delete(id);saved.delete(id);write("saved",[...saved]);
    const used=recent.indexOf(id);if(used>=0)recent.splice(used,1);write("recent",recent);
    refreshLibrary();disk.changed();
  },
  async restore(data,sync=true){
    const added=await mergeImported(data.scores);
    added.forEach(registerImport);
    for(const id of data.bookmarks)if(byId.has(id))saved.add(id);
    for(const id of data.hidden)if(builtInIds.has(id))hidden.add(id);
    write("saved",[...saved]);write("hidden-built-ins",[...hidden]);
    refreshLibrary();if(sync)disk.changed();
    return {added:added.length,skipped:data.scores.length-added.length};
  },
  async starter(ids){
    const reviews=new Map((await libraryReviews()).map(row=>[row.id,row]));
    return ids.map(id=>{
      const item=reviews.get(id)??starter.custom.get(id);
      if(item)return item;
      if(builtInIds.has(id)&&!starter.custom.has(id))return {builtin:id};
      throw Error("The editable score is no longer available. Reopen Manage library and try again.");
    });
  }
});
function refreshLibrary(){sidebar();if(page==="library"||page==="saved")library();}
let darkTheme=read("color-theme","light")==="dark";
function setTheme(dark){
  darkTheme=dark;
  document.documentElement.dataset.theme=dark?"dark":"light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content",dark?"#161a24":"#f7f8fb");
  $("#theme-toggle").setAttribute("aria-pressed",dark);
}
setTheme(darkTheme);
let page="library",score=null,prefs=null,query="",instrument="",view=read("view","grid")==="list"?"list":"grid";
let width=0,observer,activeBar=-1,activeNote=null,lastTime=-1,matchAt=0,pitchAt=0,busy=false,attempt=0,routeId=0,toastTimer;
let takes=[],urls=[],leaveImport;
const gestures=new GestureObserver(),phoneMic=new PhoneMic();
if(read("phone-input","mac")==="phone")player.inputSource="phone";
let micWasUsable=false;
const motionRehearsal=new MotionRehearsal(gestures,()=>phone.phase==="streaming"&&
  (player.inputSource==="mac"||phoneMic.ready(performance.now()))&&
  !!(phone.samples.sensors.gyro.latest||phone.samples.sensors.accel.latest));
const phone=new PhoneMotion({bluetooth:navigator.bluetooth,secure:window.isSecureContext,
  onSample:s=>motionRehearsal.sample(s),onAudio:receivePhoneAudio,
  onReset:()=>{motionRehearsal.resetMotion();phoneMic.reset();ensureMic();},onState:()=>refreshPhone()});
const refreshPhone=mountPhonePanel(phone,gestures,()=>score,{
  mic:phoneMic,source:()=>player.inputSource,canSwitch:()=>!busy&&!sound.recorder&&!player.armed,
  select:selectMic
});
player.motionWitness=motionRehearsal;
player.observeMac=(p,on)=>{if(phoneMic.lastSignal!==null)phoneMic.mac(p,on,performance.now());};
function receivePhoneAudio(p,arrival,clock){
  const e=phoneMic.receive(p,arrival,clock);
  if(e&&player.inputSource==="phone"&&sound.ctx){
    const t=sound.ctx.currentTime;
    if(e.onset){
      // Project the capture into AudioContext time, not Bluetooth receipt time.
      const age=Math.max(0,performance.now()-arrival+e.age);
      e.reading.onsetTime=t-age/1000;
      e.reading.onsetPerf=arrival-e.age;
      e.reading.onsetUncertainty=e.uncertainty;
    }
    player.hearSource("phone",e.reading,e.onset,t);
  }
  ensureMic();
}
async function selectMic(source){
  if(busy||sound.recorder||player.armed)return;
  try{await player.useInput(source);write("phone-input",source);}catch(e){notify(e.message);}
  micWasUsable=source==="phone"&&phoneMic.ready(performance.now());
  refreshPhone();
}
function ensureMic(){
  const ready=player.inputSource==="phone"&&phoneMic.ready(performance.now());
  if(micWasUsable&&!ready&&player.inputSource==="phone"&&player.running){
    notify(phoneMic.state(performance.now())==="timing"?
      "Phone mic is sharing, but note timing is unreliable. The piano is keeping tempo.":
      "No phone mic data arriving. The piano is keeping tempo.");
  }
  micWasUsable=ready;
}
setInterval(ensureMic,500);
function supplyCover(s,track){
  if(s.cover)return;
  const first=track.bars.findIndex(b=>b.notes.some(n=>n.pitch!=null));
  const excerpt={...s,bars:s.bars.slice(Math.max(0,first),Math.max(0,first)+2)};
  const svg=engrave(excerpt,timeline(excerpt),0,430).match(/<svg[\s\S]*?<\/svg>/)?.[0];
  if(svg)s.cover="data:image/svg+xml,"+encodeURIComponent(svg.replace("<svg ",'<svg xmlns="http://www.w3.org/2000/svg" style="color:#302d38;--paper:#f4f3ee" ').replaceAll('class="measure-shade"','fill="transparent"').replaceAll('class="bar-number"','fill="#706b78" font-size="9"'));
}
function registerImport(s){
  const idx=scores.findIndex(old=>old.id===s.id);
  if(idx<0)scores.unshift(s);else scores[idx]=s;
  const track=timeline(s);supplyCover(s,track);
  byId.set(s.id,s);tracks.set(s.id,track);
}
function coverFor(s){return s?.cover||"./assets/"+(s?.id||"swan")+".webp";}
const link=id=>"#score/"+id, labelInstrument=s=>esc(s.instrument)+" &amp; piano";
function notify(text){const el=$("#notice");clearTimeout(toastTimer);el.textContent=text;el.classList.add("show");toastTimer=setTimeout(()=>el.classList.remove("show"),4000);}
function setDrawer(open){document.body.classList.toggle("drawer-open",open);$(".mobile-menu").setAttribute("aria-expanded",open);$("#sidebar").inert=!open&&matchMedia("(max-width:820px)").matches;}
function sidebar(){
  const nav=(key,name,sym)=>{const active=key===page||((page==="score"||page==="import")&&key==="library");return `<a class="nav-link ${active?"active":""}" href="#${key}" ${active?'aria-current="page"':""}>${icon(sym)}<span>${name}</span>${key==="saved"&&saved.size?`<small>${saved.size}</small>`:""}</a>`;};
  const rec=recent.filter(id=>visible(byId.get(id))).slice(0,3);
  $("#sidebar").innerHTML=`<a href="#library" class="brand" aria-label="Cadenza music library">${logo}<span>Cadenza</span></a><div class="side-scroll"><nav class="nav-group" aria-label="Workspace"><div class="nav-label">Workspace</div>${nav("library","Music library","library")}${nav("saved","Saved scores","bookmark")}${nav("recordings","Recordings","recordings")}</nav><nav class="nav-group" aria-label="Practice tools"><div class="nav-label">Practice tools</div><button class="nav-link" data-act="tuner">${icon("tuner")} Tuner</button><button class="nav-link" data-act="metronome">${icon("metronome")} Metronome</button></nav>${rec.length?`<nav class="nav-group" aria-label="Recently opened"><div class="nav-label">Recently opened</div>${rec.map(id=>`<a class="nav-link recent-link" href="${link(id)}">${icon("book",15)} ${esc(byId.get(id).title)}</a>`).join("")}</nav>`:""}</div><div class="profile"><span class="avatar">PG</span><div><strong>Philip Gerrish</strong><small>Personal studio</small></div></div>`;
}
function preferences(s){
  const p=read("score-"+s.id,{})||{},n=s.bars.length,from=clamp(Number(p.from)||1,1,n);
  return {algorithm,sensitivity,tempo:clamp(Math.round(Number(p.tempo)||s.bpm),25,240),transpose:clamp(Math.round(Number(p.transpose)||0),-12,12),scoreView:p.scoreView==="full"?"full":"solo",mode:p.mode==="follow"?"follow":"listen",click:!!p.click,mutePiano:p.mutePiano===true,waitForNote:p.waitForNote===true,loop:!!p.loop,
    soloInstrument:laneInstrument(p,"guide"),accompanimentInstrument:laneInstrument(p,"piano"),
    tempoVariationMode:p.tempoVariationMode==="heartbeat"?"heartbeat":"chaos",tempoChaos:chaosPercent(p.tempoChaos),
    from,to:clamp(Number(p.to)||Math.min(4,n),from,n),position:restorePlaybackPosition(tracks.get(s.id),p.position,p.playbackOrderVersion),annotations:p.annotations&&typeof p.annotations==="object"?p.annotations:{}};
}
function persist(){if(score&&prefs){prefs.position=player.position||0;prefs.playbackOrderVersion=1;write("score-"+score.id,prefs);}}
function stop(){attempt++;busy=false;player.stop();persist();if(page==="score")controls();}
function releaseURLs(){urls.forEach(u=>URL.revokeObjectURL(u));urls=[];}
function route(){
  leaveImport?.();leaveImport=null;stop();dialogs.close();observer?.disconnect();releaseURLs();routeId++;query="";instrument="";
  restoreFocusControls();document.body.classList.remove("focus-mode");setDrawer(false);
  const [first,id]=location.hash.slice(1).split("/");score=first==="score"?byId.get(id)||null:null;page=score?"score":(Object.hasOwn(screenNames,first)?first:"library");
  motionRehearsal.selectScore(score?.id||null);
  if(score){
    const idx=recent.indexOf(score.id);if(idx>=0)recent.splice(idx,1);recent.unshift(score.id);recent.splice(5);write("recent",recent);
    prefs=preferences(score);player.load(tracks.get(score.id),prefs,score.id);const [lo,hi]=player.bounds();
    player.position=prefs.position>=hi-.001?lo:clamp(prefs.position,lo,hi-.0001);
  }else prefs=null;
  sidebar();const title=score?.title||screenNames[page];document.title=title+" · Cadenza";
  $("#crumbs").innerHTML=`<a href="#library">Studio</a><i>/</i>${score?'<a href="#library">Music library</a><i>/</i>':""}<strong>${esc(title)}</strong>`;
  if(page==="import")leaveImport=mountImport(main,{id:byId.get(id)?.imported?id:null,notify,sound,onSave:(item,durable)=>{
    registerImport(item);disk.changed();go(link(item.id));notify(durable?"Score saved to your music library.":"Score available in this tab. Browser storage is unavailable.");
  }});else if(page==="score")reader();else if(page==="recordings")recordings();else library();window.scrollTo(0,0);
}
function go(hash){if(location.hash!==hash)history.pushState(null,"",hash);route();}
function empty(sym,title,body,action){return `<div class="empty">${icon(sym,28)}<h3>${title}</h3><p>${body}</p>${action||""}</div>`;}
function featured(){
  const first=scores.find(s=>builtInIds.has(s.id)&&visible(s));
  return !starter.custom.size&&builtInIds.has("swan")&&visible(byId.get("swan"))?byId.get("swan"):first;
}
function feature(){
  const s=featured();if(!s)return "";
  const cover=s.id==="swan"?"./assets/hero-swan.webp":coverFor(s);
  return `<section id="feature" class="hero" aria-label="Featured score"><img src="${esc(cover)}" alt="" fetchpriority="high" width="1812" height="604"><div class="hero-content"><span class="eyebrow">${icon("star",15)} Featured score</span><h2>${esc(s.title)}</h2><p class="hero-composer">${esc(s.composer)}</p><div class="hero-meta">${icon("note",14)} ${labelInstrument(s)} <span class="dot">·</span> ${esc(s.period)}</div><div class="hero-actions"><a class="btn" href="${link(s.id)}">${icon("book",16)} Open score</a><button class="btn preview" data-act="preview" data-id="${s.id}">${icon("play",14)} Preview</button></div></div></section>`;
}
function library(){
  const all=page==="library";
  main.innerHTML=`<div class="page-head"><div><h1>${screenNames[page]}</h1><p>${all?"Choose a score and rehearse with your piano accompanist.":"The scores you’ve bookmarked for practice."}</p></div><div class="library-actions">${all?'<a class="btn import-link" href="#import">Import score</a><button type="button" class="btn" data-act="manage-library">Manage library</button>':""}<label class="search-box">${icon("search",16)}<input id="search" type="search" placeholder="Search scores..." aria-label="Search scores by title or composer" autocomplete="off"><kbd>/</kbd></label></div></div>${all?feature():""}
  <section class="browse" aria-labelledby="browse-title"><div class="section-head"><div class="section-title"><h2 id="browse-title">${all?"Browse repertoire":"Your scores"}</h2><span class="count" id="score-count"></span></div><div class="browse-tools"><label class="select-wrap">${icon("sliders",15)}<select id="instrument" aria-label="Filter by instrument"><option value="">All instruments</option>${[...new Set(scores.filter(visible).map(s=>s.instrument))].sort().map(x=>`<option>${esc(x)}</option>`).join("")}</select>${icon("chevron",13)}</label><div class="segment" aria-label="Score layout"><button data-act="grid" aria-label="Grid view" title="Grid view">${icon("grid",15)}</button><button data-act="list" aria-label="List view" title="List view">${icon("list",15)}</button></div></div></div><div class="cards" id="cards"></div></section>`;
  $("#search").oninput=e=>{query=e.target.value;cards();};$("#instrument").onchange=e=>{instrument=e.target.value;cards();};cards();
}
const norm=s=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
function cards(){
  if(!$("#cards"))return;const q=norm(query.trim());
  const available=scores.filter(s=>visible(s)&&(page!=="saved"||saved.has(s.id))&&(!instrument||s.instrument===instrument)&&norm([s.title,s.composer,s.instrument,s.period,s.edition,s.key].join(" ")).includes(q));
  if($("#feature"))$("#feature").hidden=!!(q||instrument);
  $("#score-count").textContent=available.length;for(const v of ["grid","list"]){const b=$(`[data-act="${v}"]`);b.classList.toggle("selected",v===view);b.setAttribute("aria-pressed",v===view);}
  $("#cards").classList.toggle("as-list",view==="list"&&available.length>0);
  $("#cards").innerHTML=available.map(s=>{const on=saved.has(s.id);return `<article class="score-card"><div class="cover ${s.imported?"imported-cover":""}"><img src="${esc(coverFor(s))}" alt="" width="764" height="337"><span class="period">${esc(s.period)}</span></div><button class="card-save ${on?"saved":""}" data-act="save" data-id="${s.id}" aria-label="${on?"Unsave":"Save"} ${esc(s.title)}" aria-pressed="${on}" title="${on?"Remove from saved scores":"Save score"}">${icon("bookmark",15)}</button><div class="card-info"><div><h3><a class="card-open" href="${link(s.id)}">${esc(s.title)}</a></h3><p>${esc(s.composer)}</p></div><div class="card-meta">${icon("note",14)} ${labelInstrument(s)} <span class="card-time" aria-label="Playback duration">${icon("clock",13)} ${durationText(tracks.get(s.id).total*60/s.bpm)}</span></div></div></article>`;}).join("")||
    (!saved.size&&page==="saved"?empty("bookmark","Keep a score close","Use the bookmark on any score to save it here.",'<a class="btn" href="#library">Browse music library</a>'):empty("search","No matching scores","Try another title, composer, or instrument.",'<button class="btn" data-act="clear">Clear filters</button>'));
}
function mark(id){
  if(!byId.has(id))return;if(saved.has(id))saved.delete(id);else saved.add(id);const durable=write("saved",[...saved]);sidebar();
  disk.changed();if(score)controls();else{cards();$(`.card-save[data-id="${id}"]`)?.focus({preventScroll:true});}if(!durable)notify("Saved scores are available for this session only.");
}
function reader(){
  const s=score,warning=tracks.get(s.id).repeatWarning;
  main.innerHTML=`<div class="reader"><div class="page-head"><div><h1>${esc(s.title)}</h1><p>${s.composer?esc(s.composer)+' <span class="dot">·</span> ':""}${labelInstrument(s)}</p></div><div class="reader-actions"><button class="btn" id="save-reader" data-act="save" data-id="${s.id}"></button><button class="icon-btn" data-act="focus" aria-label="Toggle page-by-page Focus mode" title="Focus mode" aria-pressed="false">${icon("expand",17)}<span class="focus-label">Focus</span></button></div></div>
    <nav id="focus-toolbar" aria-label="Focus controls" hidden>
      <div class="focus-main-tools">
        <div id="focus-mode-tools" class="focus-group"></div><div id="focus-score-tools" class="focus-group"></div>
        <div id="focus-input-tools" class="focus-group"></div><div id="focus-playback-tools" class="focus-group"></div>
        <div class="focus-follow-tools"><button type="button" id="focus-follow-button" class="btn" popovertarget="focus-follow-panel" hidden>Follow settings</button></div>
      </div><div class="focus-group focus-layout-tools">
        <label class="focus-placement"><span class="sr-only">Toolbar position</span><select id="focus-placement" title="Toolbar position"><option value="top">Top bar</option><option value="left">Left bar</option></select></label>
        <button id="focus-exit" type="button" data-act="exit-focus" title="Exit focus mode (Esc)" aria-label="Exit focus mode">Exit Focus</button>
      </div>
    </nav><div id="focus-follow-panel" popover aria-label="Follow settings"></div>
    <div class="mode-tools"><div class="segment modes" aria-label="Accompaniment mode"><button data-act="listen">${icon("headphones",15)} Listen</button><button data-act="follow">${icon("mic",15)} Follow me</button></div>
    <div class="tool-end"><button class="btn" data-act="instruments" id="instruments-open" aria-haspopup="dialog">Instruments</button><button class="btn" data-act="transpose" id="transpose-btn" aria-label="Transpose score and audio"></button><button class="icon-btn" data-act="annotate" aria-label="Annotate selected measure" title="Annotate measure">${icon("pencil",15)}</button></div></div>
    <div class="follower-options" id="follower-options" hidden>
      <label for="follow-algorithm">Following algorithm</label>
      <span class="select-wrap"><select id="follow-algorithm"><option value="classic">Exponential smoothing (EWMA)</option><option value="neural">Neural Kalman</option></select>${icon("chevron",13)}</span>
      <label class="piano-mute"><input type="checkbox" id="mute-piano"> Mute piano</label>
      <label><input type="checkbox" id="wait-first-note"> Wait for first note</label>
      <span id="memory-status" role="status" hidden></span><button class="text-btn" data-act="practice-memory" hidden>${icon("info",14)} Practice memory</button>
    </div>
    ${warning?`<p class="repeat-warning" role="status">${esc(warning)}</p>`:""}
    <section class="sheet" aria-label="Interactive score"><div class="sheet-head"><h2>${esc(s.title)}</h2><p>${esc(s.composer)}</p></div><div class="sheet-labels"><div class="segment score-views" role="group" aria-label="Score display"><button type="button" data-act="solo-score">Solo part</button><button type="button" data-act="full-score">Solo + piano</button></div><span id="sheet-tempo"></span></div><div id="staves" tabindex="-1"></div><span id="focus-page-count" class="sr-only" aria-live="polite" hidden></span><footer class="sheet-footer"><span>${esc(s.edition)}</span>${s.imported?`<a class="text-btn" href="#import/${s.id}">${icon("pencil",14)} Review ${s.sourceFormat==="musicxml"?"MusicXML":"PDF"} import</a>`:""}<button class="text-btn" data-act="edition">${icon("info",14)} Edition</button></footer></section>
    <div class="transport" role="region" aria-label="Playback controls"><div class="transport-row"><div class="transport-main"><button class="icon-btn" data-act="restart" aria-label="Return to start" title="Return to start">${icon("start",16)}</button><button class="btn primary play-btn" data-act="play" id="play"></button><button class="btn record" data-act="record" id="record"></button><div class="readout"><strong id="bar"></strong><small id="time"></small></div></div><div class="transport-more"><div class="tempo-box"><button data-act="slower" aria-label="Decrease tempo">${icon("minus",13)}</button><button data-act="tempo" id="tempo-btn" title="Set tempo"></button><button data-act="faster" aria-label="Increase tempo">${icon("plus",13)}</button></div><button class="btn" data-act="loop" id="loop-btn">${icon("loop",15)} Loop</button><button class="icon-btn" data-act="click" id="click-btn" aria-label="Metronome click" title="Metronome click">${icon("metronome",16)}</button></div></div>
    <div class="feedback" id="feedback" hidden>
      <div class="sensitivity-control"><div class="sensitivity-label"><label for="tempo-sensitivity">Tempo sensitivity</label><output id="sensitivity-value" for="tempo-sensitivity"></output></div>
        <div class="sensitivity-range"><span>Hold tempo</span><input id="tempo-sensitivity" type="range" min="0" max="100" step="1" title="50% gives the original response"><span>Follow closely</span></div>
      </div><div class="follow-readings"><span id="follow-status"></span><strong id="pitch-report"></strong></div>
    </div></div></div>`;
  $("#focus-placement").value=focusPlacement;
  $("#focus-placement").onchange=e=>{
    focusPlacement=e.currentTarget.value==="left"?"left":"top";
    applyFocusPlacement();write("focus-toolbar-placement",focusPlacement);
  };
  $("#follow-algorithm").onchange=e=>{
    algorithm=e.target.value==="neural"?"neural":"classic";
    player.setAlgorithm(algorithm);write("follow-algorithm",algorithm);persist();controls();
  };
  $("#mute-piano").onchange=e=>{
    if(busy||player.running||player.armed){controls();return;}
    prefs.mutePiano=e.currentTarget.checked;persist();controls();
  };
  $("#wait-first-note").onchange=e=>{
    if(busy||player.running||player.armed){controls();return;}
    prefs.waitForNote=e.currentTarget.checked;persist();controls();
  };
  $("#tempo-sensitivity").oninput=e=>{
    const wasHeld=sensitivity===0;
    player.setSensitivity(e.currentTarget.valueAsNumber);
    sensitivity=prefs.sensitivity;write("tempo-sensitivity",sensitivity);
    if(wasHeld!==(sensitivity===0)){matchAt=0;controls();}else updateSensitivity();
  };
  width=0;observer=new ResizeObserver(()=>draw());observer.observe($("#staves"));observer.observe($(".transport"));draw(true);controls();
}
let focusPages=[],shownPage=-1,focusHeight=0;
let focusPlacement=read("focus-toolbar-placement","top")==="left"?"left":"top";
const focusHomes=[];
function moveFocusControl(selector,container){
  const control=$(selector),home=document.createComment("Focus control home");
  control.before(home);$(container).append(control);focusHomes.push([home,control]);
}
function restoreFocusControls(){
  const panel=$("#focus-follow-panel");
  if(typeof panel?.hidePopover==="function"&&panel.matches(":popover-open"))panel.hidePopover();
  for(const [home,control] of focusHomes.splice(0).reverse())home.replaceWith(control);
}
function applyFocusPlacement(){
  document.body.dataset.focusPlacement=focusPlacement;
  if(inFocus())draw(true);
}
const inFocus=()=>document.body.classList.contains("focus-mode");
function paginate(el,height){
  let used=0,page=null;
  for(const svg of [...el.children]){
    const svgHeight=svg.viewBox.baseVal.height,svgWidth=svg.viewBox.baseVal.width;
    const rendered=Math.min(height,Math.ceil(svgHeight*el.clientWidth/svgWidth));
    if(!page||svg.dataset.pageBreak||(used&&used+rendered>height)){
      const element=document.createElement("div"),start=Number(svg.dataset.systemStart);
      element.className="score-page";element.hidden=true;
      page={element,start};focusPages.push(page);el.append(element);used=0;
    }
    svg.style.maxHeight=height+"px";
    page.element.append(svg);used+=rendered;
  }
}
function showFocusPage(writtenIndex){
  if(!inFocus()||!focusPages.length)return;
  let next=0;
  for(let i=1;i<focusPages.length&&focusPages[i].start<=writtenIndex;i++)next=i;
  if(next===shownPage)return;
  if(shownPage>=0)focusPages[shownPage].element.hidden=true;
  shownPage=next;focusPages[next].element.hidden=false;
  $("#focus-page-count").textContent="Page "+(next+1)+" of "+focusPages.length;
}
function turnPage(offset){
  if(!inFocus()||busy||player.running||player.armed)return;
  const i=shownPage+offset,next=focusPages[i];
  if(!next)return;
  const track=tracks.get(score.id),end=focusPages[i+1]?.start??track.bars.length;
  for(let written=next.start;written<end;written++){
    if(playbackBar(track,written,0)){seek(written,0);return;}
  }
  // An ending explicitly skipped on every pass can still be read by hand.
  showFocusPage(next.start);
}
function setFocus(on){
  const toggle=$('[data-act="focus"]'),toolbar=$("#focus-toolbar");
  if(on===inFocus())return;
  if(on){
    for(const [selector,parent] of [
      [".modes","#focus-mode-tools"],[".score-views","#focus-score-tools"],
      ["#phone-open","#focus-input-tools"],[".audio-setup","#focus-input-tools"],["#instruments-open","#focus-input-tools"],
      ["#follower-options","#focus-follow-panel"],["#feedback","#focus-follow-panel"],
      [".transport","#focus-playback-tools"],["#theme-toggle",".focus-layout-tools"]
    ])moveFocusControl(selector,parent);
    toolbar.hidden=false;
    document.body.classList.add("focus-mode");
    $("#focus-follow-button").hidden=prefs.mode!=="follow";
    applyFocusPlacement();window.scrollTo(0,0);
    $("#staves").focus({preventScroll:true});
  }else{
    restoreFocusControls();toolbar.hidden=true;
    document.body.classList.remove("focus-mode");draw(true);
    $(".measure.current")?.scrollIntoView({block:"nearest",behavior:"instant"});
    toggle.focus({preventScroll:true});
  }
  toggle.setAttribute("aria-pressed",on);
  $("#focus-page-count").hidden=!on;
}
function draw(force=false){
  const el=$("#staves");if(!el||!score)return;
  const w=Math.floor(el.clientWidth),focus=inFocus(),height=focus?Math.floor(el.clientHeight):0;
  if(w<15||focus&&height<15||(!force&&Math.abs(w-width)<3&&Math.abs(focusHeight-height)<3))return;
  width=w;focusHeight=height;shownPage=-1;focusPages=[];
  el.innerHTML=engrave(score,tracks.get(score.id),prefs.transpose,w,prefs.annotations,prefs.scoreView,{usePrintBreaks:focus});
  if(focus)paginate(el,height);
  activeBar=-1;activeNote=null;lastTime=-1;onFrame(player.position||0);
}
function scoreViewControls(){
  for(const mode of ["solo","full"]){
    const button=$(`[data-act="${mode}-score"]`),selected=prefs.scoreView===mode;
    button.classList.toggle("selected",selected);button.setAttribute("aria-pressed",selected);
  }
}
function setScoreView(mode){
  if(mode===prefs.scoreView)return;
  const current=$(".measure.current"),before=current?.getBoundingClientRect().top;
  prefs.scoreView=mode;persist();scoreViewControls();draw(true);
  const after=$(".measure.current")?.getBoundingClientRect().top;
  // Keep the current measure near the same place when the extra staves reflow.
  if(!inFocus()&&Number.isFinite(before)&&Number.isFinite(after)&&before>=0&&before<innerHeight)
    window.scrollBy({top:after-before,behavior:"instant"});
}
function controls(){
  if(!score||!$("#play"))return;const on=saved.has(score.id),rec=!!sound.recorder;
  scoreViewControls();const b=$("#save-reader");b.innerHTML=icon("bookmark",16)+`<span class="long">${on?"Saved":"Save score"}</span>`;b.classList.toggle("saved",on);b.setAttribute("aria-label",on?"Remove from saved scores":"Save score");b.setAttribute("aria-pressed",on);
  $("#play").innerHTML=icon(busy||player.armed?"close":player.running?"pause":"play",15)+(busy||player.armed?"Cancel":player.running?"Pause":"Play");
  $("#record").innerHTML=icon(rec?"stop":"record",14)+(rec?"Stop take":"Record");$("#record").classList.toggle("recording",rec);$("#record").disabled=busy||!!player.armed;
  $("#sheet-tempo").textContent=safeTempoWord()+"  ♩ = "+prefs.tempo;$("#tempo-btn").textContent=prefs.tempo+" ♩";
  $("#transpose-btn").innerHTML=`<span aria-hidden="true">♯♭</span><span class="long">Transpose</span>${prefs.transpose?(prefs.transpose>0?"+":"")+prefs.transpose:""}`;
  for(const v of ["listen","follow"]){const m=$(`[data-act="${v}"]`);m.classList.toggle("selected",prefs.mode===v);m.setAttribute("aria-pressed",prefs.mode===v);}
  $("#follower-options").hidden=prefs.mode!=="follow";
  $("#focus-follow-button").hidden=prefs.mode!=="follow";
  $("#follow-algorithm").value=prefs.algorithm;$("#follow-algorithm").disabled=busy;
  const mute=$("#mute-piano");mute.checked=prefs.mutePiano;mute.disabled=busy||player.running||!!player.armed;
  const wait=$("#wait-first-note");wait.checked=prefs.waitForNote;wait.disabled=mute.disabled;
  wait.title="Wait at the next written solo note; skips any preceding piano introduction";
  mute.title=mute.disabled?"Pause to change the piano mute setting":"Silence the piano while following and learning from the solo";
  updateSensitivity();
  updateMemoryStatus();
  for(const [b,v] of [[$("#loop-btn"),prefs.loop],[$("#click-btn"),prefs.click]]){b.classList.toggle("on",v);b.setAttribute("aria-pressed",v);}
  $("#loop-btn").title=prefs.loop?"Loop measures "+prefs.from+"–"+prefs.to:"Set a measure loop";
  $("#feedback").hidden=prefs.mode!=="follow";if(!player.running&&!player.armed){$("#pitch-report").textContent="";$("#follow-status").textContent=prefs.mutePiano?
      "Piano muted. Cadenza still follows the solo and observes entrances.":
      "Play the solo line. The piano follows your tempo and keeps time if the microphone misses a note.";}
  onFrame(player.position||0,true);
}
function updateSensitivity(){
  const value=prefs.sensitivity, slider=$("#tempo-sensitivity");
  slider.value=value;
  $("#sensitivity-value").textContent=value+"%";
  const meaning=value===0?" · Hold tempo":value===defaultSensitivity?" · Original response":value===100?" · Follow closely":"";
  slider.setAttribute("aria-valuetext",value+"%"+meaning);
}
function updateMemoryStatus(){
  const status=$("#memory-status");
  if(!status || !score || !prefs)return;
  const neural=prefs.mode==="follow" && prefs.algorithm==="neural";
  status.hidden=!neural;$('[data-act="practice-memory"]').hidden=!neural;
  if(!neural)return;
  const count=practiceMemory.records(player.practiceScoreId).length;
  status.textContent=count
    ? count+" saved "+(count===1?"pass":"passes")+" for this score"
    : "Play "+minNotes+" consecutive matched notes to save your first pass.";
  if(practiceMemory.sessionOnly)status.textContent+=" · This tab only";
}
function memoryDialog(){
  const count=practiceMemory.records(player.practiceScoreId).length;
  dialogs.show("Practice memory",`<h3>${esc(score.title)}</h3><p>${count?count+" saved practice "+(count===1?"pass":"passes")+".":"Your first pass starts the timing profile."} The neural follower learns from up to ${maxPasses} recent passes on this score. A pass needs ${minNotes} consecutive, clearly matched notes.</p><p>Repeat a phrase to teach the piano where you linger or move ahead. Later passes use those timings and adjust to what you play today.</p><p>${practiceMemory.sessionOnly?"Practice memory is available for this tab only.":"Matched score positions and timing are saved in this browser."} Audio recording is a separate control.</p>${count?'<div class="modal-actions left"><button class="btn" id="forget-timing">Forget learned timing…</button></div>':""}`);
  const forget=$("#forget-timing");
  if(forget)forget.onclick=()=>{
    dialogs.show("Forget this score’s timing?",`<p>Remove the learned timing for ${esc(score.title)} from this browser? The next neural rehearsal will start fresh.</p><div class="modal-actions"><button class="btn" data-close>Keep timing</button><button class="btn primary" id="confirm-forget">Forget timing</button></div>`);
    $("#confirm-forget").onclick=()=>{stop();const cleared=practiceMemory.clear(player.practiceScoreId);dialogs.close();controls();notify(cleared?"Learned timing cleared for this score.":"The browser could not clear all saved timing.");};
  };
}
function safeTempoWord(){return score.tempoWord||"Moderato";}
function onFrame(at,force=false){
  if(!score||!$("#bar"))return;const track=tracks.get(score.id),playBars=track.playBars??track.bars,bar=playBars[barAt(playBars,at)],i=bar.scoreIndex??bar.index;
  showFocusPage(i);
  if(i!==activeBar||force){$(".measure.current")?.classList.remove("current");const el=$(`[data-measure="${i}"]`);el?.classList.add("current");
    if(!inFocus()&&el&&player.running&&activeBar>=0&&i!==activeBar){const r=el.getBoundingClientRect(),lim=$(".transport").getBoundingClientRect().top;if(r.bottom>lim||r.top<6)el.scrollIntoView({block:"center",behavior:"instant"});}
    activeBar=i;$("#bar").textContent="Measure "+(i+1)+" / "+track.bars.length;}
  const n=player.running?bar.notes.find(n=>n.beat<=at+.009&&n.beat+n.duration>at+.009&&n.pitch!=null):null,k=n?i+"-"+n.index:null;
  if(k!==activeNote||force){$(".written-note.sounding")?.classList.remove("sounding");if(k)$(`[data-note="${k}"]`)?.classList.add("sounding");activeNote=k;}
  const sec=Math.floor(at*60/prefs.tempo);if(sec!==lastTime||force){lastTime=sec;$("#time").textContent=durationText(sec)+" / "+durationText(60*track.total/prefs.tempo);}
  if(player.armed){
    const n=player.armed.entrance,expected=pitchName(n.pitch+prefs.transpose);
    const text=player.inputSource==="phone"&&!phoneMic.ready(performance.now())?
      "Armed · waiting for usable phone mic data":
      (motionRehearsal.downbeatHint()?"Familiar gesture detected · play ":"Ready · play ")+expected+
      " in measure "+(n.bar+1)+" to start";
    if($("#follow-status").textContent!==text)$("#follow-status").textContent=text;
  }else if(player.running&&prefs.mode==="follow"&&player.inputSource==="phone"&&!phoneMic.ready(performance.now())){
    const state=phoneMic.state(performance.now());
    const problem=state==="timing"?"Phone mic sharing, timing unreliable":
      state==="no-signal"?"Phone mic signal stalled":"Waiting for phone mic data";
    const message=problem+" · keeping tempo at "+Math.round(player.liveTempo)+" BPM";
    if($("#follow-status").textContent!==message)$("#follow-status").textContent=message;
  }else if(prefs.mode==="follow"&&prefs.sensitivity===0){
    const held=(player.running&&player.warp.amount?"Base tempo ":"Holding tempo at ")+Math.round(player.running?player.liveTempo:prefs.tempo)+" BPM";
    if($("#follow-status").textContent!==held)$("#follow-status").textContent=held;
  }else if(player.running&&prefs.mode==="follow"&&(!player.follower.last||performance.now()-matchAt>1400)){
    const {entrance,last}=player.follower, tempo=Math.round(player.liveTempo)+" BPM";
    let status="Keeping time at "+tempo+" · listening for your solo";
    if(!last&&entrance&&at<entrance.beat-.15)status="Piano introduction · solo enters in measure "+(entrance.bar+1);
    else if(last&&at<last.beat+last.duration+.75)status="Following your tempo · "+tempo;
    if($("#follow-status").textContent!==status)$("#follow-status").textContent=status;
  }
}
function onPitch(p,match){
  if(!score||prefs.mode!=="follow"||!$("#feedback"))return;
  if(match)motionRehearsal.confirmed(player,p,match);
  if(match?.armedStart)controls();
  if(match&&prefs.sensitivity>0){matchAt=performance.now();$("#follow-status").textContent=match.first?"Entrance matched":(Math.abs(match.error)<.18?"On the beat":match.error>0?"Ahead of the beat":"Behind the beat")+" · "+Math.round(match.tempo)+" BPM";}
  if(performance.now()-pitchAt<120)return;pitchAt=performance.now();
  $("#pitch-report").textContent=p.midi==null?(p.rms<.00075?"Mic quiet":"Mic active"):pitchName(p.midi)+" · "+(Math.abs(p.cents)<=5?"in tune":(p.cents>0?"+":"")+p.cents+" cents");
}
async function play(record=false){
  if(!score)return;if(busy||player.armed||(player.running&&(!record||sound.recorder))){stop();return;}if(player.running)stop();
  const tag=++attempt;busy=true;controls();
  try{await player.start({record,meta:{scoreId:score.id,title:score.title,mode:prefs.mode,tempo:prefs.tempo,transpose:prefs.transpose},save:async t=>{const ok=await saveTake(t);notify(ok?"Take saved to Recordings.":"This take is available for this session. Download it from Recordings to keep it.");if(page==="recordings")recordings();}});matchAt=0;}
  catch(e){if(tag===attempt){player.stop();dialogs.error(e.message);}}
  finally{if(tag===attempt){busy=false;controls();}}
}
function finished(){persist();controls();notify("Reached the end of the score.");}
function setTempo(n){if(!score||!Number.isFinite(n))return;player.retime(clamp(Math.round(n),25,240));persist();controls();}
function seek(i,at=player.position||0){const b=playbackBar(tracks.get(score.id),i,at);if(!b)return;if(prefs.loop&&(i+1<prefs.from||i+1>prefs.to)){prefs.loop=false;controls();}player.seek(b.start);persist();controls();}
async function recordings(){
  const v=routeId;const list=await listTakes();if(v!==routeId||page!=="recordings")return;takes=list;releaseURLs();
  main.innerHTML=`<div class="page-head"><div><h1>Recordings</h1><p>Listen back to practice takes saved in this browser.</p></div></div><div class="take-list">${list.length?list.map(t=>{
    const url=URL.createObjectURL(t.blob);urls.push(url);const date=new Date(t.created).toLocaleString([],{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
    return `<article class="take"><img src="${esc(coverFor(byId.get(t.scoreId)))}" alt=""><div class="take-info"><h3>${esc(t.title)}</h3><p>${esc(date)} · ${durationText(t.seconds)} · ${t.tempo} BPM</p></div><audio controls preload="metadata" src="${url}" aria-label="Play recording of ${esc(t.title)}"></audio><a class="icon-btn" href="${url}" download="${esc(t.title)}-${t.created}.${t.blob.type.includes("mp4")?"m4a":t.blob.type.includes("ogg")?"ogg":"webm"}" aria-label="Download recording" title="Download recording">${icon("down",16)}</a><button class="icon-btn" data-act="delete" data-id="${esc(t.id)}" aria-label="Delete recording" title="Delete recording">${icon("trash",16)}</button></article>`;}).join(""):empty("recordings","Your first take starts at the score","Open a score and press Record to capture your solo and the piano together.",'<a class="btn" href="#library">Open music library</a>')}</div>`;
}

function instrumentsModal(){
  const canPreview=!player.running&&!player.armed&&!busy;
  const select=(label,id,value)=>`<label class="field spaced" for="${id}">${label}<select id="${id}">${Object.values(instruments).map(i=>
    `<option value="${i.id}" ${i.id===value?"selected":""}>${i.name}</option>`).join("")}</select></label>`;
  let test=0,previewing=false;
  dialogs.show("Instruments",`<p>Listen plays both parts. In Follow me, you play the solo and Cadenza plays the accompaniment.</p>
    ${select("Solo / top line","solo-instrument",prefs.soloInstrument)}
    ${select("Accompaniment / lower staves","accompaniment-instrument",prefs.accompanimentInstrument)}
    ${canPreview?`<div class="modal-actions left"><button type="button" class="btn" id="test-solo">Preview solo sound</button>
    <button type="button" class="btn" id="test-accompaniment">Preview accompaniment</button></div>`:
    '<p>Sound changes take effect the next time you press Play.</p>'}
    <p id="instrument-status" role="status"></p><details class="credits"><summary>Sample credits</summary>
    <p>Samples are bundled and work without a third-party connection. <a href="./assets/licenses/audio.txt" target="_blank" rel="noopener">Audio credits and licenses</a></p></details>`,()=>{
      test++;if(previewing)sound.hush();
    });
  for(const [id,setting] of [["solo","soloInstrument"],["accompaniment","accompanimentInstrument"]]){
    const select=$(`#${id}-instrument`),button=$(`#test-${id}`);
    select.onchange=()=>{prefs[setting]=select.value;persist();};
    if(!button)continue;
    button.onclick=async()=>{
      const ticket=++test,status=$("#instrument-status"),choice=select.value,both=id==="accompaniment";
      const notes=both?[48,60,64,67]:[67,69,72];
      status.textContent="Loading sound…";
      try{await sound.ready();if(ticket!==test)return;const samples=await sound.warm(notes,choice);if(ticket!==test)return;
        previewing=true;sound.hush();const t=sound.ctx.currentTime+.025;
        notes.forEach((note,n)=>sound.voice(note,t+n*(both?.075:.39),both?1.1:n===notes.length-1?.9:.37,.62,both?"piano":"guide",choice));
        status.textContent=samples.every(Boolean)?"Playing "+instruments[choice].name+".":"Samples unavailable. Playing the built-in fallback.";
      }catch(e){if(ticket===test)status.textContent=e.message;}
    };
  }
}
function tempoModal(){
  dialogs.show("Practice tempo",`<div class="tool-number"><span id="temp-out">${prefs.tempo}</span> <small>BPM</small></div><label class="field">Quarter notes per minute<input type="range" id="score-tempo" min="25" max="240" value="${prefs.tempo}"></label><div class="modal-actions left"><button class="btn" id="tap">Tap tempo</button><button class="btn" id="restore">Restore ${score.bpm} BPM</button></div>
    <hr><h3>Tempo variation</h3>
    <label class="field"><span class="field-row">Chaos amount <output id="chaos-value" for="tempo-chaos"></output></span><input type="range" id="tempo-chaos" min="0" max="${maxChaosPercent}" step=".05" value="${prefs.tempoChaos}" aria-describedby="tempo-variation-help"></label>
    <div class="modal-actions left"><button class="btn" type="button" id="steady-tempo">Steady</button><button class="btn" type="button" id="healthy-heartbeat">Healthy heartbeat</button></div>
    <p id="tempo-variation-help">Changes apply on the next Play. The heartbeat preset uses a fixed ±${heartbeatPercent}% of beat length and is inspired by <a href="https://doi.org/10.1038/20924" target="_blank" rel="noopener">research on healthy heartbeat variability</a>, not a medical calibration.</p>`);
  const set=n=>{setTempo(n);$("#temp-out").textContent=prefs.tempo;$("#score-tempo").value=prefs.tempo;};$("#score-tempo").oninput=e=>set(+e.target.value);$("#tap").onclick=taps(set);$("#restore").onclick=()=>set(score.bpm);
  const slider=$("#tempo-chaos"),steady=$("#steady-tempo"),heart=$("#healthy-heartbeat");
  const sync=()=>{
    const h=prefs.tempoVariationMode==="heartbeat",v=h?heartbeatPercent:prefs.tempoChaos;
    slider.value=v;
    $("#chaos-value").textContent=h?`±${v.toFixed(2)}% · Heartbeat`:v?`±${v.toFixed(2)}%`:"Off";
    slider.setAttribute("aria-valuetext",$("#chaos-value").textContent);
    steady.classList.toggle("on",!h&&!v);steady.setAttribute("aria-pressed",!h&&!v);
    heart.classList.toggle("on",h);heart.setAttribute("aria-pressed",h);
  };
  slider.oninput=()=>{prefs.tempoVariationMode="chaos";prefs.tempoChaos=chaosPercent(slider.value);persist();sync();};
  steady.onclick=()=>{prefs.tempoVariationMode="chaos";prefs.tempoChaos=0;persist();sync();};
  heart.onclick=()=>{prefs.tempoVariationMode="heartbeat";persist();sync();};sync();
}
function transposeModal(){
  dialogs.show("Transpose",`<p>The solo part, piano accompaniment, and microphone follower move together. The original key is ${esc(score.key)}.</p><label class="field spaced">Semitone shift<select id="shift">${Array.from({length:25},(_,i)=>i-12).map(n=>`<option value="${n}" ${n===prefs.transpose?"selected":""}>${n===0?"0 · Original key":(n>0?"+":"")+n+(Math.abs(n)===1?" semitone":" semitones")}</option>`).join("")}</select></label><div class="modal-actions"><button class="btn primary" id="apply-shift">Apply</button></div>`);
  $("#apply-shift").onclick=()=>{prefs.transpose=Number($("#shift").value);player.seek(player.position||0);persist();dialogs.close();draw(true);controls();};
}
function loopModal(){
  const n=score.bars.length;
  dialogs.show("Loop measures",`<p>Repeat a passage between two measures.</p><form id="loop-form"><div class="two-fields spaced"><label class="field">First measure<input id="from" type="number" required min="1" max="${n}" step="1" value="${prefs.from}"></label><label class="field">Last measure<input id="to" type="number" required min="1" max="${n}" step="1" value="${prefs.to}"></label></div><div class="modal-actions">${prefs.loop?'<button type="button" class="btn" id="no-loop">Turn loop off</button>':""}<button class="btn primary" type="submit">${icon("loop",15)} ${prefs.loop?"Update loop":"Enable loop"}</button></div></form>`);
  const off=$("#no-loop"),to=$("#to"),from=$("#from");
  const finish=on=>{prefs.loop=on;player.seek(on?playbackBar(tracks.get(score.id),prefs.from-1,0)?.start??player.bounds()[0]:player.position||0);persist();controls();dialogs.close();};
  if(off)off.onclick=()=>finish(false);
  to.oninput=from.oninput=()=>to.setCustomValidity("");
  $("#loop-form").onsubmit=e=>{e.preventDefault();const a=Number(from.value),b=Number(to.value);if(b<a){to.setCustomValidity("Choose an ending measure at or after the first.");to.reportValidity();return;}prefs.from=a;prefs.to=b;finish(true);};
}
function annotate(){
  const n=player.currentBar()+1;
  dialogs.show("Measure "+n,`<label class="field">Practice note<textarea id="annotation" maxlength="500" placeholder="Add a fingering, bowing, or reminder…">${esc(prefs.annotations[n]||"")}</textarea></label><div class="modal-actions">${prefs.annotations[n]?'<button class="btn" id="erase">Remove note</button>':""}<button class="btn primary" id="save-note">Save note</button></div>`);
  const save=v=>{if(v)prefs.annotations[n]=v;else delete prefs.annotations[n];persist();dialogs.close();draw(true);notify(v?"Practice note saved to measure "+n+".":"Practice note removed.");};
  $("#save-note").onclick=()=>save($("#annotation").value.trim());if($("#erase"))$("#erase").onclick=()=>save("");$("#annotation").focus();
}
function edition(){
  if(starter.custom.has(score.id)){dialogs.show("Bundled score",`<h3>${esc(score.title)}</h3><p>Included in this build’s starter library.</p>`);return;}
  if(score.imported){dialogs.show("Imported score",`<h3>${esc(score.title)}</h3><p>Imported from ${esc(score.fileName)}. The accompaniment plays the reviewed right- and left-hand parts.</p><a class="btn" href="#import/${score.id}">Review ${score.sourceFormat==="musicxml"?"MusicXML":"PDF"} import</a>`);return;}
  dialogs.show("Rehearsal edition",`<h3>${esc(score.title)}</h3><p>${esc(score.edition)}.</p><p>${esc(score.credit)}</p><p>The piano part is a rehearsal reduction.</p><hr><h3>Score source</h3><p><a href="${esc(score.sourceUrl)}" target="_blank" rel="noopener">${esc(score.source)}</a></p>${score.license?`<p><a href="${esc(score.licenseUrl)}" target="_blank" rel="noopener">${esc(score.license)}</a></p>`:""}`);
}
function confirmRemoval(id){const t=takes.find(x=>x.id===id);if(!t)return;
  dialogs.show("Delete recording?",`<p>Remove this take of ${esc(t.title)} from this browser?</p><div class="modal-actions"><button class="btn" data-close>Keep take</button><button class="btn primary" id="confirm-remove">Delete take</button></div>`);
  $("#confirm-remove").onclick=async()=>{try{await removeTake(id);dialogs.close();recordings();}catch{notify("This recording could not be removed. Try again.");}};
}
function action(key,el){
  switch(key){
    case "menu":setDrawer(!document.body.classList.contains("drawer-open"));break;
    case "audio":case "tuner":case "metronome":stop();setDrawer(false);if(key==="metronome")dialogs.metronome();else dialogs.inputTool(key==="tuner");break;
    case "grid":case "list":view=key;write("view",view);cards();break;
    case "clear":query=instrument="";$("#search").value=$("#instrument").value="";cards();$("#search").focus();break;
    case "save":mark(el.dataset.id);break;
    case "manage-library":libraryManager.show();break;
    case "preview":if(!visible(byId.get(el.dataset.id)))break;go(link(el.dataset.id));prefs.mode="listen";persist();controls();play();break;
    case "play":play();break;case "record":play(true);break;
    case "restart":player.seek(player.bounds()[0]);persist();controls();break;
    case "listen":case "follow":if(prefs.mode!==key){stop();prefs.mode=key;persist();controls();}break;
    case "solo-score":case "full-score":setScoreView(key==="full-score"?"full":"solo");break;
    case "theme":setTheme(!darkTheme);write("color-theme",darkTheme?"dark":"light");break;
    case "focus":setFocus(!inFocus());break;
    case "exit-focus":setFocus(false);break;
    case "slower":setTempo(prefs.tempo-2);break;case "faster":setTempo(prefs.tempo+2);break;case "tempo":tempoModal();break;
    case "practice-memory":memoryDialog();break;case "click":prefs.click=!prefs.click;persist();controls();break;case "loop":loopModal();break;
    case "instruments":instrumentsModal();break;
    case "transpose":transposeModal();break;case "annotate":annotate();break;case "edition":edition();break;case "delete":confirmRemoval(el.dataset.id);break;
  }
}
$(".mobile-menu").innerHTML=icon("menu",21);$(".audio-setup").innerHTML=icon("headphones",16)+" Audio setup";$("#shade").onclick=()=>setDrawer(false);
matchMedia("(max-width:820px)").addEventListener("change",()=>setDrawer(false));
document.addEventListener("click",e=>{const el=e.target.closest("[data-act]");if(el){action(el.dataset.act,el);return;}
  const bar=e.target.closest("[data-measure]");if(bar){seek(+bar.dataset.measure);return;}if(e.target.closest(".nav-link,.brand"))setDrawer(false);});
document.addEventListener("keydown",e=>{
  if($("#phone-dialog").open)return;
  const followPanel=$("#focus-follow-panel");
  if(e.key==="Escape"&&typeof followPanel?.hidePopover==="function"&&followPanel.matches(":popover-open")){
    e.preventDefault();followPanel.hidePopover();return;
  }
  if(e.key==="Escape"&&!$("#dialog").open){setDrawer(false);if(inFocus()){e.preventDefault();setFocus(false);}return;}
  if($("#dialog").open||e.ctrlKey||e.metaKey||e.altKey||e.target.closest("input,select,textarea,[contenteditable=true]"))return;
  if(e.key==="/"&&$("#search")){e.preventDefault();$("#search").focus();return;}
  const bar=e.target.closest("[data-measure]");if(bar&&(e.key==="Enter"||e.key===" ")){e.preventDefault();seek(+bar.dataset.measure);return;}
  if(score&&inFocus()&&(e.key==="PageUp"||e.key==="PageDown")){
    e.preventDefault();turnPage(e.key==="PageUp"?-1:1);return;
  }
  if(!score||e.target.closest("button,a,audio"))return;
  if(e.code==="Space"){e.preventDefault();play();}else if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();seek(clamp(player.currentBar()+(e.key==="ArrowLeft"?-1:1),0,score.bars.length-1));}
});
document.addEventListener("play",e=>{if(e.target.tagName==="AUDIO")for(const a of $$("audio"))if(a!==e.target)a.pause();},true);
window.addEventListener("storage",e=>{if(e.key?.startsWith("cadenza.neural.v1."))updateMemoryStatus();});
window.addEventListener("resize",()=>{if(inFocus())draw();});
window.visualViewport?.addEventListener("resize",()=>{if(inFocus())draw();});
window.addEventListener("hashchange",route);window.addEventListener("pagehide",()=>{stop();phone.disconnect();dialogs.close();});
document.addEventListener("visibilitychange",()=>{if(document.hidden){if(player.running||player.armed||busy)stop();if($("#dialog").open)dialogs.close();}});
for(const piece of scores)if(starter.custom.has(piece.id))supplyCover(piece,tracks.get(piece.id));
for(const piece of await importedScores())registerImport(piece);
route();
void disk.load();
