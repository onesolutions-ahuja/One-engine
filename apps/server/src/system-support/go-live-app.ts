import {createHash} from 'node:crypto';
import type {CompilerObject,CompilerPage} from '../page-compiler/compilePage.js';
import {pageValueRules} from '../page-compiler/code/pageValueRules.js';
import {MAIN_OBJECTS,MAIN_SAVES} from './go-main-objects.js';
import {PageScriptService} from '../page-compiler/pageScriptService.js';

/**
 * Publish GO's app: the pages of one version, as the live UI asks for them. The browser runs the
 * same UI as the live app (apps/web, built once per release); only the page files come from here.
 * Each page is its saved design plus the code file the live app would get for it
 * (PageScriptService), so a page draws and behaves the same. Runs in the build process: data in,
 * data out.
 */
export type GoLivePage={apiName:string;variant:string;page:Record<string,unknown>};
export type GoLiveInput={tenantId:string;appApi:string;pages:GoLivePage[];objects:readonly CompilerObject[];
 /** functions.json bindings: the steps of each component's actions, by event. */
 events:Record<string,Record<string,unknown>>};
/** What the Go server must know about one page's code file (live.json, "builds"). */
export type GoLiveCode={page:string;variant:string;
 /** The live UI's action key ("Pay:click") -> the action the Go server runs. */
 actions:Record<string,{bindingKey:string;event:string;main?:true}>;
 /** Rows the page keeps: which Object, whose child, and the fields its code reads. */
 sets:Record<string,{object:string;parent?:string;parentField?:string;fields?:string[]}>;
 /** Values a person types, and values only page code writes (page-session-values.ts). */
 typed:string[];owned:string[];
 /** Some kept rows are objects only the main server has. */
 main?:true};
export type GoLiveApp={files:Array<{path:string;content:string}>;builds:Record<string,GoLiveCode>;issues:string[]};

const said=(error:unknown)=>error instanceof Error?error.message:String(error);
export const pageFile=(apiName:string,variant:string)=>apiName+'.'+variant;
/** The live UI accepts a page's code only with a ticket of this form. Go has no use for one. */
const ticketOf=(buildId:string)=>createHash('sha256').update('go'+buildId).digest('base64url').slice(0,43);

/**
 * Go numbers every message box ("click__box1__yes"). The live UI does too, except when the whole
 * action is one box: then its answers are "click__yes" and "click__no".
 */
export const goEvent=(event:string)=>event.replace(/^([A-Za-z0-9]+)__(yes|no)(?=$|__)/,'$1__box1__$2');

const SAVES=new Set(['CREATERECORD','UPDATERECORD','DELETERECORD']);
/** Why the main server runs this action, or '' when the Go server does. */
function leftToMain(action:unknown):string{
 const {broken,steps}=(action??{}) as {broken?:unknown;steps?:Array<{message?:{value?:unknown}}>};
 if(broken===true)return 'it could not be converted for GO'
  +String(steps?.[0]?.message?.value??'').replace(/^This action cannot run/,'');
 let why='';
 const walk=(node:unknown):void=>{
  if(why||!node||typeof node!=='object')return;
  if(!Array.isArray(node)){
   const {name,object}=node as {name?:unknown;object?:unknown};
   if(typeof object==='string'&&(MAIN_OBJECTS.has(object)||SAVES.has(String(name))&&MAIN_SAVES.has(object)))why='it uses '+object;
  }
  for(const part of Object.values(node))walk(part);
 };
 walk(action);
 return why;
}

export function goLiveApp(input:GoLiveInput):GoLiveApp{
 const scripts=new PageScriptService(),issues:string[]=[],builds:Record<string,GoLiveCode>={},files:GoLiveApp['files']=[];
 for(const {apiName,variant,page} of input.pages){
  const name=pageFile(apiName,variant);
  if(page.pageType==='Print Template'){
   files.push({path:'pages/'+name+'.json',content:JSON.stringify({page})});
   continue;
  }
  let answer:Record<string,unknown>={page};
  try{
   const {buildId,built}=scripts.buildAppPage(input.tenantId,input.appApi,page as unknown as CompilerPage,input.objects);
   const actions:GoLiveCode['actions']={};
   for(const action of built.pageCode.actions){
    const wanted=goEvent(action.event),root=wanted.split('__')[0]!;
    const bindingKey=[apiName+'.'+variant,apiName].map(start=>start+'/'+action.componentId+'/actionFlows')
     .find(key=>input.events[key]);
    const event=bindingKey&&Object.keys(input.events[bindingKey]!).find(item=>item.toLowerCase()===root.toLowerCase());
    const why=!bindingKey||event===undefined?'it could not be converted for GO':leftToMain(input.events[bindingKey]![event]);
    actions[action.key]={bindingKey:bindingKey??'',event:(event??root)+wanted.slice(root.length),...(why?{main:true as const}:{})};
    // One that only changes the screen runs in the browser and never asks a server.
    if(why&&(action.data||action.server)&&action.event===root)
     issues.push('The main server runs the action '+action.key+' on '+apiName+' ('+variant+'): '+why);
   }
   for(const issue of built.pageCode.issues)
    issues.push('ERROR: '+apiName+' ('+variant+') '+issue.componentId+' '+issue.where+': '+issue.error);
   const rules=pageValueRules(page as unknown as CompilerPage,built.pageCode);
   builds[buildId]={page:apiName,variant,actions,typed:rules.typed,owned:rules.owned,
    ...(built.pageCode.recordSets.some(set=>MAIN_OBJECTS.has(set.object))?{main:true as const}:{}),
    sets:Object.fromEntries(built.pageCode.recordSets.map(set=>[set.key,{object:set.object,
     ...(set.parent?{parent:set.parent.key,parentField:set.parent.field}:{}),
     ...((set as {fields?:string[]}).fields?{fields:(set as {fields?:string[]}).fields}:{})}]))};
   files.push({path:'code/'+buildId+'.js',content:built.code});
   answer={page,script:{ticket:ticketOf(buildId),buildId}};
  }catch(error){
   // As in the live app: the page still opens, on the engine that needs no code file.
   issues.push('ERROR: '+apiName+' ('+variant+') has no code file, its buttons will not work: '+said(error));
  }
  files.push({path:'pages/'+name+'.json',content:JSON.stringify(answer)});
 }
 if(!Object.keys(builds).length)throw new Error('No page of this app could be built'+(issues.length?': '+issues.join('; '):''));
 return {files,builds,issues};
}
