// Clock-aligned sensor captures and confirmed audio onsets share the browser's
// performance-time axis (ms). This observer has no playback or timing output.
const sensors=["accel","gyro"];
const binMs=200, bins=3, guardMs=70, windowMs=bins*binMs;
const maxUncertainty=60, maxDelivery=200, maxGap=155;
const dimensions=2*(2*bins-1), maxScores=24, maxRuns=24;
const finite=Number.isFinite;
export const gestureReasons=Object.freeze({
  accepted:"Paired both sensors with an audio-confirmed entrance.",
  ambiguous:"The piano could explain the detected pitch.",
  confidence:"The audio match was uncertain.",
  invalid:"The audio match lacked a usable score position or onset.",
  duplicate:"This entrance was already observed.",
  overlap:"Another entrance was too close for a separate comparison.",
  clock:"Phone and browser clocks were too uncertain to pair.",
  stale:"Motion was late or stopped before the entrance.",
  missing:"Both sensors need to send motion before the entrance.",
  coverage:"The motion window had a gap or too little continuous data."
});
const reasons=Object.keys(gestureReasons).filter(k=>k!=="accepted");
const zeros=()=>Array(dimensions).fill(0);
function empty(){
  return {accepted:0,compared:0,matched:0,leading:0,leadSum:0,positive:zeros(),background:zeros(),
    byReason:Object.fromEntries(reasons.map(r=>[r,0])),lastReason:null,updated:0};
}
function merge(target,from){
  for(const k of ["accepted","compared","matched","leading","leadSum"])target[k]+=from[k];
  for(const k of reasons)target.byReason[k]+=from.byReason[k];
  for(let i=0;i<dimensions;i++){target.positive[i]+=from.positive[i];target.background[i]+=from.background[i];}
  if(from.updated>=target.updated&&from.lastReason){target.lastReason=from.lastReason;target.updated=from.updated;}
  return target;
}
function valid(p){
  const uint=n=>Number.isSafeInteger(n)&&n>=0&&n<=1e12;
  return p&&[p.accepted,p.compared,p.matched,p.leading,p.leadSum,p.updated].every(v=>Number.isSafeInteger(v)&&v>=0)
    &&uint(p.accepted)&&p.compared<=p.accepted&&p.matched<=p.compared&&p.leading<=p.accepted
    &&p.leadSum<=p.leading*(windowMs+guardMs)&&Object.hasOwn(gestureReasons,p.lastReason)
    &&p.byReason&&reasons.every(r=>uint(p.byReason[r]))
    &&[p.positive,p.background].every(a=>Array.isArray(a)&&a.length===dimensions&&a.every(x=>finite(x)&&Math.abs(x)<=20*p.accepted));
}
const validScore=id=>typeof id==="string"&&id.length>0&&id.length<=256;
function trim(map){
  if(map.size<=maxScores)return;
  const oldest=[...map].sort((a,b)=>a[1].updated-b[1].updated);
  for(const [id] of oldest.slice(0,map.size-maxScores))map.delete(id);
}
function restore(snapshot,map){
  if(snapshot?.version!==1||!Array.isArray(snapshot.scores))return;
  for(const pair of snapshot.scores.slice(0,maxScores)){
    if(!Array.isArray(pair)||pair.length!==2)continue;
    const [id,p]=pair;
    if(validScore(id)&&valid(p))map.set(id,merge(map.get(id)||empty(),p));
  }
  trim(map);
}
const pack=map=>({version:1,scores:[...map]});

