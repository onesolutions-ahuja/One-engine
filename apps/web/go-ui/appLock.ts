/**
 * On a till, App Studio's "Sign-in expires after" is how long the app may stand untouched: after
 * that it goes to its first page, which asks for the PIN (or shows its sign-in) as it was designed.
 * The till's own server says the time, from its own copy, so it works offline. In a browser there
 * is no such server: the app's sign-in ends there by itself.
 */
import {APP_LOCK_EVENT} from '../src/core/pages/PageRuntime/readyScreens';
import {onGuestPage} from '../src/core/authentication/GuestAccess/guestAccess';
import {onPairedScreenPage} from '../src/core/authentication/PairedScreen/pairedScreen';
import {livePath} from './address';

const LOOK_MS=5_000;
/** The setting is asked for again this often: a change in App Studio needs no restart. */
const ASK_MS=60_000;
export type Lock={/** 0: never. */afterMs:number;touched:number;/** Locked, and nobody touched it since. */done:boolean};
/** Lock now? A save or a card payment under way is waited for: `busy`. */
export function lockDue(lock:Lock,now:number,busy:boolean):boolean{
 if(busy||lock.done||!lock.afterMs||now-lock.touched<lock.afterMs)return false;
 lock.done=true;
 return true;
}
let saving=0,longSaveOver=0;
/** A step this long is one the shop waits for (a card machine): the time starts again when it is over. */
const LONG_MS=10_000;
/** A button's work is on its way. */
export const whileSaving=<T>(call:Promise<T>):Promise<T>=>{
 const began=Date.now();
 saving++;
 const over=()=>{saving--;if(Date.now()-began>LONG_MS)longSaveOver=Date.now();};
 void call.then(over,over);
 return call;
};

export function startAppLock(ask:()=>Promise<{till?:boolean;lockAfterSeconds?:number}>):void{
 // The customer's screen and a guest's own page are never locked.
 if(/^\/display\/?$/.test(livePath())||onPairedScreenPage()||onGuestPage())return;
 const lock:Lock={afterMs:0,touched:Date.now(),done:false};
 for(const name of ['pointerdown','keydown','wheel','touchstart'])
  window.addEventListener(name,()=>{lock.touched=Date.now();lock.done=false;},{capture:true,passive:true});
 const read=async()=>{
  const status=await ask().catch(()=>null);
  // Not a till: nothing to do here.
  if(status&&!status.till)return;
  if(status)lock.afterMs=(status.lockAfterSeconds??0)*1000;
  window.setTimeout(()=>void read(),ASK_MS);
 };
 void read();
 window.setInterval(()=>{
  lock.touched=Math.max(lock.touched,longSaveOver);
  if(lockDue(lock,Date.now(),saving>0))window.dispatchEvent(new CustomEvent(APP_LOCK_EVENT));
 },LOOK_MS);
}
