import {symbolFonts} from "./omr-symbols.js";
// Staff positions, pitches and note values are measured independently on each printed staff.
const median = xs => [...xs].sort((a,b)=>a-b)[Math.floor(xs.length/2)];
const clamp = (x,a,b) => Math.max(a,Math.min(b,x));
const roles=["solo","right","left"];

function paper(gray,w,h) {
  const histogram=new Uint32Array(256);
  for(let i=0;i<gray.length;i+=4)histogram[gray[i]]++;
  let sum=0,n=0;
  for(let i=0;i<256;i++){sum+=i*histogram[i];n+=histogram[i];}
  let mass=0,inkSum=0,best=0,threshold=185;
  for(let i=0;i<255;i++){
    mass+=histogram[i];inkSum+=i*histogram[i];
    if(!mass||mass===n)continue;
    const diff=inkSum/mass-(sum-inkSum)/(n-mass),v=mass*(n-mass)*diff*diff;
    if(v>best){best=v;threshold=i;}
  }
  threshold=clamp(Math.round(threshold+(250-threshold)*.47),135,224);
  const bits=new Uint8Array(w*h);
  for(let i=0;i<bits.length;i++)bits[i]=gray[i]<=threshold?1:0;
  const samples=[];
  for(let x=Math.floor(.04*w);x<.96*w;x+=13){
    for(let y=0;y<h;y++)if(bits[y*w+x])samples.push([x-w/2,y]);
  }
  function strength(slope) {
    const rows=new Uint16Array(h);for(const [x,y] of samples){const py=Math.round(y-slope*x);if(py>=0&&py<h)rows[py]++;}
    let power=0;for(const r of rows)power+=r*r*r;
    return power;
  }
  let slope=0, strongest=strength(0);
  for(let k=-7;k<=7;k++){const t=k*.005;const power=strength(t);if(power>strongest){slope=t;strongest=power;}}
  const coarse=slope;
  for(let k=-5;k<=5;k++){const t=coarse+k*.0009;const power=strength(t);if(power>strongest){slope=t;strongest=power;}}
  if(Math.abs(slope)<.0005)return {bits,slope:0};
  const out=new Uint8Array(w*h);
  for(let x=0;x<w;x++){const dy=Math.round(slope*(x-w/2));for(let y=Math.max(0,-dy);y<Math.min(h,h-dy);y++)out[y*w+x]=bits[(y+dy)*w+x];}
  return {bits:out,slope};
}

function bands(values,threshold) {
  const out=[];
  for(let i=0;i<values.length;){
    if(values[i]<threshold){i++;continue;}
    const start=i;let total=0,weighted=0;
    while(i<values.length&&values[i]>=threshold){total+=values[i];weighted+=i*values[i];i++;}
    out.push({mid:weighted/total,start,end:i-1});
  }
  return out;
}

function findStaffs(bits,w,h) {
  const rows=new Uint16Array(h);
  for(let y=0;y<h;y++){let count=0;for(let x=0;x<w;x+=2)count+=bits[y*w+x];rows[y]=count;}
  const lines=bands(rows,w*.145);
  const groups=[];
  for(let i=0;i<lines.length;i++){
    let best=null;
    for(let j=i+4;j<Math.min(i+11,lines.length);j++){
      const gap=(lines[j].mid-lines[i].mid)/4;if(gap<3.2||gap>w*.032)continue;
      let last=i,error=0;const selected=[lines[i]];
      for(let k=1;k<4;k++){
        const target=lines[i].mid+k*gap,tol=Math.max(2.1,gap*.17);
        let match=-1,min=tol;
        for(let t=last+1;t<j;t++){const e=Math.abs(lines[t].mid-target);if(e<min){min=e;match=t;}}
        if(match<0)break;
        selected.push(lines[match]);last=match;error+=min/gap;
      }
      if(selected.length===4&&(!best||error<best.error)){selected.push(lines[j]);best={selected,last:j,error};}
    }
    if(!best)continue;
    const centers=best.selected.map(s=>s.mid),sp=(centers[4]-centers[0])/4;
    const presence=new Uint8Array(w);
    for(let x=0;x<w;x++){
      let hits=0;
      for(const line of best.selected){
        let dark=0;for(let y=line.start;y<=line.end;y++)dark|=bits[y*w+x];
        hits+=dark;
      }
      presence[x]=hits>=3;
    }
    const active=[];for(let x=0;x<w;x++)if(presence[x])active.push(x);
    if(active.length<w*.27)continue;
    const runs=bands(presence,.5).filter(r=>r.end-r.start>Math.max(8,sp));
    if(!runs.length)continue;
    groups.push({top:centers[0],bottom:centers[4],sp,lines:centers,left:runs[0].start,right:runs.at(-1).end});
    i=best.last;
  }
  return groups;
}

