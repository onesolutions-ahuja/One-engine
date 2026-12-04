/**
 * Code Editor (VB style): which events a component has, the code an event shows, what Save
 * writes, and the Debug checks. The saved action keeps actionType "Formula" with the formula
 * made from the code (vbCodeToFormula), so the page compiler and runtime are unchanged; the
 * code itself is kept beside it as `code` and is what the editor opens next time.
 */
import {modernizeFormula} from '../../../../../../server/src/expression-engine/PageReferences.js';
import {vbCodeToFormula,formulaToVbCode,type VbIssue} from '../../../../../../server/src/expression-engine/VbCode.js';
import {Parser,type Expression} from '../../../../../../server/src/expression-engine/FormulaParser.js';
import {tokenize,PAGE_FORMULA_LIMITS} from '../../../../../../server/src/expression-engine/FormulaTokenizer.js';
import {checkPageFormulas} from '../../../../../../server/src/page-compiler/code/checkPageFormulas.js';
import {componentInstanceNames} from '../../../../../../server/src/system-support/page-component-names.js';
import {supportsSmartActionEvent,dockItemEvents} from '../SmartEventActionsRibbon';

type Binding=Record<string,unknown>;
const asBinding=(value:unknown):Binding=>
 value&&typeof value==='object'&&!Array.isArray(value)?value as Binding:{};

/** Convert legacy settings only when a user explicitly changes that event to
 * Formula. No migration runs on load, so published metadata remains stable. */
export const legacyFormula=(binding:Binding,eventName:string,field:string,owner:string):string=>{
 const type=String(binding.actionType??'');
 const quoted=(value:string)=>JSON.stringify(value);
 if(type==='SetFilter'){
   const key=String(binding.filterKey??'category');
   return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key)
     ?'@filter.'+key+' := @event.value':'';
 }
 if(type==='PageState'){
   const key=String(binding.stateKey??'');
   const original=String(binding.value??'$event.value');
   const expression=original==='$session'?'@ThisPage.Session.Id':
     original==='$event'?'@event.value':
     original.startsWith('$event.')?'@event.'+original.slice(7):
     original.startsWith('$')?modernizeFormula(original,()=>owner):quoted(original);
   // The value is saved by (and read from) this component: @ThisPage.<Me>.<key>.
   return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key)&&owner
     ?'@ThisPage.'+owner+'.'+key+' := '+expression:'';
 }
 if(type==='Navigate'){
   const mode=String(binding.navigationTargetType??'Record List');
   const app=String(binding.navigationAppId??'');
   const page=String(binding.navigationPageApiName??'');
   const object=String(binding.navigationObjectApiName??'');
   if(mode==='App Page'&&app&&page)
     return '@navigate.page := '+quoted(app+'/'+page);
   if(mode==='App Home'&&app)return '@navigate.home := '+quoted(app);
   if(mode==='Record List'&&object)return '@navigate.list := '+quoted(object);
   return '';
 }
 if(type==='AdjustNumber'||eventName==='qtyIncrease'||eventName==='qtyDecrease'){
   return String(binding.formula??
     (eventName==='qtyDecrease'?binding.decrementFormula:binding.incrementFormula)??
     (field?'@'+field+(eventName==='qtyDecrease'?' - 1':' + 1'):''));
 }
 return String(binding.formula??'');
};


export type CodeComponent={id:string;type:string;label?:string;properties:Record<string,unknown>};
export type CodePage={apiName:string;label?:string;components:readonly CodeComponent[]};
export type CodeEvent={key:string;label:string;hasCode:boolean};
type EventDefinition={apiName:string;label:string};
export type CodeObject={apiName:string;label:string;fields:ReadonlyArray<{apiName:string;label:string;dataType?:string}>};
export type CodeFlow={id?:string;apiName:string;label:string;status?:string};

export const componentApi=(component:CodeComponent)=>component.type.startsWith('Custom:')?component.type.slice(7):component.type;
export const actionsOf=(component:CodeComponent):Binding=>asBinding(component.properties.actionFlows);

