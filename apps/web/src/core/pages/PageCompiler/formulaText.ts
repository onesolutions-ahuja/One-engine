/**
 * One formula engine for every value a page shows: the page converter's generated code.
 *
 * Every formula of a published page is converted when it is published (pageCode.ts): the
 * property formulas AND every other formula text the page shows (labels with @mentions, row
 * texts, column values). The page file brings them as plain functions; this file only looks
 * them up (registerConvertedTexts). The converter itself is NOT in the till's code: it is loaded
 * by the Page Builder (setFormulaCompiler), or, when a published page meets a text that was not
 * converted, loaded on demand and the miss is reported (a gap to fix, never a silent value).
 */
import {fieldHidden,relatedHidden,HiddenValue,isHiddenValue,MASKED_VALUE} from './hiddenFields';
import {F,O,fieldValue} from '../../../../../server/src/page-compiler/code/formulaLibrary.js';
import {modernizeFormula} from '../../../../../server/src/expression-engine/PageReferences.js';
import type {Expression} from '../../../../../server/src/expression-engine/FormulaParser.js';
import {looksLikeFormula,bareFieldsOnRow,ROW_FIELDS,pageTextKey,expressionSource} from '../../../../../server/src/page-compiler/code/formulaTexts.js';
export {looksLikeFormula,bareFieldsOnRow,ROW_FIELDS};
import {readComponentState,readComponentProperty,uiProperty} from '../../../../../server/src/expression-engine/FormulaComponentState.js';
import {isConnected} from '../../../../../server/src/expression-engine/FormulaConnections.js';
import {getTenantBrand,tenantCompanyValue} from '../../../component-libraries/shared/TenantBrand.js';
import {componentReaderKey} from '../../../component-libraries/shared/formulaKeys.js';
import {deviceTillValue,mirrorDeviceKey,tillDeviceKey} from '../../authentication/TillDevice/deviceTill';

type Row=Record<string,unknown>;
export type FormulaFunction=(row:Row,scope:unknown,rows?:readonly Row[])=>unknown;
/** What a formula run outside a page file can read. */
export type FormulaContext={
 sessionId?:string;
 pageState?:Readonly<Row>;
 readComponent?:(name:string,key:string)=>unknown;
 /** Event values of an action (@event.value, @recordId). */
 event?:Readonly<Row>;
 /** Object of the row (@Product.Name on a Product row). */
 rowObject?:string;
 now?:Date;
};

/** A lookup this scope cannot answer here (a total over rows the page does not hold). */
export class FormulaNotHere extends Error { readonly notHeld=true; }

const identityKey=Symbol.for('une.authenticatedFormulaIdentity');
const identity=()=>(globalThis as Record<symbol,unknown>)[identityKey] as undefined|{
 user?:Row;organization?:Row;connections?:unknown;customPermissions?:{names:Record<string,boolean>;others:boolean}|null};
const sessionUser:Record<string,string>={id:'Id',name:'Name',email:'Email',timeZone:'TimeZone',locale:'Locale',
 currencyIsoCode:'CurrencyIsoCode',managerId:'Manager',managerName:'ManagerName',staffId:'StaffId',staffName:'StaffName'};
/** @ThisTenant / signed-in user values, read the same way by page code and here. */
export function sessionValue(path:string,state:Readonly<Row>):unknown{
 if(path==='cartId'){const id=state.activeCartId;return typeof id==='string'?id:'';}
 const user=identity()?.user,org=identity()?.organization;
 // @ThisTenant.User.RefundLimit: a custom User field ('' when not set). Actions re-read it on the server.
 if(path.startsWith('user.field.')){
  const fields=(user?.Fields??{}) as Row,name=path.slice(11).toLowerCase();
  const key=Object.keys(fields).find(item=>item.toLowerCase()===name);
  if(key===undefined)throw Error('Unknown tenant value @ThisTenant.User.'+path.slice(11));
  const value=fields[key];
  return value===undefined||value===null?'':value;
 }
 if(path.startsWith('user.')&&sessionUser[path.slice(5)])return user?.[sessionUser[path.slice(5)]]??'';
 if(path==='tenant.id')return org?.Id??'';
 if(path==='tenant.name')return getTenantBrand().name||org?.Name||'';
 if(path==='tenant.logo')return getTenantBrand().logo??'';
 throw Error('Unsupported tenant value: '+path);
}

