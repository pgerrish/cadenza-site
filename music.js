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
// Parse written repeat bars and volta brackets before scheduling audio. All
// positions used by the transport are monotonic, including a jump backwards
// on the printed page. Endpoints here are written measure boundaries.
function endingNumbers(label){
  const numbers=new Set();
  for(const match of label.matchAll(/(\d+)(?:\s*[-–]\s*(\d+))?/g)){
    const lo=Number(match[1]),hi=Math.min(64,Number(match[2]??match[1]));
    for(let n=lo;n<=hi;n++)if(n>0)numbers.add(n);
  }
  return numbers;
}
export function repeatOrder(bars){
  const n=bars.length,linear=()=>Array.from({length:n},(_,i)=>i);
  const unsupported=()=>({order:linear(),warning:"This score’s repeat layout could not be followed; playback reads straight through."});
  if(!bars.some(b=>b.barlines?.left?.repeat||b.barlines?.right?.repeat))return {order:linear()};
  const stack=[],sections=[],endings=[];
  let volta=null;
  const ending=(mark,at)=>{
    if(!mark)return;
    if(mark.type==="start"){
      if(volta&&volta.start<at)endings.push({...volta,end:at});
      volta={start:at,passes:endingNumbers(mark.number),label:mark.number,owner:null};
    }else if(volta&&volta.label===mark.number&&volta.start<at){
      endings.push({...volta,end:at});volta=null;
    }
  };
  const repeat=(mark,at)=>{
    if(mark?.repeat==="forward"){if(stack.at(-1)!==at)stack.push(at);}
    if(mark?.repeat==="backward"){
      const start=stack.pop()??0;
      if(at<=start)return;
      sections.push({start,end:at,tail:at,times:mark.times??2,explicit:mark.times!=null});
    }
  };
  for(let i=0;i<n;i++){
    const edges=bars[i].barlines;
    ending(edges?.left?.ending,i);repeat(edges?.left,i);
    ending(edges?.right?.ending,i+1);repeat(edges?.right,i+1);
  }
  if(volta&&volta.start<n)endings.push({...volta,end:n});
  if(!sections.length)return {order:linear()};
  if(sections.some(s=>!Number.isSafeInteger(s.times)||s.times<1||s.times>64)||endings.some(e=>!e.passes.size))return unsupported();

  const byEnd=new Map();
  for(const e of endings){if(!byEnd.has(e.end))byEnd.set(e.end,e);}
  const byStart=new Map(endings.map(e=>[e.start,e]));
  // The backward barline generally ends the first volta; the following
  // contiguous brackets are alternative paths through the same section.
  for(const section of sections){
    const anchor=byEnd.get(section.end);
    if(!anchor||anchor.owner||anchor.start<section.start)continue;
    const chain=[anchor];
    for(let e=byEnd.get(anchor.start);e&&!e.owner&&e.start>=section.start&&Math.min(...e.passes)<Math.min(...chain[0].passes);e=byEnd.get(e.start))chain.unshift(e);
    for(let e=byStart.get(anchor.end);e&&!e.owner&&Math.min(...e.passes)>Math.min(...chain.at(-1).passes);e=byStart.get(e.end))chain.push(e);
    for(const e of chain)e.owner=section;
    section.tail=chain.at(-1).end;
    if(!section.explicit)section.times=Math.max(2,...chain.flatMap(e=>[...e.passes]));
  }
  if(endings.some(e=>!e.owner))return unsupported();
  // Crossing repeat intervals aren't conventional nested sections: avoid
  // silently playing some branches against the wrong pass number.
  const parents=[];
  for(const s of [...sections].sort((a,b)=>a.start-b.start||b.tail-a.tail)){
    while(parents.length&&s.start>=parents.at(-1).tail)parents.pop();
    if(parents.length&&s.tail>parents.at(-1).tail)return unsupported();
    parents.push(s);
  }
  const opens=new Map();
  for(const s of sections){
    const at=opens.get(s.start)??[];at.push(s);opens.set(s.start,at);
  }
  for(const list of opens.values())list.sort((a,b)=>b.tail-a.tail||b.end-a.end);
  const order=[],remaining=Math.max(n,Math.min(20000,n*64));
  let steps=0;
  const active=new Set();
  const walk=(start,end,section,pass)=>{
    if(active.size>24)throw Error("Repeat nesting limit");
    for(let i=start;i<end;){
      if(++steps>remaining*4||order.length>=remaining)throw Error("Repeat expansion limit");
      const bracket=byStart.get(i);
      if(bracket?.owner&&bracket.owner===section&&!bracket.passes.has(pass)){
        i=Math.min(bracket.end,end);continue;
      }
      const child=opens.get(i)?.find(s=>!active.has(s)&&s.end<=end);
      if(child){
        if(child.tail>end)throw Error("Overlapping repeats");
        active.add(child);
        for(let take=1;take<=child.times;take++)walk(i,child.tail,child,take);
        active.delete(child);i=child.tail;
      }else{order.push(i);i++;}
    }
  };
  try{walk(0,n,null,1);}
  catch{return unsupported();}
  return order.length?{order}:unsupported();
}
export function playbackBar(track,writtenIndex,at=0){
  const options=track.playByWritten?.[writtenIndex];
  if(!options)return track.bars[writtenIndex];
  return options.find(b=>at<b.end-.0001)??options[0];
}
export function restorePlaybackPosition(track,at,version){
  at=Number(at);
  if(!(at>0&&Number.isFinite(at)))return 0;
  if(!track.playByWritten||version===1)return at;
  const i=barAt(track.bars,at),b=playbackBar(track,i);
  return b?b.start+clamp(at-track.bars[i].start,0,b.length):0;
}
export function timeline(score){
  const {order,warning}=repeatOrder(score.bars),written=makeTimeline(score);
  if(order.length===score.bars.length&&order.every((i,j)=>i===j))return warning?{...written,repeatWarning:warning}:written;
  const played=makeTimeline(score,order),playByWritten=Array.from({length:score.bars.length},()=>[]);
  for(const b of played.bars)playByWritten[b.scoreIndex].push(b);
  return {...played,bars:written.bars,playBars:played.bars,playByWritten,writtenEvents:written.events,
    ...(warning?{repeatWarning:warning}:{})};
}
function makeTimeline(score,order=null){
  let pos=0;const bars=[],solo=[],events=[];
  const pianoTies={right:new Map(),left:new Map()};
  const add=(beat,lane,pitch,duration,strength=1,hand)=>events.push({beat,lane,pitch,duration,strength,...(hand?{hand}:{})});
  (order??score.bars.map((_,i)=>i)).forEach((index,occurrence)=>{
    const bar=score.bars[index],cut=occurrence>0&&order&&index<=order[occurrence-1];
    if(cut)for(const hand of ["right","left"])pianoTies[hand].clear();
    const start=pos;
    const notes=bar.notes.map(([pitch,duration,spelling,tied,writtenPitch,notation],i)=>{
      const n={pitch,duration,spelling,...(writtenPitch!=null?{writtenPitch}:{}),...(notation?{notation}:{}),tied:!!tied,beat:pos,bar:index,index:i,...(order?{occurrence}:{})},prev=solo.at(-1);
      if(pitch!=null){if(tied&&(!cut||i>0)&&prev?.pitch===pitch&&Math.abs(prev.beat+prev.duration-pos)<.001)prev.duration+=duration;else solo.push({...n});}
      pos+=duration;return n;
    });
    const length=pos-start,meter=bar.meter??score.meter;
    bars.push({start,end:pos,length,index:occurrence,notes,meter,...(order?{scoreIndex:index}:{})});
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
        chord.forEach((p,j)=>add(at+j*.012,"piano",p,Math.min(length-.08,4.4),j===0?.67:.46,j===0?"left":"right"));return;
      }
      const style=score.pattern||"broken",upper=chord.slice(1);
      if(style==="flow"&&chord.length>=3){
        const arp=[chord[2],chord.at(-1),chord[2]+12,chord[0]+24];
        for(let t=0;t<span-.001;t+=3)add(at+t,"piano",chord[0],Math.min(span-t,2.7),.67,"left");
        for(let t=0,k=0;t<span-.001;t+=.25,k++)add(at+t,"piano",arp[k%4],Math.min(span-t+.06,.39),k%4===0?.37:.29,"right");
        return;
      }
      const step=(score.meter[1]===8||style==="pluck")?.5:1;
      add(at,"piano",chord[0],Math.min(span,1.45),.82,"left");
      if(style==="broken"){
        for(let t=0,k=0;t<span-.001;t+=step,k++)add(at+t,"piano",upper[k%upper.length],Math.min(span-t,step*1.15),.52,"right");
      }else{
        if(span<=step+.001)upper.forEach((p,j)=>add(at+j*.012,"piano",p,span*.78,.47,"right"));
        for(let t=step;t<span-.001;t+=step)upper.forEach((p,j)=>add(at+t+j*.012,"piano",p,Math.min(span-t,step*(style==="pluck"?.46:.83)),.47,"right"));
      }
    });
  });
  solo.forEach(n=>add(n.beat,"guide",n.pitch,n.duration,.84));events.sort((a,b)=>a.beat-b.beat);
  return {bars,solo,events,total:pos};
}
