import {icon} from "./icons.js";
import {maxClockUncertainty,mapCapture} from "./phone-motion.js";

const statuses={disconnected:"Disconnected",connecting:"Connecting",waiting:"Waiting for confirmation",streaming:"Streaming"};
const kinds=[["accel","Accelerometer","m/s²"],["gyro","Gyroscope","rad/s"]];
const elapsed=ms=>ms<1000?Math.round(ms)+" ms":(ms/1000).toFixed(ms<10000?1:0)+" s";
const cssState=state=>state.toLowerCase().replaceAll(" ","-");
export function mountPhonePanel(phone,observer,currentScore,micSetup){
  const panel=document.querySelector("#phone-dialog"),button=document.querySelector("#phone-open");
  const $=s=>panel.querySelector(s);
  button.innerHTML=icon("phone",16)+'<span>Connect phone</span>';
  const row=([key,name,unit])=>`<div class="sensor" id="sensor-${key}">
    <div class="sensor-head"><strong>${name}</strong><span class="sensor-state">Waiting</span></div>
    <div class="sensor-values"><span>X <b>—</b></span><span>Y <b>—</b></span><span>Z <b>—</b></span><small>${unit}</small></div>
    <p class="sensor-info"></p></div>`;
  panel.innerHTML=`<div class="modal-head"><h2 id="phone-title">Connect phone</h2><button id="phone-close" class="icon-btn" aria-label="Close phone diagnostics">${icon("close",17)}</button></div>
    <div class="modal-body phone-body"><div class="phone-phase" role="status"><span class="phase-dot"></span><strong id="phone-state"></strong></div>
    <p id="phone-detail"></p>
    <div id="phone-code-box" hidden><span>Connection code</span><output id="phone-code"></output></div>
    <div class="phone-actions"><button id="phone-connect" class="btn primary">Find phone</button><button id="phone-wide" class="btn">Show nearby devices</button><button id="phone-disconnect" class="btn" hidden>Disconnect</button></div>
    <div id="phone-embedded" hidden><a class="text-btn" target="_blank" rel="noopener">Open preview in a Chrome tab</a></div>
    <details class="phone-instructions" open><summary>Set up Cadenza Phone 0.7</summary><p>On Android, close any older Cadenza test app and open Cadenza Phone. Tap <strong>Start discovery</strong>, connect here, and check the matching codes. Tap <strong>Share mic + motion</strong> on the phone and keep its screen open. No raw audio is sent.</p><a href="./assets/Cadenza-Phone-Preview-0.7.apk" download>Download Cadenza Phone 0.7 for Android</a></details>
    <h3>Microphone</h3><p class="phone-fine">Browser preview 0.7.2</p>
    <div class="phone-actions" role="group" aria-label="Microphone input">
      <button id="mic-mac" class="btn" aria-pressed="true">Mac / wired mic</button>
      <button id="mic-phone" class="btn" aria-pressed="false" disabled>Phone mic</button>
    </div>
    <p id="phone-mic-status" class="phone-fine"></p>
    <details class="phone-instructions"><summary>Mic diagnostics</summary>
      <label class="field">Mark the comparison section<select id="mic-test-phase">
        <option value="unmarked">Not marked</option><option value="speaker-only">Piano speaker only</option>
        <option value="solo-only">Solo only</option><option value="solo-and-speaker">Solo over piano</option>
      </select></label>
      <button id="mic-export" class="btn">Download mic comparison CSV</button>
    </details>
    <h3>Motion diagnostics</h3><div class="sensor-grid">${kinds.map(row).join("")}</div>
    <p class="phone-fine" id="phone-clock"></p>
    <h3>Entrance observations</h3><p id="gesture-status"></p><p class="phone-fine" id="gesture-metrics"></p>
    <details class="phone-instructions"><summary>Diagnostic log</summary><p>The CSV keeps the latest 18,000 readings across connections in this tab. The CSV includes sequence gaps, phone capture and send times, and Chrome receipt time. Any mapped capture time has a clock uncertainty estimate.</p><button class="btn" id="phone-export">Download motion CSV</button></details></div>`;
  let timer;
  function refresh(){
    const phase=phone.phase,linked=phase==="streaming",waiting=phase==="waiting",off=phase==="disconnected";
    button.dataset.phase=phase;
    button.querySelector("span").textContent=off?"Connect phone":linked?"Phone connected":waiting?"Confirm phone":"Connecting…";
    button.setAttribute("aria-label",off?"Connect phone":"Phone motion · "+statuses[phase]);
    if(!panel.open)return;
    const now=phone.now();
    $("#phone-state").textContent=statuses[phase];$(".phone-phase").dataset.phase=phase;
    $("#phone-detail").textContent=phone.detail||(off?"Start discovery in Cadenza Phone on Android. Then find the phone here.":"");
    $("#phone-code-box").hidden=!waiting;$("#phone-code").textContent=waiting?phone.code:"";
    $("#phone-connect").hidden=!off;$("#phone-wide").hidden=!off;$("#phone-disconnect").hidden=off;
    $("#phone-connect").textContent=phone.lastDevice?"Reconnect phone":"Find phone";
    $("#phone-disconnect").textContent=phase==="connecting"?"Cancel connection":"Disconnect";
    $("#phone-export").disabled=!phone.samples.writes;
    const mic=micSetup.mic,source=micSetup.source(),micState=mic.state(now);
    $("#mic-mac").setAttribute("aria-pressed",source==="mac");
    $("#mic-phone").setAttribute("aria-pressed",source==="phone");
    $("#mic-mac").disabled=!micSetup.canSwitch();
    $("#mic-phone").disabled=!micSetup.canSwitch();
    $("#mic-export").disabled=!mic.log.length;
    $("#phone-mic-status").textContent=(source==="phone"?"Using phone mic. ":"Using Mac / wired mic. ")+
      (micState==="ready"?"Phone mic data arriving · "+mic.usable+" timely / "+mic.late+" late or uncertain estimates.":
       micState==="timing"?"Phone is sharing, but "+(mic.timingReason==="clock uncertain"?"its clock alignment is uncertain":"notes are arriving too late")+". Follow me keeps tempo until reliable notes arrive. Reconnect if this persists.":
       micState==="no-signal"?"Phone mic data stopped arriving. Check that Cadenza Phone is open on Android.":
       "No mic data received yet. Check that Cadenza Phone 0.7 shows “Sharing phone mic” after you tap Share mic + motion.");
    for(const [key] of kinds){
      const stats=phone.samples.sensor(key,now),s=stats.latest,el=$("#sensor-"+key);
      const status=el.querySelector(".sensor-state");status.textContent=stats.state;status.dataset.state=cssState(stats.state);
      el.querySelectorAll(".sensor-values b").forEach((b,i)=>{b.textContent=s?s[["x","y","z"][i]].toFixed(2):"—";});
      const ending=s?" · Seq "+s.sequence+" · "+stats.gaps+" skipped or missed"+(stats.reordered?" · "+stats.reordered+" out of order":""):"";
      el.querySelector(".sensor-info").textContent=s?elapsed(stats.age)+" since receipt"+ending:"Awaiting first reading";
    }
    const last=phone.samples.sensors.accel.latest||phone.samples.sensors.gyro.latest;
    const bound=last&&!phone.samples.clockConflict?mapCapture(phone.samples.clock,last.capture):null;
    $("#phone-clock").textContent=linked?(bound&&bound.uncertainty<=maxClockUncertainty?
      "Packet ages use Chrome’s receipt clock. The pre-stream clock check can support gesture comparisons.":
      "Packet ages use Chrome’s receipt clock. Clock alignment is uncertain, so gesture comparisons are paused. Reconnecting repeats the clock check."):"Tilt and rotate the phone to check both sensors.";
    const score=currentScore(),g=observer.summary(score?.id);
    $("#gesture-status").textContent=score?g.label:"Open a score in Follow me to observe its entrances.";
    $("#gesture-metrics").textContent=(score?score.title+" · ":"")+g.accepted+" saved · "+g.skipped+" skipped"+
      (g.compared?" · "+g.matched+" of "+g.compared+" resembled earlier gestures":"")+
      (g.lastReason?" · "+g.lastReason:"")+". Learns during normal play; motion does not move the accompaniment in this preview.";
  }
  button.onclick=()=>{panel.showModal();refresh();clearInterval(timer);timer=setInterval(refresh,250);};
  $("#phone-close").onclick=()=>panel.close();
  panel.addEventListener("close",()=>{clearInterval(timer);timer=null;});
  panel.addEventListener("click",e=>{if(e.target===panel){const b=panel.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)panel.close();}});
  $("#mic-mac").onclick=()=>micSetup.select("mac");
  $("#mic-phone").onclick=()=>micSetup.select("phone");
  $("#mic-test-phase").onchange=e=>{micSetup.mic.phase=e.target.value;};
  $("#mic-export").onclick=()=>{
    const url=URL.createObjectURL(new Blob([micSetup.mic.csv()],{type:"text/csv;charset=utf-8"}));
    const a=document.createElement("a");a.href=url;a.download="cadenza-mic-inputs.csv";a.click();
    setTimeout(()=>URL.revokeObjectURL(url),3000);
  };
  $("#phone-connect").onclick=()=>phone.connect(phone.lastDevice?"reconnect":"find");
  $("#phone-wide").onclick=()=>phone.connect("wide");
  $("#phone-disconnect").onclick=()=>phone.disconnect();
  $("#phone-export").onclick=()=>{
    const blob=new Blob([phone.samples.csv()],{type:"text/csv;charset=utf-8"});
    const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="cadenza-motion.csv";a.click();
    setTimeout(()=>URL.revokeObjectURL(url),3000);
  };
  if(window.self!==window.top){$("#phone-embedded").hidden=false;$("#phone-embedded a").href=location.href;}
  refresh();return refresh;
}
