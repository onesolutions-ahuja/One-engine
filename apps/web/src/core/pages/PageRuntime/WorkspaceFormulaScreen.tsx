import * as React from 'react';
import {createPortal} from 'react-dom';
import {lockedScreen,samePopup,type PopupScreen} from './screenFormula';
import {FormulaScreenDialog} from './FormulaScreenDialog';
import {watchPopupSaves,type PopupSaves} from './popupSaves';
import {isLiveConnected} from '../PageCompiler/liveChanges';

type Request={appId:string;screen:PopupScreen};
/** Device of the Builder Preview screen the popup opened in ('Phone'/'Tablet'), if any. */
type RenderRequest=Request&{frameDevice?:string};
/** Size of the popup's page canvas, so a popup is as wide as the page it shows (not 85% of the screen). */
type CanvasOf=(page:string)=>{canvasWidth?:number;canvasHeight?:number}|undefined;
export default function WorkspaceFormulaScreen({render,canvasOf}:{render:(request:RenderRequest)=>React.ReactNode;canvasOf?:CanvasOf}){
 // A till locked with SCREEN(page, fullscreen) stays locked after a refresh.
 const [requests,setRequests]=React.useState<Request[]>(()=>{const lock=lockedScreen();return lock?[lock]:[];});
 const shown=React.useRef<Request[]>(requests);
 /** What each open popup saved (popupSaves.ts). */
 const saves=React.useRef(new Map<string,PopupSaves>());
 React.useEffect(()=>{
  const open=(event:Event)=>{
   const detail=(event as CustomEvent<Request>).detail;
   event.preventDefault();
   if(shown.current.some(item=>samePopup(item.screen,detail.screen)))return;
   shown.current=[...shown.current,detail];
   // Watched from before the popup draws, so its page-load saves are counted too.
   if(detail.screen.parentKey&&!detail.screen.print)saves.current.set(detail.screen.instance,watchPopupSaves(detail.screen.instance));
   setRequests(current=>[...current,detail]);
  };
  window.addEventListener('metadrive:workspace-formula-screen',open);
  return ()=>{
   window.removeEventListener('metadrive:workspace-formula-screen',open);
   for(const watched of saves.current.values())watched.stop();
   saves.current.clear();
  };
 },[]);
 return <>{requests.map(request=>{
  const {screen}=request;
  const close=()=>{
   shown.current=shown.current.filter(item=>item!==request);
   setRequests(current=>current.filter(item=>item!==request));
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
  };
  // Builder Preview of a Phone/Tablet layout: open inside the device screen.
  const host=typeof document!=='undefined'
   ?document.querySelector<HTMLElement>('[data-formula-screen-host]'):null;
  return createPortal(<FormulaScreenDialog screen={screen} onClose={close} canvas={canvasOf?.(screen.page)}
    frameDevice={host?.dataset.device}>
    <React.Suspense fallback={null}>{render({...request,frameDevice:host?.dataset.device})}</React.Suspense>
   </FormulaScreenDialog>,host??document.body,screen.instance);
 })}</>;
}
