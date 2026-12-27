/**
 * A page's own code on the Go server. The live UI names only the action and the rows it keeps; the
 * main server then works out which rows those are with the page's code. The Go server has no
 * JavaScript, so that one part runs here, with the same page file: each kept set of rows is sent
 * as plain "field = value" pairs. The Go server reads them with the person's own rights, exactly as
 * any list, so nothing is trusted that was not before.
 */
import {F,O,fieldValue,toPairs} from '../../server/src/page-compiler/code/formulaLibrary.js';
import {readComponentProperty,readComponentState,uiProperty,COMPONENT_PROPERTIES} from '../../server/src/expression-engine/FormulaComponentState.js';
import {COMPONENT_VALUES} from '../../server/src/expression-engine/PageReferences.js';
import {isConnected} from '../../server/src/expression-engine/FormulaConnections.js';
import {businessTimeZone,permissionValue,sessionValue,tenantValue} from '../src/core/pages/PageCompiler/formulaText';
import {deviceTillState,deviceTillValue,loadDeviceTill,mirrorDeviceKey,tillDeviceKey} from '../src/core/authentication/TillDevice/deviceTill';
import type {PageCode,PageCodeModule} from '../src/core/pages/PageCompiler/pageCodeRuntime';
import {reportPageError} from '../src/core/pages/PageRuntime/pageErrorReporter';
import {goApp} from './address';

type Values=Record<string,unknown>;
type CodeRequest={sessionId?:string;state?:Values};
type SetRead={key:string;criteria:Array<[string,unknown]>};
type Fetch=typeof window.fetch;
const GO='/api/go/ui';

const codes=new Map<string,Promise<PageCode|undefined>>();
/** The page's code file: the one the page itself runs (same address, so it is loaded once). */
function codeOf(buildId:string):Promise<PageCode|undefined>{
 let code=codes.get(buildId);
 if(!code){
  code=import(/* @vite-ignore */ window.location.origin+GO+'/page-builds/'+encodeURIComponent(goApp)+'/'+encodeURIComponent(buildId)+'.js')
   .then((module:PageCodeModule)=>module.createCode?.(F,O));
  code.catch(()=>codes.delete(buildId));
  codes.set(buildId,code);
 }
 return code;
}

/** The values a kept set's conditions may read (ServerScope in page-code-runtime.ts). */
class SetScope{
 constructor(private readonly request:CodeRequest,private readonly changed:Values){}
 readonly row={};
 get sessionId(){return this.request.sessionId??'';}
 get tenantId(){return String(sessionValue('tenant.id',this.request.state??{})??'');}
 now(){return new Date();}
 timeZone(){return businessTimeZone();}
 state(name:string){return this.changed[name]??this.request.state?.[name]??'';}
 session(path:string){
  if(path==='cartId'){const id=this.state('activeCartId');return typeof id==='string'?id:'';}
  return sessionValue(path,this.request.state??{});
 }
 tenant(name:string){return tenantValue(name);}
 permission(name:string){return permissionValue(name);}
 till(field:string){return deviceTillValue(field);}
 device(field:string){return field==='Key'?tillDeviceKey():field==='MirrorKey'?mirrorDeviceKey():'';}
 pageValue(_name:string,key:string){return this.state(key);}
 componentState(name:string,field:string){
  const set=this.changed[COMPONENT_VALUES] as Values|undefined;
  if(set&&Object.prototype.hasOwnProperty.call(set,name)&&(field==='Value'||field==='Text'))return set[name]??'';
  return readComponentState(this.request.state?.collectionSelections,name,field as never);
 }
 property(name:string,property:string){
  const known=uiProperty(property);
  if(!known)throw Error('Unknown component property '+property);
  const mine=(this.changed[COMPONENT_PROPERTIES] as Record<string,{set?:Values}>|undefined)?.[name.toLowerCase()]?.set;
  return readComponentProperty(mine&&Object.prototype.hasOwnProperty.call(mine,known)?this.changed:this.request.state,name,known);
 }
 event(){return '';}
 f(row:unknown,field:string){return fieldValue(row as Values,field)??'';}
 m(){return '';}
 connected(name:unknown){
  const who=(globalThis as Record<symbol,unknown>)[Symbol.for('une.authenticatedFormulaIdentity')] as {connections?:unknown}|undefined;
  return isConnected(who?.connections as never,name);
 }
}

/** The sets held for records the shown rows point at (@shown:CartLine.Product), and what hangs on them. */
function lookupSets(code:PageCode|undefined):Set<string>{
 const all=code?.recordSets??[],keys=new Set(all.filter(set=>/^@shown:[^.]+\./.test(set.parent?.key??'')).map(set=>set.key));
 for(let size=-1;size!==keys.size;){
  size=keys.size;
  for(const set of all)if(set.parent&&keys.has(set.parent.key))keys.add(set.key);
 }
 return keys;
}

