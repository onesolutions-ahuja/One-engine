/**
 * A page's logic, as one plain TypeScript module (pages/<page>/<page>.logic.ts):
 *
 *   - ONE typed React state per page value — a component's Value, a page input, the record the
 *     page shows: `const [qtyBoxValue, setQtyBoxValue] = useState<string>('')`. There is no
 *     generic bucket and no `value(page, "QtyBox.Value")` lookup;
 *   - ONE handler per component event (`handlePayButtonClick`), not one function per property;
 *   - short formulas are plain JavaScript expressions over that state, as the props the screen
 *     writes: `disabled={state.qtyBoxValue === ''}`, `hidden={!session.permissions.includes(
 *     "canPay")}`. No `compare(...)` / `truth(...)` / `number(...)` helper for an operator;
 *   - no page context object: the module exports hooks (`use<Page>State`, `useSession`,
 *     `useRows`, `useTotals`, `use<Page>Actions`, and `use<Page>Page` which returns all of
 *     them). A screen destructures them once:
 *
 *       const { state, session, rows, totals, actions } = useShopPage(go);
 *
 *   - an action whose formula only reads records is ONE server call, in ONE transaction; the
 *     others run in the browser with their writes saved together.
 *
 * The module is what standalone/contract.ts calls the logic of a page:
 *
 *   pageLogicSource({page, components, pageCode, names, models}) ->
 *     {logic, bindings, serverActions}
 *
 * `bindings` is what each component receives: the expression of each formula property (over
 * `state`, `session`, `rows`, `totals`), and the JSX expression of each event (a named
 * handler, e.g. `() => void actions.handlePayButtonClick()`). `serverActions` is the page's
 * server entries, their own steps only: the runtime and the helpers are written once by
 * sharedServerSource (serverActions.ts), not copied into every action.
 *
 * A formula function (LEFT, FORMAT, money, …) is one named helper of helpers.ts — and the
 * same helper in the shared lib/formulas.ts an app can be given. Operators, IF, AND, OR, NOT,
 * BLANKVALUE, IFERROR and comparisons are the JavaScript itself.
 */
import {classNames,componentId,propsOf} from '../source/generatePageCss.js';
import {looksLikeFormula} from '../code/formulaTexts.js';
import {isIdentifier} from '../source/pageCodeNames.js';
import type {PageComponentLike} from '../source/generatePageSource.js';
import {withFieldTypes} from '../code/generateCode.js';
import {compileActionFormula,compileDisplayFormula,compileDisplayFormulaWithTotals,
 compileServerActionFormula,withCurrencyFields,type PlainTotal} from './plainFormulas.js';
import {hasHelper,helperSource} from './helpers.js';
import {browserOnlyStep,pageServerEntries,sharedServerSource as serverRuntimeSource}
 from './serverActions.js';
import type {ComponentBindings,ModelIndex,PageLogicInput,PageLogicOutput}
 from './contract.js';const q=(value:unknown)=>JSON.stringify(value);

/** data.ts: the plain functions a page's code may call. */
const DATA_FUNCTIONS=['getRecord','list','create','update','remove','queueCreate','queueUpdate','queueRemove',
 'signIn','lockScreen','whereIAm','pageRecordId','createPdf','printTemplate',
 'pairDisplay','pairGuest','guestLink','sendEmail','sendWhatsApp','sendSms','callout',
 'pageValue','runOnPage','deviceCommand','runFlow','waitFor','isConnected','verifyPin','tenantValue'];

/** data.ts functions the module's own hooks call, besides the ones a formula names. */
const MODULE_FUNCTIONS=[...DATA_FUNCTIONS,'sessionOf','pageSessionId','pageRecordId','rowsNow',
 'mergeRows','onRows','totalsNow','onTotals','clientId','objectsWithMore','loadMore','loadRows',
 'subscribeLive','actionWrites','runAction'];

/** Component properties that are page machinery, never an attribute or a formula to bind. */
const SKIP=new Set(['navigatorName','layoutParentId','actionFlows','pageLayer']);

/** The value a component keeps, and its type when the model index says nothing. */
const VALUE_PROPERTIES:Readonly<Record<string,{property:string;type:string}>>={
 textbox:{property:'Value',type:'string'},search:{property:'Value',type:'string'},
 selector:{property:'Value',type:'string'},lookup:{property:'Value',type:'string'},
 numpad:{property:'Value',type:'string'},calendar:{property:'Value',type:'string'},
 keyboard:{property:'Value',type:'string'},toggle:{property:'Value',type:'boolean'}
};
/** A component whose value a field writes and reads, and keeps in its state. */
const FIELD_TYPES=new Set(Object.keys(VALUE_PROPERTIES));
/** A property that is a switch: its state is a boolean. */
const SWITCH_PROPERTIES=new Set(['Disabled','Visible','ReadOnly','Checked','Required']);

