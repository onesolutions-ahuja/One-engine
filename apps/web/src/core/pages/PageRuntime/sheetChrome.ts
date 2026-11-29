/**
 * iPadOS sheet chrome for EVERY popup (system and app): a round grey X at the top-LEFT,
 * always visible, and swipe down to close.
 * Not for the Yes/No/Info message box (messageScreen.ts): that one only has its buttons.
 *
 * - SheetCloseButton / createSheetCloseButton: the X (an SVG, so it is always centred).
 * - attachSwipeToClose(panel, close): drag the popup down (from its top, or anywhere when
 *   the content is scrolled to the top) and let go to close; a short drag springs back.
 * - installSheetChrome(): one watcher for popups that are drawn by other code (Setup
 *   dialogs, record forms, pickers). It reuses the popup's own close/cancel control, so
 *   closing still runs that popup's own code. A popup with no close control is left alone.
 */
import * as React from 'react';

const STYLE_ID='une-sheet-chrome-styles';
const CSS=`.une-sheet-close{position:absolute;top:10px;left:10px;z-index:20;display:flex;align-items:center;justify-content:center;
 box-sizing:border-box;width:30px;height:30px;min-width:30px;min-height:30px;max-width:30px;max-height:30px;padding:0;margin:0;
 border:0;border-radius:50%;background:rgba(120,120,128,.16);color:rgba(60,60,67,.75);cursor:pointer;line-height:0;
 box-shadow:none;transform:none;-webkit-tap-highlight-color:transparent;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.une-sheet-close:hover{background:rgba(120,120,128,.26)}
.une-sheet-close:active{background:rgba(120,120,128,.34)}
.une-sheet-close:focus-visible{outline:2px solid #007aff;outline-offset:2px}
.une-sheet-close svg{display:block;width:12px;height:12px;flex:0 0 auto;pointer-events:none}
.une-sheet{position:relative}
.une-sheet>:is(header,.modal-header,.office-ribbon-modal-header,.lookup-dialog-header):first-child,
.une-sheet>.une-sheet-close+:is(header,.modal-header){padding-left:48px!important}
.une-sheet-replaced{display:none!important}
.une-sheet-dragging{transition:none!important}`;

export function ensureSheetStyles(){
 if(typeof document==='undefined'||document.getElementById(STYLE_ID))return;
 const style=document.createElement('style');
 style.id=STYLE_ID;style.textContent=CSS;
 document.head.appendChild(style);
}

const SVG_NS='http://www.w3.org/2000/svg';
function xIcon():SVGSVGElement{
 const svg=document.createElementNS(SVG_NS,'svg');
 svg.setAttribute('viewBox','0 0 12 12');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
 const path=document.createElementNS(SVG_NS,'path');
 path.setAttribute('d','M2 2l8 8M10 2l-8 8');path.setAttribute('stroke','currentColor');
 path.setAttribute('stroke-width','2');path.setAttribute('stroke-linecap','round');path.setAttribute('fill','none');
 svg.appendChild(path);
 return svg;
}

/** The X as a plain DOM button (for popups built without React). */
export function createSheetCloseButton(onClose:()=>void,label='Close'):HTMLButtonElement{
 ensureSheetStyles();
 const button=document.createElement('button');
 button.type='button';button.className='une-sheet-close';button.setAttribute('aria-label',label);
 button.appendChild(xIcon());
 button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();onClose();});
 return button;
}

