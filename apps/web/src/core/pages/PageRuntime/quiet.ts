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
let timer=0,running=false,lastUsed=0,now=0;
const START_MS=400;
/** A piece that says when it is done never holds the others longer than this. */
const PIECE_MS=8000;
const next=()=>waiting.reduce((best,work)=>work.order<best.order?work:best,waiting[0]);
const left=(work:QuietWork)=>lastUsed?work.quietMs-(Date.now()-lastUsed):0;
/** The page on screen first (cover.ts): nothing is built while it still gets its rows and pictures. */
let held=false;
/** Asked many times a second: the browser keeps this list itself, a search goes over the whole page. */
const popupOpen=()=>{for(const dialog of document.getElementsByTagName('dialog'))if(dialog.open)return true;return false;};
export const holdBuilding=(hold:boolean):void=>{held=hold;};
/** On the website every read goes to the server: a page built ahead must never make a tap wait. So
 * nothing is built while anything is still being read or saved, or just was. */
let calls=0,lastCall=0,afterCalls=false;
const STILL_MS=250;
export const buildAfterCalls=():void=>{afterCalls=true;};
export function noteCall<T>(answer:Promise<T>):Promise<T>{
 calls++;
 const over=()=>{calls--;lastCall=Date.now();};
 answer.then(over,over);
 return answer;
}
const loading=()=>afterCalls&&(calls>0||Date.now()-lastCall<STILL_MS);
const free=()=>!held&&!loading()&&document.visibilityState!=='hidden'&&!popupOpen();
const look=(ms:number)=>{window.clearTimeout(timer);timer=window.setTimeout(step,ms);};
function step():void{
 if(running||!waiting.length)return;
 // A popup just closed is wanted again sooner than a page never opened.
 const ready=waiting.filter(work=>left(work)<=0);
 if(!ready.length||!free()){look(Math.max(150,Math.min(...waiting.map(left))));return;}
 const work=ready.includes(next())?next():ready.reduce((best,item)=>item.order<best.order?item:best);
 const idle=typeof requestIdleCallback==='function'?requestIdleCallback:(run:()=>void,_when?:unknown)=>window.setTimeout(run,0);
 running=true;now=work.order;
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
/** The app's own pages (KeptAppPages) come first; popups and second copies come after them. */
const PAGE_ORDER=2;
/** Pages nobody opened yet are being built. A popup that is open stops that, so then they are not waited for. */
export const buildingPages=():boolean=>!popupOpen()
 &&(waiting.some(work=>work.order<=PAGE_ORDER)||running&&now<=PAGE_ORDER);
/** Returns: not needed any more. */
export function whenQuiet(run:QuietWork['run'],{order=5,quietMs=3000}:{order?:number;quietMs?:number}={}):()=>void{
 const work={run,order,quietMs};
 waiting.push(work);
 if(!running)look(waiting.length>1?0:START_MS);
 return ()=>{const at=waiting.indexOf(work);if(at>=0)waiting.splice(at,1);};
}