const camel=(name:string):string=>{
 const clean=String(name??'').replace(/[^A-Za-z0-9]+(.)?/g,(_match,next:string|undefined)=>
  next?next.toUpperCase():'');
 return isIdentifier(clean)?clean:clean.replace(/^[0-9]/,'_');
};
const pascal=(name:string):string=>{
 const given=camel(name);
 return given?given.charAt(0).toUpperCase()+given.slice(1):'';
};
/** A name no generated declaration uses already. */
function uniqueName(base:string,taken:Set<string>):string{
 let name=base||'value',count=2;
 while(taken.has(name)||!isIdentifier(name))name=(base||'value')+String(count++);
 taken.add(name);
 return name;
}
/** A TypeScript type from the model index, when it is one this file can write. */
const TS_TYPES=new Set(['string','number','boolean','Date','string | null','number | null']);
const tsType=(given:string|undefined,fallback:string):string=>
 given&&TS_TYPES.has(given)?given:fallback;

/** A criterion value the page already knows when it opens: a quoted string or a number. */
const literalCriterion=(js:string):string|null=>{
 const text=String(js??'').trim();
 if(/^'[^'\\]*'$/.test(text)||/^"[^"\\]*"$/.test(text))return text.slice(1,-1);
 if(/^-?\d+(?:\.\d+)?$/.test(text)||text==='true'||text==='false')return text;
 return null;
};
/** A criterion the app works out when it opens: data.ts reads the same marker (valueOf). */
type ValueRef={$value:string};
type Source={object:string;criteria?:Record<string,string|ValueRef>;parent?:{object:string;field:string}};
/** The part of a record set this module reads (generateCode.RecordSetNeed). */
type RecordSetNeedLike={key:string;object:string;
 criteria:Array<{field:string;js:string}>;parent?:{key:string;field:string}};
/**
 * A criterion value the page knows when it opens, as the marker data.ts resolves to the real
 * value: the record the page shows (@recordId / @ThisPage.Input.RecordId), its till, its
 * device, the signed-in user, the tenant's settings; a literal stays as it is.
 */
const criterionValue=(js:string):string|ValueRef|null=>{
 const literal=literalCriterion(js);
 if(literal!==null)return literal;
 const text=String(js??'').trim();
 const call=/^\$\.(state|till|device|session|tenant)\(\s*["']([^"']*)["']\s*\)$/.exec(text);
 if(call)return {$value:call[1]+':'+call[2]};
 if(/^\$\.sessionId$/.test(text))return {$value:'session:id'};
 const pageValue=/^\$\.pageValue\(\s*["'][^"']*["']\s*,\s*["']([^"']*)["']\s*\)$/.exec(text);
 if(pageValue)return {$value:'state:'+pageValue[1]};
 return null;
};

/** A displayed total the server answers in the page-open batch. */
type TotalSource={kind:string;object:string;field:string;
 criteria:Record<string,string|ValueRef>};
type Cards={name:string;items:Array<{label:string;expr:string}>};
type Handler={
 /** The hook's handler: handlePayButtonClick. */
 name:string;
 /** "<className>.<event>": the key page.server.ts and data.ts call it by. */
 key:string;
 /** The event of the page: click, change, rowSelect, customButton1, … */
 event:string;
 /** The component whose event it is. */
 component:PageComponentLike;
 /** The statements compiled for the browser (plain state, no page context). */
 lines:string[];
 /** The Object of the tapped row (the server reads that row again). */
 rowObject:string;
 /** A formula that only reads records: ONE server call, in ONE transaction. */
 server:boolean;
 /** The statements compiled for the server (records through db, UI steps as effects). */
 serverLines?:string[];
 serverHelpers?:Set<string>;
};

/**
 * The reads of a page: one per record set of every Object it uses. A set's criteria are sent to
 * the server when the page knows them at open (a literal, the record the page shows, its till,
 * its device, the session, the tenant's settings), so no whole table is read for them. A set
 * scoped to its parent (a cart's lines) is read after its parent, with the parent's Ids.
 */
function sourcesOf(objects:Set<string>,sets:readonly RecordSetNeedLike[]|undefined):Source[]{
 const byObject=new Map<string,RecordSetNeedLike[]>();
 for(const set of sets??[])byObject.set(set.object,[...(byObject.get(set.object)??[]),set]);
 const parentObject=(key:string):string=>key.startsWith('@shown:')?key.slice('@shown:'.length)
  :sets?.find(set=>set.key===key)?.object??'';
 const sources:Source[]=[];
 const seen=new Set<string>();
 const add=(source:Source):void=>{
  const key=source.object+'|'+JSON.stringify(source.criteria??{})+'|'
   +(source.parent?source.parent.object+'.'+source.parent.field:'');
  if(seen.has(key))return;
  seen.add(key);
  sources.push(source);
 };
 const all=new Set<string>(objects);
 for(const set of sets??[]){
  all.add(set.object);
  const parent=set.parent?parentObject(set.parent.key):'';
  if(parent)all.add(parent);
 }
 for(const object of all){
  const own=byObject.get(object)??[];
  if(!own.length){add({object});continue;}
  for(const set of own){
   const criteria:Record<string,string|ValueRef>={};
   let known=true;
   for(const criterion of set.criteria){
    const value=criterionValue(criterion.js);
    if(value===null){known=false;break;}
    criteria[criterion.field]=value;
   }
   const parent=set.parent?parentObject(set.parent.key):'';
   if(!known){add(parent?{object,parent:{object:parent,field:set.parent!.field}}:{object});continue;}
   add({object,...(Object.keys(criteria).length?{criteria}:{}),
    ...(parent?{parent:{object:parent,field:set.parent!.field}}:{})});
  }
 }
 return sources;
}

