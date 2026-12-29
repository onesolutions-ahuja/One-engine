import type {LightningAppMetadata,LightningPageMetadata,PageComponentMetadata} from '../../../../metadata/Definitions/metadata';
import {pageAppsWithPopups} from '../../pageAppMembership';
import {brokenPageLinks} from '../../pageLinkCheck';

/**
 * App versions from Page Builder: Save records a version of the whole app (server keeps the
 * last 7), Publish makes one version live. A version with broken links (a component opening a
 * page that no longer exists, on ANY page of the app) is saved but cannot be published.
 */
type Request=<T>(path:string,init?:RequestInit)=>Promise<T>;
export type AppVersion={version:number;published:boolean;
 /** Made live with Publish at some time (the TS app). */
 tsPublished?:boolean;errorCount:number;errors:string[];pages:number;
 /** Menu pages in order, then popups (older versions may not know which were in the menu). */
 pageList?:{apiName:string;menu:boolean}[];homePage?:string;
 createdAt:string;createdBy:string;modifiedAt:string;modifiedBy:string};
/** One published GO app version. appVersion: the saved version it was made from (null: not known). */
export type GoAppVersion={version:number;running:boolean;builtAt:string;builtBy:string;appVersion:number|null;canEdit:boolean;
 pageList:{apiName:string;menu:boolean}[];homePage:string};
export type RestoredAppVersion={menu:string[];popups:string[];home:string;missing:string[]};
export type AppLinkError={page:string;component:string;message:string};

/** The app's pages: its navigation and assigned pages, and the popups they open. */
export function appPageNames(appId:string,apps:readonly LightningAppMetadata[],pages:readonly LightningPageMetadata[],
 extra:readonly string[]=[]):string[]{
 const owners=pageAppsWithPopups(apps,pages);
 const names=new Set(extra);
 for(const page of pages)if(owners.get(page.apiName)?.includes(appId))names.add(page.apiName);
 return [...names];
}

/** Broken links on every page of the app. Pages being edited are checked as they are now; the
 * others as saved, in the layout the page opens in (its default layout, e.g. Custom for quidtill;
 * an unused Desktop copy must not block Publish). `layoutOf` defaults to Desktop. */
export async function appBrokenLinks(request:Request,names:readonly string[],pages:readonly LightningPageMetadata[],
 edited:ReadonlyMap<string,readonly PageComponentMetadata[]>,
 layoutOf:(name:string)=>string=()=>'Desktop'):Promise<AppLinkError[]>{
 const label=(name:string)=>pages.find(page=>page.apiName===name)?.label||name;
 const errors:AppLinkError[]=[];
 const queue=[...names];
 const worker=async()=>{
  for(let name=queue.shift();name!==undefined;name=queue.shift()){
   let components=edited.get(name);
   if(!components){
    const result=await request<{page:LightningPageMetadata}>(
     `/metadata/pages/${encodeURIComponent(name)}/layouts/${encodeURIComponent(layoutOf(name))}/editor`).catch(()=>null);
    components=result?.page.components??[];
   }
   for(const link of brokenPageLinks(components,pages))
    errors.push({page:label(name),component:link.component,message:link.message});
  }
 };
 await Promise.all(Array.from({length:Math.min(6,queue.length)},worker));
 return errors.sort((a,b)=>a.page.localeCompare(b.page)||a.component.localeCompare(b.component));
}

export const describeLinkErrors=(errors:readonly AppLinkError[],max=3)=>errors.slice(0,max)
 .map(error=>error.page+' › '+error.component+': '+error.message).join('; ')+(errors.length>max?' …':'');

/** Save = a version of the whole app: its pages, its menu order and its start page. */
export async function recordAppVersion(request:Request,appId:string,names:readonly string[],errors:readonly AppLinkError[],
 menu:readonly string[]=[],home=''){
 return request<{version:number;versions:AppVersion[]}>('/metadata/apps/'+encodeURIComponent(appId)+'/versions',
  {method:'POST',body:JSON.stringify({pages:names,errors,menu,home})});
}
const versionPath=(appId:string,version:number)=>'/metadata/apps/'+encodeURIComponent(appId)+'/versions/'+version;
/** Restore: the app goes back to that version in the builder (deleted pages come back). Not live. */
export async function restoreAppVersion(request:Request,appId:string,version:number){
 return request<RestoredAppVersion>(versionPath(appId,version)+'/restore',{method:'POST',body:'{}'});
}
/** Delete a saved version (never the live one). */
export async function deleteAppVersion(request:Request,appId:string,version:number){
 return (await request<{versions:AppVersion[]}>(versionPath(appId,version),{method:'DELETE'})).versions;
}
/** Page bar × on Save: the page is hidden while a kept version uses it (Restore brings it back). */
export async function deleteAppPage(request:Request,appId:string,pageApi:string){
 await request<void>('/metadata/apps/'+encodeURIComponent(appId)+'/pages/'+encodeURIComponent(pageApi)+'/delete',
  {method:'POST',body:'{}'});
}
export async function listAppVersions(request:Request,appId:string){
 return (await request<{versions:AppVersion[]}>('/metadata/apps/'+encodeURIComponent(appId)+'/versions')).versions;
}
const goVersionsPath=(appId:string)=>'/metadata/apps/'+encodeURIComponent(appId)+'/go-versions';
export async function listGoAppVersions(request:Request,appId:string){
 return (await request<{versions:GoAppVersion[]}>(goVersionsPath(appId))).versions;
}
/** The GO app runs this converted version again; nothing is converted and no page changes. */
export async function restoreGoAppVersion(request:Request,appId:string,version:number){
 return (await request<{versions:GoAppVersion[]}>(goVersionsPath(appId)+'/'+version+'/restore',{method:'POST',body:'{}'})).versions;
}
/** What each tab of App versions shows. The server keeps more than the 7 newest saves (what the TS and GO
 * versions were made from), and every one it keeps is in one of the tabs. */
export function appVersionTabs(versions:readonly AppVersion[],go:readonly GoAppVersion[]){
 const newest=[...versions].sort((a,b)=>b.version-a.version),published=newest.filter(item=>item.tsPublished);
 const ts=published.filter((item,index)=>index<7||item.published);
 const elsewhere=new Set([...ts.map(item=>item.version),...go.map(item=>item.appVersion)]);
 const saved=newest.filter((item,index)=>index<7||index===newest.length-1||!elsewhere.has(item.version));
 const first=ts.some(item=>item.published)?'ts':go.some(item=>item.running)?'go':'saved';
 return {ts,saved,first} as {ts:AppVersion[];saved:AppVersion[];first:'ts'|'go'|'saved'};
}
/** Publishing also builds the app's standalone app: a build failure comes back here (the
 * version is still live) so the builder shows "Build failed: <reason>" instead of a green toast. */
export type AppPublishResult={versions:AppVersion[];
 standalone?:{version:number|null;issues:string[];error:string|null}};
export async function publishAppVersion(request:Request,appId:string,version:number){
 return request<AppPublishResult>('/metadata/apps/'+encodeURIComponent(appId)+'/versions/'+version+'/publish',
  {method:'POST',body:'{}'});
}
