/**
 * Code Editor (VB style): which events a component has, the code an event shows, what Save
 * writes, and the Debug checks. The saved action keeps actionType "Formula" with the formula
 * made from the code (vbCodeToFormula), so the page compiler and runtime are unchanged; the
 * code itself is kept beside it as `code` and is what the editor opens next time.
 */
import {modernizeFormula,parsePageReference} from '../../../../../../server/src/expression-engine/PageReferences.js';
import {isSystemRecordField} from '../../../../../../server/src/object-engine/SystemFields.js';
import {vbCodeToFormula,formulaToVbCode,readableCode,generalSubs,splitEventCode,codeBlocks,dedent,
 autoNumberDuplicateSubs,isReservedSubName,nextFreeSubName,renameSubBlock,
 type SubRename,type VbIssue,type VbSub} from '../../../../../../server/src/expression-engine/VbCode.js';
export type {SubRename};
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
/** An App Module (like a VB6 .bas file): Subs and Functions every page of the app can use. */
export type CodeModule={name:string;code:string};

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
 // (Page) Load is listed under (Page), not under the component that keeps it.
 for(const key of Object.keys(actions))if(key!==PAGE_LOAD&&!isSubAction(key))add({apiName:key,label:key});
 return list.map(item=>({key:item.apiName,label:item.label.replace(/^On\s+/i,''),hasCode:Boolean(actions[item.apiName])}));
}

/** (Page) and (General) in the Component box: kept on one component of the page (its "code host"). */
export const PAGE_ID='__page';
export const GENERAL_ID='__general';
/** The event a page's Load code is kept under (on the code host); it runs each time the page opens. */
export const PAGE_LOAD='pageLoad';
/** The component that keeps the page's Load and General code: the one marked as host, else the first top-level one. */
export function pageCodeHost(page:CodePage):CodeComponent|undefined{
 return page.components.find(item=>item.properties.pageCodeHost===true)
  ??page.components.find(item=>!(item as {parentId?:string}).parentId)??page.components[0];
}
export const generalCodeOf=(page:CodePage)=>{
 const value=pageCodeHost(page)?.properties.generalCode;
 return typeof value==='string'?value:'';
};
/** Subs of one scope, duplicate names auto-numbered (MySub, MySub2) as the editor shows them. */
export const subsOf=(general:string):VbSub[]=>generalSubs(autoNumberDuplicateSubs(general).code).subs;
/** Every Sub and Function code on this page can call: its (General) ones, then the app's modules'.
 * Each scope is auto-numbered on its own: the same name in another module/page keeps its name. */
export const codeSubs=(general:string,modules:readonly CodeModule[]=[]):VbSub[]=>
 [...subsOf(general),...modules.flatMap(module=>generalSubs(autoNumberDuplicateSubs(module.code).code,module.name).subs)];
/** A page's Public Sub (no inputs needed) is also an action of the code host, "sub_<Name>": another
 * page, or the till a display follows, runs it there with @Pages.<Page>.<Name>. */
export const SUB_ACTION='sub_';
export const isSubAction=(event:string)=>event.startsWith(SUB_ACTION);
export function pageSubActions(general:string):string[]{
 return subsOf(general).filter(sub=>sub.isPublic!==false&&sub.kind!=='function'&&(sub.params??[]).every(param=>param.optional)
  &&/^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(sub.name)).map(sub=>sub.name);
}

/** VB name of an event: Click, Change, DockItem1, SessionStart, Page_Load. */
export const subName=(component:string,event:string)=>event===PAGE_LOAD?'Private Sub Page_Load()':
 'Private Sub '+(component||'Component')+'_'+(event==='start'?'SessionStart':event.charAt(0).toUpperCase()+event.slice(1))+'()';

/** The code an event shows. Saved code first; otherwise its saved action as code
 * (a Flow as FLOW(…), Open page as SCREEN(…), anything else as FORMULA(…)). */
