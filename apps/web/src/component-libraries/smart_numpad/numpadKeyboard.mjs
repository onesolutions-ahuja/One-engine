// Physical keyboard for Smart Numpad: only the numpad the user last tapped or clicked
// (the "selected" one) takes keys, like the till lock pad. Tapping anywhere else
// clears the selection, so with many numpads on a page only one ever types.
let selected=null;
const listeners=new Set();
const notify=()=>listeners.forEach(fn=>fn(selected));
export const selectedNumpad=()=>selected;
export function selectNumpad(id){if(selected!==id){selected=id;notify();}}
export function onNumpadSelection(fn){listeners.add(fn);return ()=>listeners.delete(fn);}
// A keypad the person cannot reach (another tab, or behind an open popup such as "Till locked")
// never takes keys, also not when it was tapped before the popup opened.
const reachable=new Map();
export function registerNumpad(id,isLive){reachable.set(id,isLive);return ()=>reachable.delete(id);}
const canTake=id=>!reachable.has(id)||reachable.get(id)();
/** Behind a popup box that is open over the page (SmartRuntime.jsx, layerPopup). */
export function behindPopup(root){
 const open=[...document.querySelectorAll(".layer-popup-popup")].filter(popup=>popup.getClientRects().length);
 return open.length>0&&!open.some(popup=>popup.contains(root));
}
// "Keyboard without tap" numpads, in the order they appeared. With no numpad tapped, the first
// one still on screen takes the keys (a tapped numpad always wins).
const always=new Map();
export function registerAlwaysNumpad(id,isLive){always.set(id,isLive);return ()=>always.delete(id);}
/** Should numpad `id` take this key press? */
export function takesKeys(id){
 if(selected!==null&&canTake(selected))return selected===id;
 for(const [other,isLive] of always)if(isLive())return other===id;
 return false;
}
if(typeof document!=="undefined"&&!globalThis.__uneNumpadPointer){
 globalThis.__uneNumpadPointer=true;
 document.addEventListener("pointerdown",event=>{
  const pad=event.target instanceof Element?event.target.closest("[data-numpad-id]"):null;
  selectNumpad(pad?pad.getAttribute("data-numpad-id"):null);
 },true);
}
/** Key → numpad action, or null when the numpad should ignore it. */
export function numpadKeyAction(key,mode){
 if(/^[0-9]$/.test(key))return key;
 if((key==="."||key===",")&&mode==="decimal")return ".";
 if(key==="Backspace")return "backspace";
 if(key==="Delete"||key==="Escape")return "C";
 if(key==="Enter")return "enter";
 return null;
}
/** Typing into a text box elsewhere must reach that box, not the numpad. */
export function typingElsewhere(target,ownInput){
 if(!(target instanceof Element)||target===ownInput)return false;
 return target.closest("input,textarea,select,[contenteditable=''],[contenteditable='true']")!==null;
}
