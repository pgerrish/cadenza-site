import {analyzePage} from "./optical.js";
self.onmessage=({data:{gray,width,height,length,headerOnly}})=>{
  try {self.postMessage({result:analyzePage(gray,width,height,length,headerOnly)});}
  catch(e){self.postMessage({error:e.message});}
};