function barEdges(staffs,at) {
  const lo=Math.round(median(staffs.map(s=>s.left))),hi=Math.round(median(staffs.map(s=>s.right)));
  const sp=median(staffs.map(s=>s.sp)),points=[];
  for(const s of staffs) {
    const strength=new Float32Array(hi-lo+1);
    for(let x=lo;x<=hi;x++){
      let count=0, n=0;
      for(let y=Math.ceil(s.top);y<=s.bottom;y++){count+=at(x,y);n++;}
      strength[x-lo]=count/n;
    }
    points.push(bands(strength,.92).map(g=>g.mid+lo));
  }
  const xs=[];
  const [,right,left]=staffs;
  for(const x of points[1]){
    if(x<lo+3*sp||x>hi-sp)continue;
    if(!points[2].some(v=>Math.abs(x-v)<.38*sp))continue;
    const soloBar=points[0].some(v=>Math.abs(x-v)<.38*sp);
    let isolated=0;
    for(const s of staffs){
      let clear=0,count=0;
      for(let y=Math.ceil(s.top+.18*s.sp);y<s.bottom;y++){
        if(s.lines.some(l=>Math.abs(y-l)<.15*s.sp))continue;
        const dx=.35*s.sp;clear+=!at(x-dx,y)&&!at(x+dx,y);count++;
      }
      if(clear/count>.79)isolated++;
    }
    let bridge=0,n=0;
    for(let y=Math.ceil(right.bottom+.3*sp);y<left.top-.3*sp;y++){bridge+=Math.max(at(x,y),at(x-1,y),at(x+1,y));n++;}
    if((soloBar&&isolated>=2)||(n&&bridge/n>.83))xs.push(x);
  }
  const edges=[lo];
  for(const x of xs){if(x-edges.at(-1)>2.3*sp)edges.push(x);}
  if(hi-edges.at(-1)<2.3*sp&&edges.length>1)edges.pop();
  edges.push(hi);return edges;
}

function staffPrefix(staff,end,at) {
  const {left,top,bottom,sp}=staff,limit=Math.min(end,left+sp*20);
  const occupied=new Uint16Array(Math.ceil(limit-left)+1);
  for(let i=0;i<occupied.length;i++){
    const x=left+i;
    for(let y=Math.round(top-sp);y<=bottom+sp;y++){
      if(staff.lines.some(v=>Math.abs(y-v)<Math.max(1.2,sp*.12)))continue;
      occupied[i]+=at(x,y);
    }
  }
  const segments=bands(occupied,Math.max(2,sp*.14));
  const clef=segments.find(g=>g.end>sp*1.35 && g.start<sp*3.3);
  if(!clef)return left+.6*sp;
  return Math.max(left+sp*3.15,left+clef.end+.35*sp);
}

function nearbyStem(x,y,sp,at){
  let best=null;
  for(const dir of [-1,1]){
    for(let offset=.40;offset<=.84;offset+=Math.max(.055,.85/sp)){
      const sx=Math.round(x-dir*offset*sp);
      let last=y,misses=0;
      for(let d=.28*sp;d<sp*11;d++){
        const sy=Math.round(y+dir*d);
        if(at(sx,sy)){last=sy;misses=0;}else if(++misses>Math.max(1,sp*.14))break;
      }
      const length=Math.abs(last-y)/sp;
      if(length>=1.85&&(!best||length>best.length))best={x:sx,tip:last,dir,length};
    }
  }
  return best;
}
function flags(stem,sp,at,staff){
  if(!stem)return 0;
  let best=0;
  for(const side of [-1,1]){
    const rows=[];
    for(let i=0;i<Math.round(sp*1.65);i++){
      const y=stem.tip-stem.dir*i;
      let n=0, ink=0;
      for(let f=.26;f<=.90;f+=.13){n++;ink+=at(stem.x+side*sp*f,y);}
      rows.push(staff.lines.some(v=>Math.abs(v-y)<Math.max(1.1,.13*sp))?0:ink/n);
    }
    const hits=bands(rows,.70).filter(b=>b.end-b.start+1>=Math.max(1,.16*sp)&&b.start<sp*1.15);
    const strokes=[];for(const hit of hits){
      const prev=strokes.at(-1);
      if(prev&&hit.start-prev.end-1<=.31*sp)prev.end=hit.end;else strokes.push({...hit});
    }
    if(strokes[0]?.start<=.45*sp)best=Math.max(best,Math.min(3,strokes.length));
  }
  if(!best&&stem.length>2.5){
    let ink=0;
    for(let d=.27;d<1.52;d+=.13){
      const y=stem.tip-stem.dir*d*sp;
      if(staff.lines.some(l=>Math.abs(l-y)<.16*sp))continue;
      if([.26,.43,.60].filter(f=>at(stem.x+f*sp,y)).length>=2)ink++;
    }
    if(ink>=3)best=1;
  }
  return best;
}

