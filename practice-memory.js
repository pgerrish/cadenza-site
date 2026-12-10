import {clamp} from "./music.js";
import {factoryGains} from "./factory-gains.js";
import {fitWindows} from "./kalman.js";

export const minNotes = 6, maxPasses = 12;
const prefix = "cadenza.neural.v1.";
const median = xs => {
  const sorted = xs.slice().sort((a,b)=>a-b), m = Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[m] : (sorted[m-1]+sorted[m])/2;
};

// The map changes the score coordinate so the same forward model can
// anticipate rubato at different practice tempi and after transposition.
export class PhraseMap {
  constructor(notes, ratios) {
    this.beats = notes.map(n=>n.beat);
    this.ratios = ratios;
    this.phases = this.beats.slice();
    for (let i=1; i<notes.length; i++)
      this.phases[i] = this.phases[i-1]+(this.beats[i]-this.beats[i-1])/ratios[i-1];
  }
  beatAt(phase) {
    if (!this.phases.length || phase<this.phases[0]) return phase;
    let lo=0, hi=this.phases.length;
    while (lo+1<hi) {
      const mid=(lo+hi)>>1;
      if (this.phases[mid]<=phase) lo=mid; else hi=mid;
    }
    return this.beats[lo]+(phase-this.phases[lo])*this.ratios[lo];
  }
}

// Each row is [score note index, time in nominal beats, pitch clarity].
// Ignore malformed or obsolete passages before they can influence a model.
function usable(parts, notes) {
  if (!Array.isArray(parts)) return [];
  return parts.filter(part => Array.isArray(part) && part.length>=minNotes && part.length<=notes.length &&
    part.every((row,j) => {
      if (!Array.isArray(row) || row.length!==3) return false;
      const [i,t,q]=row;
      if (!Number.isInteger(i) || !notes[i] || !Number.isFinite(t) || !Number.isFinite(q) || q<.78 || q>1) return false;
      if (!j) return true;
      const [previous, then]=part[j-1], dt=t-then, gap=notes[i].beat-notes[previous].beat;
      return i===previous+1 && gap>0 && dt>.08 && dt<=9 && gap/dt>=.40 && gap/dt<=2.20;
    }));
}

export function buildProfile(notes, passes) {
  const logs = new Float64Array(notes.length), counts = new Float64Array(notes.length);
  const examples = passes.slice(-maxPasses).map(p=>usable(p.parts,notes)).filter(p=>p.length);
  for (const parts of examples) {
    const intervals = [];
    for (const part of parts) {
      for (let j=1; j<part.length; j++) {
        const [i,t,q]=part[j], [prev,then,previousQuality]=part[j-1];
        intervals.push({prev,rate:(notes[i].beat-notes[prev].beat)/(t-then),quality:Math.min(q,previousQuality)});
      }
    }
    const center = median(intervals.map(x=>x.rate));
    for (const {prev,rate,quality} of intervals) {
      logs[prev] += quality*clamp(Math.log(rate/center),-.55,.55);
      counts[prev] += quality;
    }
  }
  // One neutral observation shrinks sparsely rehearsed beats toward the score.
  const map = new PhraseMap(notes,logs.map((sum,i)=>Math.exp(sum/(1+counts[i]))));
  const weights = factoryGains.slice(), windows = [];
  for (const [passIndex,parts] of examples.entries()) {
    const candidates = [];
    for (const part of parts) {
      for (let i=0; i<=part.length-minNotes; i+=12)
        candidates.push(part.slice(i,i+16).map(([index,time,clarity])=>({beat:map.phases[index],time,clarity})));
    }
    // Cover long pieces throughout their length with bounded rehearsal-time work.
    const take = Math.min(6,Math.floor(maxPasses/examples.length),candidates.length);
    const offset = (passIndex+.5)/examples.length;
    for (let i=0; i<take; i++)
      windows.push(candidates[Math.floor((i+offset)*candidates.length/take)]);
  }
  for (let epoch=0; epoch<3 && windows.length; epoch++) fitWindows(weights,windows,.23);
  return {map,weights,passes:examples.length};
}

// Each pass has its own storage key. Two tabs writing separate rehearsals
// cannot overwrite one another. The examples reconstruct the entire personal
// model, including its neural weights, on a fresh browser session.
export class PracticeMemory {
  constructor(storage) {
    try { this.storage=storage===undefined ? globalThis.localStorage : storage; } catch {}
    this.sessionOnly=!this.storage;
    this.ram=new Map();
    this.cache=new Map();
    this.onChange=()=>{};
  }
  records(scoreId) {
    const stem=prefix+scoreId+".", items=new Map();
    try {
      for (let i=0; i<(this.storage?.length??0); i++) {
        const key=this.storage.key(i);
        if (!key?.startsWith(stem)) continue;
        try {
          const item=JSON.parse(this.storage.getItem(key));
          if (item && typeof item.id==="string" && Number.isFinite(item.created) &&
              Number.isSafeInteger(item.revision) && Array.isArray(item.parts) && key===stem+item.id)
            items.set(key,item);
        } catch {}
      }
    } catch {this.sessionOnly=true;}
    for (const [key,value] of this.ram) if (key.startsWith(stem)) items.set(key,value);
    return [...items.values()].sort((a,b)=>a.created-b.created || a.id.localeCompare(b.id));
  }
  save(scoreId, pass) {
    const parts=pass.parts.filter(p=>p.length>=minNotes);
    if (!parts.length) return;
    const data={id:pass.id,created:pass.created,revision:pass.revision,parts};
    const stem=prefix+scoreId+".", key=stem+pass.id;
    const serialized=JSON.stringify(data);
    try {
      if (!this.storage) throw Error();
      this.storage.setItem(key,serialized);
      this.ram.delete(key);
    } catch {
      this.sessionOnly=true;
      this.ram.set(key,JSON.parse(serialized));
    }
    const all=this.records(scoreId);
    for (const old of all.slice(0,Math.max(0,all.length-maxPasses))) {
      this.ram.delete(stem+old.id);
      try {this.storage?.removeItem(stem+old.id);} catch {this.sessionOnly=true;}
    }
    this.onChange(scoreId);
  }
  profile(scoreId, notes) {
    const passes=this.records(scoreId).slice(-maxPasses);
    const signature=passes.map(p=>p.id+"."+p.revision).join("/");
    const cached=this.cache.get(scoreId);
    if (cached?.signature===signature && cached.notes===notes) return cached.profile;
    const profile=buildProfile(notes,passes);
    this.cache.set(scoreId,{signature,notes,profile});
    return profile;
  }
  clear(scoreId) {
    for (const p of this.records(scoreId)) {
      const key=prefix+scoreId+"."+p.id;
      try {this.storage?.removeItem(key);} catch {this.sessionOnly=true;return false;}
      this.ram.delete(key);
    }
    this.cache.delete(scoreId);
    this.onChange(scoreId);
    return true;
  }
}
