import {clamp,lowerBeat} from "./music.js";

export const defaultSensitivity = 50;

export function normalizeSensitivity(value) {
  if (typeof value === "string" && value.trim()) value = Number(value);
  return Number.isFinite(value) ? clamp(Math.round(value), 0, 100) : defaultSensitivity;
}

// Rescale the fraction of timing error left after a matched onset. The
// midpoint gives the native gain exactly. At zero the piano holds its tempo.
export function responseGain(gain, sensitivity = defaultSensitivity) {
  if (sensitivity === defaultSensitivity) return gain;
  return 1 - (1 - gain) ** ((sensitivity / defaultSensitivity) ** 2);
}

// Apply the same quiet-input floor to initial and repeated notes. Periodicity
// and two consecutive pitch estimates are still required for a solo onset.
const quietFloor = 0.00075;

// YIN's cumulative mean normalized difference rejects unpitched input.
// Downsampling by block averages keeps the detector economical on phones.
export class PitchDetector{
  constructor(sampleRate,size){
    this.stride=Math.max(1,Math.floor(sampleRate/12000));this.rate=sampleRate/this.stride;
    this.block=new Float32Array(Math.floor(size/this.stride));this.diff=new Float32Array(Math.ceil(this.rate/55)+2);
  }
  read(frame){
    const {stride,rate,block,diff}=this;let energy=0;
    for(let i=0,j=0;i<block.length;i++){let x=0;for(let k=0;k<stride;k++)x+=frame[j++];block[i]=x/stride;energy+=block[i]*block[i];}
    const rms=Math.sqrt(energy/block.length);if(rms<quietFloor)return {rms};
    const limit=Math.min(diff.length-1,Math.floor(block.length*.47)),n=block.length-limit;
    let sum=0,best=0,trough=0;diff[0]=1;
    for(let lag=1;lag<=limit;lag++){
      let sq=0;for(let i=0;i<n;i++){const x=block[i]-block[i+lag];sq+=x*x;}
      sum+=sq;diff[lag]=sum?sq*lag/sum:1;
      if(lag>Math.max(3,Math.floor(rate/2800))&&diff[lag-1]<diff[lag]){
        const k=lag-1;if(!best||diff[k]<diff[best])best=k;
        if(diff[k]<.15){trough=k;break;}
      }
    }
    if(!trough&&best&&diff[best]<.23)trough=best;if(!trough)return {rms};
    // Refine the period on the original samples. The decimated trough alone
    // can bias the tuner several cents sharp at the top of a violin's range.
    const center=trough*stride, lo=Math.max(2,center-stride), hi=center+stride;
    const count=frame.length-hi-1;
    const error=lag=>{let sum=0;for(let j=0;j<count;j+=2){const x=frame[j]-frame[j+lag];sum+=x*x;}return sum;};
    let peak=lo, least=Infinity;
    for(let lag=lo;lag<=hi;lag++){const value=error(lag);if(value<least){least=value;peak=lag;}}
    const a=error(peak-1),c=error(peak+1),den=2*(a-2*least+c);
    const period=peak+(den?clamp((a-c)/den,-.5,.5):0),hz=rate*stride/period;
    const v=69+12*Math.log2(hz/440),midi=Math.round(v);
    return {rms,hz,midi,cents:Math.round(100*(v-midi)),clarity:1-diff[trough]};
  }
}
export class OnsetDetector{
  constructor(){this.candidate=null;this.previous=null;this.frames=0;this.quiet=0;this.last=-10;this.env=0;this.valley=false;}
  update({rms,midi},time){
    const env=this.env;this.env=.72*env+.28*rms;
    if(midi==null){this.frames=0;this.candidate=null;if(++this.quiet>=2){this.previous=null;this.valley=true;}return false;}
    this.quiet=0;if(rms<env*.78)this.valley=true;
    const attack=this.valley&&rms>Math.max(quietFloor*1.4,env*1.17);
    if(midi!==this.candidate){this.candidate=midi;this.candidateTime=time;this.frames=1;}else this.frames++;
    if(this.frames>=2&&(midi!==this.previous||attack)&&time-this.last>.085){
      this.onsetTime=midi!==this.previous?this.candidateTime:time;
      this.previous=midi;this.last=time;this.valley=false;return true;
    }return false;
  }
}
export class ScoreFollower{
  sensitivity = defaultSensitivity;
  reset(notes, start, end, tempo, startingTempo = tempo) {
    this.notes = notes;
    const first = lowerBeat(notes, start);
    this.limit = lowerBeat(notes, end);
    this.entrance = first < this.limit ? notes[first] : null;
    this.cursor = first - 1;
    this.base = tempo;
    this.tempo = startingTempo;
    this.last = null;
  }
  match(pitch, predicted, time, shift) {
    if (!this.entrance || predicted < this.entrance.beat - .35) return null;
    // Search where the music is sounding now. A long microphone dropout can
    // span many more notes than any fixed lookahead from the last match.
    const first = Math.max(this.cursor + 1, lowerBeat(this.notes, predicted - 1.75));
    let best = null;
    for (let i = first; i < this.limit; i++) {
      const note = this.notes[i];
      const offset = note.beat - predicted;
      if (offset > 1.5) break;
      const difference = pitch - (note.pitch + shift);
      const octave = Math.round(difference / 12);
      const tuning = Math.abs(difference - 12 * octave);
      if (Math.abs(octave) > 1 || tuning > .58) continue;
      const registerCost = octave === (this.last?.octave ?? 0) ? 0 : .32;
      const cost = Math.abs(offset) + registerCost + .16*tuning + .10*Math.min(i-first, 3);
      if (!best || cost < best.cost) best = {note, i, octave, cost};
    }
    if (!best) return null;
    const {note, i, octave} = best;
    const previous = this.last;
    if (previous) {
      const beats = note.beat - previous.beat;
      const elapsed = time - previous.time;
      const observed = 60 * beats / elapsed;
      // The first match after a long absence locates the player. Its timing
      // relative to an old attack is a poor estimate of the current tempo.
      if (beats <= 5 && elapsed > .10 && observed > this.base*.32 && observed < this.base*2.6) {
        const alpha = responseGain(.36, this.sensitivity);
        this.tempo = clamp((1-alpha)*this.tempo + alpha*observed, this.base*.44, this.base*1.85);
      }
    }
    this.cursor = i;
    this.last = {beat:note.beat, duration:note.duration, time, octave};
    return {beat:note.beat, error:note.beat-predicted, tempo:this.tempo, first:!previous};
  }
}