// Compare both the printed ink and the intervening white space. This separates the
// hole in a half note from two adjacent black heads, even on a staff line.
const headMasks={blackHead:[],openHead:[],wholeHead:[]};
for(const font of symbolFonts){
  for(const name of ["blackHead","openHead","wholeHead"]){
    const glyph=font[name], points=[];
    const nx=glyph.rows[0].length, ny=glyph.rows.length;
    for(let j=-2;j<ny+2;j++)for(let i=-2;i<nx+2;i++){
      const dx=((i+.5)/nx-.5)*glyph.w,dy=((j+.5)/ny-.5)*glyph.h;
      if(Math.abs(dx)>.44&&Math.abs(dy)>.48)continue; // a stem can meet the head here
      points.push([dx,dy,glyph.rows[j]?.[i]==="#"?1:0]);
    }
    headMasks[name].push(points);
  }
}
function matchHead(name,x,y,sp,staff,at,widthScale=1) {
  let best=0;
  for(const mask of headMasks[name]){
    let ink=0,white=0,nInk=0,nWhite=0;
    for(const [dx,dy,expected] of mask){
      const yy=y+sp*dy;
      if(Math.abs((yy-staff.bottom)/sp-Math.round((yy-staff.bottom)/sp))<Math.max(.10,1.05/sp))continue;
      const pixel=at(x+dx*sp*widthScale,yy);
      if(expected){nInk++;ink+=pixel;}else{nWhite++;white+=1-pixel;}
    }
    if(nInk&&nWhite)best=Math.max(best,.49*ink/nInk+.51*white/nWhite);
  }
  return best;
}
function dotAfter(x,y,staff,at) {
  const sp=staff.sp;
  for(const dy of [0,-.5]){
    for(const dx of [1.02,1.23,1.43]){
      const cx=x+dx*sp,cy=y+dy*sp;
      if(staff.lines.some(v=>Math.abs(cy-v)<.2*sp))continue;
      if(!at(cx,cy)||!at(cx+.08*sp,cy)||!at(cx,cy-.08*sp))continue;
      const blank=[[.33,0],[-.33,0],[0,.31],[0,-.31],[.24,.23],[-.24,-.23]].filter(([a,b])=>!at(cx+a*sp,cy+b*sp)).length;
      if(blank>=5)return true;
    }
  }
  return false;
}
function findHeads(staff,left,right,at) {
  const {sp,bottom}=staff, found=[];
  for(let step=-8;step<=16;step++){
    const y=bottom-step*sp/2;
    if(y<staff.minY||y>staff.maxY)continue;
    for(let x=Math.ceil(left+.55*sp);x<=right-.55*sp;x+=Math.max(1,Math.floor(sp/9))){
      if(!at(x-.32*sp,y-.22*sp)&&!at(x+.32*sp,y+.22*sp)&&
         !at(x-.32*sp,y+.23*sp)&&!at(x+.30*sp,y-.23*sp)&&
         !at(x-.45*sp,y+.16*sp)&&!at(x+.45*sp,y-.16*sp)&&
         !at(x-.62*sp,y+.18*sp)&&!at(x+.62*sp,y-.18*sp))continue;
      const stem=nearbyStem(x,y,sp,at);
      let duration,quality;
      const whole=matchHead("wholeHead",x,y,sp,staff,at);
      if(stem){
        const black=matchHead("blackHead",x,y,sp,staff,at),open=matchHead("openHead",x,y,sp,staff,at);
        duration=black>open?1:2;quality=Math.max(black,open);
        if(whole>.815&&whole>quality+.055){duration=4;quality=whole;}
        else if(quality<.76){
          // Heavy engraving on cue-sized staves can spread a black head
          // horizontally. Require stronger evidence for this second fit.
          if(black<.66)continue;
          quality=matchHead("blackHead",x,y,sp,staff,at,1.20);
          if(quality<.83)continue;
          duration=1;
        }
      }else{
        duration=4;quality=whole;if(quality<.805)continue;
      }
      if(duration===1){
        let beam=false;
        for(const dy of [-.30,-.16,.16,.30]){
          const yy=y+dy*sp;if(staff.lines.some(l=>Math.abs(l-yy)<Math.max(1.6,.15*sp)))continue;
          if([-1,1].some(sign=>[.82,1.04,1.25,1.46,1.67].every(dx=>at(x+sign*dx*sp,yy)))){beam=true;break;}
        }
        if(beam)continue;
      }
      found.push({x,y,step,quality,duration,stem});
    }
  }
  const heads=[];
  for(const h of found.sort((a,b)=>b.quality-a.quality)){
    if(heads.some(n=>Math.abs(n.x-h.x)<sp*.9&&Math.abs(n.step-h.step)<2))continue;
    if(h.stem&&h.duration===1)h.duration/=2**flags(h.stem,sp,at,staff);
    if(dotAfter(h.x,h.y,staff,at))h.duration*=1.5;
    heads.push(h);
  }
  return heads.sort((a,b)=>a.x-b.x);
}

