import {analyzeGuide} from "./reference-analysis.js";
self.onmessage=({data:{samples,rate,plan}})=>{
  try{const result=analyzeGuide(samples,rate,plan,progress=>self.postMessage({progress}));self.postMessage({result});}
  catch(e){self.postMessage({error:e.message});}
};
