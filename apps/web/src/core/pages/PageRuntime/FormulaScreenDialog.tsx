import * as React from 'react';
/** PRINT() renders its Print Template here, invisibly, at the exact size it was designed:
 * printTemplate.ts then sends it to the receipt printer or opens the browser's print window.
 * There is no second preview of our own: the browser's print window already shows one. */
const printPreviewStyles=`
dialog.formula-print-preview{position:fixed;left:0;top:0;margin:0;padding:0;border:0;max-width:none;max-height:none;
 overflow:visible;opacity:0;pointer-events:none;z-index:-1;background:#fff}
.formula-print-preview *{scrollbar-width:none}
.formula-print-preview *::-webkit-scrollbar{display:none}`;
import {forgetLockedScreen,type PopupScreen} from './screenFormula';
import {openQuickPopup,quickPopups,shadeLeaves} from './quickPopup';
import {SheetCloseButton,useSwipeToClose} from './sheetChrome';

const modalStyles=`dialog.formula-screen-modal{padding:0;border:0;border-radius:var(--formula-screen-radius,12px);overflow:auto;
 max-width:94vw;max-height:94vh;box-shadow:0 24px 64px rgba(0,0,0,.35);background:#fff}
dialog.formula-screen-modal::backdrop{background:rgba(0,0,0,.4)}
/* Opened as a popover (quickPopup.ts) it has the shade: the browser's own backdrop made the page twice as dark. */
dialog.formula-screen-modal[popover]::backdrop{display:none}
.formula-screen-shade{position:fixed;inset:0;width:auto;height:auto;margin:0;padding:0;border:0;background:rgba(0,0,0,.4);animation:formula-screen-dim .25s ease-out}
.formula-screen-shade.formula-screen-leaving{animation:formula-screen-clear .2s ease-in forwards;pointer-events:none}
.formula-screen-shade.formula-screen-under{animation:formula-screen-clear .25s ease-out forwards}
.formula-screen-shade.formula-screen-under.formula-screen-leaving{animation:none;opacity:0}
/* The popup page scrolls inside, so the round X at the top-left always stays in view. */
dialog.formula-screen-modal[open]:not(.formula-screen-page),.formula-screen-frame-backdrop>.formula-screen-card{display:flex;flex-direction:column;overflow:hidden}
.formula-screen-scroll{flex:1 1 auto;min-height:0;overflow:auto;border-radius:inherit}
/* Up from under the edge of the screen and down again: it stands in the middle, so half the screen and half of itself. */
@keyframes formula-screen-in{from{transform:translateY(calc(50vh + 50%))}}
@keyframes formula-screen-out{to{transform:translateY(calc(50vh + 50%))}}
@keyframes formula-screen-dim{from{opacity:var(--shade-from,0)}}
@keyframes formula-screen-clear{to{opacity:0}}
dialog.formula-screen-modal[open]:not(.formula-screen-page),.formula-screen-card{animation:formula-screen-in .25s cubic-bezier(.215,.61,.355,1)}
dialog.formula-screen-modal[open]:not(.formula-screen-page)::backdrop,.formula-screen-frame-backdrop{animation:formula-screen-dim .25s ease-out}
dialog.formula-screen-modal[open].formula-screen-leaving,.formula-screen-card.formula-screen-leaving{animation:formula-screen-out .2s cubic-bezier(.47,0,.745,.715) forwards;pointer-events:none}
dialog.formula-screen-modal[open].formula-screen-leaving.formula-screen-covered{animation:formula-screen-clear .2s ease-in forwards}
dialog.formula-screen-modal[open].formula-screen-leaving::backdrop{animation:formula-screen-clear .2s ease-in forwards}
@media(prefers-reduced-motion:reduce){dialog.formula-screen-modal[open],dialog.formula-screen-modal[open]::backdrop,.formula-screen-card,.formula-screen-frame-backdrop,.formula-screen-shade{animation:none!important}}
dialog.formula-screen-modal.formula-screen-page{width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;border-radius:0;box-shadow:none}
dialog.formula-screen-modal.formula-screen-page::backdrop{background:#fff}
.formula-screen-page{display:flex;flex-direction:column;background:#fff}
.formula-screen-page>.formula-screen-bar{flex:0 0 auto;display:flex;align-items:center;height:48px;padding:0 8px;
 border-bottom:1px solid rgba(15,23,42,.1);background:#fff}
.formula-screen-page>.formula-screen-bar>button{display:inline-flex;align-items:center;gap:4px;min-height:40px;padding:0 10px;
 border:0;border-radius:8px;background:transparent;color:#2563eb;font-family:inherit;font-size:16px;font-weight:600;line-height:1;cursor:pointer}
.formula-screen-page>.formula-screen-body{flex:1 1 auto;min-height:0;overflow:auto;scrollbar-gutter:stable;overscroll-behavior:contain}
.formula-screen-frame{position:absolute;inset:0;z-index:1200}
.formula-screen-frame-backdrop{position:absolute;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;
 background:rgba(0,0,0,.4);overflow:hidden}
.formula-screen-frame-backdrop>.formula-screen-card{position:relative;max-width:94%;max-height:94%;overflow:auto;
 border-radius:var(--formula-screen-radius,12px);background:#fff;box-shadow:0 24px 64px rgba(0,0,0,.35)}`;