function groupHeads(notes,sp){
  const groups=[];
  for(const h of notes){
    let g=groups.at(-1);
    const sameStem=g&&h.stem&&g.notes.some(n=>n.stem&&Math.abs(h.stem.x-n.stem.x)<.18*sp&&h.stem.dir===n.stem.dir);
    if(!g||(h.x-g.x>sp*.72&&!sameStem)){g={x:h.x,notes:[]};groups.push(g);}
    g.notes.push(h);
  }
  for(const g of groups){
    g.duration=median(g.notes.map(h=>h.duration));
    g.x=median(g.notes.map(h=>h.x));
  }
  return groups;
}


function symbolColumns(staff,start,end,at,accidentals=false) {
  const {sp,bottom,top}=staff,margin=(accidentals?3.5:1.5)*sp;
  const low=Math.ceil(Math.max(staff.minY,top-margin)),high=Math.floor(Math.min(staff.maxY,bottom+margin));
  const lo=Math.ceil(start+sp*.3),hi=Math.floor(end-sp*.30),cols=new Uint16Array(Math.max(0,hi-lo+1));
  const lineMargin=accidentals?Math.max(1.6,sp*.16):Math.max(1.25,sp*.12);
  const isLine=y=>staff.lines.some(v=>Math.abs(y-v)<lineMargin);
  for(let y=low;y<=high;y++){
    if(isLine(y))continue;
    for(let x=lo;x<=hi;x++)cols[x-lo]+=at(x,y);
  }
  const runs=bands(cols,Math.max(1,sp*(accidentals?.20:.13))),merged=[];
  for(const r of runs){const last=merged.at(-1);
    if(!accidentals&&last&&r.start-last.end<=Math.max(1.5,sp*.16))last.end=r.end;else merged.push({...r});
  }
  const shapes=[];
  for(const r of merged){
    const l=r.start+lo,rgt=r.end+lo,width=rgt-l+1;
    if(width<.32*sp||width>2.25*sp)continue;
    let t=high,b=low,count=0;
    for(let y=low;y<=high;y++){
      if(isLine(y))continue;let ink=0;for(let x=l;x<=rgt;x++)ink+=at(x,y);
      if(ink){t=Math.min(t,y);b=y;count+=ink;}
    }
    if(count>sp*.2)shapes.push({l,r:rgt,t,b,width,height:b-t+1,x:(l+rgt)/2,count});
  }
  return shapes;
}
// Dark scans broaden the prongs and crossbars of accidentals. Compare with a
// one-sample ink expansion as well as the ordinary engraved outline.
const accidentalMasks={};
for(const name of ["flat","natural","sharp"]){
  accidentalMasks[name]=symbolFonts.flatMap(font=>{
    const rows=font[name].rows;
    const bold=rows.map((row,y)=>Array.from(row,(v,x)=>
      v==="#"||row[x-1]==="#"||row[x+1]==="#"||rows[y-1]?.[x]==="#"||rows[y+1]?.[x]==="#"?"#":".").join(""));
    return [rows,bold];
  });
}
function glyphFit(shape,name,staff,at,matchPrint=false) {
  let best=0;
  const masks=matchPrint?accidentalMasks[name]:symbolFonts.map(font=>font[name].rows);
  for(const rows of masks){
    const h=rows.length,w=rows[0].length;
    let ni=0,nw=0,ink=0,blank=0;
    for(let j=0;j<h;j++){
      const y=shape.t+((j+.5)/h)*shape.height-.5;
      if(staff.lines.some(l=>Math.abs(y-l)<Math.max(1.25,staff.sp*.12)))continue;
      for(let i=0;i<w;i++){
        const v=at(shape.l+((i+.5)/w)*shape.width-.5,y);
        if(rows[j][i]==="#"){ni++;ink+=v;}else{nw++;blank+=1-v;}
      }
    }
    if(ni&&nw)best=Math.max(best,.5*ink/ni+.5*blank/nw);
  }
  return best;
}
// A half note encloses a patch of paper. A staff line may split that patch
// in two. Look for either enclosed region at the pitch indicated by the sign.
function hasHeadOpening(x,y,sp,at){
  const rx=Math.ceil(.84*sp),ry=Math.ceil(.65*sp),w=2*rx+1,h=2*ry+1;
  const left=Math.round(x)-rx,top=Math.round(y)-ry,seen=new Uint8Array(w*h);
  for(let cy=Math.ceil(ry-.30*sp);cy<=ry+.30*sp;cy++){
    for(let cx=Math.ceil(rx-.29*sp);cx<=rx+.29*sp;cx++){
      const seed=cy*w+cx;
      if(seen[seed]||at(left+cx,top+cy))continue;
      const todo=[seed];seen[seed]=1;let enclosed=true,count=0;
      while(todo.length){
        const k=todo.pop(),px=k%w,py=Math.floor(k/w);count++;
        if(!px||px===w-1||!py||py===h-1){enclosed=false;continue;}
        for(const j of [k-w,k+w,k-1,k+1]){
          if(seen[j]||at(left+j%w,top+Math.floor(j/w)))continue;
          seen[j]=1;todo.push(j);
        }
      }
      if(enclosed&&count>=Math.max(2,.018*sp*sp))return true;
    }
  }
  return false;
}
function openHeadAtSign(shape,y,staff,at){
  const sp=staff.sp,step=Math.round(2*(staff.bottom-y)/sp),line=staff.bottom-step*sp/2;
  if(line<staff.minY||line>staff.maxY)return null;
  let best=null;
  for(let x=Math.ceil(shape.r+.45*sp);x<=shape.r+2.1*sp;x++){
    const stem=nearbyStem(x,line,sp,at);
    if(!stem)continue;
    const score=matchHead("openHead",x,line,sp,staff,at);
    if(score<.63||score<=(best?.quality??0)||!hasHeadOpening(x,line,sp,at))continue;
    best={x,y:line,step,quality:score,duration:dotAfter(x,line,staff,at)?3:2,stem};
  }
  return best;
}
function matchAccidentals(heads,staff,shapes,at){
  const sp=staff.sp,assignments=new Map();
  // An accidental can itself resemble a stemmed note. Identify its complete
  // outline and the note to its right before grouping heads into attacks.
  for(const shape of shapes){
    if(shape.height<1.1*sp||shape.height>4.1*sp||shape.width>1.95*sp)continue;
    let best=null;
    for(const [name,alter] of [["flat",-1],["natural",0],["sharp",1]]){
      const matching=symbolFonts.map(f=>f[name]).filter(g=>Math.abs(shape.height/sp-g.h)<1.05);
      if(!matching.length)continue;
      const glyph=matching.sort((a,b)=>
        (Math.abs(shape.width/sp-a.w)+Math.abs(shape.height/sp-a.h))-
        (Math.abs(shape.width/sp-b.w)+Math.abs(shape.height/sp-b.h)))[0];
      const score=glyphFit(shape,name,staff,at,true);
      if(score>.78&&(!best||score>best.score)){
        best={score,alter,y:shape.t+glyph.anchorY*shape.height};
      }
    }
    if(!best)continue;
    const following=heads.filter(h=>h.x-shape.r>=.35*sp&&h.x-shape.r<=2.70*sp&&Math.abs(h.y-best.y)<.39*sp);
    let head=following.sort((a,b)=>Math.abs(a.y-best.y)-Math.abs(b.y-best.y)||a.x-b.x)[0];
    if(!head){
      head=openHeadAtSign(shape,best.y,staff,at);
      if(!head)continue;
      heads.push(head);
    }
    if(best.score>(assignments.get(head)?.score??0))assignments.set(head,{...best,shape});
  }
  const ink=[...assignments.values()].map(a=>a.shape),written=new Map();
  const onSign=(x,y)=>ink.some(s=>x>=s.l&&x<=s.r&&y>=s.t&&y<=s.b);
  const notes=heads.filter(h=>!onSign(h.x,h.y)).sort((a,b)=>a.x-b.x);
  for(const head of notes){
    const sign=assignments.get(head);
    if(sign){
      written.set(head.step,sign.alter);
      if(head.stem&&head.duration<2&&hasHeadOpening(head.x,head.y,sp,at)){
        head.duration=dotAfter(head.x,head.y,staff,at)?3:2;
      }
    }
    if(written.has(head.step))head.alter=written.get(head.step);
  }
  return {notes,onSign};
}
function addPrintedSymbols(heads,staff,from,end,at,length) {
  const sp=staff.sp;
  const shapes=symbolColumns(staff,from,end,at);
  const signs=[...shapes,...symbolColumns(staff,from,end,at,true)];
  const {notes,onSign}=matchAccidentals(heads,staff,signs,at);
  const groups=groupHeads(notes,sp);
  for(const shape of shapes){
    if(onSign(shape.x,(shape.t+shape.b)/2))continue;
    if(groups.some(g=>Math.abs(g.x-shape.x)<=.56*sp+shape.width/2))continue;
    let duration=0;
    const height=shape.height/sp,width=shape.width/sp;
    if(width>.72&&width<1.82&&height>.17&&height<.72&&shape.count/(shape.width*shape.height)>.69){
      if(Math.abs(shape.t-(staff.top+sp))<.28*sp)duration=length;
      else if(Math.abs(shape.b-(staff.top+2*sp))<.30*sp)duration=2;
    }else if(width>.42&&width<1.85&&height>1.03&&height<3.8&&Math.abs((shape.b+shape.t)/2-(staff.top+2*sp))<1.1*sp){
      let best=.78;
      for(const [name,value] of [["quarterRest",1],["eighthRest",.5],["sixteenthRest",.25]]){
        if(Math.abs(height-symbolFonts[1][name].h)>.74)continue;
        const q=glyphFit(shape,name,staff,at);if(q>best){best=q;duration=value;}
      }
    }
    if(duration)groups.push({x:shape.x,notes:[],duration,rest:true});
  }
  return groups.sort((a,b)=>a.x-b.x);
}


