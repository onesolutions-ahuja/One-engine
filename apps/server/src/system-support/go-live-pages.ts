import {appHomeFormFactor,type AppRuntime} from '../system-files/app-runtime.js';
import {runtimeLayoutVariant} from '../system-files/page-layout-version-runtime.js';
import type {PageRuntime} from '../system-files/page-runtime.js';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import {pageFile,type GoLivePage} from './go-live-app.js';
import {appPageLayoutFallbacks} from './page-layout-fallback.js';

/**
 * Which page file the Go server answers for a page, a pop-up, a print template and the start page,
 * on each kind of screen. Worked out once, at publish, by the very services that answer the live
 * app (PageRuntime, AppRuntime), so the same page and layout open in both.
 */
export const FACTORS=['Desktop','Tablet','Phone','Custom'] as const;
type Factor=typeof FACTORS[number];
/** `custom`: the layout used first when the window's width is within these. */
export type GoLiveChoice={by:Partial<Record<Factor,string>>;custom?:{file:string;min:number;max:number}};
export type GoLiveRoutes={pages:Record<string,GoLiveChoice>;popups:Record<string,GoLiveChoice>;prints:Record<string,GoLiveChoice>;
 /** By profile; '' is everyone else. */
 homes:Record<string,GoLiveChoice>;summaries:unknown[]};
export type GoLiveSource={pages:Pick<PageRuntime,'resolveAppPage'|'resolveInScreenPage'|'load'|'list'>;
 apps:Pick<AppRuntime,'homePage'|'homeLayoutVariant'>;db:Pick<SqlPersistence,'query'>};
type Page=Record<string,unknown>;
type Snapshot={apiName?:unknown;variant?:unknown;pageType?:unknown;version?:unknown}&Page;

const number=(value:unknown,other:number)=>typeof value==='number'?value:other;
/** Drawn full screen without the app frame: a component on the page asks for it (as server.ts). */
const standalone=(components:readonly unknown[])=>components.some(item=>
 (item as {properties?:{standalonePresentation?:unknown}}|null)?.properties?.standalonePresentation===true);

