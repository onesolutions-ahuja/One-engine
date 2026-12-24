import {compilePage,type CompiledPage,type CompilerObject,type CompilerPage} from '../page-compiler/compilePage.js';
import {buildPageCode,pageCodeModule,type PageCode} from '../page-compiler/code/pageCode.js';
import {checkPageFormulas} from '../page-compiler/code/checkPageFormulas.js';
import {readPageSource} from '../page-compiler/source/readPageSource.js';
import {serverCodeFromFiles} from '../page-compiler/source/serverPageCodeFromFiles.js';
import {auditPageCode} from '../page-compiler/source/pageCodeAudit.js';
import {convertGoPackage} from './go-publish-convert.js';
import {generateStandaloneApp} from '../page-compiler/standalone/standaloneApp.js';
import {goLiveApp,type GoLiveInput} from './go-live-app.js';
import {pageServerFiles} from '../page-compiler/standalone/pageServerFiles.js';

/**
 * The heavy steps of a publish. They run in the build process (build-process.ts), never in the
 * API: each is plain data in, plain data out, with no database and no session.
 */
type Files=Record<string,string>;
const said=(error:unknown)=>error instanceof Error?error.message:String(error);

export type ScreenInput={key:string;pageApi:string;files:Files};
export type ScreenResult={key:string;error:string}|{key:string;page:Record<string,unknown>&{components:unknown[]};
 plan:CompiledPage;issues:string[];notCode:string[]};
export type StandaloneAppInput={appApi:string;objects:readonly CompilerObject[];
 pages:Array<{pageApi:string;variant:string;files:Files}>;
 /** The chosen home page; '' = the first page that has components. Left out: no home is set. */
 home?:string;
 /** A page that does not build is left out and named (publish), or stops the build (download). */
 leaveOut:boolean;server:boolean};
export type StandaloneAppResult={files:Array<{path:string;content:string}>;issues:string[];notes:string[];
 server:Record<string,string>}|null;

export const buildJobs={
 /** One published page -> its code. */
 pageCode(input:{page:unknown;objects:readonly CompilerObject[]}):{pageCode:PageCode;moduleText:string}{
  const pageCode=buildPageCode(compilePage(input.page as CompilerPage,input.objects,{strictLegacy:true}));
  return {pageCode,moduleText:pageCodeModule(pageCode)};
 },
 /** The publish gate: every formula of one page. */
 checkPage(input:{page:unknown;objects:readonly CompilerObject[]}){
  return checkPageFormulas(input.page as CompilerPage,input.objects as CompilerObject[]);
 },
 /** The app package's screens, read back from their code files. One bad screen never stops the others. */
 async screens(input:{screens:ScreenInput[];objects:readonly CompilerObject[]}):Promise<ScreenResult[]>{
  const out:ScreenResult[]=[];
  for(const {key,pageApi,files} of input.screens){
   try{
    const read=readPageSource(files,pageApi);
    const plan=compilePage(read.page as unknown as CompilerPage,input.objects,{strictLegacy:true});
    // The server runs the screen's own actions: they must build for the server too.
    await serverCodeFromFiles(files,pageApi);
    out.push({key,page:read.page as unknown as Record<string,unknown>&{components:unknown[]},plan,issues:read.issues,
     notCode:auditPageCode(files,pageApi)});
   }catch(error){out.push({key,error:said(error)});}
  }
  return out;
 },
 /** The app's plain React files (every page converted, then formatted). */
 async standaloneApp(input:StandaloneAppInput):Promise<StandaloneAppResult>{
  const pages=[],leftOut:string[]=[];
  for(const {pageApi,variant,files} of input.pages){
   try{
    const read=readPageSource(files,pageApi);
    pages.push({apiName:pageApi,variant,page:read.page,
     pageCode:buildPageCode(compilePage(read.page as never,input.objects)),issues:read.issues});
   }catch(error){
    if(!input.leaveOut)throw error;
    leftOut.push(pageApi+' ('+variant+'): left out, it does not build: '+said(error));
   }
  }
  if(!pages.length)return null;
  const home=input.home===undefined?undefined
   :input.home||(pages.find(page=>(page.page.components?.length??0)>0)?.apiName??'');
  // An app without its home page opens on some other page (a blank KDS, not the till):
  // that build never goes live, the app keeps its last build and the publish shows why.
  if(home&&!pages.some(page=>page.apiName===home))
   throw new Error('Home page '+home+' is not in the build'+(leftOut.length?': '+leftOut.join('; '):''));
  const app=generateStandaloneApp({appApi:input.appApi,title:input.appApi,pages,objects:input.objects as never,...(home?{home}:{})});
  return {files:app.files,issues:[...leftOut,...app.issues],notes:app.notes,
   server:input.server?await pageServerFiles(app.files):{}};
 },
 /** Publish GO: check and convert the app for the Go server (loaded only when used). */
 async goPackage(input:{bundle:Record<string,unknown>;version:number}){
  const {convertApp,validateBundle,bundleToConvertArgs}=await import('../go-converter/index.mjs');
  return convertGoPackage({convertApp,validateBundle,bundleToConvertArgs},input.bundle,input.version);
 },
 /** Publish GO: every page of one version with its code file, as the live UI asks for them. */
 goLiveApp(input:GoLiveInput){return goLiveApp(input);}
};
export type BuildJobs=typeof buildJobs;
