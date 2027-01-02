/**
 * An app published with Publish GO keeps its screens ready: pages and popups are built out of sight
 * when nobody uses the screen, and only shown when they are opened. So does the same kind of app on
 * the website: one that runs its published version and works with popups (a till). Which ones, and
 * which copy a person gets, is decided here; KeptAppPages and WorkspaceFormulaScreen draw them.
 */
import {buildAfterCalls,whenQuiet as onceQuiet} from './quiet';
/** The website: popups before the other pages (order 2), since a popup reads nothing until it opens. */
const quietHere:typeof onceQuiet=(run,when={})=>{
 buildAfterCalls();
 return onceQuiet(run,when.order===3?{...when,order:1.5}:when);
};
import {onPairedScreenPage} from '../../authentication/PairedScreen/pairedScreen';

type Go={keepsReady?:boolean;whenQuiet?:(run:()=>void|Promise<unknown>,when?:{order?:number;quietMs?:number})=>()=>void};
const go=()=>typeof window==='undefined'?undefined:(window as {__go?:Go}).__go;
const READY_APPS='md.ready.apps';
type App={apiName:string;runPublishedCode?:boolean};
type Page={pageType?:string;status?:string;activationAssignments?:readonly {appId?:string|null}[]};
/** Remembered on this device: the first page is drawn before the apps are known. */
export function rememberReadyApps(apps:readonly App[],pages:readonly Page[]):void{
 const ready=apps.filter(app=>app.runPublishedCode===true&&pages.some(page=>page.pageType==='In-Screen Page'
  &&page.status==='Active'&&page.activationAssignments?.some(rule=>rule.appId===app.apiName))).map(app=>app.apiName);
 try{window.localStorage.setItem(READY_APPS,JSON.stringify(ready));}catch{/* no storage: built on the tap, as before */}
}
const readyHere=(appId:string):boolean=>{
 try{return Boolean(appId)&&(JSON.parse(window.localStorage.getItem(READY_APPS)??'[]') as string[]).includes(appId);}catch{return false;}
};
/** Not on a customer screen: it shows one page, and what the till does comes first there. */
export const keepsReady=(appId=''):boolean=>(go()?.keepsReady===true||typeof window!=='undefined'&&readyHere(appId))&&!onPairedScreenPage();
export const whenQuiet:NonNullable<Go['whenQuiet']>=(run,when)=>(go()?.whenQuiet??quietHere)(run,when);
/** The website's own mark while such an app is open: a Smart MultiPage builds its tabs ahead too. The answer takes it away. */
export function markReady():()=>void{
 if(go())return ()=>undefined;
 const mark:Go={keepsReady:true,whenQuiet:quietHere};
 (window as {__go?:Go}).__go=mark;
 return ()=>{if(go()===mark)delete (window as {__go?:Go}).__go;};
}

/** One built page. `who`: the person it is open for, or, not opened yet, was built for. */
export type KeptPage<Route>={id:number;name:string;route:Route;who:string;opened:boolean;
 /** The name it was built with, when `who` became known later: a new one would start the page again. */builtAs?:string};
const added=<Route>(pages:readonly KeptPage<Route>[],page:Omit<KeptPage<Route>,'id'>)=>
 [...pages,{...page,id:pages.reduce((top,item)=>Math.max(top,item.id),0)+1}];
/**
 * The pages with `name` open for `who`: the one this person had open, else one built and never
 * opened, else a new one. A page somebody else worked on is not kept. The same list when nothing
 * changes.
 */
export function openKept<Route>(pages:readonly KeptPage<Route>[],name:string,route:Route,who:string):readonly KeptPage<Route>[]{
 const mine=pages.filter(item=>!item.opened||item.who===who);
 if(mine.some(item=>item.opened&&item.name===name))return mine.length===pages.length?pages:mine;
 const ready=mine.find(item=>item.name===name);
 return ready?mine.map(item=>item===ready?{...item,route,who,opened:true}:item):added(mine,{name,route,who,opened:true});
}
/** Somebody signed in on this device since the app started (staffSignIn.ts). */
let signedInHere=false;
export const noteSignIn=():void=>{signedInHere=true;};
export const someoneSignedIn=():boolean=>signedInHere;
/**
 * The app opens before the server has told who works here (`user|`, then `user|staff`). That person
 * was there all along, so the open page is theirs: built anew, the lock went away and came back.
 * Never after a sign-in on this device: then it is another person, who gets an untouched page.
 */
export const nowNamed=<Route>(pages:readonly KeptPage<Route>[],before:string,who:string,signedIn:boolean):readonly KeptPage<Route>[]=>
 signedIn||before===who||!before.endsWith('|')||before==='|'||!who.startsWith(before)?pages
  :pages.map(item=>item.who===before?{...item,who,builtAs:item.builtAs??item.who}:item);
/** A page built before it is asked for. */
export const buildAhead=<Route>(pages:readonly KeptPage<Route>[],name:string,route:Route,who:string):readonly KeptPage<Route>[]=>
 pages.some(item=>item.name===name&&!item.opened)?pages:added(pages,{name,route,who,opened:false});

export type PopupTarget={page:string;/** 'MultiPage:n' */tab?:string};
export const popupName=(target:PopupTarget):string=>target.page.toLowerCase()+'|'+(target.tab??'').toLowerCase();
/** The popups a page's formulas open: SCREEN(page, popup[, record][, MultiPage, n]). `text`: the page as JSON. */
export function popupsIn(text:string):PopupTarget[]{
 const found=new Map<string,PopupTarget>();
 for(const match of text.replace(/\\[nrt]/g,' ').matchAll(/\bSCREEN\(\s*([A-Za-z][A-Za-z0-9_]*)\s*,\s*popup\b([^()"\\]*)\)/gi)){
  const tab=/,\s*([A-Za-z][A-Za-z0-9_]*)\s*,\s*(\d{1,4})\s*$/.exec(match[2]);
  const target={page:match[1],...(tab?{tab:tab[1]+':'+Number(tab[2])}:{})};
  found.set(popupName(target),target);
 }
 return [...found.values()];
}
/** The popups of the pages built so far, in the order they were met. */
const popups=new Map<string,PopupTarget>();
const listeners=new Set<()=>void>();
export function notePopups(targets:readonly PopupTarget[]):void{
 const before=popups.size;
 for(const target of targets)if(!popups.has(popupName(target)))popups.set(popupName(target),target);
 if(popups.size!==before)listeners.forEach(listener=>listener());
}
export const notedPopups=():readonly PopupTarget[]=>[...popups.values()];
export function onNotedPopups(listener:()=>void):()=>void{listeners.add(listener);return ()=>{listeners.delete(listener);};}

/** App Studio's "Sign-in expires after" passed without a touch: the app goes to its first page
 * (its own lock or sign-in) and starts it anew. */
export const APP_LOCK_EVENT='metadrive:app-lock';
