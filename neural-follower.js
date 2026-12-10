import {clamp,lowerBeat} from "./music.js";
import {ScoreFollower, defaultSensitivity, responseGain} from "./follower.js";
import {startState,filterStep} from "./kalman.js";
import {minNotes} from "./practice-memory.js";

export class NeuralFollower {
  sensitivity=defaultSensitivity;
  constructor(memory, scoreId) {
    this.memory=memory;
    this.scoreId=scoreId;
    // Share acoustic note identification with the exponential smoother. Its tempo estimate
    // is independent of the state and gains that drive this follower.
    this.alignment=new ScoreFollower();
  }
  get entrance() {return this.alignment.entrance;}
  get last() {return this.alignment.last;}
  reset(notes,start,end,base,startingTempo=base) {
    this.finish();
    this.alignment.reset(notes,start,end,base);
    this.profile=this.memory.profile(this.scoreId,notes);
    this.base=base;
    this.tempo=startingTempo;
    this.notes=notes;
    this.state=null;
    this.pass=null;
    this.part=null;
    this.dirty=0;
  }
  finish() {
    if (this.dirty && this.pass) this.memory.save(this.scoreId,this.pass);
    this.part=null;
    this.pass=null;
    this.dirty=0;
  }
  split() {
    if (this.part && this.part.length<minNotes) this.pass.parts.pop();
    this.part=null;
  }
  collect(i,time,clarity) {
    if (!this.pass) {
      this.firstTime=time;
      const id=crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join("-");
      this.pass={id,created:Date.now(),revision:0,parts:[]};
    }
    const t=(time-this.firstTime)*this.base/60, last=this.part?.at(-1);
    if (last) {
      const dt=t-last[1], gap=this.notes[i].beat-this.notes[last[0]].beat;
      if (i!==last[0]+1 || dt<=.08 || dt>9 || gap/dt<.40 || gap/dt>2.20) this.split();
    }
    if (!this.part) {this.part=[];this.pass.parts.push(this.part);}
    this.part.push([i,Math.round(t*10000)/10000,Math.round(clarity*1000)/1000]);
    if (this.part.length>=minNotes) {
      this.pass.revision++;
      this.dirty++;
      if (this.part.length===minNotes || this.dirty>=12) {
        this.memory.save(this.scoreId,this.pass);
        this.dirty=0;
      }
    }
  }
  clearAssignment(i,first,pitch,predicted,shift) {
    // An isolated repeated pitch can match two nearby score positions.
    // It can guide playback softly, but exclude it from rehearsal labels.
    const distance=Math.abs(this.notes[i].beat-predicted);
    if (distance>1.15) return false;
    const start=Math.max(first,lowerBeat(this.notes,predicted-distance-.22));
    for (let j=start; j<this.alignment.limit; j++) {
      const note=this.notes[j];
      if (note.beat>predicted+distance+.22) break;
      if (j!==i && Math.abs(note.pitch-this.notes[i].pitch)<.1 &&
          Math.abs(note.beat-predicted)<distance+.22) return false;
    }
    const diff=pitch-shift-this.notes[i].pitch;
    return Math.abs(diff-12*Math.round(diff/12))<.46;
  }
  pianoTempo(previousRatio, nextRatio) {
    const s=this.sensitivity, base=this.base;
    if (s===0) return this.tempo;
    if (s===defaultSensitivity) return clamp(base*this.state.speed*nextRatio,base*.44,base*1.85);

    // Express the audible tempo in the filter's units. Near "Hold tempo",
    // also ease in the remembered rubato so the phrase map cannot move a
    // fixed-tempo piano. Full sensitivity retains the learned phrase shape.
    const anticipation=Math.min(1,s/defaultSensitivity);
    const incoming=1+anticipation*(previousRatio-1);
    const outgoing=1+anticipation*(nextRatio-1);
    let speed=this.tempo/(base*incoming);
    if (this.state.speedWeight!==undefined) {
      const gain=responseGain(this.state.speedWeight,s);
      speed+=gain*(this.state.observedSpeed-speed);
    }
    return clamp(base*outgoing*clamp(speed,.44,1.85),base*.44,base*1.85);
  }
  match(pitch,predicted,time,shift,quality=.96) {
    const clarity=Number.isFinite(quality) ? clamp(quality,0,1) : .96;
    if (clarity<.70) return null;
    const priorMatch=this.last, first=this.alignment.cursor+1;
    const {map,weights}=this.profile;
    const dt=priorMatch ? (time-priorMatch.time)*this.base/60 : 0;
    // The piano slews its audible clock gradually. Identify pitches against
    // the filter's current score estimate even while the piano is catching up.
    let searchBeat=this.state && dt>0 && dt<=8
      ? map.beatAt(this.state.position+dt*this.state.speed) : predicted;
    let hit=this.alignment.match(pitch,searchBeat,time,shift);
    if (!hit && Math.abs(searchBeat-predicted)>.15) {
      searchBeat=predicted;
      hit=this.alignment.match(pitch,searchBeat,time,shift);
    }
    let heldReturn=false;
    // A held note gives no intermediate onsets to correct drift. A clear
    // attack of the next written pitch can identify the end of that hold.
    const next=first<this.alignment.limit ? this.notes[first] : null;
    if (!hit && priorMatch && next && clarity>=.85) {
      const gap=next.beat-priorMatch.beat, elapsed=(time-priorMatch.time)*this.base/60;
      const difference=pitch-shift-next.pitch, octave=Math.round(difference/12);
      if (gap>=2.5 && elapsed>gap*.58 && elapsed<gap*1.7 &&
          Math.abs(next.beat-predicted)<Math.min(3.5,.65*gap) &&
          Math.abs(octave)<=1 && Math.abs(difference-12*octave)<.40) {
        hit=this.alignment.match(pitch,next.beat,time,shift);
        heldReturn=!!hit;
      }
    }
    if (!hit) return null;
    const i=this.alignment.cursor, observation=map.phases[i];
    const reliable=heldReturn || this.clearAssignment(i,first,pitch,searchBeat,shift);
    if (!this.state || dt<=.08 || dt>8 || hit.beat-priorMatch.beat>8) {
      // On re-entry, use the current clock and break the training sequence
      // before this observation. Never derive a tempo from a long silence.
      this.split();
      const speed=this.state ? this.state.speed : this.tempo/this.base;
      this.state=startState(observation,clamp(speed,.44,1.85));
    } else {
      this.state=filterStep(weights,this.state,observation,dt,reliable ? clarity : .55*clarity);
    }
    this.tempo=this.pianoTempo(priorMatch ? map.ratios[first-1] : 1,map.ratios[i]);
    if (clarity>=.78 && reliable) this.collect(i,time,clarity); else this.split();
    return {...hit,error:hit.beat-predicted,tempo:this.tempo,correction:map.beatAt(this.state.position)-predicted};
  }
}
