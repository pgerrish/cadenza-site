import {clamp,lowerBeat,barAt,playbackBar} from "./music.js";
import {PitchDetector,OnsetDetector,ScoreFollower,normalizeSensitivity,responseGain} from "./follower.js";
import {NeuralFollower} from "./neural-follower.js";
import {PracticeMemory} from "./practice-memory.js";
import {steadyTempo,tempoVariation} from "./tempo-variation.js";
import {instrumentFor,laneInstrument} from "./instruments.js";
const safeStop=(node,t)=>{try{node.stop(t);}catch{}};
export class Sound{
  constructor(){this.voices=new Set();this.samples=new Map();this.loads=new Map();this.micTicket=0;this.volume=.82;this.guide=.76;}
  async ready(){
    if(!this.ctx){
      const AC=window.AudioContext||window.webkitAudioContext;
      if(!AC)throw Error("Audio playback is unavailable. Open Cadenza in Safari, Chrome, or Firefox.");
      const c=this.ctx=new AC({latencyHint:"interactive"});
      this.mix=c.createGain();this.mix.gain.value=.75;this.master=c.createGain();this.master.gain.value=this.volume;
      const comp=c.createDynamicsCompressor();comp.threshold.value=-14;comp.ratio.value=4;
      this.mix.connect(comp);comp.connect(this.master);this.master.connect(c.destination);
      const room=c.createConvolver(),wet=c.createGain(),len=Math.ceil(c.sampleRate*.55),impulse=c.createBuffer(2,len,c.sampleRate);
      let rand=31337;for(let ch=0;ch<2;ch++){const b=impulse.getChannelData(ch);for(let i=0;i<len;i++){rand=(Math.imul(rand,1664525)+1013904223)>>>0;b[i]=(rand/2147483648-1)*(1-i/len)**3.4;}}
      room.buffer=impulse;wet.gain.value=.09;this.mix.connect(room);room.connect(wet);wet.connect(comp);
    }
    await this.ctx.resume();if(this.ctx.state!=="running")throw Error("Audio is paused by your browser. Press play to enable it.");return this.ctx;
  }
  setVolume(n){this.volume=clamp(n,0,1);if(this.ctx)this.master.gain.setTargetAtTime(this.volume,this.ctx.currentTime,.02);}
  root(p,instrument="percussive"){return instrumentFor(instrument).root(p);}
  load(pitch,instrument="percussive"){
    const spec=instrumentFor(instrument),root=spec.root(pitch),key=spec.id+":"+root;
    if(!this.loads.has(key)){
      const job=fetch(`./assets/${spec.folder}/${root}.mp3`).then(r=>{if(!r.ok)throw Error("Instrument sample");return r.arrayBuffer();}).then(b=>this.ctx.decodeAudioData(b))
        .then(b=>{this.samples.set(key,b);return b;}).catch(()=>{this.loads.delete(key);return null;});this.loads.set(key,job);
    }return this.loads.get(key);
  }
  warm(pitches,instrument="percussive"){return Promise.all([...new Set(pitches.map(n=>this.root(n,instrument)))].map(n=>this.load(n,instrument)));}
  schedule(source,t,duration,volume,tail,pan=0,fall=1,attack=.006){
    const c=this.ctx,env=c.createGain();t=Math.max(t,c.currentTime+.001);duration=Math.max(.03,duration);
    const amp=Math.max(.0002,volume),sustain=Math.max(.0002,amp*fall),p=c.createStereoPanner?.();
    env.gain.setValueAtTime(.0001,t);env.gain.exponentialRampToValueAtTime(amp,t+Math.min(attack,duration*.4));
    env.gain.exponentialRampToValueAtTime(sustain,t+Math.min(duration,.19));env.gain.setValueAtTime(sustain,t+duration);
    env.gain.exponentialRampToValueAtTime(.0001,t+duration+tail);
    source.connect(env);if(p){p.pan.value=pan;env.connect(p);p.connect(this.mix);}else env.connect(this.mix);
    const v={source,env};this.voices.add(v);source.onended=()=>{this.voices.delete(v);source.disconnect();env.disconnect();p?.disconnect();};
    source.start(t);safeStop(source,t+duration+tail+.015);
  }
  voice(pitch,t,dur,strength,lane="piano",instrument="percussive"){
    if(!this.ctx||strength<.001)return;
    const spec=instrumentFor(instrument),c=this.ctx,root=spec.root(pitch),sample=this.samples.get(spec.id+":"+root);
    let src;if(sample){src=c.createBufferSource();src.buffer=sample;src.playbackRate.value=2**((pitch-root)/12);
      const loop=spec.loops?.[root];if(loop&&loop[0]>0&&loop[1]<sample.duration){src.loop=true;[src.loopStart,src.loopEnd]=loop;}
    }else{this.load(pitch,instrument);src=c.createOscillator();
      this.waves??={};
      const partials=spec.id==="violin"?[0,1,.65,.44,.24,.19,.09]:[0,1,.54,.28,.10,.08,.04];
      this.waves[spec.id]??=c.createPeriodicWave(new Float32Array(7),new Float32Array(partials));src.setPeriodicWave(this.waves[spec.id]);src.frequency.value=440*2**((pitch-69)/12);}
    this.schedule(src,t,dur*spec.hold,strength*(sample?spec.level:.22),spec.tail??(lane==="guide"?.10:.16),
      clamp((pitch-60)*.009+(lane==="guide"?.13:-.055),-.38,.38),sample?1:spec.id==="violin"?.8:.45,spec.attack);
  }
  tone(hz,duration=.9,when=this.ctx.currentTime+.015,volume=.2){
    const osc=this.ctx.createOscillator();osc.frequency.value=hz;this.schedule(osc,when,duration,volume,.06);
  }
  click(when,accent=false){this.tone(accent?1470:1040,.03,when,.25);}
  hush(){if(!this.ctx)return;const t=this.ctx.currentTime;for(const {source,env}of this.voices){env.gain.cancelScheduledValues(t);env.gain.setTargetAtTime(.0001,t,.009);safeStop(source,t+.045);}}
  async input(callback, following=false){
    this.closeInput();const ticket=this.micTicket;
    if(!navigator.mediaDevices?.getUserMedia)throw Error("Microphone access is unavailable here. Open the studio in its own browser tab and enable the microphone.");
    let stream;
    try{stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:{ideal:following},noiseSuppression:false,autoGainControl:false},video:false});}
    catch(e){if(e.name==="NotAllowedError"||e.name==="SecurityError")throw Error("Microphone access was blocked. Allow the microphone in this site’s browser settings, then try again. Listen mode remains available.");
      if(e.name==="NotFoundError")throw Error("No microphone was found. Connect an input device and try again.");throw Error("The microphone could not start. Check the input device and try again.");}
    if(ticket!==this.micTicket){stream.getTracks().forEach(t=>t.stop());throw Error("Microphone request closed.");}
    this.stream=stream;this.inputNode=this.ctx.createMediaStreamSource(stream);this.analyser=this.ctx.createAnalyser();this.analyser.fftSize=this.ctx.sampleRate>55000?4096:2048;
    this.inputNode.connect(this.analyser);
    // Keep the capture graph rendering, including on devices that suspend
    // disconnected audio graphs. The microphone must never feed the speakers.
    this.silentMonitor=this.ctx.createGain();this.silentMonitor.gain.value=0;
    this.analyser.connect(this.silentMonitor);this.silentMonitor.connect(this.ctx.destination);
    const frame=new Float32Array(this.analyser.fftSize),pitch=new PitchDetector(this.ctx.sampleRate,frame.length),onsets=new OnsetDetector();
    this.inputTimer=setInterval(()=>{
      this.analyser.getFloatTimeDomainData(frame);
      const p=pitch.read(frame),t=this.ctx.currentTime;
      const onset=onsets.update(p,Math.max(0,t-frame.length/(2*this.ctx.sampleRate)));
      if(p.midi!=null&&p.midi===onsets.previous&&onsets.frames>=2)p.onsetTime=onsets.onsetTime;
      callback(p,onset,t);
    },25);
    return stream;
  }
  closeInput(){this.micTicket++;clearInterval(this.inputTimer);this.inputNode?.disconnect();this.analyser?.disconnect();this.silentMonitor?.disconnect();this.stream?.getTracks().forEach(t=>t.stop());this.inputNode=null;this.analyser=null;this.silentMonitor=null;this.stream=null;}
  startRecording(meta,save){
    if(!window.MediaRecorder||!this.inputNode)throw Error("Recording requires a microphone and a browser that supports MediaRecorder.");
    const dest=this.ctx.createMediaStreamDestination(),input=this.inputNode,level=this.ctx.createGain();
    input.connect(level);level.connect(dest);this.master.connect(dest);
    const dispose=()=>{try{input.disconnect(level);}catch{}level.disconnect();this.master.disconnect(dest);dest.stream.getTracks().forEach(t=>t.stop());};
    const mime=["audio/webm;codecs=opus","audio/mp4","audio/webm","audio/ogg;codecs=opus"].find(t=>MediaRecorder.isTypeSupported(t));
    let rec;const chunks=[],start=performance.now();try{rec=new MediaRecorder(dest.stream,mime?{mimeType:mime}:undefined);
      rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      rec.onstop=()=>{dispose();if(chunks.length)save({...meta,id:crypto.randomUUID(),created:Date.now(),seconds:((rec.endedAt||performance.now())-start)/1000,
        blob:new Blob(chunks,{type:rec.mimeType||mime||chunks[0].type})});};
      rec.start(250);this.recorder=rec;
    }catch(e){dispose();throw e;}
  }
  stopRecording(){const r=this.recorder;this.recorder=null;if(r&&r.state!=="inactive"){r.endedAt=performance.now();r.stop();}}
}

