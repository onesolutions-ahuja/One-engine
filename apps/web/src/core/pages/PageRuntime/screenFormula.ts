import './messageScreen';
import {resolvePageActionRoute,type PageActionRoutingContext,type PageActionRoute} from './pageActionRouting';
import {appRoutePathForWindow} from '../../workspace/Navigation/appRouting';
import {tillDeviceKey} from '../../authentication/TillDevice/deviceTill';
import {SCREEN_TAB_EVENT,rememberRequestedTab,showMultiPageTab} from './multiPageScreens';

export type PopupScreen={page:string;sessionId:string;recordId:string;instance:string;inScreen:boolean;
 /** Page session that opened the popup: refreshed when the popup closes. */
 parentKey?:string;print?:boolean;
 /** The tab it was opened on (MultiPage:n), if any. */
 tab?:string;
 /** SCREEN(page, fullscreen): covers the screen; only CLOSESCREEN() inside it closes it. */
 locked?:boolean;
 /** SCREEN(page, forced): locked, but shown at popup size (not over the whole screen). */
 forced?:boolean;ready?:()=>void;failed?:(reason:Error)=>void};
/** SCREEN(Page[,mode[,record]][,MultiPage,tab]). The optional record (for example
 * @ThisPage.Cart2.recordId) is evaluated by the caller's resolveRecord with the
 * page's own formula context; the popup reads it as @ThisPage.Input.recordId. The
 * popup shares the session (@ThisPage.Session.Id) and gets its own page values. */
/** Where a SCREEN goes, as the published page code gives it (already converted, nothing to read). */
export type ScreenTarget={page:string;mode:string;modeGiven?:boolean;record?:string;multiPage?:string;tab?:number;seconds?:number};
/** SCREEN text (record pages, older screens): read it, then open it. The reader is loaded only
 * here: a published page's SCREEN steps come converted (openScreen), with nothing to read. */
