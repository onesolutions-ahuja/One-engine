import {clearFieldAccessCache} from './fieldRules';
/**
 * Permissions on an open page. They are loaded with the session and kept in memory (the
 * server checks every save, so this copy only decides what the screen shows). They are read
 * again:
 *  - at once when someone changes roles or permissions (the live stream says "permissions"),
 *  - and every 5 minutes as a backup (a stream that was down missed the notice).
 * After a reload, `PERMISSIONS_CHANGED_EVENT` is sent on window: field boxes read their access
 * again, and pages read their rows again (pageLiveWiring).
 */
export const PERMISSIONS_CHANGED_EVENT='une:permissions-changed';
export const PERMISSION_REFRESH_MS=5*60_000;

type Loader=()=>Promise<unknown>;
/** How the session is read again: GET /auth/me (it also updates the formula session). Tests pass a fake. */
let loader:Loader|null=null;
export function setPermissionLoader(next:Loader|null):void{loader=next;}
const load:Loader=()=>loader?loader():import('../../authentication/Client/authClient')
 .then(client=>client.apiRequest('/auth/me'));

let running:Promise<void>|null=null;
let version=0;
/** What the last reload said (only a real change tells the screens). */
let lastSeen:string|null=null;
const accessOf=(payload:unknown):string=>{
 const user=(payload as {user?:Record<string,unknown>}|null)?.user??{};
 try{return JSON.stringify([user.permissions,user.fieldAccess,user.customPermissions,user.offlineBlocked,user.recordTypeAccess,user.customFields]);}
 catch{return String(Math.random());}
};
/** Permission reloads so far (a component can compare to know it must read its access again). */
export const permissionVersion=():number=>version;

/** Read this user's permissions again. Calls made while one runs share it. */
export function refreshPermissions(forced=false):Promise<void>{
 if(running)return running;
 running=(async()=>{
  try{
   const seen=accessOf(await load());
   // The 5-minute check found nothing new: screens keep what they show.
   if(seen===lastSeen)return;
   const first=lastSeen===null;
   lastSeen=seen;
   clearFieldAccessCache();
   // The first reload only learns the starting point (a notice before it still redraws).
   if(first&&!forced)return;
   version++;
   if(typeof window!=='undefined'&&typeof window.dispatchEvent==='function')
    window.dispatchEvent(new CustomEvent(PERMISSIONS_CHANGED_EVENT,{detail:{version}}));
  }catch(error){
   // Signed out or offline: the next notice or the 5-minute check tries again.
   console.warn('[permissions] reload failed:',error instanceof Error?error.message:error);
  }finally{running=null;}
 })();
 return running;
}

let timer:ReturnType<typeof setInterval>|null=null;
let pages=0;
/** The 5-minute backup check runs while at least one page is open. Returns stop. */
export function startPermissionRefresh(everyMs=PERMISSION_REFRESH_MS):()=>void{
 pages++;
 // The starting point, so the first check (or a notice) can tell a real change.
 if(lastSeen===null)void refreshPermissions();
 if(!timer){
  timer=setInterval(()=>{void refreshPermissions();},everyMs);
  (timer as {unref?:()=>void}).unref?.();
 }
 let stopped=false;
 return ()=>{
  if(stopped)return;
  stopped=true;
  pages--;
  if(!pages&&timer){clearInterval(timer);timer=null;}
 };
}

/** Run `listener` after every permission reload; returns stop. */
export function onPermissionsChanged(listener:()=>void):()=>void{
 if(typeof window==='undefined')return ()=>undefined;
 const handler=()=>listener();
 window.addEventListener(PERMISSIONS_CHANGED_EVENT,handler);
 return ()=>window.removeEventListener(PERMISSIONS_CHANGED_EVENT,handler);
}
