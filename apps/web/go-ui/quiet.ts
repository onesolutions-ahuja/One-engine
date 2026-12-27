/**
 * Work for a moment nobody uses the screen: the app's other pages, tabs and popups are built out of
 * sight, one piece at a time, so opening each is instant the first time too. Not while a popup is
 * open; as the app starts (nobody has touched it) at once, later after a pause in the taps.
 */
export type QuietWork={run:()=>void|Promise<unknown>;
 /** Lower first. */
 order:number;
 /** This long without a tap or a key. */
 quietMs:number};
const waiting:QuietWork[]=[];
let timer=0,running=false,lastUsed=0;
const START_MS=400;
/** A piece that says when it is done never holds the others longer than this. */
const PIECE_MS=8000;
const next=()=>waiting.reduce((best,work)=>work.order<best.order?work:best,waiting[0]);
const left=(work:QuietWork)=>lastUsed?work.quietMs-(Date.now()-lastUsed):0;
const free=()=>document.visibilityState!=='hidden'&&!document.querySelector('dialog[open]');
const look=(ms:number)=>{window.clearTimeout(timer);timer=window.setTimeout(step,ms);};
function step():void{
 if(running||!waiting.length)return;
 // A popup just closed is wanted again sooner than a page never opened.
 const ready=waiting.filter(work=>left(work)<=0);
 if(!ready.length||!free()){look(Math.max(150,Math.min(...waiting.map(left))));return;}
 const work=ready.includes(next())?next():ready.reduce((best,item)=>item.order<best.order?item:best);
 const idle=typeof requestIdleCallback==='function'?requestIdleCallback:(run:()=>void,_when?:unknown)=>window.setTimeout(run,0);
 running=true;
 idle(()=>{
  // Touched meanwhile: it keeps its place.
  if(left(work)>0||!free()){running=false;look(150);return;}
  const at=waiting.indexOf(work);
  if(at<0){running=false;look(0);return;}
  waiting.splice(at,1);
  let done:void|Promise<unknown>=undefined;
  try{done=work.run();}catch(error){console.error(error);}
  void Promise.race([Promise.resolve(done).catch(()=>undefined),new Promise(resolve=>window.setTimeout(resolve,PIECE_MS))])
   .then(()=>{running=false;look(30);});
 },{timeout:1000});
}
if(typeof window!=='undefined')for(const name of ['pointerdown','keydown'])
 window.addEventListener(name,()=>{lastUsed=Date.now();},{capture:true,passive:true});
/** Returns: not needed any more. */
export function whenQuiet(run:QuietWork['run'],{order=5,quietMs=3000}:{order?:number;quietMs?:number}={}):()=>void{
 const work={run,order,quietMs};
 waiting.push(work);
 if(!running)look(waiting.length>1?0:START_MS);
 return ()=>{const at=waiting.indexOf(work);if(at>=0)waiting.splice(at,1);};
}