export async function openFormulaScreen(source:string,context:PageActionRoutingContext,
 onNavigate:(route:PageActionRoute)=>void,parentKey:string,sessionId:string,recordId:string,
 resolveRecord?:(formula:string)=>unknown){
 const {parseScreenAction}=await import('../../../../../server/src/expression-engine/ActionFormulas.js');
 const parsed=parseScreenAction(source);
 const read=(formula:string)=>{
  if(!resolveRecord)throw Error('SCREEN needs a page formula context');
  return resolveRecord('='+formula);
 };
 if(parsed.pageValue)parsed.page=String(read(parsed.pageValue)??'');
 if(parsed.multiPageValue)parsed.multiPage=String(read(parsed.multiPageValue)??'');
 if(parsed.tabValue)parsed.tab=Number(read(parsed.tabValue));
 if(parsed.secondsValue)parsed.seconds=Number(read(parsed.secondsValue));
 return openScreen(parsed,context,onNavigate,parentKey,sessionId,recordId,resolveRecord);
}
/** Open a page: popup, this window, a new window, the second screen, or a MultiPage tab. */
export function openScreen(parsed:ScreenTarget,context:PageActionRoutingContext,
 onNavigate:(route:PageActionRoute)=>void,parentKey:string,sessionId:string,recordId:string,
 resolveRecord?:(formula:string)=>unknown){
 const {mode,record}=parsed;
 // Page API names are lowercase; formulas may keep the label's casing.
 const page=context.pages.find(item=>item.apiName===parsed.page)?.apiName
  ??context.pages.find(item=>item.apiName.toLowerCase()===parsed.page.toLowerCase())?.apiName
  ??parsed.page;
 if(record!==undefined){
  if(!resolveRecord)throw Error('SCREEN record Id needs a page formula context');
  // The parser drops the @ of a mention (@recordId, @value): restore it, or the
  // bare name is read as text and the popup opens with record "=recordId".
  const value=resolveRecord(/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*$/.test(record)?'@'+record:record);
  recordId=value===null||value===undefined?'':String(value);
 }
 // SCREEN(Page, Pages, 3): open tab 3 of MultiPage Pages where Page shows (this window, second
 // screen, paired or mirroring displays); this window never leaves for it. SCREEN(Page, current,
 // Pages, 3) also opens Page here when it shows nowhere (openPageTab).
 if(parsed.multiPage!==undefined&&mode==='current'){
  const multiPage=parsed.multiPage,tab=parsed.tab??0;
  return openPageTab(page,multiPage,tab,context,onNavigate,parsed.modeGiven!==false).then(shown=>{
   // SCREEN(Page, Pages, n, seconds): back to tab 0 after that long (a newer SCREEN cancels it).
   const seconds=parsed.seconds;
   const key=page.toLowerCase()+'|'+multiPage.toLowerCase();
   if(seconds)tabReturns.set(key,setTimeout(()=>{
    tabReturns.delete(key);
    void openPageTab(page,multiPage,0,context,onNavigate,false).catch(()=>undefined);
   },seconds*1000));
   return shown;
  });
 }
 // A popup or other window opens on that tab.
 if(parsed.multiPage!==undefined)rememberRequestedTab(page,parsed.multiPage,parsed.tab??0);
 const popupMode=mode==='popup'||mode==='fullscreen'||mode==='forced';
 const inScreen=popupMode&&context.pages.some(item=>
  item.apiName===page&&item.pageType==='In-Screen Page'&&item.status==='Active');
 const route=inScreen?null:resolvePageActionRoute({navigationTargetType:'App Page',navigationPageApiName:page},context);
 if(popupMode){
  const screen:PopupScreen={page,sessionId,recordId,instance:crypto.randomUUID(),inScreen,parentKey,
   ...(parsed.multiPage!==undefined?{tab:parsed.multiPage+':'+(parsed.tab??0)}:{}),...(mode==='fullscreen'?{locked:true}:mode==='forced'?{locked:true,forced:true}:{})};
  // A full-screen lock is remembered on this device until CLOSESCREEN(): refreshing the page opens it again.
  if(screen.locked)rememberLockedScreen(context.currentAppId,screen);
  const handled=!window.dispatchEvent(new CustomEvent('metadrive:open-formula-screen',{
   detail:{parentKey,screen},cancelable:true
  }));
  if(!handled&&window.dispatchEvent(new CustomEvent('metadrive:workspace-formula-screen',{cancelable:true,detail:{appId:context.currentAppId,screen}})))throw Error('This page has no popup host');
 }else if(route){
  if(mode==='current')onNavigate(route);
  else{
   // Another window reads its page and tab from the address: at /quidtill the page
   // must ride as ?page= (appRoutePathForWindow) or the window opens the start page.
   const base=appRoutePathForWindow(route);
   const path=base+(parsed.multiPage!==undefined?(base.includes('?')?'&':'?')
    +'tab='+encodeURIComponent(parsed.multiPage+':'+(parsed.tab??0)):'');
   if(mode==='second')void openSecondScreen(path,sessionId);
   else window.open(path,'_blank','noopener');
  }
 }
 return {navigated:true};
}

/** SCREEN(Page, Pages, n): open tab n of MultiPage Pages on Page. Where Page is already showing
 * (this window, the second screen, or screens that follow this device) it switches there. Only
 * SCREEN(Page, current, Pages, n) (`openHere`) opens Page in this window when it shows nowhere:
 * a till telling its customer display to change must never leave the till itself. */
