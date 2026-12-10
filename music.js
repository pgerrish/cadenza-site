export const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
const mod=(x,m)=>((x%m)+m)%m;
const steps=[0,2,4,5,7,9,11],letters="CDEFGAB";
export function keySignature(fifths){
  const acc=Array(7).fill(0);
  (fifths>=0?[3,0,4,1,5,2,6]:[6,2,5,1,4,0,3]).slice(0,Math.abs(fifths)).forEach(i=>acc[i]=Math.sign(fifths));
  return acc;
}
export function shiftedFifths(original,shift){
  if(!shift)return original;
  return Array.from({length:15},(_,i)=>i-7).filter(f=>mod(7*f,12)===mod(7*original+shift,12))
    .sort((a,b)=>Math.abs(a)-Math.abs(b)||Math.abs(a-original)-Math.abs(b-original))[0];
}
export function spellPitch(midi,fifths=0,spelling){
  const sig=keySignature(fifths),match=typeof spelling==="string"&&spelling.match(/^([A-G])([#b♯♭]{0,2})(-?\d+)$/);
  if(match){const letter=letters.indexOf(match[1]),octave=+match[3],alt=[...match[2]].reduce((a,x)=>a+("#♯".includes(x)?1:-1),0);
    if(12*(octave+1)+steps[letter]+alt===midi)return {letter,octave,alt,diatonic:7*octave+letter};}
  let best;
  for(let letter=0;letter<7;letter++){
    const octave=Math.round((midi-steps[letter])/12)-1,alt=midi-12*(octave+1)-steps[letter];
    const cost=Math.abs(alt-sig[letter])*3+Math.abs(alt)*.2+((fifths<0&&alt>0||fifths>=0&&alt<0)?.1:0);
    if(!best||cost<best.cost)best={letter,octave,alt,cost,diatonic:7*octave+letter};
  }return best;
}
export function pitchName(n){return ["C","C♯","D","E♭","E","F","F♯","G","A♭","A","B♭","B"][mod(n,12)]+(Math.floor(n/12)-1);}
export function durationText(seconds){const n=Math.round(Math.max(0,seconds||0));return Math.floor(n/60)+":"+String(n%60).padStart(2,"0");}
export function lowerBeat(items,beat){let lo=0,hi=items.length;while(lo<hi){const m=(lo+hi)>>1;if(items[m].beat<beat-.0001)lo=m+1;else hi=m;}return lo;}
export function barAt(bars,beat){let lo=0,hi=bars.length;while(lo+1<hi){const m=(lo+hi)>>1;if(bars[m].start<=beat+.00001)lo=m;else hi=m;}return lo;}
export function timeline(score){
  let pos=0;const bars=[],solo=[],events=[];
  const pianoTies={right:new Map(),left:new Map()};
  const add=(beat,lane,pitch,duration,strength=1)=>events.push({beat,lane,pitch,duration,strength});
  score.bars.forEach((bar,index)=>{
    const start=pos;
    const notes=bar.notes.map(([pitch,duration,spelling,tied,writtenPitch],i)=>{
      const n={pitch,duration,spelling,...(writtenPitch!=null?{writtenPitch}:{}),tied:!!tied,beat:pos,bar:index,index:i},prev=solo.at(-1);
      if(pitch!=null){if(tied&&prev?.pitch===pitch&&Math.abs(prev.beat+prev.duration-pos)<.001)prev.duration+=duration;else solo.push({...n});}
      pos+=duration;return n;
    });
    const length=pos-start,meter=bar.meter??score.meter;
    bars.push({start,end:pos,length,index,notes,meter});
    const unit=meter[1]===8&&meter[0]%3===0?1.5:4/meter[1];
    for(let i=0;i<length-.001;i+=unit)add(start+i,"click",i===0?1:0,.05);
    if (bar.piano) {
      for (const hand of ["right","left"]) {
        for (const note of bar.piano[hand]) {
          const beat=start+note.beat, previous=pianoTies[hand].get(note.pitch);
          if(note.tied && previous && Math.abs(previous.beat+previous.duration-beat)<.002){
            previous.duration+=note.duration;
          }else{
            const event={beat,lane:"piano",hand,pitch:note.pitch,duration:note.duration,strength:hand==="left"?.67:.58};
            pianoTies[hand].set(note.pitch,event);events.push(event);
          }
        }
      }
      return;
    }
    bar.chords.forEach(([off,chord],ci)=>{
      const at=start+off,span=Math.min(bar.chords[ci+1]?.[0]??length,bar.accompanimentBeats??length)-off;
      if(span<=0||!chord?.length)return;
      if(index===score.bars.length-1&&(bar.accompanimentBeats??length)<1){
        chord.forEach((p,j)=>add(at+j*.012,"piano",p,Math.min(length-.08,4.4),j===0?.67:.46));return;
      }
      const style=score.pattern||"broken",upper=chord.slice(1);
      if(style==="flow"&&chord.length>=3){
        const arp=[chord[2],chord.at(-1),chord[2]+12,chord[0]+24];
        for(let t=0;t<span-.001;t+=3)add(at+t,"piano",chord[0],Math.min(span-t,2.7),.67);
        for(let t=0,k=0;t<span-.001;t+=.25,k++)add(at+t,"piano",arp[k%4],Math.min(span-t+.06,.39),k%4===0?.37:.29);
        return;
      }
      const step=(score.meter[1]===8||style==="pluck")?.5:1;
      add(at,"piano",chord[0],Math.min(span,1.45),.82);
      if(style==="broken"){
        for(let t=0,k=0;t<span-.001;t+=step,k++)add(at+t,"piano",upper[k%upper.length],Math.min(span-t,step*1.15),.52);
      }else{
        if(span<=step+.001)upper.forEach((p,j)=>add(at+j*.012,"piano",p,span*.78,.47));
        for(let t=step;t<span-.001;t+=step)upper.forEach((p,j)=>add(at+t+j*.012,"piano",p,Math.min(span-t,step*(style==="pluck"?.46:.83)),.47));
      }
    });
  });
  solo.forEach(n=>add(n.beat,"guide",n.pitch,n.duration,.84));events.sort((a,b)=>a.beat-b.beat);
  return {bars,solo,events,total:pos};
}
