/**
 * Which Till this device is (@ThisPage.Till.*). People sign in on any device (BYOD), so
 * the DEVICE, not the person, decides the Till and its Location (the number prefix).
 *  - Device key: the installed app passes the OS vendor id (window.__uneDeviceKey);
 *    a browser makes a random key once and keeps it here. It is not a secret.
 *  - The server maps the key to a Till (Till.DeviceKey). Until a device is set up, the
 *    till page asks once "Which till is this?".
 *  - Attached devices: the installed app (Android/Windows) also sets
 *    window.__uneAttachedDevices = ['<USB/Bluetooth/serial id>', ...] at start-up. A drawer or
 *    printer fixed to one Till (Named Device "Attached to Till") then sets the device up with
 *    no question. See docs/APP-BUILD-CHECKLIST.md.
 */
import {renamedAppId} from '../../workspace/Navigation/shortAppEntry';
export type DeviceTill={Id:string;Name:string;Code:string;Location:string;LocationCode:string};
export type DeviceTillChoice={Id:string;Name:string;Code:string;Location:string};
export type DeviceTillState={status:'unknown'|'loading'|'set'|'unset'|'error';till:DeviceTill|null;
 tills:DeviceTillChoice[];error?:string;
 /** The device whose sale this screen shows (a customer display: its Till's key). */
 mirrorKey?:string};
type Request=<T>(path:string,init?:RequestInit)=>Promise<T>;

const KEY='md.device.key';
const pattern=/^[A-Za-z0-9_-]{16,128}$/;
let state:DeviceTillState={status:'unknown',till:null,tills:[]};
const listeners=new Set<()=>void>();
const publish=(next:DeviceTillState)=>{
 state=next;
 // Printers and drawers attached to this till are picked first (ActionDevices.currentTillId).
 if(typeof globalThis!=='undefined')(globalThis as {__uneTillId?:string}).__uneTillId=next.till?.Id??'';
 listeners.forEach(listener=>listener());
};
let loading:Promise<DeviceTillState>|null=null;

/** IDs of devices the installed app sees attached (empty in a browser). */
export function attachedDevices():string[]{
 const injected=typeof window==='undefined'?undefined:(window as {__uneAttachedDevices?:unknown}).__uneAttachedDevices;
 return Array.isArray(injected)?injected.filter((id):id is string=>typeof id==='string'&&id.length>=3&&id.length<=128).slice(0,20):[];
}

export function tillDeviceKey():string{
 const injected=typeof window==='undefined'?undefined:(window as {__uneDeviceKey?:unknown}).__uneDeviceKey;
 if(typeof injected==='string'&&pattern.test(injected))return injected;
 try{
  const saved=window.localStorage.getItem(KEY);
  if(saved&&pattern.test(saved))return saved;
  const made=crypto.randomUUID();
  window.localStorage.setItem(KEY,made);
  return made;
 }catch{return '';}
}
export const deviceTillState=()=>state;
/** A customer display opened from a till ("Open display", SCREEN(…, "second")) shows that
 * till's sale: the opener passes its own key as ?mirror=, kept for reloads of this window.
 * It wins over the server's guess, so no setup is needed for a display opened this way. */
