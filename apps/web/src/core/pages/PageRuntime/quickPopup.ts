/**
 * A popup over the page without showModal(): the browser then marks everything behind it inert and
 * works out the style of every element again, ~40 ms on a till page with 19,000 of them before the
 * popup can be drawn. A popover is on top the same way for 1 ms. What inert did is done here: a shade
 * takes the taps, Tab stays in the popup, Escape closes it, and focus goes back where it was.
 * A locked screen is never opened like this (FormulaScreenDialog): it keeps showModal().
 */
type Open={dialog:HTMLElement;shade:HTMLElement;escape:()=>void};
const stack:Open[]=[];
const canFocus='a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';

/** A real modal is open (a locked screen, a message): a popover would open dead under it. */
const modalOpen=()=>{try{return [...document.getElementsByTagName('dialog')].some(dialog=>dialog.open&&dialog.matches(':modal'));}catch{return true;}};
export const quickPopups=():boolean=>typeof HTMLElement!=='undefined'&&typeof HTMLElement.prototype.showPopover==='function'&&!modalOpen();

const shown=(element:HTMLElement)=>element.getClientRects().length>0&&getComputedStyle(element).visibility!=='hidden';
function focusIn(dialog:HTMLElement):void{
 const wanted=[...dialog.querySelectorAll<HTMLElement>('[autofocus]'),...dialog.querySelectorAll<HTMLElement>(canFocus)];
 for(const element of wanted.slice(0,12)){
  element.focus({preventScroll:true});
  if(document.activeElement===element)return;
 }
 dialog.tabIndex=-1;dialog.focus({preventScroll:true});
}
function onKey(event:KeyboardEvent):void{
 const top=stack.at(-1);
 if(!top||modalOpen())return;
 if(event.key==='Escape'){event.preventDefault();event.stopPropagation();top.escape();return;}
 if(event.key!=='Tab')return;
 const all=[...top.dialog.querySelectorAll<HTMLElement>(canFocus)].filter(shown),now=document.activeElement;
 if(!all.length){event.preventDefault();return;}
 const edge=event.shiftKey?all[0]:all[all.length-1];
 if(now!==edge&&top.dialog.contains(now))return;
 event.preventDefault();
 (event.shiftKey?all[all.length-1]:all[0]).focus();
}
/** The page behind asks for focus: back to the popup. Not for ever, should the page insist. */
let sentBack:number[]=[];
function onFocus(event:FocusEvent):void{
 const top=stack.at(-1),to=event.target;
 if(!top||!(to instanceof HTMLElement)||top.dialog.contains(to)||to.closest('dialog[open],[popover]'))return;
 const now=Date.now();
 sentBack=sentBack.filter(at=>now-at<1000);
 if(sentBack.length>=3)return;
 sentBack.push(now);focusIn(top.dialog);
}

/** Open it; the answer closes it. */
export function openQuickPopup(dialog:HTMLDialogElement,escape:()=>void):()=>void{
 const before=document.activeElement;
 const shade=document.createElement('div');
 shade.className='formula-screen-shade';
 shade.setAttribute('popover','manual');shade.setAttribute('aria-hidden','true');
 // A tap beside the popup does nothing, and the field being typed in keeps the focus.
 shade.addEventListener('pointerdown',event=>event.preventDefault());
 shade.addEventListener('mousedown',event=>event.preventDefault());
 // One popup makes way for the next (age check, then payment): the page behind stays dimmed between them.
 const last=[...document.querySelectorAll<HTMLElement>('.formula-screen-shade.formula-screen-leaving:not(.formula-screen-under)')].pop();
 if(last){shade.style.setProperty('--shade-from',getComputedStyle(last).opacity);last.style.visibility='hidden';}
 document.body.append(shade);
 dialog.setAttribute('popover','manual');
 shade.showPopover();dialog.showPopover();
 // Styles and the parts that ask "is a popup open" read this.
 dialog.setAttribute('open','');
 const mine:Open={dialog,shade,escape};
 if(!stack.length){document.addEventListener('keydown',onKey,true);document.addEventListener('focusin',onFocus,true);}
 // One grey layer, under the top popup: two made the page darker, and lighter again as the lower one closed.
 stack.at(-1)?.shade.classList.add('formula-screen-under');
 stack.push(mine);
 focusIn(dialog);
 return ()=>{
  const at=stack.indexOf(mine);
  if(at>=0)stack.splice(at,1);
  stack.at(-1)?.shade.classList.remove('formula-screen-under');
  if(!stack.length){document.removeEventListener('keydown',onKey,true);document.removeEventListener('focusin',onFocus,true);}
  const had=dialog.contains(document.activeElement);
  dialog.removeAttribute('open');
  try{dialog.hidePopover();}catch{/* taken off the page already */}
  dialog.removeAttribute('popover');
  shade.remove();
  if(had&&before instanceof HTMLElement&&before.isConnected)before.focus({preventScroll:true});
 };
}
/** The shade leaves with its popup. */
export function shadeLeaves(dialog:Element|null|undefined):void{
 const at=stack.findIndex(item=>item.dialog===dialog);
 if(at<0)return;
 stack[at].shade.classList.add('formula-screen-leaving');
 // Below another popup it goes quietly; on top, the grey goes back under the one below.
 if(at<stack.length-1)dialog?.classList.add('formula-screen-covered');
 else stack[at-1]?.shade.classList.remove('formula-screen-under');
}