const tabReturns=new Map<string,ReturnType<typeof setTimeout>>();
async function openPageTab(page:string,multiPage:string,tab:number,context:PageActionRoutingContext,
 onNavigate:(route:PageActionRoute)=>void,openHere:boolean):Promise<{navigated:true}>{
 const key=page.toLowerCase()+'|'+multiPage.toLowerCase();
 const pending=tabReturns.get(key);
 if(pending!==undefined){clearTimeout(pending);tabReturns.delete(key);}
 if(showMultiPageTab(page,multiPage,tab))return {navigated:true};
 let second=false;
 try{
  if(secondWindow&&!secondWindow.closed){
   const there=new URL(secondWindow.location.href);
   // /une/apps/<APP>/pages/<page>, or canonical /quidtill?page=<page>.
   second=there.pathname.toLowerCase().endsWith('/pages/'+page.toLowerCase())
    ||(there.searchParams.get('page')??'').toLowerCase()===page.toLowerCase();
   secondWindow.postMessage({type:SCREEN_TAB_EVENT,page,multiPage,tab},window.location.origin);
  }
 }catch{/* another site is open in it */}
 const device=tillDeviceKey();
 // Asked before on this device and no other screen shows it: it opens here at once, and the
 // question goes along behind (a screen paired since is known to the next tap).
 const askedKey='md.screen.elsewhere:'+device+'|'+key;
 const known=(()=>{try{return window.localStorage.getItem(askedKey);}catch{return null;}})();
 const goHere=()=>{
  const route=resolvePageActionRoute({navigationTargetType:'App Page',navigationPageApiName:page},context);
  if(!route)throw Error('Page '+page+' is not in this app');
  rememberRequestedTab(page,multiPage,tab);
  onNavigate(route);
 };
 const early=openHere&&!second&&known==='0';
 if(early)goHere();
 // Loaded here only: the sign-in client is not needed to open ordinary screens.
 const {apiRequest}=await import('../../authentication/Client/authClient');
 const {screens}=/^[A-Za-z0-9_-]{16,128}$/.test(device)
  ?await apiRequest<{screens:number}>('/screens/tab',{method:'POST',body:JSON.stringify({deviceKey:device,page,multiPage,tab})})
   .then(answer=>{try{window.localStorage.setItem(askedKey,String(answer.screens));}catch{/* private window */}return answer;})
   .catch(()=>({screens:0}))
  :{screens:0};
 // The tab is stored for this device either way: displays that mirror it pick it up.
 if(early||second||screens>0||!openHere)return {navigated:true};
 goHere();
 return {navigated:true};
}

/** SCREEN(Page,"second"): one window on the second monitor (full size where the browser
 * allows), sharing this page's session so its formulas read the same cart. Calling it
 * again reuses (refreshes) the same window. */
let secondWindow:Window|null=null;
export async function openSecondScreen(path:string,sessionId:string){
 const url=new URL(path,window.location.origin);
 if(/^[0-9a-f-]{36}$/i.test(sessionId))url.searchParams.set('screenSession',sessionId);
 // The second screen (a customer display) follows the till that opened it.
 const own=tillDeviceKey();
 if(/^[A-Za-z0-9_-]{16,128}$/.test(own))url.searchParams.set('mirror',own);
 let features='popup=yes';
 try{
  // Chrome/Edge: asks once to "manage windows on all displays", then places it on monitor 2.
  const details=await (window as unknown as {getScreenDetails?:()=>Promise<{
   screens:Array<{availLeft:number;availTop:number;availWidth:number;availHeight:number}>;currentScreen:unknown}>})
   .getScreenDetails?.();
  const other=details?.screens.find(screen=>screen!==details.currentScreen);
  if(other)features='popup=yes,left='+other.availLeft+',top='+other.availTop
   +',width='+other.availWidth+',height='+other.availHeight;
 }catch{/* permission declined: a normal window the user drags across */}
 if(secondWindow&&!secondWindow.closed){secondWindow.location.href=url.href;secondWindow.focus();return;}
 secondWindow=window.open(url.href,'une-second-screen',features);
}
/** Open the second-screen window unless it is already open (a till reloading must not
 * reload its display). False when the browser blocked it (no click yet, pop-ups not allowed). */
