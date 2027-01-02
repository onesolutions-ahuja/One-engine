/**
 * The first thing people see of an app is the finished app. index.html covers the window from its
 * first moment (after an install, an update or a restart too); the cover goes when nothing moves
 * behind it any more: the page has its rows, totals and pictures, and the app's other pages are
 * built, so opening one shows no loading either.
 */
import {readyPictures} from './pictures';
import {buildingPages,holdBuilding} from './quiet';

/** The page did not change for this long: it is finished. */
const STILL_MS=400;
/** No other page asked to be built for this long: they all are. */
const BUILT_MS=200;
/** On a slow computer the rest is built while the first person types their PIN. */
const OTHERS_MS=4_000;
/** Never longer than this: a slow line or a page that keeps moving. */
const LONGEST_MS=15_000;

export type Behind={/** A page, or something to fill in (a sign-in), is there. */there:boolean;
 /** Calls on their way, pictures and fonts still coming, a part that says it is loading. */coming:boolean;
 /** Other pages are waiting to be built. */building:boolean;/** When the page last changed. */changed:number};
export type Waiting={began:number;since:number;/** When the page itself was finished; the others are built from then. */pageDone:number};
/** Time to show the app? First the page on screen, with nothing else in its way, then the app's others. */
export function finished(behind:Behind,waiting:Waiting,now:number):boolean{
 if(now-waiting.began>=LONGEST_MS){waiting.pageDone||=now;return true;}
 if(waiting.pageDone&&now-waiting.pageDone>=OTHERS_MS)return true;
 if(waiting.pageDone?behind.building:!behind.there||behind.coming){waiting.since=0;return false;}
 waiting.since||=now;
 if(now-Math.max(waiting.since,behind.changed)<(waiting.pageDone?BUILT_MS:STILL_MS))return false;
 if(waiting.pageDone)return true;
 waiting.pageDone=waiting.since=now;
 return false;
}

let calls=0;
/** A call the page waits for. Live changes and "this device is on" never end, so they do not count. */
export function onItsWay<T>(path:string,answer:Promise<T>):Promise<T>{
 if(/^\/(?:live-changes|device-presence)(?:\/|$)/.test(path))return answer;
 calls++;
 const over=()=>{calls--;};
 answer.then(over,over);
 return answer;
}

const LOADING='[aria-busy="true"],.records-loading,[role="progressbar"],.md-boot-spinner';
/** Not on a page that is kept out of sight. */
const seen=(element:Element)=>element.getClientRects().length>0;
/** Pictures further down a list come when someone scrolls to them. */
const onScreen=(image:Element)=>{const {top,bottom,left,right}=image.getBoundingClientRect();
 return seen(image)&&bottom>0&&right>0&&top<window.innerHeight&&left<window.innerWidth;};
const any=(selector:string,of:(element:Element)=>boolean=seen)=>[...document.querySelectorAll(selector)].some(of);

export function startCover():void{
 const cover=document.getElementById('go-cover');
 if(!cover){readyPictures();return;}
 const waiting:Waiting={began:Date.now(),since:0,pageDone:0};
 holdBuilding(true);
 let changed=Date.now();
 const watch=new MutationObserver(records=>{
  const parts=new Set(records.map(({target})=>target instanceof Element?target:target.parentElement));
  for(const part of parts)if(part&&part!==document.body&&!cover.contains(part)&&seen(part)){changed=Date.now();return;}
 });
 watch.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true});
 const look=()=>{
  const behind:Behind={there:any('.page-responsive-canvas-frame')||any('input:not([type="hidden"]),[role="alert"]'),
   coming:calls>0||document.fonts?.status==='loading'||any(LOADING)||any('img',image=>!(image as HTMLImageElement).complete&&onScreen(image)),
   building:buildingPages(),changed};
  const over=finished(behind,waiting,Date.now());
  if(waiting.pageDone)holdBuilding(false);
  if(!over){window.setTimeout(look,60);return;}
  watch.disconnect();
  readyPictures();
  cover.classList.add('is-gone');
  window.setTimeout(()=>cover.remove(),250);
 };
 look();
}