export function actionToCode(raw:unknown,event:string,owner:string,options:{
 flows?:readonly CodeFlow[];homePageOf?:(app:string)=>string|undefined}={}):string{
 const binding=asBinding(raw);
 // Old actions saved as one FORMULA(…) line show as VB lines when they mean the same.
 if(typeof binding.code==='string')return readableCode(binding.code);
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
export function codeToAction(raw:unknown,code:string,event='',subs:readonly VbSub[]=[]):Binding|null{
 if(!code.trim())return null;
 const saved=asBinding(raw);
 // A Flow left as just FLOW(name) keeps its Flow settings (inputs and outputs) as they are.
 const flow=/^\s*FLOW\(\s*([A-Za-z][A-Za-z0-9_]*)\s*\)\s*$/i.exec(code);
 if(flow&&saved.actionType==='Flow'&&String(saved.flowApiName??'').endsWith(flow[1]))return {...saved,code};
 const previous=Object.fromEntries(Object.entries(saved).filter(([key])=>
  !/^navigation/.test(key)&&!['flowApiName','flowType','stateKey','filterKey','value','incrementFormula','decrementFormula'].includes(key)));
 // Cart + / − icons: the runtime reads how much the tap changes and when the line goes (as before).
 const quantity=event==='qtyIncrease'||event==='qtyDecrease'
  ?{deltaSource:previous.deltaSource??'$event.delta',minValue:previous.minValue??0,deleteOnZero:previous.deleteOnZero??true}:{};
 return {...previous,...quantity,actionType:'Formula',formula:vbCodeToFormula(code,{subs}).formula,code};
}

/** A page with the edited code of one event put in (for the real page check). */
export function pageWithCode(page:CodePage,componentId:string,event:string,code:string,modules:readonly CodeModule[]=[]):CodePage{
 const subs=codeSubs(generalCodeOf(page),modules);
 return {...page,components:page.components.map(component=>{
  if(component.id!==componentId)return component;
  const actions={...actionsOf(component)};
  const next=codeToAction(actions[event],code,event,subs);
  if(next)actions[event]=next;else delete actions[event];
  return {...component,properties:{...component.properties,actionFlows:actions}};
 })};
}

/**
 * Save: the code typed for each event (key "componentId|event"; (Page) Load and (General) go to the
 * code host), then every event with code is made again, so a changed General Sub reaches each caller.
 */
export function applyCodeChanges(page:CodePage,drafts:Readonly<Record<string,string>>,general?:string,
 modules:readonly CodeModule[]=[]):CodeComponent[]{
 const host=pageCodeHost(page);
 const edits=new Map<string,Record<string,string>>();
 // Subs and Functions typed under an event's steps (as in a VB6 code window) move to (General).
 const moved:string[]=[];
 const names=componentNames(page);
 for(const [key,code] of Object.entries(drafts)){
  const at=key.indexOf('|');
  let id=key.slice(0,at),event=key.slice(at+1);
  if(id===PAGE_ID){id=host?.id??'';event=PAGE_LOAD;}
  if(!id||id===GENERAL_ID)continue;
  const owner=key.slice(0,at)===PAGE_ID?'':names.get(id)??'';
  const wrapper=/^Private Sub (\w+)\(\)$/.exec(subName(owner,event))?.[1]??'';
  const split=splitEventCode(code,wrapper);
  if(split.extracted)moved.push(split.extracted);
  edits.set(id,{...edits.get(id),[event]:split.body});
 }
 if(moved.length)general=[(general??generalCodeOf(page)).trimEnd(),...moved].filter(Boolean).join('\n\n');
 // Duplicate (General) names are auto-numbered (MySub2), never an error; event Sub names are
 // taken first, as an event's name is fixed by its component. The editor shows the renamed text.
 if(general!==undefined)
  general=autoNumberDuplicateSubs(general,pageEvents(page).map(item=>item.name)).code;
 const subs=codeSubs(general??generalCodeOf(page),modules);
 // The page's Public Subs other pages can run (@Pages.<Page>.<Sub>): actions on the code host.
 const subActions=new Map(pageSubActions(general??generalCodeOf(page)).map(name=>[SUB_ACTION+name,'Call '+name]));
 return page.components.map(component=>{
  const mine=edits.get(component.id)??{};
  const isHost=component.id===host?.id;
  const actions={...actionsOf(component)};
  let changed=false;
  for(const [event,raw] of Object.entries(actions)){
   const saved=asBinding(raw);
   if(event in mine||typeof saved.code!=='string')continue;
   const next=codeToAction(saved,saved.code,event,subs);
   if(next&&JSON.stringify(next)!==JSON.stringify(saved)){actions[event]=next;changed=true;}
  }
  for(const [event,code] of Object.entries(mine)){
   const next=codeToAction(actions[event],code,event,subs);
   if(next)actions[event]=next;else delete actions[event];
   changed=true;
  }
  if(isHost){
   for(const event of Object.keys(actions))if(isSubAction(event)&&!subActions.has(event)){delete actions[event];changed=true;}
   for(const [event,code] of subActions){
    const next=codeToAction(actions[event],code,event,subs);
    if(next&&JSON.stringify(next)!==JSON.stringify(actions[event])){actions[event]=next;changed=true;}
   }
  }
  const hostChanges=isHost&&general!==undefined?{generalCode:general,pageCodeHost:true}
   :isHost&&(PAGE_LOAD in mine)?{pageCodeHost:true}:{};
  if(!changed&&!Object.keys(hostChanges).length)return component;
  return {...component,properties:{...component.properties,actionFlows:actions,...hostChanges}};
 });
}

/**
 * The one-time upgrade, done when a page is saved: every action that has no code yet gets it
 * (a Flow as FLOW(…), Open page as SCREEN(…), anything else as FORMULA(…)). Actions that cannot
 * be shown as code are left exactly as they are.
 */
export function upgradePageActions<P extends CodePage>(page:P,options:{flows?:readonly CodeFlow[];homePageOf?:(app:string)=>string|undefined;
 modules?:readonly CodeModule[]}={}):P{
 const names=componentNames(page);
 const subs=codeSubs(generalCodeOf(page),options.modules);
 let changed=false;
 const components=page.components.map(component=>{
  const actions={...actionsOf(component)};
  let mine=false;
  for(const [event,raw] of Object.entries(actions)){
   const saved=asBinding(raw);
   if(typeof saved.code==='string')continue;
   const code=actionToCode(saved,event,names.get(component.id)??'',options);
   if(!code.trim())continue;
   const next=codeToAction(saved,code,event,subs);
   if(next){actions[event]=next;mine=true;}
  }
  if(!mine)return component;
  changed=true;
  return {...component,properties:{...component.properties,actionFlows:actions}};
 });
 return changed?{...page,components}:page;
}

/** Component properties a formula already sets: code may not set them too (Visible = … when Visible has a formula). */
const FORMULA_OWNED:Record<string,(properties:Record<string,unknown>)=>boolean>={
 visible:properties=>typeof properties.visibleFormula==='string'&&properties.visibleFormula.trim()!=='',
 disabled:properties=>typeof properties.disabledFormula==='string'&&properties.disabledFormula.trim()!=='',
 caption:properties=>typeof properties.label==='string'&&/^\s*=|@[A-Za-z]/.test(properties.label),
};

export type DebugIssue={line:number;message:string;/** Text on that line to mark (else the whole line). */mark?:string;
 /** A notice is not a problem (e.g. a duplicate Sub auto-numbered to MySub2). */
 severity?:'notice'};

/** Bare words for the action's event (generateCode reads them as $.event(…)). */
const EVENT_WORDS=new Set(['recordid','value','index','label']);
const ROOTS=new Set(['thispage','thistenant','pages','event','filter','navigate','state','shown','row','item']);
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

/** Names code gives a value to (@ThisPage.Picked.Value = …): a page value needs no component. */
function pageValueNames(code:string,more?:ReadonlySet<string>):Set<string>{
 const out=new Set(more);
 for(const match of code.matchAll(/@ThisPage\.([A-Za-z][A-Za-z0-9_]*)\.(?:Value|Text)\s*=(?!=)/gi))out.add(match[1].toLowerCase());
 return out;
}
/** (General) or a module checked Sub by Sub: each body with its inputs (and a Function's own
 * name, its answer) as names it may use; lines as in the code box. */
function generalResult(code:string,subs:readonly VbSub[],module?:string):{formula:string;issues:VbIssue[];steps:Array<{line:number;formula:string}>}{
 const parsed=generalSubs(code,module);
 const issues:VbIssue[]=[...parsed.issues];
 const steps:Array<{line:number;formula:string}>=[];
 for(const sub of parsed.subs){
  const names=[...(sub.params??[]).map(param=>param.name),...(sub.kind==='function'?[sub.name]:[])];
  const result=vbCodeToFormula([...names.map(name=>'Dim '+name),sub.body].join('\n'),
   {subs,module});
  const at=(line:number)=>line<=names.length?sub.line:line-names.length+sub.bodyLine-1;
  issues.push(...result.issues.map(issue=>({...issue,line:at(issue.line)})));
  steps.push(...result.steps.filter(step=>step.line>names.length).map(step=>({...step,line:at(step.line)})));
 }
 return {formula:'',issues,steps};
}

/**
 * Debug: every problem in one event's code, on its line. Checks the VB lines, each step's
 * formula, pages (SCREEN), Flows (FLOW), Objects and fields (records and @Object.Field),
 * components (@ThisPage.Name) and finally the real page conversion the server runs.
 */
export function debugCode(code:string,context:{
 page:CodePage;componentId:string;event:string;objects:readonly CodeObject[];
 pages:readonly {apiName:string}[];flows:readonly CodeFlow[];
 /** The General code as typed now (unsaved), when it differs from the page's. */
 general?:string;
 /** The app's modules (as typed now). */
 modules?:readonly CodeModule[];
 /** Debug of a module's own code: its name. */
 module?:string;
 /** Names the page gives a value to (@ThisPage.Name.Value = …): page values, not missing components. */
 pageValues?:ReadonlySet<string>;
 /** The whole page already checked once (Debug of a page): this event's problems from that check. */
 pageCheck?:(componentId:string,event:string)=>readonly {error:string}[];
}):DebugIssue[]{
 const general=context.general??generalCodeOf(context.page);
 const isGeneral=context.componentId===GENERAL_ID||Boolean(context.module);
 const modules=context.modules??[];
 // Duplicate names in this scope are auto-numbered (MySub2), not a problem: check the renamed
 // code and say so as a notice. The editor puts the renamed text in the code box.
 const deduped=isGeneral?autoNumberDuplicateSubs(code):null;
 if(deduped)code=deduped.code;
 // In (General) or a module, each Sub is checked as written (its inputs are names it may use).
 const subs=context.module?codeSubs('',modules):codeSubs(general,modules);
 const result=isGeneral?generalResult(code,subs,context.module):vbCodeToFormula(code,{subs});
 const issues:DebugIssue[]=[...(deduped?.renames??[]).map(rename=>({line:rename.line,severity:'notice' as const,
   message:'Duplicate name: this Sub is now '+rename.to+' (call '+rename.to+' to run it)'})),
  ...result.issues.map((issue:VbIssue)=>({line:issue.line,message:issue.message}))];
 const byName=new Map([...componentNames(context.page)].map(([id,name])=>[name.toLowerCase(),id]));
 const objects=new Map(context.objects.map(object=>[object.apiName.toLowerCase(),object]));
 // Every record has Id, CreatedDate, OwnerId … even when the Object's field list does not show them.
 const fieldOf=(object:CodeObject,field:string)=>isSystemRecordField(field)||
  object.fields.some(item=>item.apiName.toLowerCase()===field.toLowerCase());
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
  // @ThisPage.Box1.Visible = … when Visible already has a formula: the formula decides it.
  const set=/^@ThisPage\.([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z]+)\s*=(?!=)/i.exec(step.formula);
  if(set){
   const target=context.page.components.find(item=>item.id===byName.get(set[1].toLowerCase()));
   const owned=FORMULA_OWNED[set[2].toLowerCase()];
   if(target&&owned?.(target.properties))
    add(set[2].charAt(0).toUpperCase()+set[2].slice(1).toLowerCase()+' of '+set[1]+' is set by a formula; change a value that formula reads instead',set[2]);
  }
  let root:Expression;
  try{root=new Parser(tokenize(step.formula,PAGE_FORMULA_LIMITS),PAGE_FORMULA_LIMITS.tokens).parse();}
  catch(error){add(error instanceof Error?error.message:'This line is not a valid formula');continue;}
  for(const call of calls(root)){
   const first=nameOf(call.args[0]);
   if(call.name==='SCREEN'&&first&&!pageNames.has(first.toLowerCase()))add('Page not found: '+first,first);
   if(call.name==='FLOW'&&first&&!flowNames.has(first.toLowerCase()))add('Active Flow not found: '+first,first);
   if((call.name==='PAGEVALUE'||call.name==='RUNONPAGE')&&first&&!pageNames.has(first.toLowerCase()))add('Page not found: '+first,first);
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
   if(key==='pages'){add('Another page can be set (@Pages.Page.Component.Value = …), not read here','@Pages');continue;}
   // The tapped row and its event, as the converter reads them: @recordId, @value, @index, @label, @record.Field.
   if(!aliases.has(key)&&(EVENT_WORDS.has(key)||key==='record'&&Boolean(second)))continue;
   if(ROOTS.has(key)){
    // Only a component name is checked: Till, Device, Session and Input are the page's own values.
    let page:ReturnType<typeof parsePageReference>=null;
    try{page=parsePageReference(mention);}catch{page=null;}
    const named=page&&(page.kind==='component'||page.kind==='selected')?(page as {name:string}).name:null;
    if(key==='thispage'&&named&&!components.has(named.toLowerCase())&&!pageValueNames(code,context.pageValues).has(named.toLowerCase()))
     add('Component not found on this page: '+named,named);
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
 if(!issues.length&&result.formula&&!isGeneral){
  try{
   const host=pageCodeHost(context.page);
   const componentId=context.componentId===PAGE_ID?host?.id??'':context.componentId;
   const event=context.componentId===PAGE_ID?PAGE_LOAD:context.event;
   const withGeneral=context.general!==undefined&&host?{...context.page,components:context.page.components.map(item=>
    item.id===host.id?{...item,properties:{...item.properties,generalCode:context.general}}:item)}:context.page;
   const found=context.pageCheck?context.pageCheck(componentId,event)
    :checkPageFormulas(pageWithCode(withGeneral,componentId,event,code,modules) as never,context.objects as never)
     .filter(issue=>issue.componentId===componentId&&
      (issue.where==='actionFlows.'+event||issue.where.startsWith('actionFlows.'+event+'__')));
   for(const issue of found){
    // The line it is about: a message box error goes to the MsgBox line, otherwise the step it names.
    const step=(/\bbox\b/i.test(issue.error)?result.steps.find(item=>/^(?:CONFIRMSCREEN|INFOSCREEN)\(/.test(item.formula)):undefined)
     ??result.steps.find(item=>issue.error.includes(item.formula.split('(')[0]))??result.steps[0];
    issues.push({line:step?.line??1,message:issue.error});
   }
  }catch(error){issues.push({line:result.steps[0]?.line??1,message:error instanceof Error?error.message:String(error)});}
 }
 // A formula over several lines is one step: put each problem on the line that has the marked text.
 const lines=code.split('\n');
 for(const issue of issues){
  if(!issue.mark)continue;
  for(let at=issue.line-1;at<lines.length;at++){
   if(lines[at].includes(issue.mark)){issue.line=at+1;break;}
   if(at>issue.line-1&&/^\s*(?:If|ElseIf|Else|End|Next|For|Dim|Do|Loop|While|Wend)(?:\s|$)/i.test(lines[at]))break;
  }
 }
 const seen=new Set<string>();
 return issues.filter(issue=>{const key=issue.line+'|'+issue.message;if(seen.has(key))return false;seen.add(key);return true;})
  .sort((a,b)=>a.line-b.line);
}

/** What code can read or set on any component (the VB Properties list of a component here). */
export const COMPONENT_MEMBERS:ReadonlyArray<{name:string;label:string}>=[
 {name:'Value',label:'what it holds or shows'},{name:'Text',label:'its text'},{name:'recordId',label:'the record it shows'},
 {name:'Selected',label:'what the user picked (.Id, .Name)'},{name:'Caption',label:'its caption'},
 {name:'Visible',label:'TRUE/FALSE'},{name:'Disabled',label:'TRUE/FALSE'},
 {name:'BackgroundColor',label:'colour'},{name:'TextColor',label:'colour'},{name:'BorderColor',label:'colour'},
 {name:'IconColor',label:'colour'},{name:'Icon',label:'icon name'},{name:'UnderlineColor',label:'colour'}];
/** Properties one page can set on another page's component (@Pages.Page.Component.…). */
const REMOTE_MEMBERS=COMPONENT_MEMBERS.filter(item=>!['recordId','Selected'].includes(item.name));

/** Choices while typing @ in the Code Editor: ThisPage components and their values, other pages,
 * Objects and their fields. */
export function mentionChoices(query:string,objects:readonly CodeObject[],components:readonly string[],
 pages:readonly {apiName:string;label?:string}[]=[]):Array<{text:string;label:string}>{
 const parts=query.split('.');
 const lower=(value:string)=>value.toLowerCase();
 const starts=(value:string,prefix:string)=>lower(value).startsWith(lower(prefix));
 if(parts.length===1)return [
  ...['ThisPage','ThisTenant','Pages'].filter(root=>starts(root,parts[0])).map(root=>({text:root+'.',
   label:root==='ThisPage'?'this page':root==='Pages'?'another page (a paired display)':'user and company'})),
  ...objects.filter(object=>starts(object.apiName,parts[0])||lower(object.label).includes(lower(parts[0]))).map(object=>({text:object.apiName+'.',label:object.label}))
 ].slice(0,60);
 if(lower(parts[0])==='thispage'){
  if(parts.length===2)return components.filter(name=>starts(name,parts[1])).map(name=>({text:'ThisPage.'+name+'.',label:'component'})).slice(0,60);
  const component=components.find(name=>lower(name)===lower(parts[1]));
  if(!component||parts.length!==3)return [];
  return COMPONENT_MEMBERS.filter(item=>starts(item.name,parts[2]??''))
   .map(item=>({text:'ThisPage.'+component+'.'+item.name,label:item.label}));
 }
 if(lower(parts[0])==='pages'){
  if(parts.length===2)return pages.filter(page=>starts(page.apiName,parts[1])).map(page=>({text:'Pages.'+page.apiName+'.',label:page.label||'page'})).slice(0,60);
  // Its components are on that page: type the name, then a dot for what can be set.
  if(parts.length===4)return REMOTE_MEMBERS.filter(item=>starts(item.name,parts[3]))
   .map(item=>({text:parts.slice(0,3).join('.')+'.'+item.name+' = ',label:item.label}));
  return [];
 }
 if(lower(parts[0])==='thistenant'&&parts.length===2)
  return ['User.','Company.','Permission.'].filter(key=>starts(key,parts[1])).map(key=>({text:'ThisTenant.'+key,label:''}));
 const object=objects.find(item=>lower(item.apiName)===lower(parts[0]));
 if(!object||parts.length!==2)return [];
 return object.fields.filter(field=>starts(field.apiName,parts[1])||lower(field.label).includes(lower(parts[1])))
  .map(field=>({text:object.apiName+'.'+field.apiName,label:field.label})).slice(0,60);
}

/**
 * Typing help after a plain name and a dot, as in VB (no @): `Cart1.` lists what the component
 * has (picked: @ThisPage.Cart1.Value), `Payments.` lists the module's Public Subs and Functions.
 * `insert` replaces the name, the dot and what was typed after it.
 */
export function dotChoices(name:string,typed:string,components:readonly string[],subs:readonly VbSub[]):Array<{insert:string;text:string;label:string}>{
 const lower=(value:string)=>value.toLowerCase();
 const starts=(value:string)=>lower(value).startsWith(lower(typed));
 const component=components.find(item=>lower(item)===lower(name));
 if(component)return COMPONENT_MEMBERS.filter(item=>starts(item.name))
  .map(item=>({insert:'@ThisPage.'+component+'.'+item.name,text:component+'.'+item.name,label:item.label}));
 const inModule=subs.filter(sub=>sub.module&&lower(sub.module)===lower(name)&&sub.isPublic!==false);
 return inModule.filter(sub=>starts(sub.name)).map(sub=>({insert:sub.module+'.'+sub.name+(sub.kind==='function'?'(':''),
  text:sub.module+'.'+sub.name,label:(sub.kind==='function'?'Function':'Sub')+'('+(sub.params??[]).map(param=>param.name).join(', ')+')'}));
}

/* ---------- The page's whole code in one window (VB6: a form's code window) ---------- */
type EventDefs=(component:CodeComponent)=>ReadonlyArray<{apiName:string;label:string}>;
/** One event's place in the page code: its Sub heading and the component and event it is. */
export type PageCodeEvent={componentId:string;event:string;name:string;label:string};
const subOnly=(header:string)=>/^Private Sub (\w+)\(\)$/.exec(header)?.[1]??'';
/** Every event the page has (with or without code), by its Sub name: Page_Load, Pay_Click, … */
export function pageEvents(page:CodePage,definitions:EventDefs=()=>[]):PageCodeEvent[]{
 const names=componentNames(page);
 const out:PageCodeEvent[]=[];
 if(pageCodeHost(page))out.push({componentId:PAGE_ID,event:PAGE_LOAD,name:subOnly(subName('',PAGE_LOAD)),label:'Load'});
 for(const component of page.components)for(const event of eventsFor(component,definitions(component)))
  out.push({componentId:component.id,event:event.key,name:subOnly(subName(names.get(component.id)??'',event.key)),label:event.label});
 return out;
}
const indentBody=(code:string)=>code.split('\n').map(line=>line?'  '+line:line).join('\n');
/** The saved code of one event (old actions shown as code, as the event box did). */
export function savedEventCode(page:CodePage,componentId:string,event:string,options:{flows?:readonly CodeFlow[];homePageOf?:(app:string)=>string|undefined}={}):string{
 const component=componentId===PAGE_ID?pageCodeHost(page):page.components.find(item=>item.id===componentId);
 if(!component)return '';
 return actionToCode(actionsOf(component)[componentId===PAGE_ID?PAGE_LOAD:event],event,componentNames(page).get(component.id)??'',options);
}
/**
 * The page's code as one text: its (General) Subs and Functions first (as VB6 keeps declarations
 * on top), then Page_Load, then each component's events with code, in page order.
 */
export function pageCodeText(page:CodePage,definitions:EventDefs=()=>[],options:{flows?:readonly CodeFlow[];homePageOf?:(app:string)=>string|undefined}={}):string{
 const parts:string[]=[];
 const general=generalCodeOf(page).trim();
 if(general)parts.push(general);
 for(const item of pageEvents(page,definitions)){
  const code=savedEventCode(page,item.componentId,item.event,options).trim();
  if(code)parts.push('Private Sub '+item.name+'()\n'+indentBody(code)+'\nEnd Sub');
 }
 return parts.join('\n\n')+(parts.length?'\n':'');
}
/**
 * The page's code text back into its parts: each event Sub (named like Pay_Click, no inputs) is that
 * event's code; every other Sub and Function is (General). An event whose Sub was deleted is left
 * with no code (its action goes at Save).
 */
export function parsePageCode(text:string,page:CodePage,definitions:EventDefs=()=>[]):{
 events:Record<string,string>;general:string;issues:VbIssue[];
 /** Duplicate (General) Subs auto-numbered (MySub2): general already holds the renamed text. */
 renames:SubRename[];
 /** Lines outside every Sub (not comments): Save keeps them in (General) as comments. */
 loose:Array<{line:number;text:string}>;
 /** Where each part is in the text (for Debug and for the Component / Event boxes). */
 places:Array<{key:string;start:number;end:number}>}{
 const byName=new Map(pageEvents(page,definitions).map(item=>[item.name.toLowerCase(),item]));
 const {blocks,loose,issues}=codeBlocks(text);
 const events:Record<string,string>={};const general:string[]=[];
 const renames:SubRename[]=[];
 // Event Sub names are fixed by their component, so they are taken before (General) names.
 const taken=new Set(byName.keys());
 const places:Array<{key:string;start:number;end:number}>=[];
 const outside=loose.filter(item=>item.text.trim()&&!/^\s*'/.test(item.text)&&!/^\s*Option\s+Explicit\s*$/i.test(item.text));
 for(const item of outside)issues.push({line:item.line,message:'Put this line inside a Sub … End Sub'});
 // Comments above the first Sub stay with (General).
 const head=loose.filter(item=>item.line<(blocks[0]?.start??Infinity)&&/^\s*'/.test(item.text)).map(item=>item.text.trim());
 if(head.length)general.push(head.join('\n'));
 for(const block of blocks){
  const found=!block.params?byName.get(block.name.toLowerCase()):undefined;
  if(found){
   const key=found.componentId+'|'+found.event;
   if(key in events){
    // A second Sub for the same event: marked red, and kept as a comment in (General) so Save never
    // drops what was typed (before, it was silently lost on Save).
    issues.push({line:block.start,message:'There is already a Sub '+block.name+' (this copy is kept as a comment until you merge it)'});
    general.push(["' Duplicate of "+block.name+" (line "+block.start+"): merge it into the first one, then delete this",
     ...block.text.trim().split('\n').map(line=>"' "+line)].join('\n'));
    continue;
   }
   events[key]=dedent(block.body);
   places.push({key,start:block.start,end:block.end});
  }else{
   // A duplicate (General) name is auto-numbered (MySub2, MySub3), not an error. Only a
   // complete block is renamed, so a heading still being typed is left alone. Reserved names
   // stay as written (Debug reports them). Calls to the old name are never rewritten.
   let name=block.name,blockText=block.text.trim();
   if(!isReservedSubName(name)){
    if(taken.has(name.toLowerCase())&&/^End\s+(Sub|Function)$/i.test(blockText.split('\n').at(-1)?.trim()??'')){
     const to=nextFreeSubName(name,taken);
     blockText=renameSubBlock(blockText,name,to);
     renames.push({from:name,to,line:block.start});
     name=to;
    }
    taken.add(name.toLowerCase());
   }
   general.push(blockText);
   places.push({key:GENERAL_ID+'|'+name,start:block.start,end:block.end});
  }
 }
 // Every event with saved code that is no longer in the text: removed.
 for(const item of pageEvents(page,definitions)){
  const key=item.componentId+'|'+item.event;
  if(!(key in events)&&savedEventCode(page,item.componentId,item.event).trim())events[key]='';
 }
 return {events,general:general.join('\n\n'),issues:issues.sort((a,b)=>a.line-b.line),renames,places,loose:outside};
}
/** The page code text with duplicate (General) Subs auto-numbered in place (what the editor
 * shows after a typing pause, on Debug and on Save), with the renames made. */
export function autoNumberPageCode(text:string,page:CodePage,definitions:EventDefs=()=>[]):{text:string;renames:SubRename[]}{
 const parsed=parsePageCode(text,page,definitions);
 if(!parsed.renames.length)return {text,renames:[]};
 const lines=text.replace(/\r\n?/g,'\n').split('\n');
 for(const rename of parsed.renames){
  const place=parsed.places.find(item=>item.start===rename.line&&item.key===GENERAL_ID+'|'+rename.to);
  if(!place)continue;
  const block=renameSubBlock(lines.slice(place.start-1,place.end).join('\n'),rename.from,rename.to);
  lines.splice(place.start-1,place.end-place.start+1,...block.split('\n'));
 }
 return {text:lines.join('\n'),renames:parsed.renames};
}
/** The closest of `names` to `wanted` (letters that differ), for "Did you mean …?". */
function closest(wanted:string,names:readonly string[]):string|undefined{
 const distance=(a:string,b:string)=>{
  const row=Array.from({length:b.length+1},(_,index)=>index);
  for(let i=1;i<=a.length;i++){
   let last=row[0];row[0]=i;
   for(let j=1;j<=b.length;j++){const keep=row[j];row[j]=Math.min(row[j]+1,row[j-1]+1,last+(a[i-1]===b[j-1]?0:1));last=keep;}
  }
  return row[b.length];
 };
 let best:string|undefined,score=Infinity;
 for(const name of names){const d=distance(wanted.toLowerCase(),name.toLowerCase());if(d<score){score=d;best=name;}}
 return score<=Math.max(2,Math.floor(wanted.length/3))?best:undefined;
}
/**
 * Debug of the whole page text: each event Sub and each (General) Sub checked, lines as in the
 * text. The page is converted ONCE (as the server will) and each event gets its own problems from
 * that, so a page with many events checks as fast as one.
 */
export function debugPageCode(text:string,context:Omit<Parameters<typeof debugCode>[1],'componentId'|'event'|'general'|'pageCheck'>&{
 definitions?:EventDefs}):DebugIssue[]{
 const parsed=parsePageCode(text,context.page,context.definitions);
 const out:DebugIssue[]=[...parsed.renames.map(rename=>({line:rename.line,severity:'notice' as const,
   message:'Duplicate name: this Sub is now '+rename.to+' (call '+rename.to+' to run it)'})),
  ...parsed.issues.map(issue=>({line:issue.line,message:issue.message}))];
 const lines=text.replace(/\r\n?/g,'\n').split('\n');
 const pageValues=pageValueNames(text,context.pageValues);
 // One conversion of the page with every event as written now.
 let checked:Array<{componentId:string;where:string;error:string}>|null=null;
 const pageCheck=(componentId:string,event:string)=>{
  if(!checked){
   try{
    const components=applyCodeChanges(context.page,parsed.events,parsed.general,context.modules??[]);
    checked=checkPageFormulas({...context.page,components} as never,context.objects as never);
   }catch(error){checked=[{componentId,where:'actionFlows.'+event,error:error instanceof Error?error.message:String(error)}];}
  }
  return (checked??[]).filter(issue=>issue.componentId===componentId&&
   (issue.where==='actionFlows.'+event||issue.where.startsWith('actionFlows.'+event+'__')));
 };
 // A Sub named like an event that is not one (Pay_Clik): it runs only when called (as in VB6).
 const events=pageEvents(context.page,context.definitions);
 const owners=new Map<string,string>();
 for(const item of events)owners.set(item.name.slice(0,item.name.lastIndexOf('_')).toLowerCase(),item.name.slice(0,item.name.lastIndexOf('_')));
 for(const place of parsed.places){
  const at=place.key.indexOf('|');
  const componentId=place.key.slice(0,at),event=place.key.slice(at+1);
  if(componentId===GENERAL_ID){
   const underscore=event.lastIndexOf('_');
   const owner=underscore>0?owners.get(event.slice(0,underscore).toLowerCase()):undefined;
   if(owner){
    const own=events.filter(item=>item.name.toLowerCase().startsWith(owner.toLowerCase()+'_')).map(item=>item.name);
    const guess=closest(event,own);
    out.push({line:place.start,message:event+' is not an event of '+owner+(guess?'. Did you mean '+guess+'?':'')
     +' (it runs only when other code calls it)',mark:event});
   }
   const block=lines.slice(place.start-1,place.end).join('\n');
   for(const issue of debugCode(block,{...context,componentId:GENERAL_ID,event:'',general:parsed.general,pageValues}))
    out.push({...issue,line:issue.line+place.start-1});
  }else{
   // The body as written (indent kept): its line 1 is the line after the heading.
   const body=lines.slice(place.start,place.end-1).join('\n');
   for(const issue of debugCode(body,{...context,componentId,event,general:parsed.general,pageValues,pageCheck}))
    out.push({...issue,line:issue.line+place.start});
  }
 }
 return out.sort((a,b)=>a.line-b.line);
}
/** Text for a new event Sub (VB6: picking an event that has no code yet). */
export const eventStub=(name:string)=>'Private Sub '+name+'()\n  \nEnd Sub';
