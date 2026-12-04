import {tillDeviceKey} from '../../authentication/TillDevice/deviceTill';
import {postToSecondScreen} from './screenFormula';

/**
 * One page drives another (VB style: Form2.Text1.Text = …):
 *   @Pages.CustomerDisplay.Cart.Value = x     (PAGEVALUE) sets a component of that page
 *   @Pages.CustomerDisplay.PlayLoop          (RUNONPAGE) runs that page's Public Sub
 * wherever that page shows: in this window, on the second screen this device opened, and on
 * the screens paired with this device (the server keeps the newest value per component and
 * a run counter per Sub; the display reads them with its sale and tabs, live).
 * The display then only shows things: the page that sells decides what it shows.
 */
export const PAGE_VALUE_EVENT='une:page-value';
export const PAGE_RUN_EVENT='une:page-run';
export type PageValueMessage={page:string;component:string;property:string;value:unknown};
export type PageRunMessage={page:string;sub:string};
const NAME=/^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const plain=(value:unknown)=>value===null||value===undefined?'':
 ['string','number','boolean'].includes(typeof value)?value:String(value);

type Request=<T>(path:string,init?:RequestInit)=>Promise<T>;
async function post(path:string,body:Record<string,unknown>,request?:Request):Promise<void>{
 const device=tillDeviceKey();
 if(!/^[A-Za-z0-9_-]{16,128}$/.test(device))return;
 const send=request??(await import('../../authentication/Client/authClient')).apiRequest;
 await send(path,{method:'POST',body:JSON.stringify({deviceKey:device,...body})});
}

/** PAGEVALUE effect: this window, the second screen, then the paired screens (through the server). */
export async function sendPageValue(message:PageValueMessage,request?:Request):Promise<void>{
 if(![message.page,message.component].every(name=>NAME.test(name))||!/^[A-Za-z]{1,40}$/.test(message.property))
  throw Error('Write @Pages.Page.Component.Property = value');
 const detail={...message,value:plain(message.value)};
 window.dispatchEvent(new CustomEvent(PAGE_VALUE_EVENT,{detail}));
 postToSecondScreen({type:PAGE_VALUE_EVENT,...detail});
 await post('/screens/value',detail,request);
}
/** RUNONPAGE effect: the page's Public Sub runs where that page shows. */
export async function runOnPage(message:PageRunMessage,request?:Request):Promise<void>{
 if(!NAME.test(message.page)||!NAME.test(message.sub))throw Error('Write @Pages.Page.SubName');
 window.dispatchEvent(new CustomEvent(PAGE_RUN_EVENT,{detail:message}));
 postToSecondScreen({type:PAGE_RUN_EVENT,...message});
 await post('/screens/run',message,request);
}

/** A page listens for values and runs meant for it (this window and the window that opened it). */
export function listenPageMessages(page:string,onValue:(message:PageValueMessage)=>void,onRun:(sub:string)=>void):()=>void{
 const name=page.toLowerCase();
 const mine=(detail:{page?:unknown}|null|undefined)=>String(detail?.page??'').toLowerCase()===name;
 const take=(detail:Record<string,unknown>|null|undefined,kind:string)=>{
  if(!detail||!mine(detail))return;
  if(kind===PAGE_VALUE_EVENT&&typeof detail.component==='string'&&typeof detail.property==='string')
   onValue({page,component:detail.component,property:detail.property,value:detail.value});
  else if(kind===PAGE_RUN_EVENT&&typeof detail.sub==='string'&&NAME.test(detail.sub))onRun(detail.sub);
 };
 const onValueEvent=(event:Event)=>take((event as CustomEvent).detail,PAGE_VALUE_EVENT);
 const onRunEvent=(event:Event)=>take((event as CustomEvent).detail,PAGE_RUN_EVENT);
 const onMessage=(event:MessageEvent)=>{
  if(event.origin!==window.location.origin)return;
  const data=event.data as Record<string,unknown>|null;
  if(data&&(data.type===PAGE_VALUE_EVENT||data.type===PAGE_RUN_EVENT))take(data,String(data.type));
 };
 window.addEventListener(PAGE_VALUE_EVENT,onValueEvent);
 window.addEventListener(PAGE_RUN_EVENT,onRunEvent);
 window.addEventListener('message',onMessage);
 return ()=>{
  window.removeEventListener(PAGE_VALUE_EVENT,onValueEvent);
  window.removeEventListener(PAGE_RUN_EVENT,onRunEvent);
  window.removeEventListener('message',onMessage);
 };
}

/**
 * A paired display: what the followed device stored ("page|component|property" -> value,
 * "page|sub" -> run number). Each value is applied when it changes; a Sub runs when its number
 * changes, and once when the display first sees it (a display that starts later still starts
 * the loop the till asked for).
 */
export function mirroredPageApplier(page:string,onValue:(message:PageValueMessage)=>void,onRun:(sub:string)=>void){
 const prefix=page.toLowerCase()+'|';
 const seenValues=new Map<string,string>();
 const seenRuns=new Map<string,number>();
 return (values:Record<string,unknown>|undefined,runs:Record<string,unknown>|undefined)=>{
  for(const [key,value] of Object.entries(values??{})){
   if(!key.startsWith(prefix))continue;
   const [component,property]=key.slice(prefix.length).split('|');
   if(!component||!property)continue;
   const text=JSON.stringify(value);
   if(seenValues.get(key)===text)continue;
   seenValues.set(key,text);
   onValue({page,component,property,value});
  }
  for(const [key,count] of Object.entries(runs??{})){
   if(!key.startsWith(prefix)||typeof count!=='number')continue;
   if(seenRuns.get(key)===count)continue;
   seenRuns.set(key,count);
   onRun(key.slice(prefix.length));
  }
 };
}
