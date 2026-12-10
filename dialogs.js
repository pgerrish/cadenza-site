import {icon} from "./icons.js";
import {clamp,pitchName} from "./music.js";
import {read,write} from "./storage.js";
export const escapeHtml=v=>String(v??"").replace(/[&<>"']/g,x=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[x]));
const $=s=>document.querySelector(s);
export function taps(update){
  let times=[];return ()=>{const t=performance.now();if(t-(times.at(-1)||0)>2300)times=[];times.push(t);if(times.length>7)times.shift();if(times.length>1)update(60000*(times.length-1)/(t-times[0]));};
}
export function createDialogs(sound){
  const d=$("#dialog");let teardown,version=0;
  const clean=()=>{version++;teardown?.();teardown=null;};
  const close=()=>{if(d.open)d.close();clean();};
  d.addEventListener("cancel",clean);
  d.addEventListener("click",e=>{if(e.target.closest("[data-close]"))close();else if(e.target===d){const b=d.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)close();}});
  function show(title,body,onClose){
    close();teardown=onClose;
    d.innerHTML=`<div class="modal-head"><h2 id="dialog-title">${escapeHtml(title)}</h2><button class="icon-btn" data-close aria-label="Close dialog">${icon("close",17)}</button></div><div class="modal-body">${body}</div>`;
    d.showModal();return version;
  }
  function error(msg){show("Audio unavailable",`<p>${escapeHtml(msg)}</p><div class="modal-actions"><button class="btn primary" data-close>Got it</button></div>`);}
  function inputTool(tuner){
    const action=tuner?"Start tuner":"Check microphone";let inputState="off",request=0;
    const stop=()=>{request++;inputState="off";sound.closeInput();sound.hush();};
    const body=tuner?`<p>Play a sustained note to see its pitch and distance from concert tuning.</p><div class="pitch-face"><strong id="pitch">–</strong><small id="hz">A4 = 440 Hz</small></div><div class="tune-meter"><i id="needle"></i></div><div class="field-row tuner-scale"><span>50¢ flat</span><span>In tune</span><span>50¢ sharp</span></div>`:
      `<label class="field"><span class="field-row">Piano output <output id="vol-out">${Math.round(sound.volume*100)}%</output></span><input id="vol" type="range" min="0" max="100" value="${Math.round(sound.volume*100)}"></label><label class="field"><span class="field-row">Guide melody in Listen mode <output id="guide-out">${Math.round(sound.guide*100)}%</output></span><input id="guide" type="range" min="0" max="100" value="${Math.round(sound.guide*100)}"></label><div class="modal-actions left"><button class="btn" id="test-piano">${icon("volume",15)} Test piano</button></div><hr><h3>Microphone</h3><p>Use headphones when playing with the accompanist. Microphone audio is processed on this device.</p><div class="level"><i id="level"></i></div>`;
    const id=show(tuner?"Chromatic tuner":"Audio setup",body+`<div class="mic-state" id="mic-state">Input is off.</div><div class="modal-actions left"><button class="btn ${tuner?"primary":""}" id="mic">${icon("mic",15)} ${action}</button>${tuner?`<button class="btn" id="reference">${icon("volume",15)} Play A4</button>`:""}</div>${tuner?"":'<hr><details class="credits"><summary>Audio credits</summary><p>Grand piano samples rendered from TimGM6mb by Tim Brechbill and David Bolton. <a href="./assets/licenses/audio.txt" rel="noopener" target="_blank">License and credits</a></p></details>'}`,stop);
    const state=$("#mic-state"),button=$("#mic");
    async function outputTest(isTone){
      try{await sound.ready();if(id!==version)return;
        if(isTone){sound.hush();sound.tone(440,1.3);return;}
        const pitches=[48,55,60,64,67];await Promise.race([sound.warm(pitches),new Promise(r=>setTimeout(r,260))]);if(id!==version)return;
        sound.hush();const t=sound.ctx.currentTime+.02;pitches.forEach((n,i)=>sound.voice(n,t+i*.105,1.0,.65));
      }catch(e){if(id===version)state.textContent=e.message;}
    }
    if(tuner)$("#reference").onclick=()=>outputTest(true);
    else{
      $("#vol").oninput=e=>{sound.setVolume(+e.target.value/100);$("#vol-out").textContent=e.target.value+"%";write("output",sound.volume);};
      $("#guide").oninput=e=>{sound.guide=+e.target.value/100;$("#guide-out").textContent=e.target.value+"%";write("guide",sound.guide);};
      $("#test-piano").onclick=()=>outputTest(false);
    }
    button.onclick=async()=>{
      if(inputState!=="off"){stop();button.textContent=action;state.textContent="Input is off.";if(tuner){$("#pitch").textContent="–";$("#needle").style.left="50%";$("#hz").textContent="A4 = 440 Hz";}else $("#level").style.width="0";return;}
      const ticket=++request;inputState="pending";state.textContent="Waiting for microphone permission…";button.textContent="Cancel input";
      try{await sound.ready();if(id!==version||ticket!==request)return;
        let shown=0,last=0;await sound.input(p=>{if(id!==version||ticket!==request)return;
          const now=performance.now();if(now-shown<85)return;shown=now;
          if(!tuner)$("#level").style.width=Math.min(100,Math.sqrt(p.rms)*245)+"%";
          if(p.midi!=null){last=now;state.textContent=tuner?(Math.abs(p.cents)<=5?"In tune":p.cents>0?"A little sharp":"A little flat"):"Input active · "+pitchName(p.midi);
            if(tuner){$("#pitch").textContent=pitchName(p.midi);$("#hz").textContent=p.hz.toFixed(1)+" Hz · "+(p.cents>0?"+":"")+p.cents+" cents";$("#needle").style.left=clamp(50+p.cents,0,100)+"%";}}
          else if(now-last>750){state.textContent="Listening for a note…";if(tuner){$("#pitch").textContent="–";$("#hz").textContent="A4 = 440 Hz";$("#needle").style.left="50%";}}
        });if(id!==version||ticket!==request)return;inputState="on";state.textContent="Listening for a note…";button.textContent=tuner?"Stop tuner":"Turn input off";
      }catch(e){if(id===version&&ticket===request){inputState="off";state.textContent=e.message;button.textContent="Try microphone again";}}
    };
  }
  function metronome(){
    let bpm=clamp(Number(read("metro-tempo",80)),30,240),beats=clamp(Number(read("metro-meter",4)),2,7),timer=null,next=0,count=0,starting=false;
    const id=show("Metronome",`<div class="tool-number"><span id="bpm">${bpm}</span> <small>BPM</small></div><div class="beat-lamps" id="lamps"></div><label class="field">Tempo<input type="range" min="30" max="240" id="tempo" value="${bpm}"></label><label class="field">Beats per bar<select id="beats">${[2,3,4,5,6,7].map(x=>`<option ${x===beats?"selected":""}>${x}</option>`).join("")}</select></label><div class="modal-actions left"><button class="btn primary" id="metro-play">${icon("play",14)} Start</button><button class="btn" id="tap">Tap tempo</button></div>`,()=>{clearInterval(timer);sound.hush();});
    const lamps=n=>{$("#lamps").innerHTML=Array.from({length:beats},(_,i)=>`<i class="${i===n?"lit":""}"></i>`).join("");};lamps(-1);
    const set=n=>{bpm=clamp(Math.round(n),30,240);$("#tempo").value=bpm;$("#bpm").textContent=bpm;write("metro-tempo",bpm);};
    $("#tempo").oninput=e=>set(+e.target.value);$("#tap").onclick=taps(set);$("#beats").onchange=e=>{beats=+e.target.value;count=0;lamps(-1);write("metro-meter",beats);};
    $("#metro-play").onclick=async()=>{const b=$("#metro-play");if(timer){clearInterval(timer);timer=null;sound.hush();lamps(-1);b.innerHTML=icon("play",14)+" Start";return;}if(starting)return;
      starting=true;try{await sound.ready();if(id!==version)return;count=0;next=sound.ctx.currentTime+.035;
        const tick=()=>{const now=sound.ctx.currentTime;if(now+.04<next)return;next=Math.max(next,now+.001);sound.click(next,!count);lamps(count);count=(count+1)%beats;next+=60/bpm;};
        tick();timer=setInterval(tick,20);b.innerHTML=icon("stop",14)+" Stop";
      }catch(e){if(id===version)error(e.message);}finally{starting=false;}
    };
  }
  return {show,close,error,inputTool,metronome};
}