function digitIn(box,staff,at,allowed){
  let best=null;
  for(const n of allowed){const score=glyphFit(box,"digit"+n,staff,at);
    if(!best||score>best.score)best={n,score};}
  return best;
}
function boxBetween(shape,staff,at,top,bottom){
  let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
  for(let y=Math.ceil(top);y<=bottom;y++){
    if(staff.lines.some(v=>Math.abs(v-y)<Math.max(1.15,staff.sp*.11)))continue;
    for(let x=shape.l;x<=shape.r;x++)if(at(x,y)){l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=y;}
  }
  return l<=r?{l,t,r,b,width:r-l+1,height:b-t+1}:null;
}
const keyPositions={flat:[2,.5,2.5,1,3,1.5,3.5],sharp:[0,1.5,-.5,1,2.5,.5,2]};
const keyModels={};
for(const kind of ["flat","sharp"]){
  keyModels[kind]=symbolFonts.map(font=>{
    const g=font[kind],pts=[],h=g.rows.length,w=g.rows[0].length;
    for(let y=-1;y<=h;y+=Math.max(1,Math.floor(h/22)))for(let x=-1;x<=w;x+=Math.max(1,Math.floor(w/11))){
      pts.push([(x+.5)/w,(y+.5)/h-g.anchorY,g.rows[y]?.[x]==="#"]);
    }
    return {...g,pts};
  });
}
// Fit the glyph at its conventional pitch rather than splitting ink columns.
// This also works when tightly spaced flat signs overlap in projection.
function findKeyGlyph(s,at,kind,y,lo,hi,end){
  const sp=s.sp;let best=null;
  for(const g of keyModels[kind])for(const height of [.94,1.04,1.11])for(const width of [.91,1.04]){
    const w=g.w*sp*width,h=g.h*sp*height,limit=Math.min(hi,end-w);
    if(limit<lo)continue;
    for(const dy of [-.07,.035]){
      const ink=[],paper=[];
      for(const [a,b,k] of g.pts){
        const yy=y+dy*sp+b*h;
        if(!s.lines.some(l=>Math.abs(l-yy)<sp*.13))(k?ink:paper).push([a*w,yy]);
      }
      if(!ink.length||!paper.length)continue;
      for(let x=Math.round(lo);x<=limit;x+=Math.max(1,Math.floor(sp*.1))){
        let dark=0,light=0;for(const [dx,yy] of ink)dark+=at(x+dx,yy);
        if(dark<ink.length*.68)continue;
        for(const [dx,yy] of paper)light+=1-at(x+dx,yy);
        const score=.52*dark/ink.length+.48*light/paper.length;
        if(!best||score>best.score)best={x,right:x+w,score};
      }
    }
  }
  return best;
}
function keyAt(s,at,start,end,bass){
  let best={signs:0,boundary:start,score:0};
  for(const kind of ["flat","sharp"]){
    let prev=null,count=0,total=0;
    for(const pos of keyPositions[kind]){
      const lo=prev?Math.max(prev.x+.49*s.sp,prev.right-.42*s.sp):start-.2*s.sp;
      const hi=prev?prev.right+1.05*s.sp:start+3.4*s.sp;
      const found=findKeyGlyph(s,at,kind,s.top+(pos+(bass?1:0))*s.sp,lo,hi,end);
      if(!found||found.score<.835)break;
      prev=found;count++;total+=found.score;
    }
    if(total>best.score)best={signs:count*(kind==="flat"?-1:1),boundary:prev.right+.15*s.sp,score:total};
  }
  return best;
}

