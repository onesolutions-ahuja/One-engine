/**
 * Which server answers a call of a GO app. The GO build calls everything under /api/go/ui. The Go
 * server answers the pages, records, totals and buttons, and what a formula asks for after the tap:
 * a flow, another person's sign-in, paired screens, network printers and a drawn PDF. Every other
 * call goes on to the main server (/api) unchanged: signing in, the app's settings, pictures and
 * live changes. Both read the same sign-in and the same database.
 */
import {goApp} from './address';
import {codeCall} from './pageCode';
import {startAppLock,whileSaving} from './appLock';
import {onItsWay} from './cover';

export const GO='/api/go/ui';
const MAIN='/api';
const name=encodeURIComponent(goApp);
const PAGES=new RegExp('^/apps/'+name+'/(?:home-page|page-script|page-code/groups|(?:pages|in-screen-pages|print-templates)/[^/]+)$');

/** What a formula asks for after the tap: SIGNIN, DEVICE, PAIRDISPLAY, PAIRGUEST, a value or Sub on another screen. */
const AFTER_TAP=/^\/(?:me\/staff-signin|action-formulas\/device-job|screens\/[a-z-]+)$/;

const plain=window.fetch.bind(window);
export const bodyOf=(init?:RequestInit):Record<string,unknown>=>{
 try{return (JSON.parse(String(init?.body??'null'))??{}) as Record<string,unknown>;}catch{return {};}
};
export const jsonAnswer=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
const UUID=/^[0-9a-f-]{36}$/i;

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

/** A flow the converter could not carry (the publish report names it) stays with the main server. */
async function flowCall(path:string,init:RequestInit|undefined,toMain:()=>Promise<Response>):Promise<Response>{
 const answer=await plain(GO+'/apps/'+name+path,init);
 return answer.ok&&(await answer.clone().json() as {main?:boolean}).main?toMain():answer;
}

async function route(path:string,query:string,init?:RequestInit):Promise<Response>{
 const method=(init?.method??'GET').toUpperCase(),toMain=()=>plain(MAIN+path+query,init),toGo=()=>plain(GO+path+query,init);
 if(PAGES.test(path))return toGo();
 if(path.startsWith('/apps/'+name+'/page-code/'))return path.endsWith('/aggregates')?toGo():codeCall(path,init??{},plain);
 if(method==='POST'&&AFTER_TAP.test(path))return toGo();
 // CREATEPDF keeps the PDF the page drew; a picture is checked and resized by the main server.
 if(method==='POST'&&path==='/media-assets'&&bodyOf(init).contentType==='application/pdf')return toGo();
 const flow=/^\/flows\/([^/]+)\/execute$/.exec(path)?.[1];
 if(flow&&method==='POST'){
  return flowCall('/flows/'+flow+'/execute',init,toMain);
 }
 // The next form of a flow is answered by the server that opened the first.
 if(method==='POST'&&/^\/flow-interviews\/[^/]+\/next$/.test(path))return flowCall(path,init,toMain);
 // The live app can keep all its pages in one file on the device. A GO app's pages are its own version's.
 if(path==='/apps/'+name+'/package')return jsonAnswer({});
 if(path==='/records-batch'||path==='/records-transaction')return toGo();
 // Records: every list, total and save. A record opened with its own record page, and that page's
 // history, activities and views, are the record browser's, which a GO app does not have.
 const [,object,id,part]=/^\/records\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(path)??[];
 if(object&&!part&&(method==='GET'?!id||id==='aggregate'||/^(?:User|Tenant)$/.test(object)&&UUID.test(id):
  method==='POST'?!id:!!id&&UUID.test(id)&&['PATCH','PUT','DELETE'].includes(method)))return toGo();
 if(object&&id==='typed-aggregate'&&part&&method==='GET')return toGo();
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
 const path=url.pathname.slice(GO.length),answer=onItsWay(path,route(path,url.search,init));
 return /\/(?:page-code\/execute|flows\/[^/]+\/execute|next|device-job)$/.test(path)?whileSaving(answer):answer;
};
startAppLock(async()=>{
 const answer=await plain('/api/go/till-sync/status');
 return answer.ok&&/json/.test(answer.headers.get('content-type')??'')?await answer.json() as {till?:boolean;lockAfterSeconds?:number}:{};
});