export async function goLivePages(from:GoLiveSource,tenantId:string,appApi:string,snapshot:readonly Snapshot[]):
 Promise<{pages:GoLivePage[];routes:GoLiveRoutes;issues:string[]}>{
 const files=new Map<string,GoLivePage>(),issues:string[]=[];
 const pinned=new Map(snapshot.map(page=>[pageFile(String(page.apiName),String(page.variant??'Desktop')),page]));
 /** Keep a page the live app would answer; its name in the version folder. */
 const keep=(found:{page?:unknown}|null|undefined):string|undefined=>{
  const page=found?.page as Page|null|undefined;
  if(!page||typeof page.apiName!=='string')return undefined;
  const variant=String(page.layoutVariant??'Desktop'),name=pageFile(page.apiName,variant);
  if(!files.has(name)){
   const own=pinned.get(name);
   // The buttons were converted from the app version's layout: the page must be that layout too.
   if(own&&typeof page.publishedRevision==='number'&&typeof own.version==='number'&&own.version!==page.publishedRevision){
    issues.push(name+' was published on its own after this app version: this app keeps the version\'s layout '+own.version);
    const {activation:_a,menuPosition:_m,variant:_v,version:_n,...design}=own;
    files.set(name,{apiName:page.apiName,variant,page:{...page,...design}});
   }else files.set(name,{apiName:page.apiName,variant,page});
  }
  return name;
 };
 const targeted=(found:{page?:unknown}|null|undefined):GoLiveChoice['custom']=>{
  const page=found?.page as Page|null|undefined;
  if(page?.customTargetEnabled!==true)return undefined;
  const file=keep(found);
  return file?{file,min:number(page.customTargetMinWidth,320),max:number(page.customTargetMaxWidth,10000)}:undefined;
 };
 const routes:GoLiveRoutes={pages:{},popups:{},prints:{},homes:{},summaries:[]};
 const names=[...new Set(snapshot.map(page=>String(page.apiName)))];
 const typeOf=new Map(snapshot.map(page=>[String(page.apiName),String(page.pageType??'')]));
 for(const name of names){
  const type=typeOf.get(name)!;
  const choice:GoLiveChoice={by:{}};
  if(type==='In-Screen Page'||type==='Print Template'){
   for(const factor of FACTORS){
    const file=keep(await from.pages.resolveInScreenPage(tenantId,appApi,name,factor,type));
    if(file)choice.by[factor]=file;
   }
   if(Object.keys(choice.by).length)routes[type==='Print Template'?'prints':'popups'][name]=choice;
   else issues.push('ERROR: '+name+' ('+type+') cannot be opened from this app: it is not active or not assigned to it');
   continue;
  }
  if(type==='Record Page')continue;
  for(const factor of FACTORS){
   let found=null;
   for(const tried of [factor,...appPageLayoutFallbacks(factor)]){
    found=await from.pages.resolveAppPage(tenantId,appApi,name,tried);
    if(found)break;
   }
   if(!found){
    const layout=await from.apps.homeLayoutVariant(tenantId,name,runtimeLayoutVariant(factor));
    found=await from.pages.resolveAppPage(tenantId,appApi,name,layout==='Mobile'?'Phone':layout);
   }
   const file=keep(found);
   if(file)choice.by[factor]=file;
  }
  const custom=targeted(await from.pages.resolveAppPage(tenantId,appApi,name,'Custom',undefined,true));
  if(custom)choice.custom=custom;
  if(Object.keys(choice.by).length||custom)routes.pages[name]=choice;
  // A start page need not be a page of its own address.
  else if(type!=='Home Page')issues.push('ERROR: '+name+' cannot be opened from this app: it is not active or not assigned to it');
 }
 // The start page, as homePageAnswer in server.ts picks it, for every profile somebody has.
 const {rows}=await from.db.query<{profile_id:string|null}>('SELECT DISTINCT profile_id FROM md_user_profiles WHERE tenant_id=$1',[tenantId]);
 for(const profile of ['',...rows.map(row=>String(row.profile_id??'')).filter(Boolean)]){
  const home=async(factor:Factor)=>{
   const assigned=await from.apps.homePage(tenantId,appApi,appHomeFormFactor(factor),profile);
   if(!assigned?.apiName)return null;
   return from.pages.load(tenantId,assigned.apiName,
    await from.apps.homeLayoutVariant(tenantId,assigned.apiName,runtimeLayoutVariant(factor)));
  };
  const choice:GoLiveChoice={by:{}};
  for(const factor of FACTORS){
   for(const tried of [factor,...appPageLayoutFallbacks(factor)] as Factor[]){
    const file=keep(await home(tried));
    if(file){choice.by[factor]=file;break;}
   }
  }
  const first=await from.apps.homePage(tenantId,appApi,appHomeFormFactor('Custom'),profile);
  const wide=first?.apiName?await from.pages.load(tenantId,first.apiName,'Custom').catch(()=>null):null;
  const assignments=((wide?.page as Page|undefined)?.activationAssignments??[]) as Array<{formFactors?:unknown;scope?:unknown;appId?:unknown;profileId?:unknown}>;
  if(assignments.some(item=>Array.isArray(item.formFactors)&&item.formFactors.includes('Custom')
    &&(item.scope==='Org Default'||item.appId===appApi&&(item.scope==='App Default'||item.profileId===profile)))){
   const custom=targeted(wide);
   if(custom)choice.custom=custom;
  }
  if(profile&&JSON.stringify(choice)===JSON.stringify(routes.homes['']))continue;
  routes.homes[profile]=choice;
 }
 if(!Object.keys(routes.homes['']!.by).length)throw new Error('This app has no start page');
 // A line about each page, as the live app gets them (appRuntimeMetadata in server.ts).
 const mine=new Set([...files.values()].map(file=>file.apiName));
 routes.summaries=(await from.pages.list(tenantId)).filter(page=>mine.has(String((page as {apiName?:unknown}).apiName))).map(page=>{
  const {components,...rest}=page as unknown as {components:Array<{type?:unknown}>}&Page;
  const reportComponents=['Dashboard','Report Chart'].filter(type=>components.some(item=>item.type===type));
  return {...rest,components:[],standalonePresentation:standalone(components),...(reportComponents.length?{reportComponents}:{})};
 });
 return {pages:[...files.values()],routes,issues};
}