function opening(staff,end,at,bass=false){
  const sp=staff.sp,prefix=staffPrefix(staff,end,at);
  const shapes=symbolColumns(staff,prefix,Math.min(end,staff.left+19*sp),at);
  let boundary=prefix,signs=0,meter=null,cancels=0;
  for(const z of shapes){
    if(z.l>boundary+2.5*sp||z.height<1.5*sp||z.height>3.65*sp||z.width>1.4*sp)break;
    const q=glyphFit(z,"natural",staff,at,true);
    if(q<.84||q<Math.max(glyphFit(z,"flat",staff,at,true),glyphFit(z,"sharp",staff,at,true))+.025)break;
    cancels++;boundary=z.r+.15*sp;
  }
  const key=keyAt(staff,at,boundary,Math.min(end,staff.left+24*sp),bass);
  if(key.signs){boundary=key.boundary;signs=key.signs;}
  for(const z of shapes){
    if(z.r<boundary+.20*sp)continue;
    if(z.l>boundary+3.25*sp)break;
    if(z.height>2.95*sp&&z.height<4.6*sp&&z.width<2.6*sp&&z.t>=staff.top-.5*sp&&z.b<=staff.bottom+.5*sp){
      const top=boxBetween(z,staff,at,staff.top-.12*sp,staff.top+2*sp);
      const bottom=boxBetween(z,staff,at,staff.top+2*sp,staff.bottom+.12*sp);
      if(top&&bottom&&top.height>1.25*sp&&bottom.height>1.25*sp){
        const a=digitIn(top,staff,at,[2,3,4,5,6,7,9]),b=digitIn(bottom,staff,at,[2,4,8]);
        if(a.score>.77&&b.score>.77){
          meter=[a.n,b.n];boundary=z.r+.30*sp;break;
        }
      }
    }
    if(key.signs||z.width>1.95*sp||z.height<1.50*sp||z.height>4.0*sp)break;
    const sharp=glyphFit(z,"sharp",staff,at),flat=glyphFit(z,"flat",staff,at);
    if(Math.max(sharp,flat)<.83||Math.abs(signs)>=7)break;
    const sign=sharp>flat?1:-1;if(signs&&Math.sign(signs)!==sign)break;
    signs+=sign;boundary=z.r+.16*sp;
  }
  return {boundary,signs,meter,cancels,prefix};
}