// Each tab writes only its own contribution. Concurrent rehearsals cannot
// overwrite each other. Older runs are retired as new ones accumulate.
function localRuns(){
  const storage=globalThis.localStorage;
  if(!storage)return null;
  const prefix="cadenza.gestures.v1.", key=prefix+Date.now().toString(36)+"."+globalThis.crypto.randomUUID();
  const keys=()=>Object.keys(storage).filter(k=>k.startsWith(prefix)).sort().reverse();
  return {
    load:()=>keys().slice(0,maxRuns).flatMap(k=>{
      try{return [JSON.parse(storage.getItem(k))];}catch{return [];}
    }),
    save:map=>{
      storage.setItem(key,JSON.stringify(pack(map)));
      const others=keys().filter(k=>k!==key);
      for(const k of others.slice(maxRuns-1))storage.removeItem(k);
    }
  };
}
const amplitude=v=>Math.hypot(v[0],v[1],v[2]);
function signature(points,start,sensor){
  // Subtract the starting accelerometer vector to remove constant gravity.
  // For the gyro, zero angular velocity already represents a stationary phone.
  const accel=sensor==="accel", scale=accel?1:.4;
  const base=accel?["x","y","z"].map(k=>(points[0][k]+points[1][k])/2):[0,0,0];
  const groups=Array.from({length:bins},()=>({vector:[0,0,0],power:0,count:0}));
  for(const point of points){
    const i=Math.min(bins-1,Math.floor((point.time-start)/binMs)),g=groups[i];
    const v=[point.x-base[0],point.y-base[1],point.z-base[2]];
    for(let k=0;k<3;k++)g.vector[k]+=v[k];
    g.power+=v[0]**2+v[1]**2+v[2]**2;g.count++;
  }
  if(points.length<4||groups.some(g=>!g.count))return null;
  // Three activity strengths, plus two changes of direction. Dot products
  // preserve the shape of a reversal when the phone's axes are rotated.
  const strengths=groups.map(g=>Math.log1p(Math.sqrt(g.power/g.count)/scale)),vector=strengths.slice();
  for(let i=1;i<groups.length;i++){
    const a=groups[i-1].vector,b=groups[i].vector,den=amplitude(a)*amplitude(b);
    const cosine=den?(a[0]*b[0]+a[1]*b[1]+a[2]*b[2])/den:0;
    vector.push(Math.min(strengths[i-1],strengths[i])*cosine);
  }
  return {vector,strengths};
}
function inspectWindow(stream,invalid,onset,sensor){
  const end=onset-guardMs,mid=end-windowMs,start=mid-windowMs;
  if(invalid&&invalid.receivedAt>=start&&invalid.receivedAt<=onset+maxDelivery)return {reason:invalid.reason};
  const all=stream.filter(p=>p.time>=start&&p.time<=end);
  if(!all.length)return {reason:stream.length&&stream.at(-1).time<end-maxGap?"stale":"missing"};
  if(end-all.at(-1).time>maxGap)return {reason:"stale"};
  if(all[0].time-start>maxGap||all.some((p,i)=>p.missing>1||i&&p.time-all[i-1].time>maxGap))return {reason:"coverage"};
  const bg=all.filter(p=>p.time<mid),pre=all.filter(p=>p.time>=mid);
  if(bg.length<2||pre.length<2)return {reason:"coverage"};
  const background=signature(bg,start,sensor),positive=signature(pre,mid,sensor);
  return background&&positive?{background,positive}:{reason:"coverage"};
}
function resembles(positive,background,prior){
  // Test both windows against the *past* centroids before adding the entrance.
  let norm=0,pre=0,control=0;
  for(let i=0;i<dimensions;i++){
    const p=prior.positive[i]/prior.accepted,b=prior.background[i]/prior.accepted,d=p-b,mid=(p+b)/2;
    norm+=d*d;pre+=(positive[i]-mid)*d;control+=(background[i]-mid)*d;
  }
  return norm>.09&&pre>.10*norm&&control<-.10*norm;
}
export class GestureObserver {
  constructor({load,save}={}){
    this.prior=new Map();this.current=new Map();this.session=null;this.resetWindow();
    if(load||save){
      if(save)this.persist=()=>save(pack(this.combined()));
      try{if(load)restore(load(),this.prior);}catch{/* A damaged persisted profile cannot block rehearsal. */}
    }else{
      try{
        const local=localRuns();
        if(local){this.persist=()=>local.save(this.current);for(const run of local.load())restore(run,this.prior);}
      }catch{/* Observation still works in memory when storage is restricted. */}
    }
  }
  combined(){
    const result=new Map();
    for(const source of [this.prior,this.current])for(const [id,p] of source)result.set(id,merge(result.get(id)||empty(),p));
    trim(result);return result;
  }
  resetWindow(cutoff=null){
    this.cutoff=finite(cutoff)?cutoff:null;
    this.stream={accel:[],gyro:[]};this.invalid={};this.lastEvent=null;
  }
  addSample(sample){
    const {sensor,time,x,y,z,session,uncertainty,receivedAt}=sample||{};
    if(!sensors.includes(sensor)||!Number.isSafeInteger(session)||session<0||!finite(receivedAt))return false;
    if(this.session!==session){
      if(this.session!==null&&session<this.session)return false;
      this.resetWindow(this.cutoff);this.session=session;
    }
    if(finite(time)&&this.cutoff!==null&&time<this.cutoff)return false;
    let reason;
    if(sample.backedUp)reason="stale";
    else if(!finite(time)||!finite(uncertainty)||uncertainty<0||uncertainty>maxUncertainty||time-receivedAt>uncertainty+1)reason="clock";
    else if(receivedAt-time-uncertainty>maxDelivery)reason="stale";
    else if(![x,y,z].every(v=>finite(v)&&Math.abs(v)<=328))reason="coverage";
    if(reason){this.invalid[sensor]={receivedAt,reason};return false;}
    const stream=this.stream[sensor],last=stream.at(-1);
    if(last&&(time<=last.time||receivedAt<last.receivedAt))return false;
    stream.push({time,x,y,z,receivedAt,missing:sample.missing||0});
    while(stream.length>72||time-stream[0].time>2400)stream.shift();
    return true;
  }
  entrance({time,scoreId,bar,beat,pitch,ambiguous,confidence}={}){
    if(!validScore(scoreId))return {accepted:false,reason:"invalid",label:gestureReasons.invalid};
    const change=this.current.get(scoreId)||empty();
    const finish=reason=>{
      change.updated=Date.now();change.lastReason=reason;
      if(reason!=="accepted")change.byReason[reason]++;
      this.current.set(scoreId,change);trim(this.current);
      try{this.persist?.();}catch{/* Storage errors leave session observations available. */}
      return {accepted:reason==="accepted",reason,label:gestureReasons[reason]};
    };
    if(!finite(time)||!Number.isInteger(bar)||bar<0||!finite(beat)||beat<0||!finite(pitch)||pitch<0||pitch>127)return finish("invalid");
    const last=this.lastEvent,elapsed=last?time-last.time:Infinity;
    if(last&&last.scoreId===scoreId&&(elapsed<=0||last.beat===beat&&elapsed<windowMs*2+guardMs))return finish("duplicate");
    this.lastEvent={time,scoreId,beat};
    if(ambiguous!==false)return finish("ambiguous");
    if(!finite(confidence)||confidence<.85||confidence>1)return finish("confidence");
    if(last?.scoreId===scoreId&&elapsed<windowMs*2+guardMs)return finish("overlap");
    const pair=sensors.map(s=>inspectWindow(this.stream[s],this.invalid[s],time,s));
    const failure=pair.find(v=>v.reason);if(failure)return finish(failure.reason);
    const positive=pair.flatMap(v=>v.positive.vector),background=pair.flatMap(v=>v.background.vector);
    const prior=merge(merge(empty(),this.prior.get(scoreId)||empty()),change);
    if(prior.accepted>=2){change.compared++;if(resembles(positive,background,prior))change.matched++;}
    for(let i=0;i<dimensions;i++){change.positive[i]+=positive[i];change.background[i]+=background[i];}
    const contrast=Array.from({length:bins},(_,i)=>pair.reduce((sum,v)=>sum+v.positive.strengths[i]-v.background.strengths[i],0));
    const peak=Math.max(...contrast);
    if(peak>.30){change.leading++;change.leadSum+=guardMs+(bins-.5-contrast.indexOf(peak))*binMs;}
    change.accepted++;
    return finish("accepted");
  }
  readiness(scoreId,now){
    // Only compare with patterns learned from earlier confirmed entrances.
    if(!scoreId||!finite(now))return false;
    const prior=merge(merge(empty(),this.prior.get(scoreId)||empty()),this.current.get(scoreId)||empty());
    if(prior.accepted<2)return false;
    const latest=Math.min(...sensors.map(s=>this.stream[s].at(-1)?.time??-Infinity));
    if(latest>now+maxUncertainty||now-latest>250)return false;
    const pair=sensors.map(s=>inspectWindow(this.stream[s],this.invalid[s],latest+guardMs,s));
    return !pair.some(v=>v.reason)&&resembles(pair.flatMap(v=>v.positive.vector),pair.flatMap(v=>v.background.vector),prior);
  }
  summary(scoreId){
    const data=scoreId?merge(merge(empty(),this.prior.get(scoreId)||empty()),this.current.get(scoreId)||empty()):
      [...this.combined().values()].reduce(merge,empty());
    const {accepted,compared,matched,lastReason}=data;
    const label=compared?matched+" of "+compared+" later entrances resembled earlier entrance motion more than their background.":
      accepted?"Collecting motion from repeated audio-confirmed entrances.":"Waiting for a clear solo entrance with motion from both sensors.";
    return {accepted,skipped:Object.values(data.byReason).reduce((sum,n)=>sum+n,0),byReason:{...data.byReason},
      compared,matched,typicalLeadMs:data.leading>=3?Math.round(data.leadSum/data.leading):null,
      lastReason,lastLabel:gestureReasons[lastReason]||"",label};
  }
}
