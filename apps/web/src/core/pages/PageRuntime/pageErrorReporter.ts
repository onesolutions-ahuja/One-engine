/**
 * Browser side of the page error log (server: system-support/page-error-log.ts).
 * reportPageError() is for failures that used to be dropped silently (live refresh,
 * record sets, a component that fails to draw). installPageErrorReporter() also sends
 * window errors and unhandled promise errors. Never throws and never blocks the page:
 * the same error is sent once per page load, at most 30 per load, in small batches.
 */
import {tillDeviceKey} from '../../authentication/TillDevice/deviceTill';

export type PageErrorReport={page?:string;app?:string;component?:string;action?:string;message:string;detail?:string};

const sent=new Set<string>();
let queue:PageErrorReport[]=[];
let timer:ReturnType<typeof setTimeout>|undefined;
let total=0;
const MAX_PER_LOAD=30;

const currentPage=()=>{
 if(typeof window==='undefined')return {page:'',app:''};
 const parts=window.location.pathname.split('/').filter(Boolean);
 const appAt=parts.indexOf('app');
 return {app:appAt>=0?parts[appAt+1]??'':'',page:parts.at(-1)??''};
};

function flush(){
 timer=undefined;
 const errors=queue.splice(0);
 if(!errors.length)return;
 const key=tillDeviceKey();
 // Signed-in request (same token as the page); keepalive: still sent when the page is closing.
 // (Loaded when first needed: the sign-in client reads the build settings.)
 void import('../../authentication/Client/authClient').then(({apiRequest})=>apiRequest('/page-errors',{method:'POST',keepalive:true,
  body:JSON.stringify({errors:errors.map(item=>({...item,deviceKey:key}))})})).catch(()=>undefined);
}

export function reportPageError(report:PageErrorReport|string,error?:unknown){
 try{
  const item=typeof report==='string'?{message:report}:report;
  const reason=error instanceof Error?error.message:error===undefined?'':String(error);
  const message=(item.message+(reason?': '+reason:'')).slice(0,1000);
  if(!message.trim())return;
  const where=currentPage();
  const full={...where,...item,message,detail:item.detail??(error instanceof Error?String(error.stack??'').slice(0,4000):'')};
  const id=[full.page,full.component,full.action,message].join('|');
  if(sent.has(id)||total>=MAX_PER_LOAD)return;
  sent.add(id);total++;
  console.warn('[page-error]',message);
  queue.push(full);
  timer??=setTimeout(flush,2000);
 }catch{/* reporting must never break the page */}
}

let installed=false;
export function installPageErrorReporter(){
 if(installed||typeof window==='undefined')return;
 installed=true;
 window.addEventListener('error',event=>{
  // Script or image that failed to load from another origin: no useful message.
  if(!event.message)return;
  reportPageError({message:event.message,detail:event.error instanceof Error?String(event.error.stack??''):
   String(event.filename??'')+':'+String(event.lineno??'')});
 });
 window.addEventListener('unhandledrejection',event=>{
  const reason=event.reason;
  reportPageError({message:'Unhandled: '+(reason instanceof Error?reason.message:String(reason))
   ,detail:reason instanceof Error?String(reason.stack??''):''});
 });
 window.addEventListener('pagehide',()=>{if(timer){clearTimeout(timer);flush();}});
}

/** For .catch(): keep going, but log what failed (no more silent catches). */
export const reportedAs=(what:string)=>(error:unknown)=>{reportPageError(what,error);};