// Spread a timing adjustment across this many beats. A positive clock speed
// throughout the correction keeps already-scheduled piano attacks in order.
const adjustmentSpan = 1.5;

export class Transport{
  constructor(sound,frame,ended,pitch,memory=new PracticeMemory()){this.memory=memory;this.sound=sound;this.frame=frame;this.ended=ended;this.pitch=pitch;this.inputSource="mac";this.inputBlockedUntil=0;this.clockHistory=[];this.epoch=0;this.warp=steadyTempo;this.armed=null;this.running=false;this.follower=new ScoreFollower();}
  load(track,prefs,scoreId){this.stop();this.track=track;this.prefs=prefs;this.scoreId=scoreId;this.practiceScoreId=track.playBars?scoreId+"-written-repeats-v1":scoreId;this.position=0;this.loopCache=null;
    prefs.sensitivity=normalizeSensitivity(prefs.sensitivity);}
  prepareFollower(at,startingTempo){
    this.follower.finish?.();
    const useNeural=this.prefs.mode==="follow" && this.prefs.algorithm==="neural";
    this.follower=useNeural ? new NeuralFollower(this.memory,this.practiceScoreId) : new ScoreFollower();
    this.follower.sensitivity=this.prefs.sensitivity;
    this.follower.reset(this.track.solo,at,this.bounds()[1],this.prefs.tempo,startingTempo);
  }
  setAlgorithm(algorithm){
    if(this.prefs.algorithm===algorithm)return;
    this.prefs.algorithm=algorithm;
    if(this.running && this.prefs.mode==="follow"){
      const at=this.positionAt(this.sound.ctx.currentTime);
      this.prepareFollower(at,this.liveTempo);
      this.acceptedOnset=null;
    }
  }
  setSensitivity(value){
    const sensitivity=normalizeSensitivity(value);
    this.prefs.sensitivity=this.follower.sensitivity=sensitivity;
    if (sensitivity===0 && this.running && this.prefs.mode==="follow") {
      // Finish any previous phase correction at the current score position.
      const now=this.sound.ctx.currentTime;
      this.setClock(this.positionAt(now),now,this.liveTempo);
    }
  }
  bounds(){
    const {bars,total}=this.track,p=this.prefs;
    if(!p.loop)return [0,total];
    if(this.loopCache?.from===p.from&&this.loopCache?.to===p.to)return this.loopCache.bounds;
    const start=playbackBar(this.track,p.from-1);
    const end=start&&playbackBar(this.track,p.to-1,start.start);
    const bounds=start&&end&&end.end>start.start?[start.start,end.end]:[0,total];
    this.loopCache={from:p.from,to:p.to,bounds};return bounds;
  }
  setClock(beat,time,tempo,error=0){
    if(this.running&&this.anchorTime!=null&&time>=this.anchorTime){
      this.clockHistory.push({anchorBeat:this.anchorBeat,anchorTime:this.anchorTime,
        liveTempo:this.liveTempo,adjustment:this.adjustment,warp:this.warp});
      while(this.clockHistory.length>64||time-this.clockHistory[0].anchorTime>2&&this.clockHistory.length>1&&
        time-this.clockHistory[1].anchorTime>1)this.clockHistory.shift();
    }
    this.anchorBeat=beat;this.anchorTime=time;this.liveTempo=tempo;
    this.adjustment=clamp(error*responseGain(.65,this.prefs.sensitivity),-.40,.40);
  }
  positionAt(time){
    if(!this.running)return this.position||0;
    const clock=time>=this.anchorTime?this:
      (this.clockHistory.findLast(c=>c.anchorTime<=time)??this.clockHistory[0]??this);
    const elapsed=clock.warp.inverse(clock.anchorBeat,Math.max(0,time-clock.anchorTime)*clock.liveTempo/60);
    const corrected=elapsed+clock.adjustment*Math.min(1,elapsed/adjustmentSpan);
    return Math.min(clock.anchorBeat+corrected,this.bounds()[1]);
  }
  timeAt(beat){
    const delta=beat-this.anchorBeat, adjustedSpan=adjustmentSpan+this.adjustment;
    const elapsed=delta<=adjustedSpan ? delta*adjustmentSpan/adjustedSpan : delta-this.adjustment;
    return this.anchorTime+this.warp.elapsed(this.anchorBeat,elapsed)*60/this.liveTempo;
  }
  reset(at,t){this.motionWitness?.segment(this.running?"jump":"start");this.position=at;this.setClock(at,t,this.prefs.tempo);
    this.clockHistory=[];this.phoneCutoff=this.sound.ctx?.currentTime??t;this.acceptedOnset=null;
    this.event=lowerBeat(this.track.events,at);this.dynamic=.88;
    this.prepareFollower(at,this.liveTempo);
    if(this.follower instanceof NeuralFollower)this.anchorTime=Math.max(t,this.sound.ctx.currentTime+.004);}
  async start({record=false,meta,save}={}){
    this.stop(false);const ticket=this.epoch;await this.sound.ready();if(ticket!==this.epoch)return;
    if(record&&this.inputSource==="phone")throw Error("Phone mic sends note events only. Select Mac / wired mic to record audio.");
    if(record||(this.prefs.mode==="follow"&&this.inputSource==="mac"))await this.openMacInput();
    if(ticket!==this.epoch)return;
    this.instruments={guide:laneInstrument(this.prefs,"guide"),piano:laneInstrument(this.prefs,"piano")};
    this.warp=tempoVariation(this.prefs.tempoVariationMode,this.prefs.tempoChaos);
    const pitches={guide:[],piano:[]};
    for(const e of this.track.events)if(e.lane!=="click"&&this.lanePlays(e.lane))pitches[e.lane].push(e.pitch+this.prefs.transpose);
    await Promise.race([Promise.all(Object.entries(pitches).map(([lane,notes])=>this.sound.warm(notes,this.instruments[lane]))),
      new Promise(r=>setTimeout(r,850))]);if(ticket!==this.epoch)return;
    const [lo,hi]=this.bounds(),pos=this.position||0;
    if(record)this.sound.startRecording(meta,save);
    const start=pos<lo||pos>=hi-.0001?lo:pos,now=this.sound.ctx.currentTime;
    if(!record&&this.prefs.mode==="follow"&&this.prefs.waitForNote){
      const entrance=this.track.solo[lowerBeat(this.track.solo,start)];
      if(!entrance||entrance.beat>=hi)throw Error("No solo notes remain in this range. Return to the start or choose an earlier measure.");
      this.reset(entrance.beat,now);
      this.armed={entrance,at:now};
      this.frame(entrance.beat);
    }else{
      this.reset(start,now+.04);
      this.running=true;this.tick();
    }
    this.timer=setInterval(()=>this.tick(),23);
  }
  openMacInput(){
    return this.sound.input((p,on,t)=>{
      if(this.inputSource!=="mac")return;
      if(this.running||this.armed)this.observeMac?.(p,on);
      this.hearSource("mac",p,on,t);
    },this.prefs.mode==="follow");
  }
  async useInput(source){
    if(source!=="mac"&&source!=="phone")return;
    if(source===this.inputSource)return;
    if(this.sound.recorder||this.armed)throw Error("Cancel the armed start or stop recording before switching microphones.");
    this.inputSource=source;
    if(this.running)this.inputBlockedUntil=this.sound.ctx.currentTime+.15;
    if(source==="phone")this.sound.closeInput();
    else if(this.running&&this.prefs.mode==="follow")await this.openMacInput();
  }
  hearSource(source,p,on,t){
    if(source!==this.inputSource||(!this.running&&!this.armed)||t<this.inputBlockedUntil)return;
    const attack=p.onsetTime??(on?t:null);
    if(attack!=null&&(attack<this.inputBlockedUntil||source==="phone"&&
      (attack<this.phoneCutoff||attack<=(this.acceptedOnset??-Infinity))))return;
    if(this.armed){this.hearArmed(p,on,t,attack);return;}
    this.hear(p,on,t);
  }
  hearArmed(p,on,t,attack){
    const {entrance,at}=this.armed, pitch=p.midi+(p.cents||0)/100;
    // The expected pitch and register must match. Motion is a hint only.
    const fresh=on&&Number.isFinite(attack)&&attack>=at&&attack<=t+.01&&t-attack<=.23;
    if(!fresh||!Number.isFinite(p.midi)||!Number.isFinite(p.clarity)||p.clarity<.85||
      Math.abs(pitch-entrance.pitch-this.prefs.transpose)>.55){this.pitch(p,null);return;}
    const hit=this.follower.match(pitch,entrance.beat,Math.min(t,attack),this.prefs.transpose,p.clarity);
    if(!hit||hit.beat!==entrance.beat)return;
    this.armed=null;this.running=true;this.acceptedOnset=attack;
    // Keep the first accompaniment attack, even with Bluetooth lag. Timing
    // estimates use the captured note; the first audible beat is scheduled now.
    this.setClock(entrance.beat,t+.004,hit.tempo);
    // Observe the violin before scheduling the piano: future sound cannot
    // explain the note that triggered the start.
    this.pitch(p,{...hit,armedStart:true});
    this.tick();
  }
  hear(p,on,t){
    if(!this.running)return;
    let match;
    if(this.prefs.mode==="follow"&&p.midi!=null){
      const at=this.positionAt(t), attack=p.onsetTime??(on?t:null);
      // A note can already be sounding when the microphone or the solo part
      // starts. Accept that held entrance once, without inventing new attacks.
      const entrance=this.follower.entrance;
      const heldEntrance=!this.follower.last&&entrance&&attack!=null&&t-attack<.8&&
        Math.abs(at-entrance.beat)<.15;
      if(attack!=null&&attack!==this.acceptedOnset&&(on||heldEntrance)){
        const heardTime=on?Math.min(t,attack):t;
        const pitch=p.midi+(p.cents||0)/100;
        match=this.follower.match(pitch,this.positionAt(heardTime),heardTime,this.prefs.transpose,p.clarity);
        if(match){
          this.acceptedOnset=attack;
          if(this.prefs.sensitivity>0)this.setClock(at,t,match.tempo,match.correction??match.error);
          this.dynamic=.67*this.dynamic+.33*clamp(.57+Math.sqrt(p.rms)*1.85,.65,1.3);
        }
      }
    }
    this.pitch(p,match);
  }
  lanePlays(lane){
    if(this.prefs.mode!=="follow")return true;
    return lane!=="guide"&&(lane!=="piano"||!this.prefs.mutePiano);
  }
  tick(){
    if(this.armed){this.frame(this.position);return;}
    if(!this.running)return;const now=this.sound.ctx.currentTime,at=this.positionAt(now),[lo,end]=this.bounds(),follow=this.prefs.mode==="follow";
    if(at>=end-.0001){if(this.prefs.loop){this.sound.hush();this.reset(lo,now+.01);this.frame(lo);return;}
      this.position=end;this.stop(false);this.frame(end);this.ended();return;}
    const horizon=Math.min(this.positionAt(now+.10),end-.00001);
    while(this.event<this.track.events.length){const e=this.track.events[this.event];if(e.beat>horizon)break;
      this.event++;if(e.beat<at-.16)continue;
      const t=Math.max(now+.003,this.timeAt(e.beat));
      if(e.lane==="click"){if(this.prefs.click)this.sound.click(t,!!e.pitch);continue;}
      // Skip both rendering and the echo witness for silent piano notes.
      // The follower and score clock still run, as does the optional click.
      if(!this.lanePlays(e.lane))continue;
      const pitch=e.pitch+this.prefs.transpose,beats=Math.min(e.duration,end-e.beat);
      const duration=Math.max(.04,(this.warp.amount?this.timeAt(e.beat+beats)-this.timeAt(e.beat):beats*60/this.liveTempo)*.96);
      this.sound.voice(pitch,t,duration,e.strength*(e.lane==="guide"?this.sound.guide:this.dynamic),e.lane,this.instruments?.[e.lane]??laneInstrument(this.prefs,e.lane));
      if(follow&&e.lane==="piano")this.motionWitness?.piano(pitch,t,duration);
    }this.position=at;this.frame(at);
  }
  seek(at){if(this.armed)this.stop(false);const[lo,hi]=this.bounds(),p=clamp(at,lo,hi-.0001);if(this.running){this.sound.hush();this.reset(p,this.sound.ctx.currentTime+.02);}else this.position=p;this.frame(p);}
  retime(n){
    const at=this.running ? this.positionAt(this.sound.ctx.currentTime) : this.position;
    if(this.running)this.setClock(at,this.sound.ctx.currentTime,n);
    this.prefs.tempo=this.liveTempo=n;
    if(this.running && this.follower instanceof NeuralFollower)this.prepareFollower(at,n);
    else this.follower.base=this.follower.tempo=n;
  }
  stop(capture=true){if(this.running||this.armed)this.motionWitness?.segment("stop");this.armed=null;this.epoch++;if(capture&&this.running)this.position=this.positionAt(this.sound.ctx.currentTime);this.running=false;clearInterval(this.timer);this.follower.finish?.();this.sound.stopRecording();this.sound.closeInput();this.sound.hush();}
  currentBar(){
    if(!this.track)return 0;
    const bars=this.track.playBars??this.track.bars,idx=barAt(bars,this.position||0);
    return bars[idx]?.scoreIndex??idx;
  }
}
