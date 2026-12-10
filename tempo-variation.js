// Time stretch, not random attack jitter. Positive values lengthen a beat.
// 1/f is a simplified scaling model, not a model of cardiac physiology.
export const heartbeatPercent=.5;
export const maxChaosPercent=5;
export const chaosPercent=p=>Math.max(0,Math.min(maxChaosPercent,Math.round((Number(p)||0)*20)/20));

const size=256;
function profile(values){
  const mean=values.reduce((a,b)=>a+b,0)/size;
  const centered=values.map(x=>x-mean),peak=Math.max(...centered.map(Math.abs));
  const shape=centered.map(x=>x/peak),area=[0];
  for(let i=0;i<size;i++)area.push(area[i]+(shape[i]+shape[(i+1)%size])/2);
  return beat=>{
    // The integral over a full block is zero. Interpolate the local rate
    // linearly, so its integral is continuous with a continuous slope.
    const b=((beat%size)+size)%size,j=Math.floor(b),d=b-j;
    return area[j]+d*shape[j]+.5*d*d*(shape[(j+1)%size]-shape[j]);
  };
}
function chaoticProfile(){
  let x=.2718243;
  const samples=Array.from({length:size+80},()=>{x=4*x*(1-x);return x;}).slice(80);
  return profile(samples.map((x,i)=>(x+2*samples[(i+size-1)%size]+samples[(i+size-2)%size])/4));
}
function pinkProfile(){
  let seed=792537;
  const phase=Array.from({length:65},()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return 2*Math.PI*seed/2**32;});
  return profile(Array.from({length:size},(_,i)=>phase.reduce((v,p,k)=>
    k<2?v:v+Math.cos(2*Math.PI*k*i/size+p)/Math.sqrt(k),0)));
}
const chaos=chaoticProfile(),heartbeat=pinkProfile();
export const steadyTempo=Object.freeze({amount:0,elapsed:(_origin,beats)=>beats,inverse:(_origin,beats)=>beats});

export function tempoVariation(mode,percent){
  const amount=(mode==="heartbeat"?heartbeatPercent:chaosPercent(percent))/100;
  if(!amount)return steadyTempo;
  const integral=mode==="heartbeat"?heartbeat:chaos;
  function elapsed(origin,beats){return beats+amount*(integral(origin+beats)-integral(origin));}
  return {amount,elapsed,inverse(origin,stretched){
    if(stretched===0)return 0;
    // |d(stretch)/d(beat) - 1| <= amount. The inverse is unique.
    let low=Math.min(stretched/(1+amount),stretched/(1-amount));
    let high=Math.max(stretched/(1+amount),stretched/(1-amount));
    for(let i=0;i<27;i++){
      const estimate=(low+high)/2;
      if(elapsed(origin,estimate)<stretched)low=estimate;else high=estimate;
    }
    return (low+high)/2;
  }};
}
