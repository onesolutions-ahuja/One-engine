import * as React from 'react';
import {createPortal} from 'react-dom';
import {lockedScreen,samePopup,type PopupScreen} from './screenFormula';
import {FormulaScreenDialog} from './FormulaScreenDialog';
import {watchPopupSaves,type PopupSaves} from './popupSaves';
import {TabPage} from './keptTabs';
import {isLiveConnected} from '../PageCompiler/liveChanges';
import {keepsReady,notedPopups,onNotedPopups,popupName,whenQuiet} from './readyScreens';

type Request={appId:string;screen:PopupScreen;
 /** Built before it is asked for, out of sight: the next SCREEN(page, popup, …, tab) shows it. */
 waiting?:boolean};
/** Device of the Builder Preview screen the popup opened in ('Phone'/'Tablet'), if any. */
type RenderRequest=Request&{frameDevice?:string;onBuilt?:()=>void};
/** Size of the popup's page canvas, so a popup is as wide as the page it shows (not 85% of the screen). */
type CanvasOf=(page:string)=>{canvasWidth?:number;canvasHeight?:number;pageType?:string;status?:string}|undefined;
/** Popups kept ready at most. */
const READY_POPUPS=40;
/** `place`: the page they are over; going to another page closes them. */
export default function WorkspaceFormulaScreen({render,canvasOf,place='',appId=''}:{render:(request:RenderRequest)=>React.ReactNode;canvasOf?:CanvasOf;place?:string;appId?:string}){
 // A till locked with SCREEN(page, fullscreen) stays locked after a refresh.
 const start=()=>{const lock=lockedScreen();return lock?[lock]:[];};
 const [requests,setRequests]=React.useState<Request[]>(start);
 /** What each open popup saved (popupSaves.ts). */
 const saves=React.useRef(new Map<string,PopupSaves>());
 const stopSaves=()=>{for(const watched of saves.current.values())watched.stop();saves.current.clear();};
 const [over,setOver]=React.useState(place);
 let all=requests;
 if(over!==place){
  all=[...start(),...requests.filter(item=>item.waiting)];
  setOver(place);setRequests(all);
 }
 const shown=React.useRef<Request[]>(all);
 const built=React.useRef(new Map<string,()=>void>());
 const builtDone=(instance:string)=>{built.current.get(instance)?.();built.current.delete(instance);};
 // Taps between two draws see each other's popups: every change is made here first, then drawn
 // (a popup being built is drawn later than a tap that came after it).
 const change=React.useRef((next:(now:Request[])=>Request[])=>{shown.current=next(shown.current);setRequests(next);}).current;
 const placed=React.useRef(place);
 React.useLayoutEffect(()=>{if(placed.current!==place){placed.current=place;shown.current=all;stopSaves();}});
 React.useEffect(()=>{
  const open=(event:Event)=>{
   const detail=(event as CustomEvent<Request>).detail;
   event.preventDefault();
   const now=shown.current;
   if(now.some(item=>!item.waiting&&samePopup(item.screen,detail.screen)))return;
   const ready=detail.screen.print||detail.screen.locked?undefined
    :now.find(item=>item.waiting&&item.appId===detail.appId&&popupName(item.screen)===popupName(detail.screen));
   const request:Request=ready?{...detail,screen:{...detail.screen,instance:ready.screen.instance}}:detail;
   if(ready)builtDone(ready.screen.instance);
   // Watched from before the popup draws, so its page-load saves are counted too.
   if(request.screen.parentKey&&!request.screen.print)saves.current.set(request.screen.instance,watchPopupSaves(request.screen.instance));
   change(current=>[...current.filter(item=>item.screen.instance!==request.screen.instance),request]);
  };
  window.addEventListener('metadrive:workspace-formula-screen',open);
  return ()=>{
   window.removeEventListener('metadrive:workspace-formula-screen',open);
   stopSaves();
  };
 },[]);
 // Kept ready (Publish GO): the popups this app's pages open, each on its tab, one at a time.
 const keeps=React.useMemo(()=>keepsReady(appId),[appId]);
 const noted=React.useSyncExternalStore(onNotedPopups,()=>notedPopups().length,()=>0);
 const next=keeps&&appId&&noted?notedPopups().slice(0,READY_POPUPS).find(target=>{
  const page=canvasOf?.(target.page);
  return page?.pageType==='In-Screen Page'&&page.status==='Active'
   &&!requests.some(item=>item.waiting&&item.appId===appId&&popupName(item.screen)===popupName(target));
 }):undefined;
 const nextName=next&&popupName(next);
 /** Opened before: wanted again soon. */
 const used=React.useRef(new Set<string>());
 React.useEffect(()=>{
  if(!next||!nextName)return;
  const again=used.current.has(nextName);
  used.current.add(nextName);
  return whenQuiet(()=>new Promise<void>(done=>{
   const instance=crypto.randomUUID();
   built.current.set(instance,done);
   React.startTransition(()=>change(current=>[...current,{appId,waiting:true,
    screen:{...next,instance,recordId:'',sessionId:crypto.randomUUID(),inScreen:true}}]));
  }),{order:again?1:3,quietMs:again?500:2500});
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[nextName,appId]);
 const close=React.useRef((request:Request)=>{
   const {screen}=request;
   if(request.waiting)return;
   change(current=>current.filter(item=>item.screen.instance!==screen.instance));
   if(!screen.parentKey||screen.print)return;
   // The popup saved records under its own page session: the page that opened it (cart totals,
   // lists) reads again what the popup changed, and nothing when it changed nothing.
   const tell=(changed:{objectApiNames?:readonly string[]})=>window.dispatchEvent(new CustomEvent('metadrive:page-flow-mutated',
    {detail:{pageSessionKey:screen.parentKey,sessionId:screen.sessionId,...changed}}));
   const watched=saves.current.get(screen.instance);
   saves.current.delete(screen.instance);
   const changed=watched?watched.notice(isLiveConnected()):{};
   watched?.closed(tell);
   if(changed)tell(changed);
 }).current;
 const finished=React.useRef(builtDone).current;
 // Builder Preview of a Phone/Tablet layout: open inside the device screen. Looked for once a draw:
 // it is not on a till, and 40 popups each searching the whole page took ~25 ms of every opening.
 const host=all.length&&typeof document!=='undefined'
  ?document.querySelector<HTMLElement>('[data-formula-screen-host]'):null;
 return <>{all.map(request=><OnePopup key={request.screen.instance} request={request} render={render} keeps={keeps}
  canvas={canvasOf?.(request.screen.page)} host={host} device={host?.dataset.device} onClose={close} onBuilt={finished}/>)}</>;
}

/** One popup, open or kept ready: drawn again only when it changes itself, not when another opens. */
const OnePopup=React.memo(function OnePopup({request,render,keeps,canvas,host,device,onClose,onBuilt}:{request:Request;
 render:(request:RenderRequest)=>React.ReactNode;keeps:boolean;canvas:ReturnType<CanvasOf>;host:HTMLElement|null;device?:string;
 onClose:(request:Request)=>void;onBuilt:(instance:string)=>void}){
 const {screen,waiting=false}=request;
 const content=<React.Suspense fallback={null}>{render({...request,frameDevice:device,
  ...(waiting?{onBuilt:()=>onBuilt(screen.instance)}:{})})}</React.Suspense>;
 return createPortal(<FormulaScreenDialog screen={screen} waiting={waiting} onClose={()=>onClose(request)} canvas={canvas}
   frameDevice={device}>
   {keeps&&!screen.print?<TabPage data-page-hidden={waiting?'true':undefined}>{content}</TabPage>:content}
  </FormulaScreenDialog>,host??document.body,screen.instance);
});
