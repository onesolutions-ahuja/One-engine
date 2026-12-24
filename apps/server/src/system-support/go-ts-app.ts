import {buildPageCode} from '../page-compiler/code/pageCode.js';
import {compilePage,type CompilerObject} from '../page-compiler/compilePage.js';
import {generateStandaloneApp} from '../page-compiler/standalone/standaloneApp.js';
import {GO_ACTIONS,GO_MAIN,GO_SERVER} from './go-ts-app-files.js';

/**
 * Publish GO's TS app: the same generator as the normal publish (generateStandaloneApp), fed from
 * the snapshot the Go package is made from, so a button and its Go action are always one version.
 * Nothing of the generated app is rewritten; three files of its own join it to the Go server
 * (go-ts-app-files.ts). Runs in the build process: data in, data out.
 */
export type GoTsPage={apiName?:unknown;variant?:unknown;components?:unknown}&Record<string,unknown>;
export type GoTsAppInput={appApi:string;title:string;pages:GoTsPage[];objects:readonly CompilerObject[];home?:string;
 /** functions.json bindings: each action-flows binding's events. */
 events:Record<string,string[]>};
export type GoUiActions=Record<string,Record<string,{bindingKey:string;event:string}>>;
export type GoTsApp={files:Array<{path:string;content:string}>;actions:GoUiActions;issues:string[]};

const said=(error:unknown)=>error instanceof Error?error.message:String(error);
const INDEX_LINE=/^export \* from ['"]\.\/actions['"];$/m;

/** Actions saved in an older form than a formula ("Pay.click"): the TS app has no code for them. */
function notFormulas(components:unknown):string[]{
 const found:string[]=[];
 for(const item of Array.isArray(components)?components:[]){
  const {id,label,properties}=(item??{}) as {id?:unknown;label?:unknown;properties?:Record<string,unknown>};
  const flows=properties?.actionFlows;
  if(!flows||typeof flows!=='object'||Array.isArray(flows))continue;
  for(const [event,flow] of Object.entries(flows)){
   const {actionType,formula,code}=(flow??{}) as {actionType?:unknown;formula?:unknown;code?:unknown};
   if(typeof actionType==='string'&&actionType&&typeof formula!=='string'&&typeof code!=='string')
    found.push(String(properties?.navigatorName||label||id)+'.'+event);
  }
 }
 return found;
}

export function goTsApp(input:GoTsAppInput):GoTsApp{
 const issues:string[]=[],pages=[];
 for(const page of input.pages){
  const apiName=String(page.apiName??''),variant=String(page.variant??'Desktop');
  for(const component of notFormulas(page.components))
   issues.push('ERROR: '+component+' on '+apiName+' is not a formula: it does nothing in this app');
  const design={...page,components:Array.isArray(page.components)?page.components:[]};
  try{pages.push({apiName,variant,page:design as never,
   pageCode:buildPageCode(compilePage(design as never,input.objects))});}
  catch(error){issues.push('ERROR: '+apiName+' ('+variant+') is left out, it does not build: '+said(error));}
 }
 const drawn=pages.filter(page=>(page.page as {components:unknown[]}).components.length>0
  &&(page.page as {pageType?:unknown}).pageType!=='Print Template');
 if(!drawn.length)throw new Error('No page of this app could be built');
 const home=input.home||drawn[0]!.apiName;
 // Opening on some other page than the till is worse than keeping the last version.
 if(!pages.some(page=>page.apiName===home))throw new Error('Home page '+home+' is not in the build'
  +(issues.length?': '+issues.join('; '):''));
 const app=generateStandaloneApp({appApi:input.appApi,title:input.title,pages,objects:input.objects as never,home});
 const files=app.files.map(file=>{
  if(file.path!=='data/index.ts')return file;
  if(!INDEX_LINE.test(file.content))throw new Error('data/index.ts no longer exports ./actions');
  return {...file,content:file.content.replace(INDEX_LINE,'export * from '+JSON.stringify('./go-actions')+';')};
 });
 if(files.every(file=>file.path!=='data/index.ts'))throw new Error('The TS app has no data/index.ts');
 files.push({path:'data/go-actions.ts',content:GO_ACTIONS},{path:'go-server.ts',content:GO_SERVER},
  {path:'go-main.tsx',content:GO_MAIN});
 const actions:GoUiActions={};
 for(const action of app.actions){
  // Two layouts with the same button share its key: the first layout's action, as in the TS server file.
  const page=actions[action.page]??={};
  if(page[action.key])continue;
  const bindingKey=[action.page+'.'+action.variant,action.page]
   .map(name=>name+'/'+action.componentId+'/actionFlows').find(key=>input.events[key]);
  const event=bindingKey&&input.events[bindingKey]!.find(name=>name.toLowerCase()===action.event.toLowerCase());
  if(!bindingKey||event===undefined){
   issues.push('ERROR: the action '+action.key+' on '+action.page+' was not converted for GO: that button will show an error');
   continue;
  }
  page[action.key]={bindingKey,event};
 }
 return {files,actions,issues:[...issues,...app.issues]};
}
