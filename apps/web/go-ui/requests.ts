/**
 * Which server answers a call of a GO app. The GO build calls everything under /api/go/ui. The Go
 * server answers the pages, records, totals and buttons, and what a formula asks for after the tap:
 * a flow, another person's sign-in, paired screens, network printers and a drawn PDF. Every other
 * call goes on to the main server (/api) unchanged: signing in, people, the app's settings,
 * pictures, flows with screens and live changes. Both read the same sign-in and the same database.
 */
import {goApp} from './address';
import {MAIN_OBJECTS,MAIN_SAVES} from '../../server/src/system-support/go-main-objects.js';
import {codeCall,totalsCall} from './pageCode';

export const GO='/api/go/ui';
const MAIN='/api';
/** The list questions the Go server knows; a search or an older kind of filter goes to the main server. */
const LIST=new Set(['limit','offset','filters','cursor','sortField','sortDirection']);
const name=encodeURIComponent(goApp);
const PAGES=new RegExp('^/apps/'+name+'/(?:home-page|page-script|page-code/groups|(?:pages|in-screen-pages|print-templates)/[^/]+)$');

/** What a formula asks for after the tap: SIGNIN, DEVICE, PAIRDISPLAY, PAIRGUEST, a value or Sub on another screen. */
const AFTER_TAP=/^\/(?:me\/staff-signin|action-formulas\/device-job|screens\/[a-z-]+)$/;

type Read={object?:string;query?:string};
const plain=window.fetch.bind(window);
export const bodyOf=(init?:RequestInit):Record<string,unknown>=>{
 try{return (JSON.parse(String(init?.body??'null'))??{}) as Record<string,unknown>;}catch{return {};}
};
export const jsonAnswer=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
const goReads=(object:string,query:string)=>!MAIN_OBJECTS.has(object)&&[...new URLSearchParams(query).keys()].every(key=>LIST.has(key));

/** A page's lists in one request; some may be the main server's. The answers keep the order asked. */
async function readBatch(init:RequestInit):Promise<Response>{
 const body=bodyOf(init) as {reads?:Read[]},reads=body.reads??[];
 const here=reads.map(read=>goReads(String(read.object??''),String(read.query??'')));
 const ask=(server:string,wanted:boolean)=>here.includes(wanted)?plain(server+'/records-batch',
  {...init,body:JSON.stringify({...body,reads:reads.filter((_,index)=>here[index]===wanted)})}):null;
 const [go,main]=await Promise.all([ask(GO,true),ask(MAIN,false)]);
 if(!go||!main)return (go??main)!;
 if(!go.ok)return go;
 if(!main.ok)return main;
 const answers={go:(await go.json() as {answers:unknown[]}).answers,main:(await main.json() as {answers:unknown[]}).answers};
 return jsonAnswer({answers:here.map(isGo=>(isGo?answers.go:answers.main).shift())});
}

type Runtime={pages?:Array<{apiName?:string}>};
/** The app's settings come from the main server; what is said about its pages comes from this version. */
async function ownPages(runtime:Runtime|undefined,headers:HeadersInit|undefined,token?:string):Promise<void>{
 if(!runtime||!Array.isArray(runtime.pages))return;
 const answer=await plain(GO+'/apps/'+name+'/page-summaries',{headers:{...Object.fromEntries(new Headers(headers)),
  ...(token?{Authorization:'Bearer '+token}:{})}});
 if(answer.ok){
  const {pages}=await answer.json() as {pages:Array<{apiName?:string}>};
  const mine=new Set(pages.map(page=>page.apiName));
  runtime.pages=[...pages,...runtime.pages.filter(page=>!mine.has(page.apiName))];
 }
}

async function route(path:string,query:string,init?:RequestInit):Promise<Response>{
 const method=(init?.method??'GET').toUpperCase(),toMain=()=>plain(MAIN+path+query,init),toGo=()=>plain(GO+path+query,init);
 if(PAGES.test(path))return toGo();
 if(path.startsWith('/apps/'+name+'/page-code/'))return path.endsWith('/aggregates')?totalsCall(path,init??{},plain):codeCall(path,init??{},plain);
 if(method==='POST'&&AFTER_TAP.test(path))return toGo();
 // CREATEPDF keeps the PDF the page drew; a picture is checked and resized by the main server.
 if(method==='POST'&&path==='/media-assets'&&bodyOf(init).contentType==='application/pdf')return toGo();
 const flow=/^\/flows\/([^/]+)\/execute$/.exec(path)?.[1];
 if(flow&&method==='POST'){
  const answer=await plain(GO+'/apps/'+name+'/flows/'+flow+'/execute',init);
  return answer.ok&&(await answer.clone().json() as {main?:boolean}).main?toMain():answer;
 }
 // The live app can keep all its pages in one file on the device. A GO app's pages are its own version's.
 if(path==='/apps/'+name+'/package')return jsonAnswer({});
 if(path==='/records-batch')return readBatch(init??{});
 if(path==='/records-transaction'){
  // One save is one transaction, so it is made on one server.
  const {writes,batchId}=bodyOf(init) as {writes?:Read[];batchId?:unknown};
  return batchId!==undefined||(writes??[]).some(write=>MAIN_SAVES.has(String(write.object)))?toMain():toGo();
 }
 const [,object,id,part,more]=/^\/records\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?(\/.*)?$/.exec(path)??[];
 if(object&&!more&&!MAIN_OBJECTS.has(decodeURIComponent(object))){
  if(method==='GET'&&(!id?goReads(object,query):id==='typed-aggregate'&&part||id==='aggregate'&&!part))return toGo();
  // A guarded save ("only if nobody changed it") is the main server's.
  const guarded=new Headers(init?.headers).has('if-unmodified-since');
  if(!part&&!guarded&&!MAIN_SAVES.has(decodeURIComponent(object))&&(method==='POST'&&!id||id&&(method==='PATCH'||method==='DELETE')))return toGo();
 }
 if(path==='/apps/'+name+'/runtime-metadata'){
  const answer=await toMain();
  if(!answer.ok)return answer;
  const runtime=await answer.json() as Runtime;
  await ownPages(runtime,init?.headers);
  return jsonAnswer(runtime);
 }
 if(path==='/auth/refresh'){
  // It could bring the live app's page along: this app reads its own page from the Go server.
  const params=new URLSearchParams(query);
  params.delete('page');
  const answer=await plain(MAIN+path+(params.size?'?'+params:''),init);
  if(!answer.ok)return answer;
  const session=await answer.json() as {access_token?:string;appRuntime?:Runtime};
  await ownPages(session.appRuntime,undefined,session.access_token);
  return jsonAnswer(session);
 }
 return toMain();
}

window.fetch=(input,init)=>{
 const address=typeof input==='string'?input:input instanceof URL?input.href:'';
 const url=address?new URL(address,window.location.origin):null;
 if(!url||url.origin!==window.location.origin||!url.pathname.startsWith(GO+'/'))return plain(input,init);
 return route(url.pathname.slice(GO.length),url.search,init);
};