/** @ThisTenant.Company.<Field> in the browser (same values the server reads). */
export const tenantValue=(name:string):unknown=>tenantCompanyValue(name);
/** Have the Company settings arrived? (The server always sends some: Id, Name, Currency.) */
export const companySettingsKnown=():boolean=>Object.keys(getTenantBrand().company??{}).length>0;
/** @ThisTenant.Permission.<Name> in the browser: for showing and hiding. Actions are checked on the server. */
export function permissionValue(name:string):boolean{
 const known=identity()?.customPermissions;
 if(!known)return false;
 // Till.Refund and Till_Refund are the same permission (rbac-engine.ts).
 const key=name.toLowerCase(),value=known.names[key]??known.names[key.replace(/\./g,'_')];
 return value===undefined?known.others:value;
}

/** The `$` a converted display formula reads, for a run outside a page file. */
class StandaloneScope{
 constructor(private readonly ctx:FormulaContext){}
 get sessionId(){return this.ctx.sessionId??'';}
 private get pageState():Readonly<Row>{return this.ctx.pageState??{};}
 now(){return this.ctx.now??new Date();}
 timeZone(){return businessTimeZone();}
 state(name:string){const value=this.pageState[name];return value===undefined||value===null?'':value;}
 session(path:string){return sessionValue(path,this.pageState);}
 tenant(name:string){return tenantValue(name);}
 permission(name:string){return permissionValue(name);}
 till(field:string){return deviceTillValue(field);}
 device(field:string){return field==='Key'?tillDeviceKey():field==='MirrorKey'?mirrorDeviceKey():'';}
 private reader(){
  return this.ctx.readComponent
   ??(this.pageState as {[componentReaderKey]?:FormulaContext['readComponent']})[componentReaderKey];
 }
 component(id:string,property:string){
  const read=this.reader();
  return read?read(id,property):'';
 }
 componentState(name:string,field:string){
  return readComponentState(this.pageState.collectionSelections as never,name,field as never);
 }
 property(name:string,property:string){
  const prop=uiProperty(property);
  if(!prop)throw Error('Unknown component property '+property);
  return readComponentProperty(this.pageState,name,prop);
 }
 pageValue(name:string,key:string){
  const read=this.reader();
  if(read){
   try{return read(name,key);}
   catch(error){if(!/^Unknown component property/.test(error instanceof Error?error.message:''))throw error;}
  }
  return this.state(key);
 }
 event(name:string){
  const ev=this.ctx.event??{};
  if(name==='record')return ev.record??{};
  const value=ev[name];
  return value===undefined||value===null?'':value;
 }
 f(row:unknown,field:string,object?:string){
  // A field this user may not read shows •••• (its value never reached this screen).
  if(fieldHidden(object??this.ctx.rowObject,field))throw new HiddenValue(field);
  let value=fieldValue(row as Row,field);
  // A related value the page read for this row (@Product.Customer.Name).
  if(value===undefined&&field.includes('.')&&this.ctx.rowObject)value=this.m(row,this.ctx.rowObject+'.'+field);
  return value===undefined||value===null?'':value;
 }
 m(row:unknown,path:string){
  if(relatedHidden(path))throw new HiddenValue(path);
  const values=(row as {__mentionValues?:Row}|null)?.__mentionValues;
  if(!values||typeof values!=='object')return '';
  const exact='@'+path;
  if(Object.prototype.hasOwnProperty.call(values,exact)){
   const value=values[exact];
   return value===undefined||value===null?'':value;
  }
  // Retain compatibility with saved page scripts compiled before lookup paths
  // were qualified by their row object (e.g. `Product.ImageUrl` on CartLine).
  const suffix='.'+path;
  const matches=Object.keys(values).filter(key=>key.endsWith(suffix));
  const value=matches.length===1?values[matches[0]]:undefined;
  return value===undefined||value===null?'':value;
 }
 connected(name:unknown){return isConnected(identity()?.connections as never,name);}
 verifyPin():never{throw new FormulaNotHere('VERIFYPIN is checked on the server');}
 pinStatus():never{throw new FormulaNotHere('PINSTATUS is asked of the server');}
 changePin():never{throw new FormulaNotHere('CHANGEPIN runs on the server');}
 agg(_kind:string,object:string):never{throw new FormulaNotHere('Totals of '+object+' come from the page code');}
 count(object:string):never{return this.agg('COUNTIFS',object);}
 sum(object:string):never{return this.agg('SUMIFS',object);}
 average(object:string):never{return this.agg('AVERAGEIFS',object);}
 min(object:string):never{return this.agg('MINIFS',object);}
 max(object:string):never{return this.agg('MAXIFS',object);}
}