/** The component's name on the page (Pay, Cart1): the one used in @ThisPage.Pay and in Sub Pay_Click. */
export function componentNames(page:CodePage):Map<string,string>{
 return componentInstanceNames(page.components as never);
}

const DOCK_COUNT=(properties:Record<string,unknown>)=>{
 const raw=Math.trunc(Number(properties.dockItemCount));
 return Number.isFinite(raw)&&raw>=1?Math.min(12,raw):4;
};
const SMART_EXTRA:ReadonlyArray<EventDefinition>=[
 {apiName:'click',label:'Click'},{apiName:'change',label:'Change'},{apiName:'select',label:'Select'},
 {apiName:'longPress',label:'Long press'},{apiName:'enter',label:'Enter'},{apiName:'clear',label:'Clear'},
 {apiName:'backspace',label:'Backspace'},{apiName:'dismiss',label:'Dismiss'},
 {apiName:'qtyIncrease',label:'Plus icon'},{apiName:'qtyDecrease',label:'Minus icon'},{apiName:'qtyIcon',label:'Qty icon'},
 {apiName:'customButton1',label:'Custom button 1'},{apiName:'customButton2',label:'Custom button 2'},
 {apiName:'customButton3',label:'Custom button 3'},{apiName:'customButton4',label:'Custom button 4'}];

/** The events a component has (same rules as the Actions panel), each marked when it has code. */
export function eventsFor(component:CodeComponent,declared:readonly EventDefinition[]=[]):CodeEvent[]{
 const api=componentApi(component);
 const actions=actionsOf(component);
 const list:EventDefinition[]=[];
 const add=(item:EventDefinition)=>{if(!list.some(old=>old.apiName===item.apiName))list.push(item);};
 const smart=api.startsWith('smart_');
 for(const item of declared)if(!smart||supportsSmartActionEvent(api,item.apiName))add(item);
 if(smart){
  for(const item of SMART_EXTRA)if(supportsSmartActionEvent(api,item.apiName))add(item);
  if(api==='smart_dock')dockItemEvents.slice(0,DOCK_COUNT(component.properties)).forEach((key,index)=>{
   const label=String(component.properties['dockItem'+(index+1)+'Label']??'').trim();
   add({apiName:key,label:'Dock item '+(index+1)+(label&&!label.includes('@')&&!label.startsWith('=')?' – '+label:'')});
  });
  add({apiName:'start',label:'Session start'});
 }
 // An event saved earlier stays listed even if the component no longer declares it.
 for(const key of Object.keys(actions))add({apiName:key,label:key});
 return list.map(item=>({key:item.apiName,label:item.label.replace(/^On\s+/i,''),hasCode:Boolean(actions[item.apiName])}));
}

/** VB name of an event: Click, Change, DockItem1, SessionStart. */
export const subName=(component:string,event:string)=>
 'Private Sub '+(component||'Component')+'_'+(event==='start'?'SessionStart':event.charAt(0).toUpperCase()+event.slice(1))+'()';

/** The code an event shows. Saved code first; otherwise its saved action as code
 * (a Flow as FLOW(…), Open page as SCREEN(…), anything else as FORMULA(…)). */
export function actionToCode(raw:unknown,event:string,owner:string,options:{
 flows?:readonly CodeFlow[];homePageOf?:(app:string)=>string|undefined}={}):string{
 const binding=asBinding(raw);
 if(typeof binding.code==='string')return binding.code;
 const type=String(binding.actionType??(binding.flowApiName?'Flow':''));
 if(!type)return '';
 if(type==='Flow'){
  const value=String(binding.flowApiName??'');
  const flow=options.flows?.find(item=>item.apiName===value||(item.id&&value.endsWith(item.id)));
  const name=flow?.apiName??value;
  return /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(name)?'FLOW('+name+')':'';
 }
 if(type==='Navigate'){
  const mode=String(binding.navigationTargetType??'Record List');
  const page=String(binding.navigationPageApiName??'');
  if(mode==='App Page'&&/^[A-Za-z][A-Za-z0-9_]*$/.test(page))return 'SCREEN('+page+')';
  const home=mode==='App Home'?options.homePageOf?.(String(binding.navigationAppId??'')):undefined;
  if(home&&/^[A-Za-z][A-Za-z0-9_]*$/.test(home))return 'SCREEN('+home+')';
 }
 const formula=type==='Formula'?String(binding.formula??''):
  legacyFormula(binding,event,String(binding.fieldApiName??''),owner);
 return formula.trim()?formulaToVbCode(formula):'';
}

