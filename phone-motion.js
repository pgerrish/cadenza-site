function decodePhoneAudio(v){
  if(v?.byteLength!==20||![1,4].includes(v.getUint8(0)))return null;
  return {kind:v.getUint8(0),flags:v.getUint8(1),seq:v.getUint16(2,true),
    capture:v.getUint32(4,true),send:v.getUint32(8,true),pitch:v.getInt16(12,true)/100,
    clarity:v.getInt16(14,true)/1000,db:v.getInt16(16,true)/100};
}
// Cadenza Live Mic Test 0.3 wire format. Only motion packets are consumed here.
export const serviceId="c4d3a6a0-82a1-44df-9e09-354a660b0001";
const dataId="c4d3a6a0-82a1-44df-9e09-354a660b0002";
const clockId="c4d3a6a0-82a1-44df-9e09-354a660b0003";
export const staleAfter=600, maxClockUncertainty=60;
const ageLimit=250, modulo16=0xffff;
const diff32=(a,b)=>(a-b)|0;
export function decodeMotion(view){
  if(view?.byteLength!==20)return null;
  const kind=view.getUint8(0);
  if(kind!==2&&kind!==3)return null;
  return {sensor:kind===2?"gyro":"accel",flags:view.getUint8(1),sequence:view.getUint16(2,true),
    capture:view.getUint32(4,true),send:view.getUint32(8,true),x:view.getInt16(12,true)/100,
    y:view.getInt16(14,true)/100,z:view.getInt16(16,true)/100};
}
// Kind 5 keeps both sensors in one legacy-size BLE notification. The two
// ages are rounded down to 8 ms buckets; add their half-width to uncertainty.
export function decodeMotionPair(v){
  if(v?.byteLength!==20||v.getUint8(0)!==5)return null;
  const ages=v.getUint8(1),sequence=v.getUint16(2,true),send=v.getUint32(4,true);
  const sample=(sensor,age,i)=>({sensor,sequence,send,flags:2,rounding:4,
    capture:(send-age*8-4)>>>0,x:v.getInt16(i,true)/100,y:v.getInt16(i+2,true)/100,z:v.getInt16(i+4,true)/100});
  return [sample("gyro",ages>>>4,8),sample("accel",ages&15,14)];
}
// At the phone timestamp its browser-clock equivalent must lie within the read's
// request/response interval. Intersect the intervals; never assume equal transit times.
export function clockBounds(probes){
  if(!probes.length)return null;
  const phone=probes[0].phone;
  let low=-Infinity,high=Infinity;
  for(const probe of probes){
    const delta=diff32(probe.phone,phone);
    if(probe.end<probe.start||!Number.isFinite(probe.start+probe.end))return null;
    low=Math.max(low,probe.start-delta-1);
    high=Math.min(high,probe.end-delta+1);
  }
  return low<=high?{phone,low,high}:null;
}
export function mapCapture(clock,phone){
  if(!clock)return null;
  const delta=diff32(phone,clock.phone);
  // Allow both clocks to drift after setup, with 200 ppm of relative drift.
  return {time:(clock.low+clock.high)/2+delta,uncertainty:(clock.high-clock.low)/2+Math.abs(delta)*.0002};
}
function newSensor(){
  return {latest:null,count:0,gaps:0,duplicates:0,reordered:0,minArrivalOffset:Infinity};
}
export class MotionSamples{
  constructor(capacity=18000){
    this.capacity=capacity;this.log=Array(capacity);this.writes=0;this.begin(0,null);
  }
  begin(session,clock){
    this.session=session;this.clock=clock;this.clockConflict=false;
    this.sensors={gyro:newSensor(),accel:newSensor()};this.firstReceipt=null;
  }
  accept(packet,receivedAt){
    const s=this.sensors[packet.sensor],old=s.latest;
    const delta=old?(packet.sequence-old.sequence)&modulo16:1;
    // Use capture time to distinguish very large gaps from old deliveries,
    // including when a 16-bit sequence wraps during an extended suspension.
    const valid=!!(packet.flags&2),bothValid=valid&&old?.valid;
    const elapsed=bothValid?diff32(packet.capture,old.capture):null;
    if(old&&(bothValid?elapsed<=0:delta===0||delta>=32768)){
      if(delta===0)s.duplicates++;else s.reordered++;
      return null;
    }
    if(this.firstReceipt===null)this.firstReceipt=receivedAt;
    const missing=old?(delta+65535)&modulo16:0;
    const phoneAge=valid?diff32(packet.send,packet.capture):null;
    const relative=old&&bothValid?old.relative+elapsed:0;
    // The change in transit time is observable without aligning the clocks.
    const arrivalOffset=receivedAt-relative;
    if(!old||!bothValid)s.minArrivalOffset=arrivalOffset;
    else s.minArrivalOffset=Math.min(s.minArrivalOffset,arrivalOffset);
    const excess=arrivalOffset-s.minArrivalOffset;
    let mapped=valid&&!this.clockConflict?mapCapture(this.clock,packet.capture):null;
    if(mapped&&packet.rounding)mapped.uncertainty+=packet.rounding;
    if(mapped&&receivedAt<mapped.time-mapped.uncertainty-2){this.clockConflict=true;mapped=null;}
    const backedUp=valid&&(phoneAge<0||phoneAge>ageLimit||excess>ageLimit||
      (mapped&&receivedAt-mapped.time-mapped.uncertainty>ageLimit));
    const aligned=!!mapped&&mapped.uncertainty<=maxClockUncertainty;
    const item={...packet,session:this.session,receivedAt,valid,missing,relative,excess,backedUp:!!backedUp,
      aligned,time:mapped?.time??null,uncertainty:mapped?.uncertainty??null};
    s.latest=item;s.count++;s.gaps+=missing;
    this.log[this.writes++%this.capacity]=item;
    return item;
  }
  sensor(name,now){
    const s=this.sensors[name],last=s.latest,age=last?Math.max(0,now-last.receivedAt):null;
    const state=!last?"Waiting":age>staleAfter?"Stale":!last.valid?"No capture time":last.backedUp?"Buffered":"Live";
    return {state,age,latest:last,count:s.count,gaps:s.gaps,duplicates:s.duplicates,reordered:s.reordered};
  }
  csv(){
    const rows=["session,sensor,sequence,missing_before,phone_capture_uptime_ms,phone_send_uptime_ms,browser_receipt_perf_ms,x,y,z,unit,capture_valid,buffered,excess_over_fastest_receipt_ms,mapped_capture_perf_ms,clock_uncertainty_ms"];
    const first=Math.max(0,this.writes-this.capacity);
    for(let i=first;i<this.writes;i++){
      const r=this.log[i%this.capacity];
      rows.push([r.session,r.sensor,r.sequence,r.missing,r.valid?r.capture:"",r.send,r.receivedAt.toFixed(3),r.x,r.y,r.z,
        r.sensor==="gyro"?"rad/s":"m/s^2",Number(r.valid),Number(r.backedUp),r.excess.toFixed(3),r.time?.toFixed(3)??"",r.uncertainty?.toFixed(3)??""].join(","));
    }
    return rows.join("\n")+"\n";
  }
}