type Compiler={compileDisplayFormula(source:string,rowObject:string):{js:string};
 compileDisplayNode(node:Expression,rowObject:string):{js:string}};
/** Set by the Page Builder (it converts while you build), or loaded on demand. */
let compiler:Compiler|null=null;
let compilerLoading:Promise<void>|null=null;
const compilerReady=new Set<()=>void>();
export function setFormulaCompiler(next:Compiler){compiler=next;}
/** In Node (server-side render, tests) the converter is loaded at once; a browser never does this. */
function nodeCompiler():Compiler|null{
 try{
  const node=(globalThis as {process?:{getBuiltinModule?:(name:string)=>unknown}}).process;
  const loader=node?.getBuiltinModule?.('node:module') as {createRequire?:(url:string)=>(id:string)=>unknown}|undefined;
  if(!loader?.createRequire||typeof window!=='undefined')return null;
  return loader.createRequire(import.meta.url)('./formulaCompiler.ts') as Compiler;
 }catch{return null;}
}
/** Screens that are not published page code (record pages, Setup) load the converter when they open. */
export function preloadFormulaCompiler():Promise<void>{return compiler?Promise.resolve():loadCompiler();}
export const formulaCompilerLoaded=()=>Boolean(compiler);
/** Redraw when the converter arrives (only after a text that was not converted at publish). */
export function onFormulaCompilerReady(listener:()=>void){compilerReady.add(listener);return ()=>{compilerReady.delete(listener);};}
function loadCompiler(){
 compilerLoading??=import('./formulaCompiler').then(module=>{compiler=module;for(const listener of [...compilerReady])listener();})
  .catch(error=>{compilerLoading=null;console.warn('[formula] converter did not load',error);});
 return compilerLoading;
}
/** Converted at publish: rowObject + "\u0000" + text -> function (from the page file). */
const converted=new Map<string,FormulaFunction>();
export function registerConvertedTexts(texts:Record<string,unknown>|undefined){
 if(!texts||typeof texts!=='object')return;
 for(const [key,run] of Object.entries(texts))if(typeof run==='function')converted.set(key,run as FormulaFunction);
}
const missed=new Set<string>();
/** A text the till must convert itself: not in the page file. Loads the converter and says so. */
function notConverted(text:string,rowObject:string):never{
 void loadCompiler();
 const id=rowObject+'|'+text;
 // Only a published page (it brought converted texts) reports a miss: other screens
 // (record pages, Setup) are not published code and may convert here.
 if(converted.size&&!missed.has(id)&&missed.size<200){
  missed.add(id);
  void import('../PageRuntime/pageErrorReporter').then(({reportPageError})=>
   reportPageError('Formula text not converted at publish (converted on this device): '+text.slice(0,200))).catch(()=>undefined);
 }
 throw new FormulaNotHere('Formula is loading');
}
const cache=new Map<string,FormulaFunction|Error>();
/** Formula text -> its converted function. Throws the converter's error. */
export function formulaFunction(text:string,rowObject=''):FormulaFunction{
 const key=rowObject+'\u0000'+text;
 let found=cache.get(key)??converted.get(pageTextKey(rowObject,text));
 if(!found){
  compiler??=nodeCompiler();
  if(!compiler)notConverted(text,rowObject);
  try{
   const body=text.trim().startsWith('=')?text.trim():'='+text.trim();
   // eslint-disable-next-line @typescript-eslint/no-implied-eval
   found=new Function('F','O','return '+compiler!.compileDisplayFormula(modernizeFormula(body),rowObject).js)(F,O) as FormulaFunction;
  }catch(error){found=error instanceof Error?error:new Error(String(error));}
  if(cache.size>2000)cache.clear();
  cache.set(key,found);
 }
 if(found instanceof Error)throw found;
 return found;
}
const nodeCache=new WeakMap<Expression,Map<string,FormulaFunction>>();
/** A parsed formula part -> its converted function (parts are converted with their page;
 * one met only here loads the converter, like a text). */
