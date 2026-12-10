import {mapCapture} from "./phone-motion.js";
const signalTimeout=2600, maxAge=200, maxQueue=120, maxUncertainty=70;
const delta=(a,b)=>(a-b)|0;
export class PhoneMic{
  constructor(){this.log=[];this.phase="unmarked";this.reset();}
  reset(){this.lastSignal=null;this.lastSeq=null;this.usable=0;this.late=0;this.badRun=0;this.timingReason="";}
  state(now){
    if(this.lastSignal===null)return "waiting";
    if(now-this.lastSignal>signalTimeout)return "no-signal";
    return this.badRun>=3?"timing":"ready";
  }
  ready(now){return this.state(now)==="ready";}
  record(data){this.log.push({...data,phase:this.phase});if(this.log.length>8000)this.log.shift();}
  mac(reading,on,now){if(on&&reading.midi!=null)this.record({source:"mac",at:now,pitch:reading.midi+(reading.cents||0)/100,reason:"detected"});}
  receive(p,receipt,clock){
    if(p.kind===4){this.lastSignal=receipt;return null;}
    if(p.kind!==1)return null;
    if(this.lastSeq!==null){const d=(p.seq-this.lastSeq)&65535;if(!d||d>=32768)return null;}
    this.lastSeq=p.seq;
    // A note packet also proves the mic is sharing, even if a heartbeat is
    // delayed and even when the note is rejected by the timing checks.
    this.lastSignal=receipt;
    const onset=!!(p.flags&1),mapped=(p.flags&2)?mapCapture(clock,p.capture):null;
    const age=mapped?receipt-mapped.time:null, queue=(p.flags&2)?delta(p.send,p.capture):null;
    let reason="";
    if(!mapped||mapped.uncertainty>maxUncertainty||age< -mapped.uncertainty-4)reason="clock uncertain";
    else if(queue<0||queue>maxQueue||age+mapped.uncertainty>maxAge)reason="too late";
    else if(p.pitch<24||p.pitch>105||p.clarity<.72||p.clarity>1||p.db>1||p.db< -100)reason="unclear pitch";
    if(reason==="too late"||reason==="clock uncertain"){this.late++;this.badRun++;this.timingReason=reason;}
    else if(!reason){this.usable++;this.badRun=0;this.timingReason="";}
    if(onset)this.record({source:"phone",at:receipt,pitch:p.pitch,seq:p.seq,queue,age,uncertainty:mapped?.uncertainty,reason:reason||"detected"});
    if(reason||!this.ready(receipt))return null;
    const midi=Math.round(p.pitch);
    return {onset,uncertainty:mapped.uncertainty,age:Math.max(0,age),reading:{midi,cents:Math.round((p.pitch-midi)*100),
      clarity:p.clarity,rms:10**(p.db/20)}};
  }
  csv(){
    const v=x=>Number.isFinite(x)?x.toFixed(3):"";
    return "source,browser_receipt_perf_ms,midi,sequence,phone_capture_to_send_ms,mapped_capture_to_receipt_ms,clock_uncertainty_ms,status,phase\n"+
      this.log.map(r=>[r.source,v(r.at),v(r.pitch),r.seq??"",v(r.queue),v(r.age),v(r.uncertainty),r.reason,r.phase].join(",")).join("\n")+"\n";
  }
}