function timed(groups,sp,length,start,end){
  // A hand filling the bar gives reliable time anchors for the other two staves,
  // including a solo entrance after rests. Engravers space rhythms nonlinearly.
  const anchors=[];
  for(const part of roles){
    const list=groups[part],total=list.reduce((sum,g)=>sum+g.duration,0);
    if(Math.abs(total-length)>.04)continue;
    let beat=0;for(const g of list){anchors.push({x:g.x,beat});beat+=g.duration;}
  }
  const all=roles.flatMap(part=>groups[part]);
  const first=Math.min(...all.map(g=>g.x));
  const hasReference=anchors.length>0;
  if(!hasReference&&all.length){
    const longest=Math.max(...roles.map(p=>groups[p].length));
    const lead=roles.map(p=>groups[p]).find(g=>g.length===longest);
    let beat=0;for(const g of lead){if(beat<length)anchors.push({x:g.x,beat});beat+=g.duration;}
  }
  const base=anchors.length?anchors: [{x:first===Infinity?start:first,beat:0}];
  const ordered=[...base].sort((a,b)=>a.x-b.x);
  const points=[];
  for(const a of ordered){const prev=points.at(-1);if(prev&&Math.abs(a.x-prev.x)<sp*.7)continue;if(!prev||a.beat>prev.beat)points.push(a);}
  const last=points.at(-1);
  if(last&&last.beat<length)points.push({x:Math.max(end,last.x+sp),beat:length});
  const events={};let uncertain=all.length>0&&!hasReference;
  for(const role of roles){
    events[role]=[];let floor=0;
    for(const g of groups[role]){
      const snap=base.filter(a=>Math.abs(a.x-g.x)<sp*.95).sort((a,b)=>Math.abs(a.x-g.x)-Math.abs(b.x-g.x))[0];
      let beat=snap?.beat;
      if(beat===undefined){
        const i=points.findIndex(p=>p.x>=g.x),b=points[i],a=points[Math.max(0,i-1)];
        beat=a&&b&&b.x>a.x ? a.beat+(b.beat-a.beat)*(g.x-a.x)/(b.x-a.x) : floor;
        const grid=Math.min(.5,g.duration);beat=Math.round(beat/grid)*grid;
      }
      beat=clamp(snap?beat:Math.max(floor,beat),0,Math.max(0,length-.125));
      let duration=Math.min(g.duration,length-beat);
      if(duration<g.duration-.02)uncertain=true;
      if(duration<=0)continue;
      if(g.rest){floor=beat+duration;continue;}
      const candidates=role==="solo"?[g.notes.reduce((a,b)=>a.quality>b.quality?a:b)]:g.notes;
      if(role==="solo"&&g.notes.length>1)uncertain=true;
      for(const h of candidates)events[role].push({beat,duration:Math.min(h.duration,length-beat),step:h.step,...(h.alter!=null?{alter:h.alter}:{})});
      floor=beat+duration;
    }
  }
  const adjusted=fitSoloTiming(events.solo,length);
  return {events,uncertain:uncertain||adjusted};
}

// Distinct printed solo attacks can snap to the same piano beat. Reserve a
// positive interval for each earlier attack, including collisions on beat zero.
export function fitSoloTiming(solo,length){
  const spacing=Math.min(.125,length/(solo.length+1));
  let next=length,adjusted=false;
  for(let i=solo.length-1;i>=0;i--){
    const note=solo[i];
    const beat=clamp(note.beat,i*spacing,next-spacing);
    const duration=Math.min(note.duration,next-beat);
    if(Math.abs(beat-note.beat)>.002||duration<note.duration-.002)adjusted=true;
    note.beat=beat;
    note.duration=duration;
    next=beat;
  }
  return adjusted;
}