/** What Save writes for one event: null removes the event (no code left). */
export function codeToAction(raw:unknown,code:string,event=''):Binding|null{
 if(!code.trim())return null;
 const previous=Object.fromEntries(Object.entries(asBinding(raw)).filter(([key])=>
  !/^navigation/.test(key)&&!['flowApiName','flowType','stateKey','filterKey','value','incrementFormula','decrementFormula'].includes(key)));
 // Cart + / − icons: the runtime reads how much the tap changes and when the line goes (as before).
 const quantity=event==='qtyIncrease'||event==='qtyDecrease'
  ?{deltaSource:previous.deltaSource??'$event.delta',minValue:previous.minValue??0,deleteOnZero:previous.deleteOnZero??true}:{};
 return {...previous,...quantity,actionType:'Formula',formula:vbCodeToFormula(code).formula,code};
}

/** A page with the edited code of one event put in (for the real page check). */
export function pageWithCode(page:CodePage,componentId:string,event:string,code:string):CodePage{
 return {...page,components:page.components.map(component=>{
  if(component.id!==componentId)return component;
  const actions={...actionsOf(component)};
  const next=codeToAction(actions[event],code,event);
  if(next)actions[event]=next;else delete actions[event];
  return {...component,properties:{...component.properties,actionFlows:actions}};
 })};
}

export type DebugIssue={line:number;message:string;/** Text on that line to mark (else the whole line). */mark?:string};

const ROOTS=new Set(['thispage','thistenant','event','filter','navigate','state','shown','row','item']);
const RECORD_STEPS:Record<string,{fieldsFrom:number;step:number}>={
 CREATERECORD:{fieldsFrom:1,step:2},UPDATERECORD:{fieldsFrom:2,step:2},GETRECORD:{fieldsFrom:1,step:2},
 FOREACH:{fieldsFrom:1,step:2},DELETERECORD:{fieldsFrom:99,step:2}};