export function nodeFunction(node:Expression,rowObject=''):FormulaFunction{
 let byRow=nodeCache.get(node);
 if(!byRow){byRow=new Map();nodeCache.set(node,byRow);}
 let found=byRow.get(rowObject);
 if(!found){
  const text=expressionSource(node);
  const published=text?converted.get(pageTextKey(rowObject,'='+text)):undefined;
  if(published)found=published;
  else{
   compiler??=nodeCompiler();
   if(!compiler)notConverted(text||'(formula part)',rowObject);
   // eslint-disable-next-line @typescript-eslint/no-implied-eval
   found=new Function('F','O','return '+compiler!.compileDisplayNode(node,rowObject).js)(F,O) as FormulaFunction;
  }
  byRow.set(rowObject,found);
 }
 return found;
}
export function formulaScope(context:FormulaContext={}):unknown{return new StandaloneScope(context);}

export type FormulaResult={value:unknown;error?:string};
const outcome=(run:()=>unknown):FormulaResult=>{
 try{return {value:run()};}
 catch(error){
  // A total still loading or over rows not on this page: blank, not an error.
  if(error&&typeof error==='object'&&(error as {notHeld?:unknown}).notHeld===true)return {value:''};
  if(isHiddenValue(error))return {value:MASKED_VALUE};
  return {value:'',error:error instanceof Error?error.message:'Formula failed'};
 }
};
/** Run a formula text on a row: plain text comes back as written. */
export function runFormulaText(text:unknown,row:Row|null|undefined,context:FormulaContext={},scope?:unknown):FormulaResult{
 if(typeof text!=='string')return {value:text??''};
 if(!looksLikeFormula(text))return {value:text};
 return outcome(()=>formulaFunction(text,context.rowObject??'')(row??{},scope??new StandaloneScope(context)));
}
/** Run a parsed formula part. */
export function runFormulaNode(node:Expression,row:Row|null|undefined,context:FormulaContext={},scope?:unknown):FormulaResult{
 return outcome(()=>nodeFunction(node,context.rowObject??'')(row??{},scope??new StandaloneScope(context)));
}
/** A component's converters: formula text (or a parsed part) -> `(row) => value` (null for
 * plain text). `context` is read at each run, so the component's current page values are used. */
export function formulaCompilers(context:FormulaContext|(()=>FormulaContext)){
 const now=()=>typeof context==='function'?context():context;
 return {
  compile(text:unknown):((row:Row)=>unknown)|null{
   if(!looksLikeFormula(text))return null;
   const run=formulaFunction(text,now().rowObject??'');
   return (row:Row,rows?:readonly Row[])=>run(row??{},new StandaloneScope(now()),rows);
  },
  compileNode(node:Expression):(row:Row)=>unknown{
   const run=nodeFunction(node,now().rowObject??'');
   return (row:Row)=>run(row??{},new StandaloneScope(now()));
  }
 };
}
// Independently bundled components (Smart renderers) reach the same converter through the page global.
(globalThis as Record<symbol,unknown>)[Symbol.for('une.formulaCompilers')]=formulaCompilers;

/** Zone names already checked: building an Intl.DateTimeFormat costs ~50 µs, and every clock
 * function asks for the zone, so each name is checked once per page, not once per call. */
const checkedZones=new Map<string,string>();
const validZone=(zone:unknown):string=>{
 const name=String(zone??'').trim();
 if(!name)return '';
 let valid=checkedZones.get(name);
 if(valid===undefined){
  try{new Intl.DateTimeFormat('en-GB',{timeZone:name});valid=name;}catch{valid='';}
  if(checkedZones.size>50)checkedZones.clear();
  checkedZones.set(name,valid);
 }
 return valid;
};
let deviceZone:string|undefined;
/** Dates and times show in the business's time zone (Company Settings), so a
 * record reads the same on every device, screen and print whatever the device's
 * own clock zone. Falls back to the user's zone, then the device's, then UTC. */
const companyZone=():unknown=>{
 // Company settings not loaded yet, or no Time zone field: not an error for a date.
 try{return tenantValue('Timezone');}catch{return '';}
};
export function businessTimeZone():string{
 return validZone(companyZone())||validZone(identity()?.user?.TimeZone)
  ||(deviceZone??=validZone(typeof Intl!=='undefined'?Intl.DateTimeFormat().resolvedOptions().timeZone:''))||'UTC';
}
