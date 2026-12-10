import {glyphs} from "./glyphs.js";
import {clamp, keySignature, shiftedFifths, spellPitch} from "./music.js";

const round=n=>Math.round(n*100)/100;
const line=(x1,y1,x2,y2,extra="")=>`<line x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}" ${extra}/>`;
function glyph(name,x,y,height,width) {
  const g=glyphs[name], [l,b,r,t]=g.bounds;
  const sy=height/(t-b), sx=width ? width/(r-l) : sy;
  return `<path d="${g.d}" transform="translate(${round(x-l*sx)} ${round(y+t*sy)}) scale(${round(sx*10000)/10000} ${-round(sy*10000)/10000})" fill="currentColor"/>`;
}
function durationKind(duration) {
  const opts=[4,2,1,.5,.25,.125];
  for(const val of opts) for(const [factor,dots] of [[1,0],[1.5,1],[1.75,2],[2/3,0]])
    if(Math.abs(duration-val*factor)<.002)return {val,dots,triplet:factor===2/3};
  return {val:opts.find(x=>x<=duration+.001)||.125,dots:0};
}
function accGlyph(alt,x,y) {
  if(alt===2)return glyph("doubleSharp",x-1,y-4,8,8);
  if(alt===-2)return glyph("doubleFlat",x-3,y-13.5,17,10);
  return alt>0?glyph("sharp",x,y-10,19,7):alt<0?glyph("flat",x,y-13.5,17,6):glyph("natural",x,y-9,17,5.3);
}
function signatureMarkup(score,fifths,x,Y,firstSystem) {
  const clef=score.clef;
  let g=clef==="alto"||clef==="tenor"?glyph("cClef",x,Y+(clef==="tenor"?-8:0),32,24):
    clef==="bass"?glyph("bass",x,Y+1,27,26):glyph("treble",x,Y-12,59,23);
  x+=31;
  const keyOffset={bass:1,alto:.5,tenor:-.5,treble:0}[clef]??0;
  const sharpOffsets=[0,1.5,-.5,1,2.5,.5,2], flatOffsets=[2,.5,2.5,1,3,1.5,3.5];
  const offsets=fifths>=0?sharpOffsets:flatOffsets;
  for(let i=0;i<Math.abs(fifths);i++) {
    g+=accGlyph(Math.sign(fifths),x,Y+8*(offsets[i]+keyOffset));
    x+=8;
  }
  if(firstSystem) {
    x+=2;
    g+=`<g class="meter-text" text-anchor="middle"><text x="${x+7}" y="${Y+14.5}">${score.meter[0]}</text><text x="${x+7}" y="${Y+30.5}">${score.meter[1]}</text></g>`;
    x+=19;
  }
  return g;
}
function barNotation(bar,fifths,transpose,clef) {
  const key=keySignature(fifths), accidental=new Map();
  const base={bass:18,alto:24,tenor:22,treble:30}[clef]??30;
  return bar.notes.map(n=>{
    const k=durationKind(n.duration);
    if(n.pitch==null)return {...n,...k,coord:0,sign:null};
    const pitch=spellPitch((n.writtenPitch??n.pitch)+transpose,fifths,transpose?null:n.spelling);
    const before=accidental.get(pitch.diatonic)??key[pitch.letter];
    accidental.set(pitch.diatonic,pitch.alt);
    return {...n,...k,coord:(pitch.diatonic-base)*4,sign:before!==pitch.alt && !n.tied?pitch.alt:null};
  });
}
function groupNotes(notes,start,beatUnit) {
  const groups=[];let group=[];
  const flush=()=>{if(group.length)groups.push(group);group=[];};
  for(const n of notes) {
    if(n.pitch==null || n.val>=1) {flush();continue;}
    const bucket=Math.floor((n.beat-start+.0002)/beatUnit);
    if(group.length && group[0].bucket!==bucket)flush();
    n.bucket=bucket;group.push(n);
  }
  flush();return groups;
}
function stemAndBeams(group, up) {
  const dir=up?-1:1, sx=n=>n.x+(up?4.4:-4.4);
  const ys=group.map(n=>n.y);
  const first=group[0], last=group[group.length-1];
  const slope=clamp((last.y-first.y)*.20,-5,5);
  const edge=(up?Math.min(...ys):Math.max(...ys))+dir*25;
  const tip=n=>edge+(group.length===1?0:slope*((n.x-first.x)/Math.max(1,last.x-first.x)-.5));
  let g="";
  for(const n of group) g+=line(sx(n),n.y,sx(n),tip(n),'stroke="currentColor" stroke-width="1.25"');
  const flags=n=>Math.max(0,Math.round(Math.log2(1/n.val)));
  if(group.length===1) {
    for(let j=0;j<flags(first);j++) {
      const x=sx(first),y=tip(first)-dir*j*4.3;
      g+=`<path d="M ${x} ${y} q 1 ${-dir*5} 5 ${-dir*7} q 6 ${-dir*6} 1 ${-dir*13} q 3 ${dir*8} -3 ${dir*11} q -3 ${dir*2} -3 ${dir*3} Z" fill="currentColor"/>`;
    }
  } else {
    const beam=(x1,y1,x2,y2)=>`<path d="M${x1} ${y1} L${x2} ${y2} l0 ${-dir*3.4} L${x1} ${y1-dir*3.4} Z" fill="currentColor"/>`;
    g+=beam(sx(first),tip(first),sx(last),tip(last));
    const max=Math.max(...group.map(flags));
    for(let j=2;j<=max;j++) {
      for(let i=0;i<group.length;i++) {
        const n=group[i];if(flags(n)<j)continue;
        const right=group[i+1],left=group[i-1], y=tip(n)-dir*(j-1)*5;
        if(right && flags(right)>=j)g+=beam(sx(n),y,sx(right),tip(right)-dir*(j-1)*5);
        else if(!left || flags(left)<j){const z=right?7:-7;g+=beam(sx(n),y,sx(n)+z,y+slope*z/Math.max(1,last.x-first.x));}
      }
    }
    if(group.some(n=>n.triplet))g+=`<text x="${(first.x+last.x)/2}" y="${edge+(up?-5:13)}" text-anchor="middle" font-size="11">3</text>`;
  }
  return g;
}
function paintBar(score,bar,notes,x,width,Y,startPad) {
  const bottom=Y+32, pad=12+startPad, right=x+width-11;
  const weight=notes.map(n=>Math.max(.6,Math.sqrt(n.duration))+(n.sign==null?0:.30));
  const units=weight.reduce((a,b)=>a+b,0);
  let pos=x+pad, available=width-pad-6;
  const g=[];
  notes.forEach((n,i)=>{
    n.x=round(pos+Math.min(8,available/units*.22)+(n.sign!==null?3:0));
    n.y=bottom-n.coord;
    pos+=available*weight[i]/units;
  });
  const grouped=new Set();
  const beamUnit=score.meter[1]===8 && score.meter[0]%3===0?1.5:1;
  const groups=groupNotes(notes,bar.start,beamUnit);
  for(const group of groups) {
    for(const n of group)grouped.add(n);
    g.push(stemAndBeams(group,group.reduce((s,n)=>s+n.y,0)/group.length>Y+16));
  }
  for(const n of notes) {
    if(n.pitch==null) {
      const entire=notes.length===1 && bar.length===score.meter[0]*4/score.meter[1];
      const name=entire || n.val===4?"restWhole":n.val===2?"restHalf":n.val===1?"restQuarter":n.val===.5?"rest8":n.val===.25?"rest16":"rest32";
      if(entire)n.x=(x+startPad+right)/2;
      const sizes={restWhole:[Y+8,4,10],restHalf:[Y+12,4,10],restQuarter:[Y+4,25,8],rest8:[Y+8,16,9],rest16:[Y+4,24,10],rest32:[Y,30,12]};
      const [y,h,w]=sizes[name];
      g.push(glyph(name,n.x-4,y,h,w));
      if(!entire)for(let j=0;j<n.dots;j++)g.push(`<circle cx="${n.x+9+j*4}" cy="${Y+12}" r="1.3" fill="currentColor"/>`);
      continue;
    }
    for(let y=bottom+8;y<=n.y+.01;y+=8)g.push(line(n.x-7,y,n.x+7,y,'stroke="currentColor" stroke-width=".95"'));
    for(let y=Y-8;y>=n.y-.01;y-=8)g.push(line(n.x-7,y,n.x+7,y,'stroke="currentColor" stroke-width=".95"'));
    if(n.sign!==null)g.push(accGlyph(n.sign,n.x-14,n.y));
    const whole=n.val>=4, open=n.val>=2;
    g.push(`<g class="written-note" data-note="${bar.index}-${n.index}"><ellipse cx="${n.x}" cy="${n.y}" rx="${whole?6.2:4.75}" ry="3.35" transform="rotate(${whole?8:-20} ${n.x} ${n.y})" fill="currentColor"/>`);
    if(open)g.push(`<ellipse cx="${n.x}" cy="${n.y}" rx="${whole?2.7:3.45}" ry="1.55" transform="rotate(${whole?48:-28} ${n.x} ${n.y})" fill="var(--paper)"/>`);
    g.push("</g>");
    for(let j=0;j<n.dots;j++){
      const off=Math.round(n.coord/4)%2===0? -3.5:0;
      g.push(`<circle cx="${n.x+8+j*4.5}" cy="${n.y+off}" r="1.35" fill="currentColor"/>`);
    }
    if(!whole && !grouped.has(n))g.push(stemAndBeams([n],n.y>Y+16));
  }
  return g.join("");
}
export function engrave(score,track,transpose,actualWidth,annotations={}) {
  const W=clamp(Math.round(actualWidth)||820,218,1250);
  const signatureWidth=f=>36+Math.abs(f)*8;
  const prepared=track.bars.map(b=>{
    const source=score.bars[b.index],clef=source.clef??score.clef,meter=source.meter??score.meter;
    const f=shiftedFifths(source.fifths??score.fifths,transpose),data=barNotation(b,f,transpose,clef);
    const need=Math.max(W<460?85:120,22+data.reduce((n,v)=>n+(v.val<1?14:20)+(v.sign!==null?8:0),0));
    return {b,data,need,f,clef,meter};
  });
  const systems=[];let row=[],used=0;
  for(const b of prepared) {
    const head=signatureWidth(b.f)+(systems.length===0?24:3);
    if(row.length && (used+b.need+head>W || row.length>=4||row[0].f!==b.f||row[0].clef!==b.clef||row[0].meter.join("/")!==b.meter.join("/"))){systems.push(row);row=[];used=0;}
    row.push(b);used+=b.need;
  }
  if(row.length)systems.push(row);
  const prevAnchors=new Map();
  const panels=systems.map((items,si)=>{
    const all=items.flatMap(m=>m.data).filter(n=>n.pitch!=null);
    const Y=clamp(Math.max(40,...all.map(n=>n.coord-16)),40,100);
    const H=Math.max(Y+69,...all.map(n=>Y+64-n.coord));
    const {f,clef,meter}=items[0],showMeter=si===0||systems[si-1][0].meter.join("/")!==meter.join("/");
    const staff={clef,meter},head=signatureWidth(f)+(showMeter?24:3), weight=items.reduce((sum,m)=>sum+m.need,0);
    let x=0;
    const out=[];
    items.forEach(({b,data,need},j)=>{
      const pad=j===0?head:0;
      const width=pad+(W-head-2)*need/weight;
      const note=annotations[b.index+1];
      out.push(`<g class="measure" data-measure="${b.index}" tabindex="0" role="button" aria-label="Measure ${b.index+1}${note?", annotated":""}"><rect class="measure-shade" x="${round(x+.5)}" y="6" width="${round(width-1)}" height="${H-12}" rx="4"/><text class="bar-number" x="${round(x+(j===0?2:7))}" y="${Y-21}">${b.index+1}${note?" •":""}</text>`);
      for(let k=0;k<5;k++)out.push(line(x,Y+k*8,x+width,Y+k*8,'stroke="currentColor" stroke-opacity=".68" stroke-width=".75"'));
      if(j===0)out.push(signatureMarkup(staff,f,x+1,Y,showMeter));
      out.push(paintBar(staff,b,data,x,width,Y,pad));
      const end=x+width;
      out.push(line(end,Y,end,Y+32,'stroke="currentColor" stroke-width="1"'));
      if(b.index===track.bars.length-1)out.push(line(end-3,Y,end-3,Y+32,'stroke="currentColor" stroke-width="2.6"'));
      out.push("</g>");
      data.forEach(n=>{if(n.pitch!=null)prevAnchors.set(n.beat,{x:n.x,y:n.y,end:n.beat+n.duration,tied:n.tied,index:si,pitch:n.pitch});});
      x+=width;
    });
    return {Y,H,out,extra:[]};
  });
  let prior=null;
  const arc=(x1,x2,y)=>`<path d="M${round(x1)} ${round(y)} Q${round((x1+x2)/2)} ${round(y+9)} ${round(x2)} ${round(y)} Q${round((x1+x2)/2)} ${round(y+12)} ${round(x1)} ${round(y)}" fill="currentColor" pointer-events="none"/>`;
  for(const [beat,a] of prevAnchors){
    if(a.tied&&prior&&prior.pitch===a.pitch&&Math.abs(prior.end-beat)<.002){
      if(a.index===prior.index)panels[a.index].extra.push(arc(prior.x+3,a.x-3,a.y+6));
      else {panels[prior.index].extra.push(arc(prior.x+3,W-2,prior.y+6));panels[a.index].extra.push(arc(Math.max(0,a.x-19),a.x-3,a.y+6));}
    }prior=a;
  }
  return panels.map(p=>`<svg class="staff-system" viewBox="0 0 ${W} ${p.H}" aria-label="Solo staff" preserveAspectRatio="xMinYMin meet">${p.out.join("")}${p.extra.join("")}</svg>`).join("");
}
