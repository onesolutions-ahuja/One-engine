import {useEffect,useState} from 'react';
import {useTabGate} from './keptTabs';

/**
 * SCREEN(page, MultiPage, n): open tab n (the tab's own id, like an Excel sheet id) of a
 * MultiPage on that page. Where the page already shows (this window, the second screen,
 * paired displays) it switches there; a page opened by SCREEN starts on that tab.
 * Requests are keyed by MultiPage name (lower case); each new request has a new `n` so the
 * same tab asked for twice still wins over a tab tapped in between.
 */
export const SCREEN_TAB_EVENT='metadrive:set-multipage-tab';
export type ScreenTabRequest={tab:number;n:number};
export type ScreenTabRequests=Readonly<Record<string,ScreenTabRequest>>;

export function tabNumber(value:unknown):number|null{
 const number=typeof value==='string'&&value.trim()!==''?Number(value):value;
 return typeof number==='number'&&Number.isInteger(number)&&number>=0&&number<=9999?number:null;
}
const PENDING='md.page.tab:';
let counter=0;
const next=()=>++counter;
/** SCREEN(page, MultiPage, n) that opens page here: the page starts on that tab. */
export function rememberRequestedTab(page:string,multiPage:string,tab:number){
 // Kept with the tabs asked for before it: two SCREENs before the page opens both count.
 try{
  const key=PENDING+page.toLowerCase();
  const old=JSON.parse(window.sessionStorage.getItem(key)??'{}') as unknown;
  const kept=old&&typeof old==='object'&&!Array.isArray(old)?old as Record<string,unknown>:{};
  window.sessionStorage.setItem(key,JSON.stringify({...kept,[multiPage.toLowerCase()]:tab}));
 }catch{/* private window */}
}
/** True when the address bar is this page (/…/pages/<page>, or canonical
 *  /quidtill?page=<page>), or no page is named. */