/** A Print Template renders at its own canvas width (CSS pixels), never scaled. */
export function printWidth(canvas?:{canvasWidth?:number}){
 const width=Number(canvas?.canvasWidth);
 return Number.isFinite(width)&&width>0?Math.round(width)+'px':'auto';
}

/** Phones show a SCREEN(...,popup) page as a full-screen page with Back, not a popup. */
const phoneWidth=()=>typeof window!=='undefined'&&typeof window.matchMedia==='function'
 &&window.matchMedia('(max-width: 599px)').matches;

/** Popup width that keeps the popup page's canvas aspect inside the viewport. */
export function formulaScreenWidth(canvas?:{canvasWidth?:number;canvasHeight?:number}){
 const width=Number(canvas?.canvasWidth),height=Number(canvas?.canvasHeight);
 if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)return '85vw';
 // 4px under the 94vh cap: the scaled canvas rounds its height up, and touching
 // the cap made a scrollbar flicker on and off.
 return `min(94vw, ${Math.round(width)}px, calc((94vh - 4px) * ${(width/height).toFixed(4)}))`;
}

/** As long as formula-screen-out above. */
const LEAVE_MS=200;
const moves=()=>typeof window!=='undefined'&&typeof window.matchMedia==='function'
 &&document.visibilityState==='visible'&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/** A popup opens with a short motion (its style, run by the graphics card, so a busy page does not
 * hold it up) and leaves with a shorter one. */
export function genie(el:HTMLElement|null|undefined,closing:boolean,done?:()=>void){
 el?.classList.toggle('formula-screen-leaving',closing);
 if(closing&&el&&done&&moves()){window.setTimeout(done,LEAVE_MS);return;}
 done?.();
}


/** A popup page usually draws its own rounded sheet (a full-size container with a
 * corner radius). The popup takes that radius, so its white corners never show
 * outside the sheet's curve. Only a child that fills the popup counts. */
export function matchSheetRadius(box:HTMLElement|null|undefined){
 if(!box||typeof getComputedStyle!=='function')return;
 const outer=box.getBoundingClientRect();
 if(!outer.width||!outer.height)return;
 let radius=0;
 for(const element of Array.from(box.querySelectorAll<HTMLElement>('*')).slice(0,400)){
  const r=element.getBoundingClientRect();
  if(Math.abs(r.width-outer.width)>3||Math.abs(r.height-outer.height)>3)continue;
  const value=parseFloat(getComputedStyle(element).borderTopLeftRadius);
  if(Number.isFinite(value)&&value>radius)radius=value;
 }
 if(radius>0)box.style.setProperty('--formula-screen-radius',Math.min(radius,48)+'px');
 return radius>0?Math.min(radius,48)+'px':undefined;
}
/** The corners each popup page had last time: right from its first frame, not a moment later. */
const cornersOf=new Map<string,string>();
/**
 * Formula SCREEN(...,popup) host. The rest of the page is dimmed and
 * out of reach until the popup closes (Close button, Escape or CLOSESCREEN()).
 * Print previews keep the non-modal dialog used by the print stylesheet.
 */
