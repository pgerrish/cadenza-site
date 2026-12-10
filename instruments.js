const nearest=(roots,pitch)=>roots.reduce((a,b)=>Math.abs(b-pitch)<Math.abs(a-pitch)?b:a);

export const instruments=Object.freeze({
  percussive:{id:"percussive",name:"Percussive piano",folder:"piano",
    root:p=>Math.max(32,Math.min(92,32+4*Math.round((p-32)/4))),hold:1,level:.62},
  lyrical:{id:"lyrical",name:"Lyrical piano",folder:"lyrical-piano",
    root:p=>nearest(Array.from({length:30},(_,i)=>21+i*3),p),hold:1,level:.62,attack:.018,tail:.42},
  violin:{id:"violin",name:"Violin",folder:"violin",
    root:p=>nearest([55,57,60,64,67,69,72,76,79,81,84,88,91,93,96],p),hold:1,level:.58,attack:.017,tail:.14},
});
export const instrumentFor=id=>Object.hasOwn(instruments,id)?instruments[id]:instruments.percussive;
export function laneInstrument(prefs,lane){
  const preferred=lane==="guide"?prefs.soloInstrument:prefs.accompanimentInstrument;
  return Object.hasOwn(instruments,preferred)?preferred:lane==="guide"?"violin":"percussive";
}