export function addressShowsPage(page:string,
 path=typeof window==='undefined'?'':window.location.pathname+window.location.search):boolean{
 if(!page)return true;
 const [pathname,search='']=path.split('?');
 const named=new URLSearchParams(search).get('page');
 if(named)return named.toLowerCase()===page.toLowerCase();
 const last=decodeURIComponent(pathname.replace(/\/+$/,'').split('/').pop()??'');
 return last.toLowerCase()===page.toLowerCase();
}
/** Tabs a page opens on: the ones SCREEN asked for, else ?tab=MultiPage:n in its own address. */
export function requestedTabs(page=''):Record<string,ScreenTabRequest>{
 const out:Record<string,ScreenTabRequest>={};
 try{
  const key=PENDING+page.toLowerCase();
  const pending=window.sessionStorage.getItem(key);
  if(pending){
   window.sessionStorage.removeItem(key);
   for(const [name,tab] of Object.entries(JSON.parse(pending) as Record<string,unknown>)){
    const number=tabNumber(tab);if(number!==null)out[name.toLowerCase()]={tab:number,n:next()};
   }
   return out;
  }
  // ?tab= belongs to the page in the address only, never to a popup opened over it.
  if(!addressShowsPage(page))return out;
  for(const value of new URLSearchParams(window.location.search).getAll('tab')){
   const [name,tab]=value.split(':');const number=tabNumber(tab);
   if(name&&number!==null)out[name.toLowerCase()]=({tab:number,n:next()});
  }
 }catch{/* no storage */}
 return out;
}
/** Open tab `tab` of `multiPage` on `page` if that page is open in this window. True when it was. */
export function showMultiPageTab(page:string,multiPage:string,tab:number,mirror=false):boolean{
 return !window.dispatchEvent(new CustomEvent(SCREEN_TAB_EVENT,{cancelable:true,detail:{page,multiPage,tab,mirror}}));
}
const NO_TABS:ScreenTabRequests={};
/** Not a MultiPage name (it starts with a space): counts how often the page was opened again. */
export const OPENED_AGAIN=' again';
/** The tabs SCREEN asked a running page to show: starts from the address and follows showMultiPageTab. */
/** `openTab` ('MultiPage:n'): the tab a popup built before it is asked for waits on. */
export function useScreenTabs(pageApiName:string|undefined,openTab=''):ScreenTabRequests{
 const gate=useTabGate();
 // Built out of sight: a tab somebody asks for belongs to the page that opens.
 const startTabs=(page:string):ScreenTabRequests=>{
  if(!gate?.paused)return requestedTabs(page);
  const [name,tab]=openTab.split(':'),number=tabNumber(tab);
  return name&&number!==null?{[name.toLowerCase()]:{tab:number,n:next()}}:{};
 };
 // Read the asked-for tab before the first paint: a popup opened on tab n never shows tab 1 first.
 const [first]=useState(()=>({page:pageApiName,tabs:pageApiName?startTabs(pageApiName):{}}));
 // Kept with the page they were asked of: while the page changes, the last page's tabs never count
 // for the new one. Two pages can have a MultiPage of the same name (sign-in and the till page:
 // the till then opened on a tab nobody asked for, when its page was already here).
 const [asked,setAsked]=useState<{page:string|undefined;tabs:ScreenTabRequests}>(first);
 // A page kept out of sight (KeptAppPages) is not open: SCREEN goes to it like to any other page,
 // and it opens on the tab asked for, else on its first one, as a page built anew does.
 useEffect(()=>gate?.subscribe(()=>{
  if(gate.paused||!pageApiName)return;
  const now=requestedTabs(pageApiName);
  // A popup that waited on this very tab: nothing to draw again.
  if(openTab)setAsked(old=>Object.keys(now).every(name=>old.tabs[name]?.tab===now[name].tab)?old:{page:pageApiName,tabs:now});
  else setAsked({page:pageApiName,tabs:{...now,[OPENED_AGAIN]:{tab:0,n:next()}}});
 }),[gate,pageApiName,openTab]);
 useEffect(()=>{
  if(!pageApiName)return;
  if(pageApiName!==first.page)setAsked({page:pageApiName,tabs:startTabs(pageApiName)});
  const name=pageApiName.toLowerCase();
  const take=(detail:{page?:unknown;multiPage?:unknown;tab?:unknown;mirror?:unknown}|null|undefined)=>{
   if(String(detail?.page??'').toLowerCase()!==name||typeof detail?.multiPage!=='string')return false;
   const tab=tabNumber(detail.tab);if(tab===null)return false;
   const key=detail.multiPage.toLowerCase();
   // A paired screen re-reads the same tab each time it checks: only a change switches it.
   setAsked(old=>{
    const tabs=old.page===pageApiName?old.tabs:NO_TABS;
    return detail.mirror===true&&tabs[key]?.tab===tab?old:{page:pageApiName,tabs:{...tabs,[key]:{tab,n:next()}}};
   });
   return true;
  };
  const onTab=(event:Event)=>{if(!gate?.paused&&take((event as CustomEvent).detail))event.preventDefault();};
  // A window that opened this one (a till and its customer display) can switch it too.
  const onMessage=(event:MessageEvent)=>{
   if(event.origin!==window.location.origin)return;
   const data=event.data as {type?:string}|null;
   if(data?.type===SCREEN_TAB_EVENT&&!gate?.paused)take(data as never);
  };
  window.addEventListener(SCREEN_TAB_EVENT,onTab);
  window.addEventListener('message',onMessage);
  return ()=>{window.removeEventListener(SCREEN_TAB_EVENT,onTab);window.removeEventListener('message',onMessage);};
 },[pageApiName,gate]);
 return asked.page===pageApiName?asked.tabs:NO_TABS;
}
/** Paired screens: the tabs the followed device asked for, keyed "page|multipage". */
export function showMirroredTabs(page:string,tabs:Record<string,unknown>){
 const prefix=page.toLowerCase()+'|';
 for(const [key,tab] of Object.entries(tabs)){
  const number=tabNumber(tab);
  if(key.startsWith(prefix)&&number!==null)showMultiPageTab(page,key.slice(prefix.length),number,true);
 }
}