/**
 * One page's logic: its typed state, its handlers, its formulas and its rows.
 */
export function pageLogicSource(input:PageLogicInput):PageLogicOutput{
 const issues:string[]=[];
 const components=(Array.isArray(input.components)?input.components:[])
  .filter((component):component is PageComponentLike=>Boolean(component)&&typeof component==='object');
 const page=String(input.page??'').replace(/[^A-Za-z0-9_.-]/g,'_')||'page';
 const classes=classNames(components);
 const byId=new Map<string,PageComponentLike>();
 for(const component of components)if(componentId(component)&&!byId.has(componentId(component)))
  byId.set(componentId(component),component);

 /* ---------- names (standalone/naming.ts) ---------- */
 const takenNames=new Set<string>();
 const names=new Map<string,string>();
 components.forEach((component,index)=>{
  const id=componentId(component);
  if(!id)return;
  const given=input.names?.get(id);
  if(given&&isIdentifier(given)){names.set(id,given);return;}
  const props=propsOf(component);
  const source=[props.navigatorName,props.label,props.caption,props.textSource,props.name]
   .find(value=>typeof value==='string'&&/[A-Za-z]/.test(value)) as string|undefined;
  names.set(id,uniqueName(pascal(source??'')||'Component'+String(index+1),takenNames));
 });

 /* ---------- the typed state of every page value ---------- */
 type State={variable:string;setter:string;type:string;
  component:string;property:string};
 const states=new Map<string,State>();
 const reserved=new Set(['state','session','rows','totals','actions','go','event','row','recordId',
  'component','property','value','current','page','input']);
 // The record the page shows is a value of its own (SCREEN(page, popup, id) names it).
 const recordState:State={variable:'recordId',setter:'setRecordIdState',type:'string',
  component:'recordId',property:'Id'};
 states.set('recordId.Id',recordState);
 const componentRefs=new Map<string,PageComponentLike>();
 components.forEach((component,index)=>{
  const props=propsOf(component);
  const ref=String(props.navigatorName??'').trim()||classes.get(component)||'C'+String(index+1);
  componentRefs.set(ref,component);
  const className=classes.get(component);
  if(className)componentRefs.set(className,component);
  const base=String(component.type??'').replace(/^[^:]*:/,'').replace(/^smart_/,'').toLowerCase();
  const value=VALUE_PROPERTIES[base];
  if(value)addState(ref,value.property,value.type);
 });
 /** The state a page value keeps: created the first time a formula reads or sets it. */
 function addState(component:string,property:string,given?:string):State{
  const key=component+'.'+property;
  const found=states.get(key);
  if(found)return found;
  const type=tsType(given??startType(component,property),
   SWITCH_PROPERTIES.has(property)?'boolean':'string');
  const name=camel(component);
  const variable=uniqueName((name?name.charAt(0).toLowerCase()+name.slice(1):'value')
   +pascal(property),reserved);
  const state:State={variable,setter:'set'+pascal(variable),type,component,property};
  states.set(key,state);
  return state;
 }
 /** The type a page value starts with: the component's Object field, else text. */
 function startType(component:string,property:string):string|undefined{
  const found=componentRefs.get(component);
  if(!found)return undefined;
  const object=String(propsOf(found).objectApiName??'');
  return object&&input.models?input.models.get(object)?.fields?.[property]:undefined;
 }
 const stateOf=(reference:string):State|undefined=>{
  const dot=reference.indexOf('.');
  if(dot<=0)return undefined;
  const component=reference.slice(0,dot),property=reference.slice(dot+1);
  if(!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(component))return undefined;
  if(!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(property))return undefined;
  return addState(component,property);
 };

 /**
  * Compiled formula code -> the page's plain expressions: typed state, the session's
  * permissions, the page's rows and totals, the event of the tap. No page context object.
  */
 const plain=(expr:string):string=>String(expr)
  // A page value is read by its own name, in its own type: the state behind it is created from
  // every reference the module makes, so PageValues holds exactly the keys it reads and writes.
  .replace(/value\(ctx\.page,\s*["']([^"']+)["']\)/g,(match:string,reference:string)=>{
   stateOf(reference);
   return 'ctx.page.values['+JSON.stringify(reference)+']';
  })
  .replace(/ctx\.page\.set\(\s*["']([^"']+)["']\s*,\s*["']([^"']+)["']\s*,\s*/g,
   (match:string,component:string,property:string)=>{
    stateOf(component+'.'+property);
    return match;
   })
  .replace(/ctx\.event\?\./g,'event?.')
  .replace(/ctx\.event\./g,'event?.')
  .replace(/ctx\.row\b/g,'row');

 /* ---------- display formulas: the props their screen writes ---------- */
 const helpers=new Set<string>(),objects=new Set<string>();
 const bindings=new Map<string,ComponentBindings>();
 // Every component of the page gets a binding, even one with no formula and no event.
 for(const component of components){
  const id=componentId(component);
  if(id&&!bindings.has(id))bindings.set(id,{props:{},handlers:{}});
 }
 const bindingOf=(component:PageComponentLike):ComponentBindings=>{
  const id=componentId(component)||classes.get(component)||'component';
  const found=bindings.get(id);
  if(found)return found;
  const created:ComponentBindings={props:{},handlers:{}};
  bindings.set(id,created);
  return created;
 };
 // A component's own field: the value it shows, from the state it keeps.
 for(const [ref,component] of componentRefs){
  const base=String(component.type??'').replace(/^[^:]*:/,'').replace(/^smart_/,'').toLowerCase();
  const value=VALUE_PROPERTIES[base];
  if(!value)continue;
  const state=states.get(ref+'.'+value.property)!;
  const binding=bindingOf(component);
  // The field shows its own typed value, read from the page's state by its name.
  const read='ctx.page.values['+q(ref+'.'+value.property)+']';
  if(state.type==='boolean')binding.props.checked=read;
  else binding.props.value=read;
 }
 /** A formula drawn once per record: a function of the row and the page state. */
 const rowFormulas:Array<{name:string;expr:string}>=[];
 const totals:TotalSource[]=[];
 const totalsOf=(total:PlainTotal):number|undefined=>{
  const criteria:Record<string,string|ValueRef>={};
  for(const [field,js] of total.criteria){
   const value=criterionValue(js);
   if(value===null)return undefined;
   criteria[field]=value;
  }
  const source:TotalSource={kind:total.kind,object:total.object,field:total.field,criteria};
  const key=JSON.stringify(source);
  const found=totals.findIndex(item=>JSON.stringify(item)===key);
  if(found>=0)return found;
  totals.push(source);
  return totals.length<=25?totals.length-1:undefined;
 };
 const addObject=(object:unknown)=>{
  if(typeof object==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(object))objects.add(object);
 };
 for(const component of components){
  const object=String(propsOf(component).objectApiName??'');
  const className=classes.get(component)??'component';
  for(const [property,value] of Object.entries(propsOf(component))){
   if(SKIP.has(property)||typeof value!=='string'||!looksLikeFormula(value))continue;
   // TABLE(@Object, …) is a list's data source, not a value it shows. Its columns are read
   // by the Card Grid's own function below.
   if(/^\s*=?\s*TABLE\s*\(/i.test(value))continue;
   try{
    // SUMIFS/COUNTIFS over a whole Object: the server adds it up with the page's rows (one
    // request), instead of the page loading a table to add it up itself.
    const compiled=withFieldTypes(input.objects,()=>withCurrencyFields(input.objects,()=>
     compileDisplayFormulaWithTotals(value,object,totalsOf).code));
    const expr=plain(compiled.expr);
    for(const helper of compiled.helpers)helpers.add(helper);
    addObject(object);
    if(compiled.usesRow){
     // Drawn once per record (a table cell, a card's field): it reads the row it is given.
     const functionName=uniqueName(className+'_'+property,reserved);
     rowFormulas.push({name:functionName,expr});
     // On the page itself (not inside a list) the row is the page's own record.
     bindingOf(component).props[property]=functionName+'(ctx.row ?? {}, ctx)';
    }else{
     bindingOf(component).props[property]=expr;
    }
   }catch(error){
    issues.push(className+'.'+property+': '+(error instanceof Error?error.message:String(error)));
   }
  }
 }
 /* ---------- a Card Grid's columns: one card per record ---------- */
 const cards:Cards[]=[];
 for(const component of components){
  const columns=propsOf(component).columns;
  if(!Array.isArray(columns))continue;
  const base=String(component.type??'').replace(/^[^:]*:/,'').replace(/^smart_/,'').toLowerCase();
  if(base!=='card_grid'&&base!=='id_card')continue;
  const className=classes.get(component)??'component';
  const functionName=uniqueName(className+'_cards',reserved);
  const items:Array<{label:string;expr:string}>=[];
  for(const column of columns){
   if(!column||typeof column!=='object')continue;
   const label=String((column as {label?:unknown}).label??'');
   const source=(column as {source?:unknown}).source;
   if(typeof source!=='string')continue;
   try{
    const compiled=compileDisplayFormula(source,String(propsOf(component).objectApiName??''));
    items.push({label,expr:plain(compiled.expr)});
    for(const helper of compiled.helpers)helpers.add(helper);
   }catch(error){
    issues.push(functionName+': '+(error instanceof Error?error.message:String(error)));
   }
  }
  if(items.length)cards.push({name:functionName,items});
 }
 // A total the server answers needs no rows; one this page adds up itself reads them.
 for(const expr of [...rowFormulas.map(item=>item.expr),
  ...cards.flatMap(item=>item.items.map(card=>card.expr))])
  for(const match of expr.matchAll(/rows\["([^"]+)"\]/g))addObject(match[1]);

 /* ---------- one handler per component event ---------- */
 const handlers:Handler[]=[];
 const flowText=(flow:unknown):string=>{
  if(typeof flow==='string')return flow;
  const formula=(flow as {formula?:unknown}|undefined)?.formula;
  return typeof formula==='string'?formula:'';
 };
 const flows=new Map<string,{component:PageComponentLike;event:string;flow:unknown}>();
 for(const component of components){
  const list=propsOf(component).actionFlows;
  if(!list||typeof list!=='object'||Array.isArray(list))continue;
  for(const [event,flow] of Object.entries(list as Record<string,unknown>))
   flows.set(componentId(component)+'\u0000'+event,{component,event,flow});
 }
 for(const item of input.pageCode?.actions??[]){
  const component=byId.get(item.componentId);
  const key=item.componentId+'\u0000'+item.event;
  const flow=(item as {flow?:unknown}).flow;
  if(component&&flow!==undefined&&!flows.has(key))flows.set(key,{component,event:item.event,flow});
 }
 for(const entry of flows.values()){
  const source=flowText(entry.flow);
  if(!source.trim())continue;
  const className=classes.get(entry.component)??'component';
  const componentName=names.get(componentId(entry.component))||pascal(className)||'Component';
  const handlerName=uniqueName('handle'+componentName+pascal(entry.event),reserved);
  const rowObject=String(propsOf(entry.component).objectApiName??'');
  try{
   const code=compileActionFormula(source,rowObject);
   for(const problem of code.issues)issues.push(handlerName+': '+problem);
   if(!code.lines.length)continue;
   let server=false,serverLines:string[]|undefined,serverHelpers:Set<string>|undefined;
   // A data action runs on the SERVER as one action, in one transaction. An action with a
   // platform or device step (a callout, a message, a sign-in) stays in the browser.
   if(code.data&&!browserOnlyStep(source)){
    const serverCode=compileServerActionFormula(source,rowObject);
    if(!serverCode.issues.length&&serverCode.lines.length){
     server=true;
     serverLines=serverCode.lines;
     serverHelpers=serverCode.helpers;
    }
   }
   handlers.push({name:handlerName,key:className+'.'+entry.event,event:entry.event,
    component:entry.component,lines:code.lines.map(plain),rowObject,server,
    ...(server?{serverLines:serverLines!,serverHelpers:serverHelpers!}:{})});
   for(const helper of code.helpers)helpers.add(helper);
   // An Object only an action reads is NOT loaded with the page: the server action reads it.
   if(!server&&/\bctx\.rows\b/.test(code.lines.join('\n')))
    for(const object of code.objects)objects.add(object);
  }catch(error){
   issues.push(handlerName+': '+(error instanceof Error?error.message:String(error)));
  }
 }

 /* ---------- the bindings: what each component's screen writes ---------- */
 const ATTRIBUTE:Readonly<Record<string,string>>={click:'onClick',tap:'onClick',change:'onChange',
  input:'onInput',focus:'onFocus',blur:'onBlur',keydown:'onKeyDown',keypress:'onKeyPress',
  submit:'onSubmit',start:'onStart'};
 for(const handler of handlers){
  const component=handler.component;
  const event=handler.event.toLowerCase();
  const binding=bindingOf(component);
  const props=propsOf(component);
  const ref=String(props.navigatorName??'').trim()||classes.get(component)||'';
  const base=String(component.type??'').replace(/^[^:]*:/,'').replace(/^smart_/,'').toLowerCase();
  const valueState=states.get(ref+'.Value');
  const call='void '+handler.name+'(ctx, go)';
  // A component's handler is given the page's context and router, and the tap it received.
  const rowCall='(row: Row) => void '+handler.name+'(ctx, go, '
   +'{ record: row, recordId: String(row.Id ?? \'\') })';
  // A field keeps its value in the page's state and runs its action on the same change.
  if(FIELD_TYPES.has(base)&&(event==='change'||event==='input')&&valueState){
   binding.handlers[event]='(value: string) => void '+handler.name+'(ctx, go, { value })';
   continue;
  }
  // The row's own controls, and a row's custom button: the handler is given the row.
  if(FIELD_TYPES.has(base)&&event==='select'){binding.handlers[event]=rowCall;continue;}
  if(event==='rowselect'||event==='longpress'||event==='qtyincrease'||event==='qtydecrease'
   ||/^custombutton\d$/i.test(event)){binding.handlers[event]=rowCall;continue;}
  if(event==='enter'){
   binding.handlers[event]='(event: {key: string}) => { if (event.key === \'Enter\') '+call+'; }';
   continue;
  }
  const attribute=ATTRIBUTE[event];
  if(!attribute)continue;
  binding.handlers[attribute]='() => '+call;
 }

 /* ---------- the module ---------- */
 // Every expression the page runs: the inline props of its screen, its row values, its cards
 // and its handlers. Only the helpers these call are written into the module.
 const codeText=[
  ...[...bindings.values()].flatMap(binding=>[...Object.values(binding.props),
   ...Object.values(binding.handlers)]),
  ...rowFormulas.map(item=>item.expr),
  ...cards.flatMap(item=>item.items.map(card=>card.expr)),
  ...handlers.filter(handler=>!handler.server).map(item=>item.lines.join('\n'))
 ].join('\n');
 const usedHelpers=new Set<string>();
 for(const name of helpers)
  if(new RegExp('(?<![\\w$.])'+name+'\\s*\\(').test(codeText))usedHelpers.add(name);
 const dataPath=input.dataPath??'../../data';

 const stateList=[...states.values()].filter(state=>state!==recordState);
 const pageName=pascal(page);
 const hasValues=stateList.length>0;
 /** The first value of a typed state. */
 const fallback=(type:string):string=>{
  if(type==='number')return '0';
  if(type==='boolean')return 'false';
  return "''";
 };
 /** A setter's coercion: the state keeps its type whatever a formula or an action sends. */
 const coercion=(type:string):string=>{
  if(type==='number')return 'Number(value) || 0';
  if(type==='boolean')return 'Boolean(value)';
  return "value === null || value === undefined ? '' : String(value)";
 };
 /**
  * The page's own state: one typed React state per page value, the values a formula reads by
  * their names, and the one way to set them. A page with no values has the state its record gives.
  */
 const stateBlock=[
  '/** The values a page keeps, by the name its formulas use ("QtyBox.Value"). */',
  'export type PageValues = {',
  '  recordId: string;',
  ...stateList.map(state=>'  '+q(state.component+'.'+state.property)+': '+state.type+';'),
  '};','',
  "/** The page's plain state: the values it shows, and the only way to set them. */",
  'export type PageState = {values: PageValues;',
  '  set: (component: string, property: string, value: unknown) => void};','',
  ...(hasValues?[
   '/** The values this page keeps: one typed React state per page value. */',
   'export type '+pageName+'State = {',
   ...stateList.map(state=>'  '+state.variable+': '+state.type+';'),
   ...stateList.map(state=>'  '+state.setter+': (value: unknown) => void;'),
   '  /** The state its components and formulas read. */',
   '  page: PageState;',
   '};','',
   'export function use'+pageName+'State(): '+pageName+'State {',
   "  // A page opened for a row (SCREEN(page, popup, id)) starts with that record's Id.",
   '  const [recordId] = useState<string>(() => pageRecordId());',
   ...stateList.flatMap(state=>[
    '  const ['+state.variable+', '+state.setter+'State] = useState<'
     +state.type+'>('+fallback(state.type)+');',
    '  /** Whatever sets it (a formula, an action), the state keeps its type. */',
    '  const '+state.setter+' = useCallback((value: unknown): void => '+state.setter+'State('
     +coercion(state.type)+'), []);']),
   '  // The values a formula reads, built from the states above (its own names, its own types).',
   '  const values: PageValues = useMemo(() => ({',
   '    recordId,',
   ...stateList.map(state=>'    '+q(state.component+'.'+state.property)+': '+state.variable+','),
   '  }), [recordId, '+stateList.map(state=>state.variable).join(', ')+']);',
   '  // A formula or an action writes a value through its own typed setter.',
   '  const page: PageState = useMemo(() => ({',
   '    values,',
   '    set: (component, property, value) => {',
   '      switch (component + "." + property) {',
   ...stateList.map(state=>'        case '+q(state.component+'.'+state.property)+': '
    +state.setter+'(value); return;'),
   '        default: return;',
   '      }',
   '    },',
   '  }), [values, '+stateList.map(state=>state.setter).join(', ')+']);',
   '  return { '+stateList.map(state=>state.variable+', '+state.setter+', ').join('')+'page };',
   '}'
  ]:[
   '/** This page keeps no values of its own: the record it shows is its only state. */',
   'export function use'+pageName+'State() {',
   '  const [recordId] = useState<string>(() => pageRecordId());',
   '  const values: PageValues = useMemo(() => ({ recordId }), [recordId]);',
   '  const page: PageState = useMemo(() => ({ values, set: () => undefined }), [values]);',
   '  return { page };',
   '}'
  ])
 ].join('\n');

 /** One exported function per component event: the screen calls it with its context and router. */
 const handlerText=handlers.map(handler=>{
  const body=handler.lines.join('\n');
  const usesCtx=/\bctx\b/.test(body);
  const usesGo=/\bgo\s*\(/.test(body);
  const usesEvent=/\bevent\b/.test(body);
  if(handler.server)
   return '\n/** '+handler.name+': one server call, one transaction, then its effects in order. */\n'
    +'export async function '+handler.name+'(context: Ctx, go: Go, event?: PageEvent): Promise<void> {\n'
    +'  const ctx = actionInput(context, event);\n'
    +'  return runAction(ctx, '+q(page)+', '+q(handler.key)+', '
    +q(handler.rowObject)+', go);\n}';
  return '\n/** '+handler.name+': the steps the screen ran; its writes are saved together, or not at all. */\n'
   +'export async function '+handler.name+'('+(usesCtx?'ctx: Ctx':'_ctx: Ctx')+', '
   +(usesGo?'go: Go':'_go: Go')+', '+(usesEvent?'event?: PageEvent':'_event?: PageEvent')
   +'): Promise<void> {\n'
   +'  return actionWrites(async () => {\n'
   +handler.lines.map(line=>'    '+line).join('\n')+'\n  });\n}';
 }).join('\n');
 const rowText=rowFormulas.map(item=>'\n/** A value drawn once per record (the row it is given). */\n'
  +'export function '+item.name+'('+(/\brow\b/.test(item.expr)?'row: Row':'_row: Row')
  +(/\bctx\b/.test(item.expr)?', ctx: Ctx':'')+'): ReactNode {\n'
  +'  return ('+item.expr+') as unknown as ReactNode;\n}').join('\n');
 const cardText=cards.map(item=>'\n/** The Card Grid\'s cards: one per column, for the row it is given. */\n'
  +'export function '+item.name+'('+(item.items.some(card=>/\brow\b/.test(card.expr))
   ?'row: Row':'_row: Row')
  +(item.items.some(card=>/\bctx\b/.test(card.expr))?', ctx: Ctx':'')
  +'): Array<{ label: string; value: ReactNode }> {\n  return [\n'
  +item.items.map(card=>'    { label: '+q(card.label)+', value: ('+card.expr
   +') as unknown as ReactNode },').join('\n')
  +'\n  ];\n}').join('\n');
 const renders=rowFormulas.length>0||cards.length>0;

 const moduleText=[
  '/**',
  " * This screen's logic: the values it keeps, its handlers, its formulas and its rows.",
  ' */','',
  'import { __DATA__ } from '+q(dataPath)+';',
  'import { '+(hasValues?'useCallback, ':'')+"useEffect, useMemo, useRef, useState } from 'react';",
  ...(renders?["import type { ReactNode } from 'react';"]:[]),'',
  'export type Row = Record<string, unknown>;','',
  '/** One step a handler receives: the tap, the value typed, the row tapped. */',
  'export type PageEvent = {',
  '  value?: unknown;',
  '  index?: number;',
  '  label?: string;',
  '  recordId?: string;',
  '  record?: Row;',
  '  /** The browser event of a field: its value, its checked box, the key typed. */',
  '  target?: {value?: unknown; checked?: boolean; key?: string};',
  '};','',
  '/** Router navigation: a path, or -1 to close this page. */',
  'export type Go = (to: string | number) => void;','',
  stateBlock,'',
  '/** The page context: its state, its rows, its totals and who is signed in. */',
  'export type Ctx = {',
  '  row: Row | undefined;',
  '  rows: Rows;',
  '  totals: unknown[];',
  '  page: PageState;',
  '  company: Row;',
  '  user: Row;',
  '  tenantId: string;',
  '  sessionId: string;',
  '  cartId: string;',
  '  permissions: string[];',
  '  event?: PageEvent;',
  '};','',
  '/** The totals the server answered with the page rows (one request, no rows loaded). */',
  'export function useTotals(): unknown[] {',
  '  const [totals, setTotals] = useState<unknown[]>(() => totalsNow());',
  '  useEffect(() => onTotals(setTotals), []);',
  '  return totals;',
  '}','',
  '/** The page context, from its state, its rows and who is signed in. */',
  "export function usePageContext(page: PageState, rows: Rows, pageKey = ''): Ctx {",
  '  const totals = useTotals();',
  '  return useMemo(() => {',
  '    const session = sessionOf();',
  '    return { row: undefined, rows, totals, page, company: session.company, user: session.user,',
  "      tenantId: session.tenantId, sessionId: pageSessionId(pageKey), cartId: '',",
  '      permissions: session.permissions };',
  '  }, [page, rows, pageKey, totals]);',
  '}','',
  ...(handlers.some(handler=>handler.server)?[
   '/**',
   " * What data.ts's server call needs, from the page's context: its values, its rows, its",
   ' * totals, the session and the tap. There is no second state.',
   ' */',
   'export function actionInput(ctx: Ctx, event?: PageEvent) {',
   '  return {',
   '    row: ctx.row,',
   '    rows: ctx.rows,',
   '    totals: ctx.totals,',
   '    page: ctx.page,',
   '    company: ctx.company,',
   '    user: ctx.user,',
   '    tenantId: ctx.tenantId,',
   '    sessionId: ctx.sessionId,',
   '    cartId: ctx.cartId,',
   '    permissions: ctx.permissions,',
   '    event: {value: event?.value, recordId: event?.recordId ?? String(ctx.page.values.recordId),',
   '      record: event?.record, index: event?.index, label: event?.label},',
   '  };',
   '}','']:[]),
  '__HELPERS__',
  '/** The reads of one Object, and of its parents (a child read needs its parent\'s rows). */',
  'export function relatedSources(sources: ReadSource[], objects: string[]): ReadSource[] {',
  '  const parents = new Set<string>();',
  '  for (const source of sources)',
  '    if (objects.indexOf(source.object) >= 0 && source.parent) parents.add(source.parent.object);',
  '  return sources.filter(source => objects.indexOf(source.object) >= 0 || parents.has(source.object));',
  '}','',
  `/**
 * The rows of every object this page reads: ONE request for the whole page, its rows and the
 * totals it shows together. Only the first page of each list is read (100 rows); scrolling to
 * the end of the page reads the next page. A save elsewhere then reads again only the Object
 * that changed, and every other table keeps the rows it already shows.
 */
export function usePageRows(sources: ReadSource[], totals: TotalSource[] = loadedTotals): Rows {
  const [rows, setRows] = useState<Rows>(() => rowsNow());
  // The same reads must not start the load again: they are compared as text.
  const key = JSON.stringify(sources) + JSON.stringify(totals);
  // These are the reads of the render that key belongs to, never a later render's.
  const reads = useRef({ sources, totals });
  reads.current = { sources, totals };
  useEffect(() => {
    const { sources, totals } = reads.current;
    let live = true;
    let waiting: string[] = [];
    let timer: number | undefined;
    const readNow = async (objects?: string[]) => {
      const wanted = objects ? relatedSources(sources, objects) : sources;
      if (!wanted.length) return;
      const loaded = await loadRows(wanted, totals);
      if (!live) return;
      mergeRows(loaded);
    };
    // Other screens' saves arrive in bursts: 300 ms after the last one, ONE read for all of them.
    const later = (objects: string[]) => {
      waiting = [...new Set([...waiting, ...objects])];
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const wanted = waiting;
        waiting = [];
        timer = undefined;
        void readNow(wanted).catch(() => undefined);
      }, 300);
    };
    void readNow().catch(() => undefined);
    const stopRows = onRows(next => { if (live) setRows(next); });
    const stopLive = subscribeLive(event => {
      if (!live) return;
      // The stream was down: anything may have been saved meanwhile.
      if (event.kind === 'resync') { void readNow().catch(() => undefined); return; }
      // This browser's own action already put its changes in the rows: no reload for it.
      if (event.change.client && event.change.client === clientId()) return;
      if (sources.some(source => source.object === event.change.object)) later([event.change.object]);
    });
    // Scrolling near the end of the page reads the next page of every list that has one.
    const onScroll = () => {
      if (window.innerHeight + window.scrollY < document.documentElement.scrollHeight - 400) return;
      for (const object of objectsWithMore()) void loadMore(object).catch(() => undefined);
    };
    document.addEventListener('scroll', onScroll, true);
    return () => {
      live = false;
      if (timer !== undefined) window.clearTimeout(timer);
      stopRows();
      stopLive();
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [key]);
  return rows;
}`,'',
  '/** The reads of this page: its Objects, with the criteria of its record sets. */',
  'export const loadedObjects: ReadSource[] = ['
   +sourcesOf(objects,input.pageCode?.recordSets).map(source=>q(source)).join(', ')+'];','',
  '/** The totals this page shows: the server adds them up with its rows (one request). */',
  'export const loadedTotals: TotalSource[] = ['+totals.map(total=>q(total)).join(', ')+'];',
  rowText,
  cardText,
  handlerText,
  ''
 ].join('\n');
 // Only the helpers this module actually calls are written into it (a helper of a prop the
 // components dropped is not one of them), then only the data.ts names it calls are imported.
 const helperLines:string[]=[],seenHelpers=new Set<string>();
 // Every known helper the module or the page's JSX calls, even one a formula compiled without listing.
 for(const match of (moduleText+'\n'+codeText).matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g))
  if(hasHelper(match[1]!))usedHelpers.add(match[1]!);
 for(const name of usedHelpers)
  // A helper the page's JSX calls (a binding) is written too, even if this module never calls it.
  if(new RegExp('(?<![\\w$.])'+name+'\\s*\\(').test(moduleText+'\n'+codeText))
   helperLines.push(helperSource(name,new Set(),seenHelpers));
 // Helpers are exported: the page imports the ones its JSX calls from this module.
 const exportedHelpers=helperLines.join('\n').replace(/^(const|function) /gm,'export $1 ');
 const withHelpers=moduleText.replace('__HELPERS__',exportedHelpers);
 const imported=new Set<string>();
 for(const name of MODULE_FUNCTIONS)
  if(new RegExp('\\b'+name+'\\s*\\(').test(withHelpers))imported.add(name);
 const typeNames=['ReadSource','Rows','TotalSource']
  .filter(name=>new RegExp('\\b'+name+'\\b').test(withHelpers)).map(name=>'type '+name);
 const logic=withHelpers.replace('__DATA__',[...imported].sort().concat(typeNames).join(', '));

 // The page's data actions, for the server: their own steps only (shared runtime once).
 const serverActions=pageServerEntries(handlers.filter(handler=>handler.server)
  .map(handler=>({key:handler.key,name:handler.name,lines:handler.serverLines??[],
   helpers:handler.serverHelpers??new Set<string>(),data:true})));

 return {logic,bindings,serverActions,issues};
}

/**
 * The app's shared server runtime (server/runtime.ts): the types and `actionScope`, with the
 * helpers the app's server actions use. Written ONCE per app; every page.server.ts file embeds
 * the same block once (it cannot import: the sandbox gives it only `db` and `input`).
 */
export function sharedServerSource(helpers:Iterable<string>=[]):string{
 return serverRuntimeSource(helpers);
}
