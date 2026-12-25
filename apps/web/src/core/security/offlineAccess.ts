/**
 * The Offline permission (Permission Sets and Profiles: the Offline tick of an Object or a field).
 * Ticked, the default, changes nothing. Not ticked: with no internet, a button or a save that uses it
 * does not start, and the person sees a popup. Page designers do nothing for it, in any app.
 */
const identityKey=Symbol.for('une.authenticatedFormulaIdentity');
const blockedNames=():Readonly<Record<string,string>>=>
 ((globalThis as Record<symbol,unknown>)[identityKey] as {offlineBlocked?:Readonly<Record<string,string>>}|null|undefined)?.offlineBlocked??{};

/** No internet. An app with its own server on the device says so itself (window.__uneOffline):
 * there the browser still reaches a server, but not the platform. */
export function isOffline():boolean{
 const own=(globalThis as {__uneOffline?:unknown}).__uneOffline;
 if(typeof own==='boolean')return own;
 return typeof navigator!=='undefined'&&navigator.onLine===false;
}

export class OfflineRefusal extends Error{
 readonly offlineRefusal=true;
 constructor(readonly label:string){
  super('No internet\n\n'+label+' can\'t be used offline. Connect to the internet and try again.');
  this.name='OfflineRefusal';
 }
}
export const isOfflineRefusal=(error:unknown):error is OfflineRefusal=>
 Boolean(error)&&typeof error==='object'&&(error as {offlineRefusal?:unknown}).offlineRefusal===true;

/** The label of the first Object or Object.Field that may not be used now, or ''. */
export function offlineBlockedLabel(names:readonly string[]):string{
 if(!isOffline())return '';
 const blocked=blockedNames();
 for(const name of names){
  const label=blocked[name]??blocked[name.split('.')[0]];
  if(label)return label;
 }
 return '';
}
export function assertOnlineFor(names:readonly string[]):void{
 const label=offlineBlockedLabel(names);
 if(label)throw new OfflineRefusal(label);
}

let showing:Promise<void>|null=null;
/** The popup. Several refusals at once are one popup. */
export function showOfflineRefusal(error:OfflineRefusal):Promise<void>{
 showing??=import('../pages/PageRuntime/messageScreen')
  .then(({showMessageScreen})=>showMessageScreen({kind:'info',message:error.message}))
  .then(()=>undefined).finally(()=>{showing=null;});
 return showing;
}

/** A record saved directly (a form, a list edited in place): /records/<Object>[/<Id>] with field values. */
export function assertRecordSaveAllowed(path:string,init?:RequestInit):void{
 const method=init?.method?.toUpperCase();
 if(!method||!['POST','PUT','PATCH','DELETE'].includes(method)||!isOffline())return;
 const object=/^\/records\/([A-Za-z][A-Za-z0-9_]*)(?:\/[^/?]+)?(?:\?|$)/.exec(path)?.[1];
 if(!object)return;
 let body:unknown;
 try{body=JSON.parse(String(init?.body??'null'));}catch{body=null;}
 const values=body&&typeof body==='object'?(body as {values?:unknown}).values??body:null;
 const fields=values&&typeof values==='object'&&!Array.isArray(values)?Object.keys(values):[];
 try{assertOnlineFor([object,...fields.map(field=>object+'.'+field)]);}
 catch(error){
  if(isOfflineRefusal(error))void showOfflineRefusal(error);
  throw error;
 }
}
