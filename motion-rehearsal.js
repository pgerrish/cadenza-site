import {lowerBeat} from "./music.js";

// A pitch detector can identify a piano fundamental, an octave below it, or a
// strong partial. Compare against the accompaniment actually scheduled by Cadenza.
const intervals=[-12,0,12,19.02,24,27.86,31.02,33.69,36];
export class MotionRehearsal{
  constructor(observer,connected,now=()=>performance.now()){
    this.observer=observer;this.connected=connected;this.now=now;
    this.scoreId=null;this.segmentId=0;this.pianoNotes=[];this.overflowUntil=-Infinity;
  }
  selectScore(id){
    if(id===this.scoreId)return;
    this.scoreId=id;this.segment("score");
  }
  segment(reason){
    this.segmentId++;
    if(reason!=="start")this.observer.resetWindow();
    this.pianoNotes=[];this.overflowUntil=-Infinity;
  }
  resetMotion(){this.segmentId++;this.observer.resetWindow();}
  sample(s){
    this.observer.addSample({sensor:s.sensor,time:s.valid?s.time:null,
      uncertainty:s.aligned?s.uncertainty:Infinity,receivedAt:s.receivedAt,
      missing:s.missing,backedUp:s.backedUp,
      x:s.x,y:s.y,z:s.z,session:s.session});
  }
  downbeatHint(){
    return this.connected()&&this.observer.readiness(this.scoreId,this.now());
  }
  piano(pitch,time,duration){
    // The release envelope and room response can reach the mic after note-off.
    const end=time+duration+.65;
    if(this.pianoNotes.length>=96)this.pianoNotes=this.pianoNotes.filter(note=>note.end>=time-.6);
    if(this.pianoNotes.length>=512){this.overflowUntil=Math.max(this.overflowUntil,end);return;}
    this.pianoNotes.push({pitch,start:time,end});
  }
  hearsPiano(pitch,time,outputLag=0){
    if(time<=this.overflowUntil+outputLag)return true;
    return this.pianoNotes.some(n=>time>=n.start-.07&&time<=n.end+outputLag&&
      intervals.some(interval=>Math.abs(pitch-n.pitch-interval)<=.6));
  }
  confirmed(player,reading,match){
    if(!match||!this.connected()||!this.scoreId||!player.running||player.prefs.mode!=="follow")return;
    const line=player.track.solo,i=lowerBeat(line,match.beat),note=line[i],prev=line[i-1];
    // A match after microphone dropout is not by itself a new musical entrance.
    if(!note||Math.abs(note.beat-match.beat)>.001||!match.armedStart&&prev&&note.beat-prev.beat-prev.duration<.5-.001)return;
    const attack=player.acceptedOnset,ctx=player.sound.ctx,age=ctx.currentTime-attack;
    if(!Number.isFinite(attack)||!Number.isFinite(reading.midi)||!Number.isFinite(age))return;
    const pitch=reading.midi+(reading.cents||0)/100;
    const lag=Math.max(0,Number(ctx.outputLatency)||0)+Math.max(0,Number(ctx.baseLatency)||0);
    const ambiguous=this.hearsPiano(pitch,attack,lag);
    // A held carry-in, a distant score match or a weak pitch can still be useful
    // to the existing follower, but is not a training label for an entrance.
    const aligned=player.inputSource!=="phone"||
      (Number.isFinite(reading.onsetPerf)&&reading.onsetUncertainty<=60);
    const confident=aligned&&age>=-.01&&age<=.24&&Math.abs(match.error)<=.65;
    const e={time:player.inputSource==="phone"?reading.onsetPerf:this.now()-1000*age,scoreId:this.scoreId,bar:note.bar,beat:note.beat,pitch:reading.midi,
      ambiguous,confidence:confident&&Number.isFinite(reading.clarity)?reading.clarity:0};
    const segment=this.segmentId;
    queueMicrotask(()=>{if(this.segmentId===segment&&this.connected())this.observer.entrance(e);});
  }
}