export async function ensureSecondScreen(path:string,sessionId:string):Promise<boolean>{
 const url=new URL(path,window.location.origin);
 if(/^[0-9a-f-]{36}$/i.test(sessionId))url.searchParams.set('screenSession',sessionId);
 const own=tillDeviceKey();
 if(/^[A-Za-z0-9_-]{16,128}$/.test(own))url.searchParams.set('mirror',own);
 if(secondWindow&&!secondWindow.closed)return true;
 let features='popup=yes';
 try{
  const details=await (window as unknown as {getScreenDetails?:()=>Promise<{
   screens:Array<{availLeft:number;availTop:number;availWidth:number;availHeight:number}>;currentScreen:unknown}>})
   .getScreenDetails?.();
  const other=details?.screens.find(screen=>screen!==details.currentScreen);
  if(other)features='popup=yes,left='+other.availLeft+',top='+other.availTop
   +',width='+other.availWidth+',height='+other.availHeight;
 }catch{/* no permission yet: a normal window */}
 // An empty URL finds the window of that name if it is already open, without reloading it.
 const found=window.open('','une-second-screen',features);
 if(!found)return false;
 let blank=true;
 try{blank=found.location.href==='about:blank';}catch{blank=false;}
 if(blank)found.location.href=url.href;
 secondWindow=found;
 return true;
}
/** CLOSESCREEN("second"). */
/** A message for the page on the second screen this window opened (if it is open). */
export function postToSecondScreen(message:unknown):void{
 try{if(secondWindow&&!secondWindow.closed)secondWindow.postMessage(message,window.location.origin);}
 catch{/* another site is open in it */}
}
export function closeSecondScreen(){
 if(secondWindow&&!secondWindow.closed)secondWindow.close();
 else{try{window.open('','une-second-screen')?.close();}catch{/* blocked */}}
 secondWindow=null;
 return {closed:true};
}

export function previewPrintTemplate(page:string,recordId:string,parentKey:string,sessionId:string,appId:string){
 return new Promise<void>((ready,failed)=>{
  const screen:PopupScreen={page,recordId,sessionId,instance:crypto.randomUUID(),inScreen:false,print:true,ready,failed};
  if(window.dispatchEvent(new CustomEvent('metadrive:open-formula-screen',{detail:{parentKey,screen},cancelable:true}))&&
     window.dispatchEvent(new CustomEvent('metadrive:workspace-formula-screen',{detail:{appId,screen},cancelable:true})))
   failed(Error('This page has no print preview host'));
 });
}

/** The popup a page asked for again while it is open: a second tap on Pay before the first one's
 * popup had drawn used to put a second Payment over the first. */
export const samePopup=(a:PopupScreen,b:PopupScreen):boolean=>!a.print&&!b.print&&a.page===b.page&&a.recordId===b.recordId
 &&a.parentKey===b.parentKey&&a.sessionId===b.sessionId&&a.tab===b.tab&&Boolean(a.locked)===Boolean(b.locked);
/** CLOSESCREEN(): closes the formula popup whose runtime instance is parentKey. */
export function closeFormulaScreen(pageSessionKey:string){
 const handled=!window.dispatchEvent(new CustomEvent('metadrive:close-formula-screen',{
  detail:{pageSessionKey},cancelable:true
 }));
 if(!handled)throw Error('CLOSESCREEN runs only inside a popup screen');
 return {closed:true};
}

/** SCREEN(page, fullscreen) on this device, kept until its CLOSESCREEN() (see WorkspaceFormulaScreen). */
export const LOCKED_SCREEN_KEY='une.lockedScreen';
export function rememberLockedScreen(appId:string|undefined,screen:PopupScreen):void{
 try{localStorage.setItem(LOCKED_SCREEN_KEY,JSON.stringify({appId:appId??'',page:screen.page,recordId:screen.recordId,
  sessionId:screen.sessionId,inScreen:screen.inScreen,forced:Boolean(screen.forced)}));}catch{/* storage blocked */}
}
export function forgetLockedScreen():void{try{localStorage.removeItem(LOCKED_SCREEN_KEY);}catch{/* storage blocked */}}
export function lockedScreen():{appId:string;screen:PopupScreen}|null{
 try{
  const saved=JSON.parse(localStorage.getItem(LOCKED_SCREEN_KEY)||'null') as null|{appId:string;page:string;recordId:string;sessionId:string;inScreen:boolean;forced?:boolean};
  if(!saved?.page)return null;
  return {appId:saved.appId,screen:{page:saved.page,recordId:saved.recordId||'',sessionId:saved.sessionId||'',inScreen:Boolean(saved.inScreen),
   instance:crypto.randomUUID(),locked:true,...(saved.forced?{forced:true}:{})}};
 }catch{return null;}
}