/** The X as a React element. */
export function SheetCloseButton({onClose,label='Close'}:{onClose:()=>void;label?:string}){
 React.useEffect(()=>{ensureSheetStyles();},[]);
 return React.createElement('button',{type:'button',className:'une-sheet-close','aria-label':label,
  onClick:(event:React.MouseEvent)=>{event.preventDefault();event.stopPropagation();onClose();}},
  React.createElement('svg',{viewBox:'0 0 12 12','aria-hidden':'true',focusable:'false'},
   React.createElement('path',{d:'M2 2l8 8M10 2l-8 8',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round',fill:'none'})));
}

const TYPING='input,textarea,select,[contenteditable="true"],[contenteditable=""],[data-no-swipe]';
/** The nearest box (from the touched element up to the popup) that can scroll up. */
function scrolledDown(target:Element|null,panel:HTMLElement){
 for(let el:Element|null=target;el&&el!==panel.parentElement;el=el.parentElement){
  if(el instanceof HTMLElement&&el.scrollTop>0&&el.scrollHeight>el.clientHeight)return true;
  if(el===panel)break;
 }
 return false;
}

/**
 * Swipe down to close. Touch only (a mouse drag selects text as usual).
 * Returns a function that removes the handlers.
 */
export function attachSwipeToClose(panel:HTMLElement|null|undefined,onClose:()=>void):()=>void{
 if(!panel||typeof window==='undefined')return ()=>{};
 let startX=0,startY=0,startAt=0,dy=0,active=false,dragging=false;
 const reset=(animate:boolean)=>{
  panel.classList.remove('une-sheet-dragging');
  if(animate&&typeof panel.animate==='function'&&dy>0)
   panel.animate([{transform:'translateY('+dy+'px)'},{transform:'translateY(0)'}],{duration:180,easing:'cubic-bezier(.2,.8,.2,1)'});
  panel.style.transform='';panel.style.opacity='';
  dy=0;active=false;dragging=false;
 };
 const start=(event:TouchEvent)=>{
  if(event.touches.length!==1)return;
  const target=event.target as Element|null;
  if(target?.closest?.(TYPING)||scrolledDown(target,panel))return;
  const touch=event.touches[0]!;
  startX=touch.clientX;startY=touch.clientY;startAt=performance.now();dy=0;active=true;dragging=false;
 };
 const move=(event:TouchEvent)=>{
  if(!active)return;
  const touch=event.touches[0]!;
  const x=touch.clientX-startX,y=touch.clientY-startY;
  if(!dragging){
   if(y<8&&Math.abs(x)<8)return;
   // Sideways or upwards: a normal scroll or a slider, not a close.
   if(y<=0||Math.abs(x)>y){active=false;return;}
   dragging=true;panel.classList.add('une-sheet-dragging');
  }
  event.preventDefault();
  dy=Math.max(0,y);
  panel.style.transform='translateY('+dy+'px)';
  panel.style.opacity=String(Math.max(.6,1-dy/800));
 };
 const end=()=>{
  if(!active)return;
  if(!dragging){active=false;return;}
  const speed=dy/Math.max(1,performance.now()-startAt);
  const far=dy>Math.min(140,panel.getBoundingClientRect().height*.25)||(dy>40&&speed>.6);
  if(!far){reset(true);return;}
  panel.classList.remove('une-sheet-dragging');
  const from=dy;
  dy=0;active=false;dragging=false;
  const done=()=>{panel.style.transform='';panel.style.opacity='';onClose();};
  if(typeof panel.animate!=='function'){done();return;}
  const animation=panel.animate([{transform:'translateY('+from+'px)',opacity:1},{transform:'translateY(100vh)',opacity:.4}],
   {duration:200,easing:'cubic-bezier(.4,0,1,1)',fill:'forwards'});
  let finished=false;
  const finish=()=>{if(finished)return;finished=true;done();};
  animation.onfinish=finish;animation.oncancel=finish;
  window.setTimeout(finish,320);
 };
 panel.addEventListener('touchstart',start,{passive:true});
 panel.addEventListener('touchmove',move,{passive:false});
 panel.addEventListener('touchend',end);
 panel.addEventListener('touchcancel',()=>reset(true));
 return ()=>{
  panel.removeEventListener('touchstart',start);
  panel.removeEventListener('touchmove',move);
  panel.removeEventListener('touchend',end);
  reset(false);
 };
}

/** React: X + swipe on the given popup box. */
export function useSwipeToClose(ref:React.RefObject<HTMLElement|null>,onClose:()=>void,enabled=true){
 const close=React.useRef(onClose);
 close.current=onClose;
 React.useEffect(()=>{
  if(!enabled)return;
  return attachSwipeToClose(ref.current,()=>close.current());
 },[enabled,ref]);
}

/* ---------- Popups drawn by other code ---------- */

/** Popup boxes found on the page. The message box and print renders are never touched. */
export const SHEET_PANELS=[
 '.modal-backdrop>.modal','.modal-backdrop>.modal-card','.modal-backdrop>[role="dialog"]',
 '.office-ribbon-modal-backdrop>*','.smart-dialog-backdrop>.smart-dialog','.lookup-dialog-backdrop>.lookup-dialog',
 '.record-form-dialog','.md-shortcut-dialog','.palette-dialog','.page-details-dialog','.page-inventory-import-dialog',
 '.tenant-create-dialog','.permission-role-dialog','.named-credential-modal','.multi-page-delete-dialog',
 '.profile-password-dialog','.smart-filter-dialog','.smart-record-filter-dialog',
 'dialog[open]','[role="dialog"][aria-modal="true"]','[role="alertdialog"][aria-modal="true"]'
].join(',');
const NEVER='.une-message-screen,.formula-print-preview,[data-print-render],[data-no-sheet],.une-sheet,.md-mobile-sheet,'
 +'.formula-screen-modal,.formula-screen-card,.formula-screen-frame,.une-display-pairing,.une-till-picker';
const ICON_CLOSE=/^\s*[×✕✖xX╳]\s*$/;
const CLOSE_WORDS=/^(close|cancel|done|dismiss|not now|back)\b/i;

/** The popup's own close control: an X first, then a Close/Cancel button. */
export function findCloseControl(panel:Element):{element:HTMLElement;icon:boolean}|null{
 const buttons=Array.from(panel.querySelectorAll<HTMLElement>('button,[role="button"]'))
  .filter(button=>!button.closest('.une-sheet-close')&&!(button as HTMLButtonElement).disabled);
 for(const button of buttons){
  const label=(button.getAttribute('aria-label')??button.getAttribute('title')??'').trim();
  const text=(button.textContent??'').trim();
  if(ICON_CLOSE.test(text)||(/^close\b/i.test(label)&&(!text||ICON_CLOSE.test(text)||text.length<=1)))return {element:button,icon:true};
 }
 for(const button of buttons){
  const label=(button.getAttribute('aria-label')??'').trim();
  const text=(button.textContent??'').trim();
  if(CLOSE_WORDS.test(text)||CLOSE_WORDS.test(label))return {element:button,icon:false};
 }
 return null;
}

/** Give one popup the sheet look. Returns false when it has no way to close. */
export function enhanceSheet(panel:HTMLElement):boolean{
 if(panel.matches(NEVER)||panel.parentElement?.closest('.une-sheet,.une-message-screen,.formula-print-preview,[data-no-sheet]'))return false;
 const control=findCloseControl(panel);
 if(!control)return false;
 ensureSheetStyles();
 panel.classList.add('une-sheet');
 if(typeof getComputedStyle==='function'&&getComputedStyle(panel).position==='static')panel.style.position='relative';
 const close=()=>{if(control.element.isConnected)control.element.click();};
 // An X of its own is replaced by the round one at the top-left (one X only).
 if(control.icon)control.element.classList.add('une-sheet-replaced');
 panel.appendChild(createSheetCloseButton(close));
 attachSwipeToClose(panel,close);
 return true;
}

let observer:MutationObserver|null=null;
/** Start once (main.tsx). Watches the page for new popups. */
export function installSheetChrome(){
 if(observer||typeof document==='undefined'||typeof MutationObserver==='undefined')return;
 const scan=(root:ParentNode)=>{
  // The node itself, the popup it was added into (its buttons can arrive later), and popups inside it.
  const own=root instanceof HTMLElement?root.closest<HTMLElement>(SHEET_PANELS):null;
  const found=own?[own]:[];
  for(const panel of [...found,...Array.from(root.querySelectorAll<HTMLElement>(SHEET_PANELS))])
   if(!panel.classList.contains('une-sheet'))enhanceSheet(panel);
 };
 let pending=false;
 const queue:ParentNode[]=[];
 observer=new MutationObserver(records=>{
  for(const record of records){
   for(const node of Array.from(record.addedNodes))if(node instanceof HTMLElement)queue.push(node);
   // <dialog> opened later (showModal) or a popup's buttons arriving after it.
   if(record.type==='attributes'&&record.target instanceof HTMLElement)queue.push(record.target);
  }
  if(pending)return;
  pending=true;
  // One pass per frame: React adds a popup in several steps.
  requestAnimationFrame(()=>{pending=false;for(const root of queue.splice(0))if((root as Node).isConnected)scan(root);});
 });
 observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open','aria-modal']});
 scan(document);
}