function failure(stage,e){
  if(stage==="chooser"&&e.name==="NotFoundError")return "No phone was selected. Wait for Ready on Android, then try again or choose Show nearby devices.";
  if(stage==="chooser"&&(e.name==="SecurityError"||e.name==="NotAllowedError"))return "Chrome could not open Bluetooth discovery. Open the preview in its own Chrome tab and check Chrome’s Bluetooth permission on your Mac.";
  if(stage==="service")return "This device did not expose the Cadenza service. Start discovery in Cadenza Phone and choose that phone.";
  if(stage==="connection")return "Chrome found the phone but could not connect. Keep the Android preview open, restart discovery and reconnect.";
  return e.message||"The Bluetooth connection closed. Start discovery on the phone and try again.";
}
function deadline(promise,ms){
  let timeout;
  return Promise.race([promise,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error("Bluetooth timed out. Restart discovery on the phone and reconnect.")),ms);})]).finally(()=>clearTimeout(timeout));
}
export class PhoneMotion{
  constructor({bluetooth,secure,now=()=>performance.now(),onState=()=>{},onSample=()=>{},onAudio=()=>{},onReset=()=>{}}={}){
    this.bluetooth=bluetooth;this.secure=secure;this.now=now;this.onState=onState;this.onSample=onSample;this.onAudio=onAudio;this.onReset=onReset;
    this.samples=new MotionSamples();this.generation=0;this.session=0;this.request=null;this.lastDevice=null;
    this.phase="disconnected";this.detail="";this.code=null;this.name="";
  }
  state(phase,detail=""){this.phase=phase;this.detail=detail;this.onState();}
  disconnect(detail=""){
    this.generation++;
    const req=this.request;this.request=null;this.code=null;
    if(req){
      req.device?.removeEventListener("gattserverdisconnected",req.closed);
      req.data?.removeEventListener("characteristicvaluechanged",req.packet);
      try{req.device?.gatt?.disconnect();}catch{}
    }
    this.samples.begin(this.session,null);this.onReset();this.state("disconnected",detail);
  }
  async connect(mode="find"){
    if(this.phase!=="disconnected")return;
    if(!this.secure||!this.bluetooth){this.state("disconnected","Open the preview in its own desktop Chrome tab on your Mac to use Bluetooth.");return;}
    const generation=++this.generation,req={};this.request=req;
    const current=()=>this.generation===generation&&this.request===req;
    let stage="chooser";this.state("connecting","Choose the Android phone advertising Cadenza.");
    try{
      // requestDevice must run directly in the user-activated click call.
      const device=mode==="reconnect"&&this.lastDevice?this.lastDevice:await this.bluetooth.requestDevice(mode==="wide"?
        {acceptAllDevices:true,optionalServices:[serviceId]}:{filters:[{services:[serviceId]}]});
      if(!current())return;
      req.device=device;this.name=device.name||"Android phone";
      req.closed=()=>{if(current())this.disconnect("The Bluetooth link closed. Check discovery on the phone, then reconnect.");};
      device.addEventListener("gattserverdisconnected",req.closed);
      stage="connection";this.state("connecting","Opening the Bluetooth connection…");
      const pending=device.gatt.connect();
      pending.then(()=>{if(!current()&&this.request?.device!==device)device.gatt.disconnect();},()=>{});
      const server=await deadline(pending,12000);if(!current())return;
      stage="service";
      const service=await deadline(server.getPrimaryService(serviceId),7000);if(!current())return;
      stage="setup";
      const clock=await deadline(service.getCharacteristic(clockId),6000);if(!current())return;
      req.data=await deadline(service.getCharacteristic(dataId),6000);if(!current())return;
      const probes=[];let code;
      for(let i=0;i<3;i++){
        const start=this.now(),v=await deadline(clock.readValue(),4500),end=this.now();
        if(!current())return;
        if(v.byteLength!==8)throw Error("The phone returned an unrecognized connection check. Open the Android motion preview.");
        const number=v.getUint32(4,true);
        if(number<1000||number>9999||(code!=null&&number!==code))throw Error("The phone’s connection code changed. Reconnect before sharing.");
        code=number;probes.push({phone:v.getUint32(0,true),start,end});
      }
      this.samples.begin(++this.session,clockBounds(probes));this.onReset();
      this.code=String(code);
      req.packet=e=>{
        if(!current())return;
        const receipt=this.now(),value=e.target.value,p=decodeMotion(value),pair=decodeMotionPair(value);
        if(!p&&!pair){
          const audio=decodePhoneAudio(value);if(!audio)return;
          if((audio.kind===4||audio.kind===1)&&this.phase!=="streaming")this.state("streaming","Receiving data from "+this.name+".");
          this.onAudio(audio,receipt,this.samples.clock);return;
        }
        for(const sample of pair??[p]){
          const item=this.samples.accept(sample,receipt);
          if(!item)continue;
          if(this.phase!=="streaming")this.state("streaming","Receiving data from "+this.name+".");
          this.onSample(item);
        }
      };
      req.data.addEventListener("characteristicvaluechanged",req.packet);
      await deadline(req.data.startNotifications(),6000);if(!current())return;
      this.lastDevice=device;
      if(this.phase!=="streaming")this.state("waiting","Compare the code with the phone, then tap Share mic + motion on Android.");
    }catch(e){
      if(current())this.disconnect(failure(stage,e));
    }
  }
}