function wantedSets(code:PageCode|undefined,request:CodeRequest,without:ReadonlySet<string>,changed:Values={}):SetRead[]{
 const scope=new SetScope(request,changed),wanted:SetRead[]=[];
 for(const set of code?.recordSets??[]){
  if(without.has(set.key))continue;
  try{wanted.push({key:set.key,criteria:toPairs(set.criteria(scope)) as SetRead['criteria']});}
  catch(error){reportPageError('Record set criteria failed: '+set.key,error);}
 }
 return wanted;
}

const readsTill=(code:PageCode|undefined)=>(code?.recordSets??[]).some(set=>/[\w$]\.(?:till|device)\(/.test(String(set.criteria)));

/**
 * The main server runs this one: an action GO could not convert (the publish names each). It knows a page by the same id as GO, once it has made the page's code itself.
 */
async function onMain(path:string,body:Values&{buildId?:string},init:RequestInit,fetch:Fetch):Promise<Response>{
 const post=(address:string,value:unknown)=>fetch('/api'+address,{...init,body:JSON.stringify(value)});
 const first=await post(path,body);
 if(!first.ok||!(await first.clone().json() as {stale?:boolean}).stale)return first;
 const app='/apps/'+encodeURIComponent(goApp);
 const page=await fetch(GO+app+'/code-page/'+encodeURIComponent(String(body.buildId)),{headers:init.headers});
 if(!page.ok)return first;
 const {page:design}=await page.json() as {page:{layoutVariant?:string}};
 const made=await post(app+'/page-script',{page:design,variant:design.layoutVariant??'Desktop'});
 if(!made.ok)return made;
 return post(path,{...body,buildId:(await made.json() as {buildId?:string}).buildId});
}

const REFRESHED='md.go.refreshed',ONCE_IN_MS=60_000;
/** The app was published again and its server no longer has this page's code: the page opens again
 * by itself, on the same address and sale. Nobody is asked to do it. False: it just did. */
function refreshed():boolean{
 try{
  if(Date.now()-Number(window.sessionStorage.getItem(REFRESHED)??0)<ONCE_IN_MS)return false;
  window.sessionStorage.setItem(REFRESHED,String(Date.now()));
 }catch{return false;}
 window.location.reload();
 return true;
}

/** /page-code/sets and /page-code/execute of this app. */
export async function codeCall(path:string,init:RequestInit,fetch:Fetch):Promise<Response>{
 const post=(address:string,value:unknown)=>fetch(GO+address,{...init,body:JSON.stringify(value)});
 const body=JSON.parse(String(init.body??'{}')) as {buildId?:string;request?:CodeRequest;key?:string}&Values;
 const code=await codeOf(String(body.buildId??'')),request=body.request??{};
 // Which till this is comes first when the rows depend on it.
 if(readsTill(code)&&['unknown','loading'].includes(deviceTillState().status))
  await loadDeviceTill((await import('../src/core/authentication/Client/authClient')).apiRequest).catch(()=>undefined);
 // A tap leaves the records its rows point at alone: the page keeps those current itself.
 const without=path.endsWith('/execute')?lookupSets(code):new Set<string>();
 const sets=wantedSets(code,request,without),setsPath=path.replace(/\/[^/]+$/,'/sets');
 const answer=await post(path,{...body,sets});
 if(!answer.ok)return answer;
 const result=await answer.clone().json() as {ok?:boolean;main?:boolean;stale?:boolean;error?:string;needs?:unknown;
  changes?:unknown[];state?:Values;sets?:unknown};
 if(result.stale&&refreshed())return new Promise<Response>(()=>{});
 if(result.main)return onMain(path,body,init,fetch);
 if(!path.endsWith('/execute'))return answer;
 if(!result.ok&&!result.needs&&result.error)reportPageError({message:result.error,action:String(body.key??'')});
 if(!result.ok||!result.changes?.length||!sets.length)return answer;
 // The action changed a value the kept rows depend on: they are read again with the new one.
 const now=wantedSets(code,request,without,result.state);
 if(JSON.stringify(now)===JSON.stringify(sets))return answer;
 const again=await post(setsPath,{buildId:body.buildId,request:{...request,state:{...request.state,...result.state}},sets:now});
 if(again.ok)result.sets=(await again.json() as {sets?:unknown}).sets??{};
 return new Response(JSON.stringify(result),{status:200,headers:{'Content-Type':'application/json'}});
}
