// Compare sounding pitches at their actual octaves. Octave harmonics from a bass
// instrument otherwise look like a second part, especially in a piano recording.
const floorPitch=21, pitches=88, size=4096;
function spectralReader(rate){
  const re=new Float32Array(size),im=new Float32Array(size),mag=new Float32Array(size/2);
  const rev=new Uint16Array(size),cos=new Float32Array(size/2),sin=new Float32Array(size/2);
  const window=Float32Array.from({length:size},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(size-1)));
  for(let i=1;i<size;i++)rev[i]=(rev[i>>1]>>1)|((i&1)*size/2);
  for(let j=0;j<cos.length;j++){cos[j]=Math.cos(-2*Math.PI*j/size);sin[j]=Math.sin(-2*Math.PI*j/size);}
  return (samples,center,out)=>{
    im.fill(0);let power=0;
    for(let i=0;i<size;i++){const v=(samples[center+i-size/2]||0)*window[i];re[rev[i]]=v;power+=v*v;}
    if(power<1e-9)return 0;
    for(let n=2;n<=size;n*=2){
      const half=n/2,stride=size/n;
      for(let start=0;start<size;start+=n)for(let j=0;j<half;j++){
        const a=start+j,b=a+half,k=j*stride,x=re[b]*cos[k]-im[b]*sin[k],y=re[b]*sin[k]+im[b]*cos[k];
        re[b]=re[a]-x;im[b]=im[a]-y;re[a]+=x;im[a]+=y;
      }
    }
    let max=0;for(let k=1;k<mag.length;k++){mag[k]=Math.hypot(re[k],im[k]);max=Math.max(max,mag[k]);}
    const bins=new Float32Array(128);
    for(let k=Math.max(2,Math.floor(25*size/rate));k<mag.length-1;k++){
      const a=mag[k-1],b=mag[k],c=mag[k+1];if(b<a||b<=c||b<max*.016)continue;
      const l=Math.log(Math.max(1e-9,a/b)),r=Math.log(Math.max(1e-9,c/b));
      const delta=(l-r)/(2*(l+r))||0,midi=69+12*Math.log2((k+delta)*rate/(size*440)),key=Math.round(midi);
      if(key<floorPitch||key>126)continue;
      bins[key]=Math.max(bins[key],b*(1-1.2*Math.abs(midi-key)));
    }
    const partial=[.52,.34,.22,.16,.12],strength=new Float32Array(pitches);
    let loudest=0;
    for(let k=0;k<pitches;k++){
      const p=k+floorPitch,f=bins[p];if(f<max*.018)continue;
      let support=0;
      for(let h=2;h<=6;h++){const j=Math.round(p+12*Math.log2(h));if(j>=bins.length)break;
        support+=Math.min(f,bins[j])*partial[h-2];bins[j]=Math.max(0,bins[j]-.85*f*partial[h-2]);}
      strength[k]=f+.4*support;loudest=Math.max(loudest,strength[k]);
    }
    if(loudest)for(let k=0;k<pitches;k++)out[k]=Math.round(255*Math.sqrt(strength[k]/loudest));
    return Math.sqrt(power/size);
  };
}
function features(samples,rate,progress){
  const hop=Math.round(rate*.08),n=Math.ceil(samples.length/hop),rows=new Uint8Array(n*pitches);
  const energy=new Float32Array(n),read=spectralReader(rate);
  for(let j=0;j<n;j++){energy[j]=read(samples,j*hop,rows.subarray(j*pitches,(j+1)*pitches));if(j%96===0)progress(j/n);}
  const gate=Math.max(.000015,(energy.slice().sort()[Math.floor(n*.93)]||0)*.016);
  let first=0,end=n;
  while(first<end&&energy[first]<gate)first++;while(end>first&&energy[end-1]<gate)end--;
  for(let i=first;i<end;i++)if(energy[i]<gate)rows.fill(0,i*pitches,(i+1)*pitches);
  return {rows:rows.subarray(first*pitches,end*pitches),n:end-first,hop:hop/rate,start:first*hop/rate};
}
function slotGrid(plan){
  const grid=Array.from({length:Math.ceil(plan.total*2)},()=>new Map());
  for(const n of plan.notes)for(let k=Math.floor(n.at*2);k<grid.length&&k/2<n.at+n.duration-.0001;k++){
    const p=n.pitch-floorPitch;if(p<0||p>=pitches)continue;
    const w=(Math.min((k+1)/2,n.at+n.duration)-Math.max(k/2,n.at))*(n.part==="solo"?1.5:1);
    grid[k].set(p,Math.max(grid[k].get(p)||0,w));
  }
  return grid.map(m=>[...m]);
}
// Subsequence dynamic time warping allows a lead-in, free ending and rubato.
// Coarse-to-fine refinement bounds the number of cells for long movements.
function align(slots,audio,beatStep=.5){
  const m=audio.n,n=slots.length;if(!n||m<n)return null;
  let coarse=null;
  if(n*m>1100000&&n>3){
    const pooled=[];
    for(let i=0;i<n;i+=2){const weights=new Map(slots[i]);for(const [k,w] of slots[i+1]||[])weights.set(k,w+(weights.get(k)||0));
      pooled.push([...weights].sort((a,b)=>b[1]-a[1]).slice(0,12));}
    const frames=Math.ceil(m/2),rows=new Uint8Array(frames*pitches);
    for(let i=0;i<frames;i++)for(let k=0;k<pitches;k++){const a=audio.rows[2*i*pitches+k],b=audio.rows[(2*i+1)*pitches+k]??a;rows[i*pitches+k]=(a+b)/2;}
    coarse=align(pooled,{n:frames,rows,hop:audio.hop*2},beatStep*2);if(!coarse)return null;
  }
  const maxStep=Math.ceil(beatStep*2/audio.hop),minStep=Math.max(1,Math.floor(beatStep*.2/audio.hop));
  const expected=Math.max(.38,Math.min(.9,m*audio.hop/(n*beatStep)));
  const penalties=Array.from({length:maxStep+1},(_,d)=>.095*Math.abs(Math.log2(Math.max(.01,d*audio.hop/(beatStep*expected)))));
  const trace=[];let prev=new Float32Array(m),next=new Float32Array(m),prevLo=0,prevHi=m-1;
  for(let i=0;i<n;i++){
    const center=coarse?2*coarse[i>>1]:0,lo=coarse?Math.max(0,center-36):0,hi=coarse?Math.min(m-1,center+36):m-1;
    const back=new Uint8Array(hi-lo+1),slot=slots[i],total=slot.reduce((a,b)=>a+b[1],0);
    for(let j=lo;j<=hi;j++){
      const idx=j*pitches;let sim=0;
      for(const [p,w] of slot){const near=Math.max(p?audio.rows[idx+p-1]:0,p+1<pitches?audio.rows[idx+p+1]:0);
        sim+=w*Math.max(audio.rows[idx+p],near*.50);}
      sim=total?sim/(total*255):.18;
      if(i===0){next[j]=sim;continue;}
      let best=-Infinity,step=0;
      for(let d=Math.max(minStep,j-prevHi);d<=Math.min(maxStep,j-prevLo);d++){
        const v=prev[j-d]-penalties[d];if(v>best){best=v;step=d;}}
      next[j]=best+sim;back[j-lo]=step;
    }
    trace.push({lo,back});[prev,next]=[next,prev];prevLo=lo;prevHi=hi;
  }
  let j=prevLo;for(let k=prevLo+1;k<=prevHi;k++)if(prev[k]>prev[j])j=k;
  if(!Number.isFinite(prev[j]))return null;
  const path=new Int32Array(n);
  for(let i=n-1;i>=0;i--){path[i]=j;j-=trace[i].back[j-trace[i].lo];}
  return path;
}
function frame(beat,path){
  if(path.length===1)return path[0];
  const t=2*beat-.5,i=Math.max(0,Math.min(path.length-2,Math.floor(t)));
  return path[i]+(t-i)*(path[i+1]-path[i]);
}
export function analyzeGuide(samples,rate,plan,progress=()=>{}){
  const noMatch={matched:false,changes:[],checked:0};
  if(new Set(plan.notes.map(n=>n.at)).size<3)return noMatch;
  const audio=features(samples,rate,progress);progress(1);
  const path=align(slotGrid(plan),audio);if(!path)return noMatch;
  const evidence=[],anchors=new Map();
  for(const n of plan.notes){
    const a=frame(n.at,path),b=frame(n.at+n.duration,path),lo=Math.max(0,Math.round(a+.25*(b-a))),hi=Math.min(audio.n-1,Math.round(a+.80*(b-a)));
    if(hi<lo)continue;
    const level=p=>{const k=p-floorPitch;if(k<0||k>=pitches)return 0;let v=0;
      for(let j=lo;j<=hi;j++)v+=audio.rows[j*pitches+k];return v/((hi-lo+1)*255);};
    const [,letter,mark,oct]=/^([A-G])([#b]*)(-?\d+)$/.exec(n.spelling);
    const alt=mark.length*(mark.startsWith("b")?-1:1);
    const opts=[...new Set([-1,0,1,alt])].map(q=>({pitch:n.pitch-alt+q,name:letter+(q<0?"b".repeat(-q):"#".repeat(q))+oct,value:level(n.pitch-alt+q)})).sort((x,y)=>y.value-x.value);
    const original=level(n.pitch),anchor=original>.23&&original>Math.max(level(n.pitch-1),level(n.pitch+1))+.085;
    if(anchor){if(!anchors.has(n.at))anchors.set(n.at,[]);anchors.get(n.at).push(n.pitch%12);}
    evidence.push({n,best:opts[0],gap:opts[0].value-opts[1].value,original,anchor,frames:hi-lo+1,second:audio.start+a*audio.hop});
  }
  const times=[...anchors.keys()],classes=new Set([...anchors.values()].flat());
  if(classes.size<3||times.length<3||times.length<new Set(plan.notes.map(n=>n.at)).size*.48||evidence.filter(e=>e.anchor).length<evidence.length*.34)return noMatch;
  const changes=[];let lo=0,hi=0,active=[],next=0;
  for(const e of evidence){
    const {n,best}=e;
    if(n.tied||best.pitch===n.pitch||e.frames<2||best.value<.33||e.gap<.19||best.value<1.7*e.original)continue;
    while(hi<times.length&&times[hi]<=n.at+4)hi++;while(lo<hi&&times[lo]<n.at-4)lo++;
    if(hi-lo-(anchors.has(n.at)?1:0)<2)continue;
    while(next<plan.notes.length&&plan.notes[next].at<n.at+n.duration*.8)active.push(plan.notes[next++]);
    active=active.filter(v=>v.at+v.duration>n.at+.02);
    if(active.some(v=>v!==n&&v.pitch===best.pitch&&v.at<n.at+n.duration*.8))continue;
    changes.push({bar:n.bar,part:n.part,beat:n.beat,duration:n.duration,from:n.spelling,to:best.name,seconds:Math.max(0,e.second)});
  }
  if(changes.length>Math.max(2,evidence.length*.38))return noMatch;
  return {matched:true,checked:evidence.length,changes};
}