const MIRROR='md.device.mirror';
export function openerMirrorKey():string{
 try{
  const fromUrl=new URLSearchParams(window.location.search).get('mirror');
  if(fromUrl&&pattern.test(fromUrl)){window.sessionStorage.setItem(MIRROR,fromUrl);return fromUrl;}
  const saved=window.sessionStorage.getItem(MIRROR);
  if(saved&&pattern.test(saved))return saved;
  // A window paired at /display follows the till it was paired with (its own pairing).
  const own=JSON.parse(window.sessionStorage.getItem('md.screen.window')??'null') as {key?:string;mirror?:string}|null;
  if(own?.key&&own.mirror&&pattern.test(own.mirror))return own.mirror;
  // After a restart: only on the last paired screen's own page, never on the till's pages.
  const path=window.localStorage.getItem(PAIRED_PATH);
  const paired=window.localStorage.getItem(PAIRED_MIRROR);
  // Stored path may be legacy /une/apps/SMARTTILL/pages/<page>; current address is
  // canonical /quidtill?page=<page>. Compare app+page identity, not the raw path.
  const identity=(value:string)=>{
   const url=new URL(value,'https://x.invalid');
   const legacy=/^\/une\/apps\/([^/]+)\/pages\/([^/]+)\/?$/.exec(url.pathname);
   if(legacy)return renamedAppId(decodeURIComponent(legacy[1]))+'/'+decodeURIComponent(legacy[2]).toLowerCase();
   const page=url.searchParams.get('page');
   const slug=url.pathname.replace(/^\/|\/$/g,'');
   return page&&slug&&!slug.includes('/')?renamedAppId(slug)+'/'+page.toLowerCase():url.pathname.replace(/\/$/,'');
  };
  return path&&identity(path)===identity(window.location.pathname+window.location.search)&&paired&&pattern.test(paired)?paired:'';
 }catch{return '';}
}
/** Set by /display when a till pairs a screen (see pairedScreen.ts). */
export const PAIRED_MIRROR='md.screen.mirror';
export const PAIRED_PATH='md.screen.path';
/** @ThisPage.Device.MirrorKey in the browser: the opening till, else what the server says, else this device. */
export function mirrorDeviceKey():string{return openerMirrorKey()||state.mirrorKey||tillDeviceKey();}
export function subscribeDeviceTill(listener:()=>void){listeners.add(listener);return ()=>{listeners.delete(listener);};}
/** @ThisPage.Till.<field> as the browser knows it ('' until known; the server decides on save). */
export function deviceTillValue(field:string):string{
 const value=state.till?.[field as keyof DeviceTill];
 return typeof value==='string'?value:'';
}

/** Ask the server once per page load (again after a set-up). */
export function loadDeviceTill(request:Request,force=false):Promise<DeviceTillState>{
 if(loading&&!force)return loading;
 if(!force&&(state.status==='set'||state.status==='unset'))return Promise.resolve(state);
 const deviceKey=tillDeviceKey();
 publish({...state,status:'loading'});
 loading=request<{till:DeviceTill|null;tills?:DeviceTillChoice[];mirrorKey?:string}>('/till-device/current',
  {method:'POST',body:JSON.stringify({deviceKey,attachedDevices:attachedDevices()})})
  .then(answer=>{publish({status:answer.till?'set':'unset',till:answer.till,tills:answer.tills??[],
   mirrorKey:typeof answer.mirrorKey==='string'&&pattern.test(answer.mirrorKey)?answer.mirrorKey:undefined});return state;})
  .catch(error=>{publish({status:'error',till:null,tills:[],error:error instanceof Error?error.message:'Till unavailable'});return state;})
  .finally(()=>{loading=null;});
 return loading;
}

/** A Named Device changed somewhere: true when this device just lost its Till (it was picked on
 * another device, or its app was signed out). The person stays signed in; the page then opens
 * again without a Till, so the app can ask which one this is. */
export async function lostDeviceTill(request:Request):Promise<boolean>{
 if(state.status!=='set')return false;
 return (await loadDeviceTill(request,true)).status==='unset';
}

/** Set this device up as one Till (needs edit access to Till, e.g. a manager). */
export async function assignDeviceTill(request:Request,tillId:string,takeoverCode=''):Promise<DeviceTill>{
 const answer=await request<{till:DeviceTill}>('/till-device/assign',
  {method:'POST',body:JSON.stringify({deviceKey:tillDeviceKey(),tillId,...(takeoverCode?{takeoverCode}:{})})});
 publish({status:'set',till:answer.till,tills:[]});
 return answer.till;
}

/** Tests only. */
export function resetDeviceTillForTests(next:DeviceTillState={status:'unknown',till:null,tills:[]}){state=next;loading=null;}