function calls(node:Expression,into:Array<Extract<Expression,{kind:'call'}>>=[]):typeof into{
 if(node.kind==='call'){into.push(node);node.args.forEach(arg=>calls(arg,into));}
 else if(node.kind==='binary'){calls(node.left,into);calls(node.right,into);}
 else if(node.kind==='unary')calls(node.value,into);
 return into;
}
const nameOf=(node:Expression|undefined)=>node?.kind==='reference'||node?.kind==='literal'&&typeof node.value==='string'?String(node.value):'';
/** @Names outside quoted text. */
function mentions(text:string):string[]{
 const plain=text.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'/g,'""');
 return [...plain.matchAll(/@([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)/g)].map(match=>match[1]);
}

/**
 * Debug: every problem in one event's code, on its line. Checks the VB lines, each step's
 * formula, pages (SCREEN), Flows (FLOW), Objects and fields (records and @Object.Field),
 * components (@ThisPage.Name) and finally the real page conversion the server runs.
 */
export function debugCode(code:string,context:{
 page:CodePage;componentId:string;event:string;objects:readonly CodeObject[];
 pages:readonly {apiName:string}[];flows:readonly CodeFlow[];
}):DebugIssue[]{
 const result=vbCodeToFormula(code);
 const issues:DebugIssue[]=result.issues.map((issue:VbIssue)=>({line:issue.line,message:issue.message}));
 const objects=new Map(context.objects.map(object=>[object.apiName.toLowerCase(),object]));
 const fieldOf=(object:CodeObject,field:string)=>object.fields.some(item=>item.apiName.toLowerCase()===field.toLowerCase());
 const components=new Set([...componentNames(context.page).values()].map(name=>name.toLowerCase()));
 const pageNames=new Set(context.pages.map(page=>page.apiName.toLowerCase()));
 const flowNames=new Set(context.flows.filter(flow=>!flow.status||flow.status==='Active').map(flow=>flow.apiName.toLowerCase()));
 const aliases=new Set<string>();
 for(const match of code.matchAll(/^\s*(?:Dim|For\s+Each|For)\s+([A-Za-z]\w*)/gim))aliases.add(match[1].toLowerCase());
 for(const match of code.matchAll(/\bAS\s*\(\s*([A-Za-z]\w*)\s*\)/gi))aliases.add(match[1].toLowerCase());
 const lineHas=new Set(issues.map(issue=>issue.line));
 for(const step of result.steps){
  // A line that already has a problem (a bracket not closed) is not checked again.
  if(lineHas.has(step.line))continue;
  const add=(message:string,mark?:string)=>{issues.push({line:step.line,message,mark});lineHas.add(step.line);};
  if(/^@?[A-Za-z_][\w.]*\s*:=/.test(step.formula))continue;
  let root:Expression;
  try{root=new Parser(tokenize(step.formula,PAGE_FORMULA_LIMITS),PAGE_FORMULA_LIMITS.tokens).parse();}
  catch(error){add(error instanceof Error?error.message:'This line is not a valid formula');continue;}
  for(const call of calls(root)){
   const first=nameOf(call.args[0]);
   if(call.name==='SCREEN'&&first&&!pageNames.has(first.toLowerCase()))add('Page not found: '+first,first);
   if(call.name==='FLOW'&&first&&!flowNames.has(first.toLowerCase()))add('Active Flow not found: '+first,first);
   const record=RECORD_STEPS[call.name];
   if(record&&first&&!(call.name==='FOREACH'&&call.args[0]?.kind==='call')){
    const object=objects.get(first.toLowerCase());
    if(!object){add('Object not found: '+first,first);continue;}
    const args=call.args.filter(arg=>!(arg.kind==='call'&&arg.name==='AS'));
    for(let index=record.fieldsFrom;index<args.length-1;index+=record.step){
     const field=nameOf(args[index]);
     if(field&&!field.includes('.')&&!fieldOf(object,field))add('Field not found: '+object.apiName+'.'+field,field);
    }
   }
  }
  for(const mention of mentions(step.formula)){
   const [root,second]=mention.split('.');
   const key=root.toLowerCase();
   if(ROOTS.has(key)){
    if(key==='thispage'&&second&&!components.has(second.toLowerCase())&&!['session','input','selected'].includes(second.toLowerCase()))
     add('Component not found on this page: '+second,second);
    continue;
   }
   if(aliases.has(key))continue;
   const object=objects.get(key);
   if(!object){add('Object not found: '+root,'@'+root);continue;}
   if(second&&!fieldOf(object,second))add('Field not found: '+object.apiName+'.'+second,second);
  }
 }
 // The real check: the page converted exactly as the server will. Its message goes on the
 // first step it names, or on the first line with code.
 if(!issues.length&&result.formula){
  try{
   const page=pageWithCode(context.page,context.componentId,context.event,code);
   const found=checkPageFormulas(page as never,context.objects as never)
    .filter(issue=>issue.componentId===context.componentId&&
     (issue.where==='actionFlows.'+context.event||issue.where.startsWith('actionFlows.'+context.event+'__')));
   for(const issue of found){
    const step=result.steps.find(item=>issue.error.includes(item.formula.split('(')[0]))??result.steps[0];
    issues.push({line:step?.line??1,message:issue.error});
   }
  }catch(error){issues.push({line:result.steps[0]?.line??1,message:error instanceof Error?error.message:String(error)});}
 }
 return issues.sort((a,b)=>a.line-b.line);
}