export function FormulaScreenDialog({screen,canvas,onClose,children,frameDevice,waiting=false}:{
 /** Built ahead: closed, with nothing listening, until somebody opens it. */
 waiting?:boolean;
 screen:PopupScreen;canvas?:{canvasWidth?:number;canvasHeight?:number};
 onClose:()=>void;children:React.ReactNode;
 /** Set when the popup opens inside the Builder's Phone/Tablet Preview screen. */
 frameDevice?:string
}){
 const inFrame=frameDevice==='Phone'||frameDevice==='Tablet';
 // On a phone (or the Phone Preview screen) a popup is a page you go Back from.
 const locked=Boolean(screen.locked);
 const [fullPage]=React.useState(()=>locked&&!screen.forced||frameDevice==='Phone'||(!inFrame&&phoneWidth()));
 const ref=React.useRef<HTMLDialogElement>(null);
 const frameRef=React.useRef<HTMLDivElement>(null);
 const closing=React.useRef(false);
 const popupBox=()=>inFrame?frameRef.current?.querySelector<HTMLElement>('.formula-screen-card'):ref.current;
 // Every close path (×, Back, Escape, CLOSESCREEN) plays the genie, then closes.
 const animatedClose=()=>{
  if(closing.current)return;
  closing.current=true;
  if(fullPage||screen.print){onClose();return;}
  // The genie runs on animation frames, which a background tab never draws: without this
  // fallback the closed popup stayed mounted (stale record) and the next SCREEN stacked a second one.
  let done=false;
  const finish=()=>{if(done)return;done=true;onClose();};
  shadeLeaves(ref.current);
  genie(popupBox(),true,finish);
  window.setTimeout(finish,700);
 };
 const close=React.useRef(animatedClose);
 close.current=animatedClose;
 // iPadOS sheet: swipe the popup down to close it (not the full-page phone view or a print render).
 const swipeBox=React.useRef<HTMLElement|null>(null);
 React.useLayoutEffect(()=>{swipeBox.current=popupBox()??null;});
 useSwipeToClose(swipeBox,()=>close.current(),!fullPage&&!screen.print&&!locked);
 React.useEffect(()=>{if(!waiting&&!fullPage&&!screen.print)genie(popupBox(),false);},[waiting]);
 React.useEffect(()=>{
  if(waiting||fullPage||screen.print)return;
  // The popup page renders a moment after the popup opens: check again once it has.
  const timers=[0,150,600].map(delay=>window.setTimeout(()=>{const corners=matchSheetRadius(popupBox());if(corners)cornersOf.set(screen.page,corners);},delay));
  return ()=>timers.forEach(timer=>window.clearTimeout(timer));
 },[waiting]);
 // Before the next paint: a popup built ahead shows with the tap.
 React.useLayoutEffect(()=>{
  const dialog=ref.current;
  if(!dialog||inFrame||waiting)return;
  const corners=cornersOf.get(screen.page);
  if(corners)dialog.style.setProperty('--formula-screen-radius',corners);
  // An invisible print render is a plain open dialog (never modal: it must not block the till).
  if(screen.print){if(!dialog.open)dialog.setAttribute('open','');return ()=>{try{dialog.close();}catch{/* closed */}};}
  if(!locked&&!fullPage&&!dialog.open&&quickPopups())return openQuickPopup(dialog,()=>close.current());
  try{if(!dialog.open)dialog.showModal();}catch{dialog.setAttribute('open','');}
  return ()=>{try{dialog.close();}catch{/* already closed */}};
 },[inFrame,waiting]);
 React.useEffect(()=>{
  // Inside the Preview screen there is no native dialog: Escape closes it here.
  if(!inFrame||screen.print)return;
  const key=(event:KeyboardEvent)=>{
   if(event.key!=='Escape'||locked)return;
   // Only the top (last opened) popup closes.
   const open=document.querySelectorAll('[data-formula-screen-frame]');
   if(open[open.length-1]!==frameRef.current)return;
   event.preventDefault();close.current();
  };
  window.addEventListener('keydown',key);
  return ()=>window.removeEventListener('keydown',key);
 },[inFrame,screen.print]);
 React.useEffect(()=>{
  // A locked screen (fullscreen / forced) ignores Escape. Chrome closes a modal dialog on a
  // second Escape even when its cancel event is prevented, so the key itself is stopped and,
  // if the browser closes the dialog anyway, it is shown again (only CLOSESCREEN() closes it).
  const dialog=ref.current;
  if(!dialog||inFrame||!locked||screen.print)return;
  let alive=true;
  const key=(event:KeyboardEvent)=>{if(event.key==='Escape'&&dialog.open){event.preventDefault();event.stopPropagation();}};
  const reopen=()=>{if(alive&&!dialog.open){try{dialog.showModal();}catch{dialog.setAttribute('open','');}}};
  document.addEventListener('keydown',key,true);
  dialog.addEventListener('close',reopen);
  return ()=>{alive=false;document.removeEventListener('keydown',key,true);dialog.removeEventListener('close',reopen);};
 },[inFrame,locked,screen.print]);
 React.useEffect(()=>{
  // A locked screen ignores the browser Back button: Back is pushed straight forward again.
  if(!locked)return;
  const hold=()=>window.history.pushState({uneLocked:screen.instance},'');
  hold();
  window.addEventListener('popstate',hold);
  return ()=>window.removeEventListener('popstate',hold);
 },[locked,screen.instance]);
 React.useEffect(()=>{
  // CLOSESCREEN() inside the popup page targets this popup by its runtime instance.
  const closeRequest=(event:Event)=>{
   const detail=(event as CustomEvent<{pageSessionKey?:string}>).detail;
   if(detail?.pageSessionKey!==screen.instance)return;
   event.preventDefault();
   if(locked)forgetLockedScreen();
   close.current();
  };
  window.addEventListener('metadrive:close-formula-screen',closeRequest);
  return ()=>window.removeEventListener('metadrive:close-formula-screen',closeRequest);
 },[screen.instance]);
 if(screen.print)return <dialog ref={inFrame?undefined:ref} open={inFrame||undefined} className="formula-print-preview"
  aria-label={screen.page} aria-hidden="true" data-print-render=""
  onCancel={event=>{event.preventDefault();screen.failed?.(Error('Print cancelled'));onClose();}}
  // Exactly the designed width, so the template is never scaled to fit.
  style={{width:printWidth(canvas)}}>
  <style>{printPreviewStyles}</style>
  {/* Hidden: printTemplate.ts / createTemplatePdf close the render with this button. */}
  <button type="button" hidden data-print-close="" onClick={()=>{screen.failed?.(Error('Print cancelled'));onClose();}}>Close</button>
  {children}
 </dialog>;
 const back=<div className="formula-screen-bar">
  <button type="button" aria-label="Back" onClick={()=>close.current()}><span aria-hidden="true">‹</span> Back</button>
 </div>;
 const bar=locked?null:back;
 if(inFrame)return fullPage
  ?<div ref={frameRef} data-formula-screen-frame="" className="formula-screen-frame formula-screen-page" role="dialog" aria-modal="true" aria-label={screen.page}>
    <style>{modalStyles}</style>{bar}<div className="formula-screen-body">{children}</div>
   </div>
  :<div ref={frameRef} data-formula-screen-frame="" className="formula-screen-frame-backdrop" role="presentation">
    <style>{modalStyles}</style>
    <div className="formula-screen-card" role="dialog" aria-modal="true" aria-label={screen.page}
     style={{width:formulaScreenWidth(canvas)}}>
     {locked?null:<SheetCloseButton onClose={()=>close.current()}/>}
     <div className="formula-screen-scroll">{children}</div>
    </div>
   </div>;
 return <dialog ref={ref} className={'formula-screen-modal'+(fullPage?' formula-screen-page':'')}
  aria-label={screen.page} aria-modal="true"
  style={fullPage?undefined:{width:formulaScreenWidth(canvas)}}
  onCancel={event=>{event.preventDefault();if(!locked)close.current();}}>
  <style>{modalStyles}</style>
  {fullPage?<>{bar}<div className="formula-screen-body">{children}</div></>:<>
   {locked?null:<SheetCloseButton onClose={()=>close.current()}/>}
   <div className="formula-screen-scroll">{children}</div></>}
 </dialog>;
}