export function analyzePage(gray,w,h,length=4,headerOnly=false){
  const {bits,slope}=paper(gray,w,h);
  const at=(x,y)=>{x=Math.round(x);y=Math.round(y);return x<0||x>=w||y<0||y>=h?0:bits[y*w+x];};
  const staves=findStaffs(bits,w,h);
  if(!staves.length)return {systems:[],staffCount:0,slope};
  if(staves.length%3)return {systems:[],staffCount:staves.length,slope,incomplete:true};
  const systems=[];
  for(let k=0;k<staves.length;k+=3){
    const staff=staves.slice(k,k+3),edges=barEdges(staff,at),sp=median(staff.map(s=>s.sp));
    // Guard against merging the end of one system with a partial system underneath it.
    if(staff[2].top-staff[1].bottom>sp*23||staff[1].top-staff[0].bottom>sp*26)
      return {systems:[],staffCount:staves.length,slope,incomplete:true};
    for(let i=0;i<staff.length;i++){
      staff[i].minY=i?(staff[i-1].bottom+staff[i].top)/2:staff[i].top-4.2*staff[i].sp;
      staff[i].maxY=i<2?(staff[i].bottom+staff[i+1].top)/2:staff[i].bottom+4.2*staff[i].sp;
    }
    const headers=staff.map((s,i)=>opening(s,edges[1],at,i===2));
    const [right,left]=headers.slice(1);
    const key=right.signs===left.signs&&(right.signs||right.cancels&&left.cancels)?right.signs:null;
    for(const h of headers)if(!h.meter&&Math.abs(h.signs)===1&&headers.every(other=>other===h||h.signs!==other.signs)){h.boundary=h.prefix;h.signs=0;}
    // An unbroken piano brace aligns the header across all three parts, even when the solo is reduced.
    const meterEnd=Math.max(0,...headers.filter(d=>d.meter).map(d=>d.boundary));
    if(headerOnly){
      const piano=headers.slice(1).sort((a,b)=>Number(!!b.meter)-Number(!!a.meter)||Math.abs(b.signs)-Math.abs(a.signs))[0];
      return {hint:{meter:headers.find(d=>d.meter)?.meter||null,fifths:key??piano.signs},region:{
        x:edges[0]-sp,y:Math.max(0,staff[0].top-3.6*sp),right:edges[1]+sp,bottom:Math.min(h,staff[2].bottom+3*sp)
      }};
    }
    const measures=[];
    for(let j=0;j<edges.length-1;j++){
      const start=edges[j],end=edges[j+1],groups={};
      let inline=null;
      if(j){
        const signs=staff.map((s,i)=>{
          const limit=Math.min(end,start+15*s.sp),shapes=symbolColumns(s,start,limit,at,true);
          const first=shapes[0];
          if(!first||first.l>start+3.4*s.sp||first.height<1.5*s.sp||first.height>4.1*s.sp)return null;
          return keyAt(s,at,start+.30*s.sp,limit,i===2);
        });
        const r=signs[1],l=signs[2];
        if(r?.signs&&l?.signs===r.signs){
          const close=signs.slice(1).some((z,k)=>findHeads(staff[k+1],z.boundary,end,at).some(n=>n.x-z.boundary<1.65*staff[k+1].sp));
          if(Math.abs(r.signs)>1||!close)inline=signs;
        }
      }
      if(j&&j===edges.length-2&&end-start<9*sp){
        const closed=staff.slice(1).every(s=>{
          for(let x=Math.round(end-.45*s.sp);x<=end+1;x++){let ink=0;for(let y=Math.ceil(s.top);y<=s.bottom;y++)ink+=at(x,y);
            if(ink>.85*(s.bottom-s.top))return true;}
          return false;
        });
        if(!closed){
          const tail=inline?inline.slice(1):staff.slice(1).map((s,i)=>keyAt(s,at,start+.3*s.sp,end,i===1));
          if(tail[0].signs&&tail[0].signs===tail[1].signs&&tail.every(z=>end-z.boundary<2*sp))continue;
        }
      }
      for(const [i,role] of roles.entries()){
        const s=staff[i],prefix=j===0?Math.max(headers[i].boundary,meterEnd-.20*s.sp):(inline?.[i]?.boundary??start);
        groups[role]=addPrintedSymbols(findHeads(s,prefix,end,at),s,prefix,end,at,length);
      }
      const read=timed(groups,sp,length,start,end);
      measures.push({start,end,...read,...(inline?{detectedFifths:inline[1].signs}:j===0&&key!==null?{detectedFifths:key}:{})});
    }
    systems.push({headers:headers.map(({signs,meter})=>({signs,meter})),top:Math.max(0,staff[0].top-4*staff[0].sp),bottom:Math.min(h,staff[2].bottom+4*staff[2].sp),measures});
  }
  return {systems,staffCount:staves.length,slope};
}
