import {child,children,value} from "./musicxml-file.js";
import {parts,readPitch,settingsFor} from "./import-score.js";

const epsilon=.000001,round=n=>Math.round(n*1e8)/1e8;
const beatUnits={whole:4,half:2,quarter:1,eighth:.5,"16th":.25,"32nd":.125,"64th":.0625,"128th":.03125};
const truthy=v=>v==="yes"||v==="true";
const staffValue=(values,staff,fallback)=>values[staff]??values.all??fallback;

function measuresByPart(root){
  const definitions=children(child(root,"part-list"),"score-part");
  if(!definitions.length)throw Error("The MusicXML score has no parts.");
  const listed=new Map(children(root,"part").map(p=>[p.attrs.id,p]));
  return definitions.map((p,index)=>{
    const id=p.attrs.id,name=value(p,"part-name")||value(child(p,"score-instrument"),"instrument-name")||"Part "+(index+1);
    const bars=root.name==="score-timewise"?children(root,"measure").map(m=>({attrs:m.attrs,children:children(m,"part").find(s=>s.attrs.id===id)?.children||[]})):
      children(listed.get(id),"measure");
    return {id,index,name,bars};
  }).filter(p=>p.bars.length);
}
function noteDuration(note,divisions,meter){
  if(value(note,"duration")){
    const n=Number(value(note,"duration"))/divisions;if(Number.isFinite(n)&&n>0)return n;
    throw Error("A note has an invalid MusicXML duration.");
  }
  if(child(note,"rest")?.attrs.measure==="yes")return meter[0]*4/meter[1];
  const base=beatUnits[value(note,"type")],dots=children(note,"dot").length,time=child(note,"time-modification");
  const ratio=time?Number(value(time,"normal-notes"))/Number(value(time,"actual-notes")):1;
  if(base&&Number.isFinite(ratio)&&ratio>0)return base*(2-2**(-dots))*ratio;
  throw Error("A measured note is missing its duration. Check this measure in Audiveris and export again.");
}
function tempoMark(element){
  const sound=element.name==="sound"?element:child(element,"sound");
  const tempo=Number(sound?.attrs.tempo);
  if(tempo>0&&Number.isFinite(tempo))return tempo;
  const met=child(child(element,"direction-type"),"metronome");
  return (beatUnits[value(met,"beat-unit")]||0)*(2-2**(-children(met,"beat-unit-dot").length))*Number(value(met,"per-minute"))||0;
}
const writtenTypes=new Set(["whole","half","quarter","eighth","16th","32nd","64th","128th"]);
function printedNote(el,voice){
  const type=value(el,"type"),stem=value(el,"stem");
  const beams={};
  for(const b of children(el,"beam")){
    const level=Number(b.attrs.number||1);
    if(Number.isInteger(level)&&level>=1&&level<=5&&["begin","continue","end","forward hook","backward hook"].includes(b.text))beams[level]=b.text;
  }
  const slurs=children(child(el,"notations"),"slur").flatMap(s=>{
    if(!["start","stop","continue"].includes(s.attrs.type))return [];
    const number=Number(s.attrs.number||1);
    if(!Number.isInteger(number)||number<1||number>16)return [];
    return [{type:s.attrs.type,number,placement:s.attrs.placement==="below"||s.attrs.placement==="above"?s.attrs.placement:null}];
  });
  return {voice,...(writtenTypes.has(type)?{type,dots:Math.min(3,children(el,"dot").length)}:{}),
    ...(stem==="up"||stem==="down"?{stem}:{}),beams,slurs};
}
function printedBarline(el){
  const location=el.attrs.location||"right",repeatNode=child(el,"repeat"),repeat=repeatNode?.attrs.direction,ending=child(el,"ending");
  if(location!=="left"&&location!=="right")return null;
  const number=ending?.attrs.number?.trim()||"",type=ending?.attrs.type;
  const times=repeat==="backward"&&repeatNode.attrs.times!=null?Number(repeatNode.attrs.times):null;
  return {location,...(["forward","backward"].includes(repeat)?{repeat}:{}),
    ...(Number.isSafeInteger(times)&&times>=1?{times}:{}),
    ...(/^[0-9, .–-]{1,24}$/.test(number)&&/\d/.test(number)&&["start","stop","discontinue"].includes(type)?{ending:{number,type}}:{})};
}
function readPart(part){
  let divisions=1,meter=[4,4],count=1,bpm=0,grace=0;
  const keys={},clefs={},shifts={},hidden={},voices=new Map(),bars=[];
  for(const m of part.bars){
    let cursor=0,extent=0,previousOnset=0,pageBreak=false,systemBreak=false;
    const events=[],barlines=[],shiftChanges={},initialShifts={...shifts};
    for(const el of m.children){
      if(el.name==="attributes"){
        if(child(el,"divisions")){
          divisions=Number(value(el,"divisions"));
          if(!(divisions>0&&Number.isFinite(divisions)))throw Error("Invalid MusicXML divisions in "+part.name+".");
        }
        for(const k of children(el,"key")){
          const n=Number(value(k,"fifths"));if(Number.isInteger(n)&&Math.abs(n)<=7)keys[k.attrs.number||"all"]=n;
        }
        const time=child(el,"time");
        if(time){
          const beats=children(time,"beats"),units=children(time,"beat-type").map(n=>Number(n.text));
          if(beats.length&&units.length===beats.length){
            const denom=Math.max(...units),num=beats.reduce((sum,v,i)=>sum+v.text.split("+").reduce((s,k)=>s+Number(k),0)*denom/units[i],0);
            if(!(num>0&&denom>0&&Number.isFinite(num)))throw Error("Invalid MusicXML time signature.");
            meter=[num,denom];
          }
        }
        count=Math.max(count,Number(value(el,"staves"))||1);
        for(const c of children(el,"clef")){
          const num=c.attrs.number||1;clefs[num]=value(c,"sign")==="F"?"bass":value(c,"sign")==="C"?(value(c,"line")==="4"?"tenor":"alto"):"treble";
        }
        for(const t of children(el,"transpose")){
          const num=t.attrs.number||"all",offset=Number(value(t,"chromatic"))+12*Number(value(t,"octave-change"));
          if(!Number.isInteger(offset))throw Error("The score uses a microtonal transposition.");
          shifts[num]=offset;
          (shiftChanges[num]??=[]).push({beat:round(cursor),offset});
        }
        for(const s of children(el,"staff-details"))if(s.attrs["print-object"])hidden[s.attrs.number||"all"]=s.attrs["print-object"]==="no";
      }else if(el.name==="print"){
        pageBreak||=truthy(el.attrs["new-page"]);systemBreak||=truthy(el.attrs["new-system"]);
      }else if(el.name==="barline"){
        const b=printedBarline(el);if(b)barlines.push(b);
      }else if(el.name==="direction"||el.name==="sound"){
        if(!bpm)bpm=tempoMark(el);
      }else if(el.name==="backup"||el.name==="forward"){
        const duration=Number(value(el,"duration"))/divisions;
        if(!(duration>=0&&Number.isFinite(duration)))throw Error("Invalid voice timing in "+part.name+".");
        cursor+=el.name==="backup"?-duration:duration;
        if(cursor<-.002)throw Error("A voice starts before measure "+(m.attrs.number||bars.length+1)+" in "+part.name+". Check that measure in Audiveris.");
        cursor=Math.max(0,cursor);extent=Math.max(extent,cursor);
      }else if(el.name==="note"){
        if(child(el,"grace")){grace++;continue;}
        const chord=!!child(el,"chord"),beat=chord?previousOnset:cursor,duration=noteDuration(el,divisions,meter);
        const staff=Number(value(el,"staff")||1),voice=value(el,"voice")||"1";
        if(!Number.isInteger(staff)||staff<1||staff>64)throw Error("Invalid MusicXML staff number.");
        count=Math.max(count,staff);
        const p=child(el,"pitch");
        if(p){
          const alter=Number(value(p,"alter")),step=value(p,"step"),octave=value(p,"octave");
          if(!Number.isInteger(alter)||Math.abs(alter)>2)throw Error("This score uses pitches outside Cadenza’s semitone notation.");
          const spelling=step+(alter<0?"b".repeat(-alter):"#".repeat(alter))+octave;
          const pitch=readPitch(spelling).midi,shift=staffValue(shifts,staff,0);
          if(pitch+shift<0||pitch+shift>127)throw Error("A transposed note is outside the playable range.");
          const ties=[...children(el,"tie"),...children(child(el,"notations"),"tied")];
          events.push({staff,voice,beat:round(beat),duration:round(duration),pitch,spelling,notation:printedNote(el,voice),tied:ties.some(t=>["stop","continue"].includes(t.attrs.type))});
          if(!voices.has(staff))voices.set(staff,new Set());voices.get(staff).add(voice);
        }
        if(!chord){previousOnset=beat;cursor=beat+duration;}
        extent=Math.max(extent,beat+duration,cursor);
      }
    }
    if(count>64)throw Error("This score declares too many staves.");
    bars.push({number:m.attrs.number,implicit:truthy(m.attrs.implicit),pageBreak,systemBreak,width:Number(m.attrs.width)||0,meter,
      keys:{...keys},clefs:{...clefs},hidden:{...hidden},initialShifts,shiftChanges,events,barlines,extent:round(extent)});
  }
  return {...part,bars,count,bpm,grace,voices};
}
export function inspectMusicXML(root,fileName){
  const data=measuresByPart(root).map(readPart),sources=[];
  for(const p of data)for(let staff=1;staff<=p.count;staff++){
    const clef=p.bars[0]?.clefs[staff];
    sources.push({key:p.index+"."+staff,part:p,staff,voices:[...(p.voices.get(staff)||[])],
      label:"Part "+(p.index+1)+" · "+p.name+(p.count>1?" · staff "+staff:"")+(clef?" ("+clef+" clef)":"")});
  }
  const usable=sources.filter(s=>s.voices.length);
  if(usable.length<2)throw Error("This export needs a solo staff and at least one piano staff with notes. Check the part assignments in Audiveris.");
  const pianoParts=data.filter(p=>p.count===2);
  const keyboard=pianoParts.find(p=>/piano|keyboard|klavier/i.test(p.name))||pianoParts[0];
  let solo=usable.find(s=>s.part!==keyboard&&!/piano|keyboard|klavier/i.test(s.part.name))||usable.find(s=>s.part!==keyboard)||usable[0];
  const others=usable.filter(s=>s!==solo);
  const right=others.find(s=>s.part===keyboard&&s.staff===1)||others.find(s=>/right|treble|mano destra/i.test(s.part.name))||others[0];
  const left=others.find(s=>s!==right&&s.part===keyboard&&s.staff===2)||others.find(s=>s!==right);
  const identification=child(root,"identification"),encoding=child(identification,"encoding");
  const software=children(encoding,"software").map(n=>n.text);
  const title=value(child(root,"work"),"work-title")||value(root,"movement-title")||settingsFor(fileName).title;
  return {title,composer:children(identification,"creator").filter(c=>c.attrs.type==="composer").map(c=>c.text).join(", "),
    audiveris:software.some(n=>/audiveris/i.test(n)),sources,bpm:data.map(p=>p.bpm).find(n=>n>0)||80,
    grace:data.reduce((n,p)=>n+p.grace,0),defaults:{solo:solo.key,right:right?.key||"",left:left?.key||""}};
}
function assignments(doc,map){
  const lanes=Object.fromEntries(parts.map(k=>[k,doc.sources.find(s=>s.key===map[k])]));
  if(!lanes.solo||!lanes.right&&!lanes.left)throw Error("Choose a solo staff and at least one piano staff.");
  const selected=Object.values(lanes).filter(Boolean);
  if(new Set(selected).size!==selected.length)throw Error("Choose a different staff for each part.");
  const counts=selected.map(s=>s.part.bars.length);
  if(Math.min(...counts)!==Math.max(...counts))throw Error("The selected parts contain different numbers of measures. Align their barlines in Audiveris and export again.");
  return lanes;
}
// Audiveris can treat the small solo staff and the grand staff underneath as
// successive systems. Offer pairing only when hidden placeholder staves and the
// printed widths agree; a musical rest by itself is never grounds for merging.
export function pairedLayout(doc,map){
  if(!doc.audiveris)return null;
  let lanes;try{lanes=assignments(doc,map);}catch{return null;}
  const piano=[lanes.right,lanes.left].filter(Boolean),runs=[];
  function visible(src,i){
    const b=src.part.bars[i];return b.width>0&&!staffValue(b.hidden,src.staff,false);
  }
  function placeholder(src,i){
    const b=src.part.bars[i];return !b.width&&staffValue(b.hidden,src.staff,false)&&!b.events.some(n=>n.staff===src.staff);
  }
  for(let i=0;i<lanes.solo.part.bars.length;i++){
    const role=visible(lanes.solo,i)&&piano.every(s=>placeholder(s,i))?"solo":placeholder(lanes.solo,i)&&piano.every(s=>visible(s,i))?"piano":null;
    if(!role)return null;
    if(runs.at(-1)?.role!==role)runs.push({role,bars:[]});runs.at(-1).bars.push(i);
  }
  if(!runs.length||runs.length%2)return null;
  const pairs=[];
  for(let i=0;i<runs.length;i+=2){
    const a=runs[i].role==="solo"?runs[i]:runs[i+1],b=runs[i].role==="piano"?runs[i]:runs[i+1];
    if(a.role!=="solo"||b.role!=="piano"||a.bars.length!==b.bars.length)return null;
    for(let j=0;j<a.bars.length;j++){
      const s=a.bars[j],p=b.bars[j],w=lanes.solo.part.bars[s].width;
      if(piano.some(src=>Math.abs(src.part.bars[p].width-w)>Math.max(3,w*.035)))return null;
      pairs.push({solo:s,right:p,left:p});
    }
  }
  return pairs;
}
function soloLine(notes){
  const melody=[];
  for(const n of [...notes].sort((a,b)=>a.beat-b.beat||b.pitch-a.pitch)){
    const prev=melody.at(-1);
    if(prev&&Math.abs(n.beat-prev.beat)<epsilon)continue;
    if(prev&&prev.beat+prev.duration>n.beat+epsilon)prev.duration=round(n.beat-prev.beat);
    melody.push({...n});
  }
  return melody;
}
function lineText(events){
  const chords=new Map();
  for(const n of [...events].sort((a,b)=>a.beat-b.beat||a.pitch-b.pitch)){
    const key=n.beat+"/"+n.duration;
    if(!chords.has(key))chords.set(key,{...n,names:new Set()});
    chords.get(key).names.add(n.spelling+(n.tied?"~":""));
  }
  return [...chords.values()].map(n=>n.beat+":"+[...n.names].join("+")+"/"+n.duration).join("  ");
}
export function musicXMLDraft(doc,map,fileName,{voice="",pair=false}={}){
  const lanes=assignments(doc,map),source=lanes.solo;
  const order=(pair&&pairedLayout(doc,map))||source.part.bars.map((_,i)=>({solo:i,right:i,left:i}));
  const settings=settingsFor(fileName);
  Object.assign(settings,{title:doc.title,composer:doc.composer,instrument:source.part.name,bpm:Math.max(25,Math.min(240,Math.round(doc.bpm)))});
  let reduced=false;
  const measures=order.map((indices,index)=>{
    const sb=source.part.bars[indices.solo],text={},shifts={},pianoClefs={},noteNotation={},barlines={};
    let extent=0,pageBreak=false,systemBreak=false;
    for(const role of parts){
      const src=lanes[role];
      if(!src){text[role]="";continue;}
      const b=src.part.bars[indices[role]],notes=b.events.filter(n=>n.staff===src.staff&&(role!=="solo"||!voice||n.voice===voice));
      extent=Math.max(extent,b.extent);pageBreak||=b.pageBreak;systemBreak||=b.systemBreak;
      if(role!=="solo"&&b.clefs[src.staff])pianoClefs[role]=b.clefs[src.staff];
      const initial=staffValue(b.initialShifts,src.staff,0);
      const changes=[...(b.shiftChanges.all||[]),...(b.shiftChanges[src.staff]||[])].sort((a,b)=>a.beat-b.beat);
      if(initial||changes.length)shifts[role]=[{beat:0,offset:initial},...changes];
      const line=role==="solo"?soloLine(notes):notes;
      if(role==="solo"&&(line.length<notes.length||line.some(n=>notes.find(q=>q.beat===n.beat&&q.pitch===n.pitch)?.duration>n.duration+epsilon)))reduced=true;
      text[role]=lineText(line);
      noteNotation[role]=line.map(({beat,duration,pitch,notation})=>({beat,duration,pitch,notation}));
      for(const mark of b.barlines){
        const edge=barlines[mark.location]??={};
        if(mark.repeat&&!edge.repeat)edge.repeat=mark.repeat;
        if(mark.repeat===edge.repeat&&mark.times!=null&&edge.times==null)edge.times=mark.times;
        if(mark.ending&&!edge.ending)edge.ending=mark.ending;
      }
    }
    const full=sb.meter[0]*4/sb.meter[1];
    const pickup=sb.implicit||!index&&extent>0&&extent<full-epsilon;
    const length=round(pickup&&extent?extent:Math.max(full,extent));
    if(length>64)throw Error("Measure "+(index+1)+" exceeds the 64-beat rehearsal limit. Check its duration in Audiveris.");
    return {number:sb.number,length,meter:sb.meter,fifths:staffValue(sb.keys,source.staff,0),clef:sb.clefs[source.staff]||"treble",text,shifts,pianoClefs,noteNotation,barlines,pageBreak,systemBreak};
  });
  if(!measures.some(m=>m.text.solo))throw Error("The selected solo voice contains no pitched notes.");
  if(!measures.some(m=>m.text.right||m.text.left))throw Error("The selected piano staves contain no pitched notes.");
  settings.clefs.solo=measures[0].clef;settings.fifths=measures[0].fifths;settings.meter=measures[0].meter;
  return {sourceFormat:"musicxml",engine:doc.audiveris?"Audiveris":"MusicXML",fileName,settings,measures,skipped:[],unread:[],
    sourceParts:Object.fromEntries(parts.map(role=>[role,lanes[role]?.label||"Unused"])),paired:!!pair,reduced,grace:doc.grace};
}
