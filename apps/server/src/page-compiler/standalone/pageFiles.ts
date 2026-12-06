/**
 * A page -> the three files of the exported app, in plain React + TypeScript:
 *
 *   page.tsx        the screen: ordinary elements (<button>, <div>, <img>) with the
 *                   components nested inside their container, as the page shows them
 *   page.css        positions and look (the same classes the Une page used)
 *   page.logic.ts   every formula as a plain function, every action as a plain async
 *                   function, the page state (React useState) and the record loads
 *
 * No '@une/ui' import, no `$` object and no F.* / O.* helper: a formula function
 * reads `ctx` (its row, its rows, the page values) and calls the plain functions of
 * data.ts. A component's `parent` is gone: the components are nested in the JSX.
 */
import {classNames,componentId,cssStyleKeys,propsOf,generatePageCss}
 from '../source/generatePageCss.js';
import {looksLikeFormula} from '../code/formulaTexts.js';
import {isIdentifier} from '../source/pageCodeNames.js';
import type {PageCode} from '../code/pageCode.js';
import type {PageComponentLike} from '../source/generatePageSource.js';
import {attributeFor,baseType,domTag,isBooleanAttribute,isTextProperty} from './tags.js';
import {SHOWN_ROWS,withFieldTypes,type RecordSetNeed} from '../code/generateCode.js';
import {compileActionFormula,compileDisplayFormula,compileDisplayFormulaWithTotals,
 compileServerActionFormula,withCurrencyFields,type PlainTotal} from './plainFormulas.js';
import {browserOnlyStep,pageServerEntries} from './serverActions.js';
import {helperSource} from './helpers.js';
import {componentNames,namedComponents} from './naming.js';
import type {ComponentBindings,LayoutNode,StandaloneWiring} from './contract.js';

export type StandalonePage={files:Array<{path:string;content:string}>;issues:string[];
 helpers:Set<string>;objects:Set<string>;navigates:boolean;
 /** The page's data actions as page.server.ts entries (one server call each). */
 serverEntries:Array<{key:string;code:string}>};

type FormulaFunction={name:string;expr:string};
type ActionFunction={name:string;lines:string[];
 /** "<Component>.<event>": the key the server action is called by. */
 key:string;
 /** The Object of the tapped row (the server reads that row again). */
 rowObject:string;
 /** It reads or writes records: it runs as ONE server action, in ONE transaction. */
 server:boolean;
 /** The statements compiled for the server (records through db, UI steps as effects). */
 serverLines?:string[];
 serverHelpers?:Set<string>};
/** A displayed total the server answers in the page-open batch. */
type TotalSource={kind:string;object:string;field:string;
 criteria:Record<string,string|{ $value: string }>};
type Cards={name:string;items:Array<{label:string;expr:string}>};

/** data.ts: the plain functions a page's code may call. */
const DATA_FUNCTIONS=['getRecord','list','create','update','remove','queueCreate','queueUpdate','queueRemove',
 'signIn','lockScreen','whereIAm','pageRecordId','createPdf','printTemplate',
 'pairDisplay','pairGuest','guestLink','sendEmail','sendWhatsApp','sendSms','callout',
 'pageValue','runOnPage','deviceCommand','runFlow','waitFor','isConnected','verifyPin','tenantValue'];
/** A page is the app's own code: its files carry no builder header and no builder words. */
/** A criterion value the page already knows when it opens: a quoted string or a number. */
const literalCriterion=(js:string):string|null=>{
 const text=String(js??'').trim();
 if(/^'[^'\\]*'$/.test(text)||/^"[^"\\]*"$/.test(text))return text.slice(1,-1);
 if(/^-?\d+(?:\.\d+)?$/.test(text)||text==='true'||text==='false')return text;
 return null;
};
/** A criterion the app works out when it opens: data.ts reads the same marker (valueOf). */
type ValueRef={$value:string};
/** One read of a page: its criteria, and the parent its rows hang from (a cart's lines). */
type Source={object:string;criteria?:Record<string,string|ValueRef>;parent?:{object:string;field:string}};
/**
 * A criterion value the page knows when it opens, as the marker data.ts resolves to the real
 * value: the record the page shows (@recordId / @ThisPage.Input.RecordId), its till, its
 * device, the signed-in user, the tenant's settings; a literal stays as it is.
 * A value the page cannot know yet (a tapped row, a typed value, an expression) is null.
 */
const criterionValue=(js:string):string|ValueRef|null=>{
 const literal=literalCriterion(js);
 if(literal!==null)return literal;
 const text=String(js??'').trim();
 const call=/^\$\.(state|till|device|session|tenant)\(\s*["']([^"']*)["']\s*\)$/.exec(text);
 if(call)return {$value:call[1]+':'+call[2]};
 // @ThisTenant.Session.Id: this page's session key (data.ts keeps one per page and tab).
 if(/^\$\.sessionId$/.test(text))return {$value:'session:id'};
 // @ThisPage.Search.Text: a value the component's action saved; blank until it runs.
 const pageValue=/^\$\.pageValue\(\s*["'][^"']*["']\s*,\s*["']([^"']*)["']\s*\)$/.exec(text);
 if(pageValue)return {$value:'state:'+pageValue[1]};
 return null;
};
/**
 * The reads of a page: one per record set of every Object it uses.
 *
 * A set's criteria are sent to the server when the page knows them at open (a literal, the
 * record the page shows, its till, its device, the session, the tenant's settings), so no
 * whole table is read for them. A set scoped to its parent (a cart's lines) is read after its
 * parent, with the parent's Ids as an `in` filter. An Object with several sets is read once
 * per set and its rows are merged, so every total still sees its own rows. A set whose
 * criteria need a later tap is read whole (a wrong filter would hide rows for ever), and its
 * rows are a superset of the set.
 */
const sourcesOf=(objects:Set<string>,sets:readonly RecordSetNeed[]|undefined):Source[]=>{
 const byObject=new Map<string,RecordSetNeed[]>();
 for(const set of sets??[])byObject.set(set.object,[...(byObject.get(set.object)??[]),set]);
 // The Object a parent set reads: a set's own key, or the rows of an Object the page shows.
 const parentObject=(key:string):string=>key.startsWith(SHOWN_ROWS)?key.slice(SHOWN_ROWS.length)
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
 // Every Object the page reads, and every Object a set's rows hang from.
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
   // A criterion only a tap can answer: the set is held whole, and narrowed by its parent
   // when it has one (the parent's rows are still a superset of the set).
   if(!known){add(parent?{object,parent:{object:parent,field:set.parent!.field}}:{object});continue;}
   add({object,...(Object.keys(criteria).length?{criteria}:{}),
    ...(parent?{parent:{object:parent,field:set.parent!.field}}:{})});
  }
 }
 return sources;
};
const SKIP=new Set(['navigatorName','layoutParentId','actionFlows','pageLayer']);
/** A Une event -> the browser event it becomes. `start` runs once, when the page opens. */
const EVENT_ATTRS:Readonly<Record<string,string>>={click:'onClick',tap:'onClick',change:'onChange',
 input:'onInput',focus:'onFocus',blur:'onBlur',keydown:'onKeyDown',keypress:'onKeyPress',submit:'onSubmit',
 // A video's media event: React fires it on the <video> element, as the runtime fires ended.
 ended:'onEnded',start:'onStart'};

const q=(value:unknown)=>JSON.stringify(value);
/**
 * An import line of the generated page. It is written as text, so it is built here instead of
 * being typed into a string: a "from './x'" inside this file would read as an import of this repo.
 */
const importedModule=(names:string,path:string)=>'import '+names+' from '+q(path)+';';
const importedFile=(path:string)=>'import '+q(path)+';';
/** A property JSON kept as text (a Tabs list, a row of settings) read back as a list. */
const parseList=(text:string):unknown[]=>{
 try{
  const value:unknown=JSON.parse(text);
  return Array.isArray(value)?value:[];
 }catch{return [];}
};
const safe=(name:string,fallback:string):string=>{
 const clean=String(name??'').replace(/[^A-Za-z0-9_]/g,'_');
 return isIdentifier(clean)?clean:fallback;
};
/** The action formula: the text Page Builder keeps, or the flow it was published as. */
const flowText=(flow:unknown):string=>{
 if(typeof flow==='string')return flow;
 const formula=(flow as {formula?:unknown}|undefined)?.formula;
 return typeof formula==='string'?formula:'';
};
const camel=(name:string):string=>{
 const clean=String(name??'').replace(/[^A-Za-z0-9]+(.)?/g,(_match,next:string|undefined)=>
  next?next.toUpperCase():'');
 return isIdentifier(clean)?clean:clean.replace(/^[0-9]/,'_');
};

export function generateStandalonePage(input:{pageApi:string;variant:string;
 page:{canvasWidth?:number;canvasHeight?:number;components:PageComponentLike[]}&Record<string,unknown>;
 pageCode:PageCode;
 /** The Objects' fields, so a number stays a number in the plain code. */
 objects?:ReadonlyArray<{apiName:string;fields?:ReadonlyArray<{apiName:string;dataType?:string}>}>;
 /** Where data.ts is from here (a layout folder sits one deeper than a page folder). */
 dataPath?:string;
 /** Where models.ts is from here: the typed rows of the app's Objects (the same depth as data.ts). */
 modelsPath?:string;
}):StandalonePage{
 const issues:string[]=[];
 // Every component is named from what the page shows (PayButton, CartList): the CSS generator
 // and the page both read that name, so a class and a component file cannot drift apart.
 const components=namedComponents((Array.isArray(input.page?.components)?input.page.components:[])
  .filter((component):component is PageComponentLike=>Boolean(component)&&typeof component==='object'));
 const page=String(input.pageApi??'').replace(/[^A-Za-z0-9_.-]/g,'_')||'page';
 const pageClass=page.replace(/[^A-Za-z0-9_-]/g,'_');
 const name=safe(camel(page),'page');
 const classes=classNames(components);
   const helpers=new Set<string>(),objects=new Set<string>();
  const formulas:FormulaFunction[]=[],actions:ActionFunction[]=[],cards:Cards[]=[];
  // The totals the server works out for this page (SUMIFS/COUNTIFS over a whole Object).
  const totals:TotalSource[]=[];
  const totalsOf=(total:PlainTotal):number|undefined=>{
   const criteria:Record<string,string|ValueRef>={};
   for(const [field,js] of total.criteria){
    const value=criterionValue(js);
    // A criterion only a tap or the row can answer: the page adds it up from its own rows.
    if(value===null)return undefined;
    criteria[field]=value;
   }
   const source:TotalSource={kind:total.kind,object:total.object,field:total.field,criteria};
   const key=JSON.stringify(source);
   const found=totals.findIndex(item=>JSON.stringify(item)===key);
   if(found>=0)return found;
   totals.push(source);
   // At most 25 totals ride with the page's one read request (the server's own batch limit).
   return totals.length<=25?totals.length-1:undefined;
  };
  let navigates=false;
 const byId=new Map<string,PageComponentLike>();
 for(const component of components)if(componentId(component)&&!byId.has(componentId(component)))
  byId.set(componentId(component),component);
 const addHelpers=(used:ReadonlySet<string>)=>{for(const helper of used)helpers.add(helper);};
 const addObject=(object:unknown,used:Set<string>)=>{
  if(typeof object==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(object))used.add(object);
 };

 // One plain function per display formula (every formula-shaped property of a component).
 for(const component of components){
  const object=String(propsOf(component).objectApiName??'');
  for(const [property,value] of Object.entries(propsOf(component))){
   if(typeof value!=='string'||!looksLikeFormula(value))continue;
   // TABLE(@Object, …) is a list's data source, not a value it shows.
   if(/^\s*=?\s*TABLE\s*\(/i.test(value))continue;
   const functionName=safe(classes.get(component)+'_'+property,'formula');
   if(formulas.some(item=>item.name===functionName))continue;
   try{
    const compiled=withFieldTypes(input.objects,()=>withCurrencyFields(input.objects,()=>
     compileDisplayFormulaWithTotals(value,object,totalsOf)));
    const code=compiled.code;
    formulas.push({name:functionName,expr:code.expr});
    addHelpers(code.helpers);
    addObject(object,objects);
   }catch(error){
    issues.push(functionName+': '+(error instanceof Error?error.message:String(error)));
   }
  }
 }
 // One plain async function per action (the flow as set in Page Builder).
 const flows=new Map<string,{component:PageComponentLike;event:string;flow:unknown}>();
 // The component's own actionFlows carry the formula Page Builder wrote; the page code's
 // entry for the same tap is its compiled JavaScript, so it only fills a tap left empty.
 for(const component of components){
  const list=propsOf(component).actionFlows;
  if(!list||typeof list!=='object'||Array.isArray(list))continue;
  for(const [event,flow] of Object.entries(list as Record<string,unknown>))
   flows.set(componentId(component)+'\u0000'+event,{component,event,flow});
 }
 for(const item of input.pageCode?.actions??[]){
  const component=byId.get(item.componentId);
  const key=item.componentId+'\u0000'+item.event;
  // The action's own formula, when the page code still carries it.
  const flow=(item as {flow?:unknown}).flow;
  if(component&&flow!==undefined&&!flows.has(key))flows.set(key,{component,event:item.event,flow});
 }
 for(const entry of flows.values()){
  if(!flowText(entry.flow).trim())continue;
  const className=classes.get(entry.component)??'';
  const functionName=safe(className+'_'+entry.event,'action');
  const source=flowText(entry.flow);
  const rowObject=String(propsOf(entry.component).objectApiName??'');
  try{
   const code=compileActionFormula(source,rowObject);
   for(const problem of code.issues)issues.push(functionName+': '+problem);
   if(!code.lines.length)continue;
   // A data action runs on the SERVER as one action, in one transaction. An action with a
   // platform or device step (a callout, a message, a sign-in) stays in the browser, where
   // it already works; nothing is silently changed.
   let server=false,serverLines:string[]|undefined,serverHelpers:Set<string>|undefined;
   if(code.data&&!browserOnlyStep(source)){
    const serverCode=compileServerActionFormula(source,rowObject);
    if(!serverCode.issues.length&&serverCode.lines.length){
     server=true;
     serverLines=serverCode.lines;
     serverHelpers=serverCode.helpers;
    }
   }
   actions.push({name:functionName,lines:code.lines,key:className+'.'+entry.event,rowObject,server,
    ...(server?{serverLines:serverLines!,serverHelpers:serverHelpers!}:{})});
   navigates=navigates||code.navigates;
   addHelpers(code.helpers);
   // An Object only an action reads is NOT loaded with the page: the server action reads it.
   // (A browser action that adds rows up needs them, so its Objects are still loaded.)
   if(!server&&/\bctx\.rows\b/.test(code.lines.join('\n')))
    for(const object of code.objects)objects.add(object);
  }catch(error){
   issues.push(functionName+': '+(error instanceof Error?error.message:String(error)));
  }
 }

 // A Card Grid's columns become a plain mapped grid of cards.
 for(const component of components){
  const columns=propsOf(component).columns;
  if(!Array.isArray(columns))continue;
  const dom=domTag(String(component.type??''));
  if(dom.tag!=='div'&&dom.tag!=='table')continue;
  const functionName=safe(classes.get(component)+'_cards','cards');
  const items:Array<{label:string;expr:string}>=[];
  for(const column of columns){
   if(!column||typeof column!=='object')continue;
   const label=String((column as {label?:unknown}).label??'');
   const source=(column as {source?:unknown}).source;
   if(typeof source!=='string')continue;
   try{
    const code=compileDisplayFormula(source,String(propsOf(component).objectApiName??''));
    items.push({label,expr:code.expr});
    addHelpers(code.helpers);
   }catch(error){
    issues.push(functionName+': '+(error instanceof Error?error.message:String(error)));
   }
  }
  if(items.length)cards.push({name:functionName,items});
 }
 const tree=nest(components);
 const rendered=pageTsx({pageClass,name,classes,tree,formulas,actions,cards,input,issues,helpers,
  canvas:{width:Number(input.page?.canvasWidth)||1920,height:Number(input.page?.canvasHeight)||1080},
  dataPath:input.dataPath,totals:totals.length>0});
 // truth() decides whether an element with a visible-formula is drawn.
 helpers.add('truth');
 const logic=pageLogic({name,pageApi:page,formulas,actions,cards,helpers,objects,
  pageCode:input.pageCode,sources:sourcesOf(objects,input.pageCode?.recordSets),totals,
  dataPath:input.dataPath,modelsPath:input.modelsPath});
 const css=generatePageCss({header:'/* '+pageClass+': this screen\'s look. The values are the design\'s own. */',pageClass,
  canvasWidth:input.page?.canvasWidth,canvasHeight:input.page?.canvasHeight,components},[]);
 // The page's data actions, for the server: page.server.ts (plain TypeScript, no imports).
 const serverEntries=pageServerEntries(actions.filter(action=>action.server)
  .map(action=>({key:action.key,name:action.name,lines:action.serverLines??[],
   helpers:action.serverHelpers??new Set<string>(),data:true})));
 return {files:[{path:'page.tsx',content:rendered.source},{path:'page.css',content:css},
  {path:'page.logic.ts',content:logic},...rendered.parts],
  serverEntries,issues,helpers,objects,navigates};
}

/** Components in page order, each inside the container it sits in (never in a cycle). */
function nest(components:PageComponentLike[]):{roots:PageComponentLike[];children:Map<string,PageComponentLike[]>}{
 const byId=new Map<string,PageComponentLike>();
 for(const component of components){const id=componentId(component);if(id&&!byId.has(id))byId.set(id,component);}
 const inside=(id:string,parent:string):boolean=>{
  const seen=new Set<string>();
  for(let at=parent;at&&!seen.has(at);){
   if(at===id)return true;
   seen.add(at);
   const next=propsOf(byId.get(at)!).layoutParentId;
   at=typeof next==='string'?next:'';
  }
  return false;
 };
 const roots:PageComponentLike[]=[],children=new Map<string,PageComponentLike[]>();
 for(const component of components){
  const parent=propsOf(component).layoutParentId;
  const id=componentId(component);
  if(typeof parent==='string'&&parent!==id&&byId.has(parent)&&!inside(id,parent)){
   const list=children.get(parent)??[];
   list.push(component);
   children.set(parent,list);
  }else roots.push(component);
 }
 return {roots,children};
}

/** TABLE(@Object, @Object.Field, …): the rows a Table lists, and the columns it shows. */
function tableSourceOf(value:unknown):{object:string;fields:string[]}|null{
 const source=typeof value==='string'?value.trim().replace(/^\s*=\s*/,''):'';
 const match=/^TABLE\s*\(([\s\S]*)\)$/i.exec(source);
 if(!match)return null;
 const args=match[1]!.split(',').map(part=>part.trim()).filter(Boolean);
 const object=/^@?([A-Za-z][A-Za-z0-9_]{0,79})$/.exec(args[0]??'')?.[1]??'';
 if(!object)return null;
 const fields:string[]=[];
 for(const arg of args.slice(1)){
  const field=/^@?[A-Za-z][A-Za-z0-9_]*\.([A-Za-z][A-Za-z0-9_]{0,79})$/.exec(arg)?.[1];
  if(field)fields.push(field);
 }
 return {object,fields};
}

/* ---------------- page.tsx ---------------- */
function pageTsx(input:{pageClass:string;name:string;classes:Map<PageComponentLike,string>;
 tree:{roots:PageComponentLike[];children:Map<string,PageComponentLike[]>};
 formulas:FormulaFunction[];actions:ActionFunction[];cards:Cards[];issues:string[];
 canvas:{width:number;height:number};dataPath?:string;
 /** The page shows totals the server adds up: it reads them with its rows. */
 totals:boolean;
 /** The helpers of page.logic.ts: a screen that draws options adds collectionItems. */
 helpers:Set<string>;
 input:{pageCode:PageCode}}):{source:string;parts:Array<{path:string;content:string}>}{
 const formulaOf=new Map(input.formulas.map(item=>[item.name,item.name]));
 const actionOf=new Map(input.actions.map(item=>[item.name,item.name]));
 // The lines of one section of the page (reassigned for each section).
 let lines:string[]=[];
 // The page functions the screen calls (they are imported from page.logic.ts).
 const used=new Set<string>();
 // The actions a component runs when the page opens.
 const starts:string[]=[];
 // One state per MultiPage that has no active-page formula of its own.
 const states:string[]=[];
 // The tab labels the design gives (a Tabs component lists them), for a MultiPage whose
 // own children carry no key or name.
 const labelSources:string[][]=[];
 const readTabs=(list:PageComponentLike[])=>{
  for(const child of list){
   const value=propsOf(child).tabs;
   const items=Array.isArray(value)?value:typeof value==='string'?parseList(value):[];
   const labels=items.map(item=>typeof item==='string'?item
    :String((item as {label?:unknown}|null)?.label??(item as {name?:unknown}|null)?.name??''))
    .filter(Boolean);
   if(labels.length)labelSources.push(labels);
   readTabs(input.tree.children.get(componentId(child))??[]);
  }
 };
 readTabs(input.tree.roots);
 let labelCursor=0;
 const fitPath=(input.dataPath??'../../data').replace(/data$/,'usePageFit');
 const emit=(component:PageComponentLike,depth:number)=>{
  const tag=domTag(String(component.type??''));
  const className=input.classes.get(component)!;
  const props=propsOf(component);
  const indent='  '.repeat(depth);
  const from=lines.length;
  const css=cssStyleKeys(component);
  const attrs:string[]=['className='+q(className)];
  // One attribute of each name: a switch keeps its value and runs its action on the same change.
  const put=(attribute:string,text:string)=>{
   const at=attrs.findIndex(attr=>attr===attribute||attr.startsWith(attribute+'='));
   if(at>=0)attrs.splice(at,1);
   attrs.push(text);
  };
  const children=input.tree.children.get(componentId(component))??[];
  let text:string|null=null,grid:null|{name:string;table:boolean}=null;
  // The row events of a Table, Cart or Ticket Board: each runs its action on the tapped row.
  let rowSelect='';
  const rowButtons:Array<{label:string;name:string}>=[];
  // The custom buttons of a card grid or an ID card: one per card.
  const cardButtons:Array<{label:string;name:string}>=[];
  const tableSource=tag.tag==='table'?tableSourceOf(props.textSource):null;
  let longPress='',selectAction='',qtyIncrease='',qtyDecrease='';
  // A Dock's own menu items (dockItem1 … dockItemN).
  const dockItems:Array<{label:string;name:string}>=[];
  const formula=(property:string):string|null=>{
   const name=safe(className+'_'+property,'formula');
   if(!formulaOf.has(name))return null;
   used.add(name);
   return name+'(ctx)';
  };
  if(component.visible===false)attrs.push('hidden');
  for(const [property,value] of Object.entries(props)){
   if(SKIP.has(property)||value===undefined||css.properties.has(property))continue;
   if(isTextProperty(property,tag)){
    if(looksLikeFormula(value)){
     const call=formula(property);
     if(call)text='{'+call+'}';
     else input.issues.push(className+': formula not converted: '+property);
    }else if(typeof value==='string')text='{'+q(value)+'}';
    continue;
   }
   if(property==='columns'&&Array.isArray(value)){
    const name=safe(className+'_cards','cards');
    if(input.cards.some(item=>item.name===name)){
     grid={name,table:tag.tag==='table'};
     used.add(name);
    }
    continue;
   }
   if(property==='collectionFormula')continue;
   // A Choice's options come from its formula: they are <option>s, not an attribute.
   if(property==='selectorOptionsFormula'&&tag.tag==='select')continue;
   // TABLE(@Object, …) is a Table's data source: its columns are the cells below.
   if(property==='textSource'&&tableSource)continue;
   // A text box or switch keeps its value in the page state (React useState).
   if(property==='defaultValue'&&tag.tag==='input'){
    put('value','value={String(page.values['+q(className+'.Value')+'] ?? \'\')}');
    put('onChange','onChange={(event) => page.set('+q(className)+', \'Value\', event.target.value)}');
    continue;
   }
   if((property==='on'||property==='checked')&&tag.tag==='input'){
    put('checked','checked={Boolean(page.values['+q(className+'.Value')+'])}');
    put('onChange','onChange={(event) => page.set('+q(className)+', \'Value\', event.target.checked)}');
    continue;
   }
   const attribute=attributeFor(property,tag);
   if(looksLikeFormula(value)){
    const call=formula(property);
    // An attribute is text (or a switch); only an element's child is React content.
    if(call){
     // An image source with no value is empty, not the word "undefined".
     const written=attribute==='src'?"String("+call+" ?? '')"
      :isBooleanAttribute(attribute)?'Boolean('+call+')':'String('+call+')';
     put(attribute,attribute+'={'+written+'}');
    }
    else input.issues.push(className+': formula not converted: '+property);
    continue;
   }
   if(typeof value==='string'){
    // A quote or a backslash cannot sit inside "…": the value becomes a JS string.
    put(attribute,/[\"\\\\\n\r]/.test(value)?attribute+'={'+q(value)+'}':attribute+'='+q(value));
    continue;
   }
   if(typeof value==='number'||typeof value==='boolean'){put(attribute,attribute+'={'+String(value)+'}');continue;}
   if(value===null||value===undefined)continue;
   put(attribute,attribute+'={'+q(value)+'}');
  }
  const flows=props.actionFlows;
  // A Table, a Cart and a Ticket Board draw their rows themselves: these run per row.
  const base=baseType(String(component.type??''));
  const rowBacked=tag.tag==='table'||base==='cart'||base==='ticket_board'||base==='line_items';
  // A card grid and an ID card grid draw one card per record: its custom buttons sit on the card.
  const cardBacked=base==='card_grid'||base==='id_card';
  if(flows&&typeof flows==='object'&&!Array.isArray(flows)){
   const booleanElement=tag.tag==='input'&&('on' in props||'checked' in props);
   for(const event of Object.keys(flows as Record<string,unknown>)){
    const name=safe(className+'_'+event,'action');
    if(!actionOf.has(name))continue;
    const lower=event.toLowerCase();
    if(lower==='rowselect'){
     if(rowBacked){rowSelect=name;used.add(name);continue;}
     input.issues.push(className+': rowSelect needs a table, a cart or a board');
     continue;
    }
    // A Lookup's pick (select) is the box's own change: the chosen value runs the action.
    if(lower==='select'&&(tag.tag==='select'||tag.tag==='input')&&!rowBacked){
     used.add(name);
     put('onChange','onChange={() => void '+name+'(ctx, go)}');
     continue;
    }
    // The row's own controls: the Une component drew them for you.
    if(lower==='qtyincrease'||lower==='qtydecrease'||lower==='select'||lower==='longpress'){
     if(!rowBacked){input.issues.push(className+': '+event+' needs a table, a cart or a board');continue;}
     used.add(name);
     if(lower==='qtyincrease')qtyIncrease=name;
     else if(lower==='qtydecrease')qtyDecrease=name;
     else if(lower==='select')selectAction=name;
     else longPress=name;
     continue;
    }
    // A row's custom button (customButton1 "Remove", …).
    const custom=/^customButton(\d)$/i.exec(event);
    if(custom){
     if(!rowBacked&&!cardBacked){input.issues.push(className+': '+event+' needs a table, a cart or a board');continue;}
     if(props[event+'Visible']===false)continue;
     const given=props[event+'Label'];
     const button={label:typeof given==='string'&&given.trim()?given.trim():'Button '+custom[1],name};
     if(cardBacked)cardButtons.push(button);
     else rowButtons.push(button);
     used.add(name);
     continue;
    }
    // A Dock item (dockItem1 … dockItemN): one button per item, labelled as designed.
    const dock=/^dockItem(\d+)$/i.exec(event);
    if(dock){
     if(base!=='dock'){input.issues.push(className+': '+event+' needs a dock');continue;}
     if(props[event+'Visible']===false)continue;
     const given=props[event+'Label'];
     dockItems.push({label:typeof given==='string'&&given.trim()?given.trim()
      :'Item '+String(Number(dock[1])),name});
     used.add(name);
     continue;
    }
    // Enter in a search box or a text field runs the action.
    if(lower==='enter'){
     if(tag.tag==='input'||tag.tag==='select'||tag.tag==='textarea'){
      used.add(name);
      put('onKeyDown','onKeyDown={(event) => { if (event.key === \'Enter\') void '+name+'(ctx, go); }}');
      continue;
     }
     input.issues.push(className+': enter needs an input, a choice or a text box');
     continue;
    }
    // ended is a media event: only a <video> takes it, so a Text never gets an onEnded prop.
    if(lower==='ended'&&tag.tag!=='video'){input.issues.push(className+': ended needs a video');continue;}
    const attribute=EVENT_ATTRS[lower];
    if(!attribute){input.issues.push(className+': '+event+' has no browser event');continue;}
    used.add(name);
    if(attribute==='onStart'){starts.push(name);continue;}
    // A field keeps its value and runs its action on the same change.
    if((tag.tag==='input'||tag.tag==='select'||tag.tag==='textarea')
     &&(attribute==='onChange'||attribute==='onInput')){
     const value=booleanElement?'event.target.checked':'event.target.value';
     put(attribute,attribute+'={(event) => { page.set('+q(className)+', \'Value\', '+value+'); void '
      +name+'(ctx, go); }}');
     continue;
    }
    put(attribute,attribute+'={() => void '+name+'(ctx, go)}');
   }
  }
  const object=String(props.objectApiName??'');
  // An image with no source is nothing: a broken-image icon would print and show.
  if(tag.tag==='img'&&!attrs.some(attr=>attr.startsWith('src=')))return;
  // visibleFormula: the element is drawn only while its formula is true.
  const showOnly=formula('visibleFormula');
  if(showOnly)used.add('truth');
  if(tag.empty){
   const written=indent+'<'+tag.tag+' '+attrs.join(' ')+' />';
   lines.push(showOnly?indent+'{truth('+showOnly+') && ('+written.slice(indent.length)+')}':written);
   return;
  }
  lines.push(indent+'<'+tag.tag+' '+attrs.join(' ')+'>');
  if(text)lines.push(indent+'  '+text);
  // A Choice list shows its label until its options are filled in.
  if(tag.tag==='select'){
   const placeholder=(typeof props.placeholder==='string'?props.placeholder.trim():'')
    ||(typeof props.label==='string'?props.label.trim():'');
   if(placeholder)lines.push(indent+'  <option value="">{'+q(placeholder)+'}</option>');
   // SELECTOROPTIONS formula: its items become the <option>s (COLLECTION("Reason", …)).
   if(typeof props.selectorOptionsFormula==='string'&&props.selectorOptionsFormula.trim()){
    const call=formula('selectorOptionsFormula');
    if(call){
     input.helpers.add('collectionItems');
     used.add('collectionItems');
     lines.push(indent+'  {collectionItems('+call+').map((option) => (');
     lines.push(indent+'    <option key={String(option)} value={String(option)}>{String(option)}</option>');
     lines.push(indent+'  ))}');
    }else input.issues.push(className+': its options are a formula: not converted');
   }
  }
  // A Cart keeps its heading.
  if(tag.tag==='section'&&typeof props.label==='string'&&props.label.trim())
   lines.push(indent+'  <span className="cart-title">{'+q(props.label.trim())+'}</span>');
  const caption=tag.tag==='table'&&typeof props.label==='string'&&props.label.trim()?props.label.trim():'';
  if(caption){
   lines.push(indent+'  <caption>');
   lines.push(indent+'    {'+q(caption)+'}');
   lines.push(indent+'  </caption>');
  }
  if(grid){
   const named=/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(object);
   if(named&&!grid.table)used.add('withRow');
   lines.push(...cardGrid(indent+'  ',grid,object));
   if(grid.table&&!children.length){
    used.add('withRow');
    lines.push(...tableBody(indent+'  ',grid,object,rowSelect));
   }
  }
  // A card grid or an ID card grid: one card per record. The card's header, picture and
  // fields are read for the record that card is drawn for.
  if((base==='id_card'||base==='card_grid')&&!grid
   &&/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(object)){
   const header=formula('textSource');
   const image=formula('imageSource');
   const badge=formula('badgeText');
   const parts=base==='id_card'
    ?[1,2,3,4].flatMap(index=>{
       const call=formula('field'+index+'Source');
       if(!call)return [];
       const given=props['field'+index+'Label'];
       return [{call,label:typeof given==='string'?given.trim():''}];
      })
    :['cardValue','cardDescription'].flatMap(property=>{
       const call=formula(property);
       return call?[{call,label:''}]:[];
      });
   if(header||parts.length||cardButtons.length){
    used.add('withRow');
    lines.push(...cardRecords(indent+'  ',object,{header,image,badge,parts,buttons:cardButtons}));
   }
  }
  // A Dock's items as plain buttons.
  if(dockItems.length){
   lines.push(indent+'  <nav className="dock">');
   for(const item of dockItems)
    lines.push(indent+'    <button type="button" onClick={() => void '+item.name+'(ctx, go)}>{'
     +q(item.label)+'}</button>');
   lines.push(indent+'  </nav>');
  }
  // A MultiPage shows one tab at a time: the page its active formula names, or a plain
  // tab strip over its children when the page has no active-page formula.
  if(base==='multipage'&&children.length){
   const active=formula('multiPageActive');
   let state='';
   if(!active){
    state='mp'+safe(className,'tabs');
    states.push('const ['+state+', '+state+'Set] = useState(0);');
    const labels=labelSources[labelCursor++]??[];
    lines.push(indent+'  <nav className="tabs">');
    children.forEach((child,index)=>{
     const childProps=propsOf(child);
     const named=[childProps.pageKey,childProps.label,childProps.name]
      .find(value=>typeof value==='string'&&value.trim()) as string|undefined;
     const label=named?named.trim():(labels[index]??'Tab '+(index+1));
     lines.push(indent+'    <button type="button" key='+q(String(index))+' onClick={() => '
      +state+'Set('+index+')} className={'+state+' === '+index+" ? 'active' : ''}>{"
      +q(label)+'}</button>');
    });
    lines.push(indent+'  </nav>');
   }
   children.forEach((child,index)=>{
    const childProps=propsOf(child);
    const key=typeof childProps.pageKey==='string'&&childProps.pageKey.trim()
     ?childProps.pageKey.trim():String(Number(childProps.pageIndex)||index);
    const before=lines.length;
    emit(child,depth+1);
    const inner=lines.splice(before);
    lines.push(indent+'  {'+(active?'String('+active+') === '+q(key):state+' === '+index)+' && (<>');
    lines.push(...inner);
    lines.push(indent+'  </>)}');
   });
  }else{
   for(const child of children)emit(child,depth+1);
  }
  // A table/cart/board: one row per record, with the row's own controls.
  const rowHasActions=Boolean(rowSelect||longPress||selectAction||qtyIncrease||qtyDecrease
   ||rowButtons.length);
  if(!grid&&rowBacked&&rowHasActions){
   const cells:Array<{expr:string;wrap?:boolean}>=[];
   const columnNames=typeof props.tableColumns==='string'
    ?props.tableColumns.split(',').map(item=>item.trim()).filter(Boolean):[];
   if(columnNames.length){
    for(const column of columnNames)cells.push({expr:'String(row['+q(column)+'] ?? \'\')'});
   }else if(tableSource){
    // TABLE(@Object, @Object.A, @Object.B, …): one cell per column; a column with its own
    // display formula (column2Source …) shows that formula instead.
    tableSource.fields.forEach((name,index)=>{
     const call=index>=1?formula('column'+(index+1)+'Source'):null;
     cells.push({expr:call?call.replace('(ctx)','(withRow(ctx, row))'):'String(row['+q(name)+'] ?? \'\')'});
    });
   }else{
    // A Cart's columns are the formulas it already shows (item, each, qty, total).
    for(const property of ['textSource','column2Source','column3Source','column4Source']){
     if(!looksLikeFormula(props[property]))continue;
     const call=formula(property);
     if(call)cells.push({expr:call.replace('(ctx)','(withRow(ctx, row))')});
    }
    if(!cells.length)cells.push({expr:'String(row.Id ?? \'\')'});
   }
   const buttons=[...(qtyDecrease?[{label:'\u2212',name:qtyDecrease}]:[]),
    ...(qtyIncrease?[{label:'+',name:qtyIncrease}]:[]),...rowButtons];
   used.add('withRow');
   if(longPress)used.add('pressHold');
   lines.push(...rowBlock(indent+'  ',{table:tag.tag==='table',object,cells,buttons,
    rowSelect,longPress,selectAction}));
  }
  lines.push(indent+'</'+tag.tag+'>');
  if(showOnly){
   const inner=lines.splice(from);
   lines.push(indent+'{truth('+showOnly+') && (<>',...inner,indent+'</>)}');
  }
 };
 // The code of what a section reads, to know what makes it draw again.
 const codeOf=new Map<string,string>();
 for(const formula of input.formulas)codeOf.set(formula.name,formula.expr);
 for(const card of input.cards)codeOf.set(card.name,card.items.map(item=>item.expr).join('\n'));
 for(const action of input.actions)codeOf.set(action.name,action.lines.join('\n'));
 const rowsIn=(text:string):string[]=>[...new Set([...text.matchAll(/rows\[\s*(["'])([A-Za-z][A-Za-z0-9_]{0,79})\1\s*\]/g)]
  .map(match=>match[2]!))];
 // A page value is read two ways: page.values["X.Y"], and the plain helper value(ctx.page, "X.Y").
 const keysIn=(text:string):string[]=>[...new Set([
  ...[...text.matchAll(/page\.values\[\s*(["'])([^"']+)\1\s*\]/g)].map(match=>match[2]!),
  ...[...text.matchAll(/value\(\s*ctx\.page\s*,\s*(["'])([^"']+)\1\s*\)/g)].map(match=>match[2]!)])];
 // A value read by a name worked out at run time: every page value matters then.
 const dynamicValues=(text:string):boolean=>/page\.values\[\s*[^"'\]]/.test(text)
  ||/value\(\s*ctx\.page\s*,\s*[^"'\s)]/.test(text);
 // The page functions one section's code calls (formulas, cards, actions): their code is what
 // the section really reads, so it decides when the section draws again.
 const namesIn=(text:string):string[]=>{
  const found=new Set<string>();
  for(const match of text.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g))
   if(codeOf.has(match[1]!))found.add(match[1]!);
  return [...found];
 };
 // One section per root component: it draws again only when something it reads changed.
 const sections:Array<{lines:string[];rows:string[];keys:string[];all:boolean;states:string[]}> = [];
 for(const root of input.tree.roots){
  const statesFrom=states.length;
  lines=[];
  emit(root,4);
  const body=lines;
  const text=body.join('\n')+'\n'+namesIn(body.join('\n')).map(name=>codeOf.get(name)??'').join('\n');
  const section={lines:body,rows:rowsIn(text),keys:keysIn(text),all:dynamicValues(text),
   states:states.splice(statesFrom)};
  if(body.length)sections.push(section);
 }
 const compareOf=(section:typeof sections[number]):string[]=>{
  const compare:string[]=['a.go === b.go'];
  if(section.all)compare.push('a.page === b.page');
  else if(section.keys.length)compare.push('sameValues(a.page.values, b.page.values, '+q(section.keys)+')');
  for(const object of section.rows)compare.push('a.rows['+q(object)+'] === b.rows['+q(object)+']');
  return compare;
 };
 const usesSameValues=sections.some(section=>!section.all&&section.keys.length);
 /** One section's declarations: its own memo component, drawn from what it reads. */
 const sectionChunk=(section:typeof sections[number],index:number):string[]=>[
  '/** Section '+String(index+1)+': draws again only when what it reads changes. */',
  'const Section'+String(index)+' = memo(function Section'+String(index),
  '  ({ page, rows, go }: SectionProps) {',
  '  const ctx: Ctx = usePageContext(page, rows, '+q(input.pageClass)+');',
  ...section.states.map(state=>'  '+state),
  '  return (',
  '    <>',
  ...section.lines,
  '    </>',
  '  );',
  '}, (a, b) => '+compareOf(section).join('\n  && ')+');'];
 const sectionChunks=sections.map((section,index)=>sectionChunk(section,index));
 // A screen past ~500 lines is hard to read in one file: its sections become files of their
 // own (pages/<page>/parts/Section<N>.tsx), and the page keeps the frame and the layout.
 const SPLIT_AT=500;
 const sectionLines=sectionChunks.reduce((total,chunk)=>total+chunk.length+1,0);
 const splitSections=sectionLines>SPLIT_AT;
 const pageHelpers=[...used].sort();
 const partFiles:Array<{path:string;content:string}>=[];
 /** The page functions one section really calls: the part file imports those, and no more. */
 const callsIn=(text:string):string[]=>pageHelpers
  .filter(name=>new RegExp('\\b'+name+'\\s*\\(').test(text));
 if(splitSections)sectionChunks.forEach((chunk,index)=>{
  const text=chunk.join('\n');
  const names=[...new Set([...callsIn(text),'usePageContext',
   ...(usesSameValues&&/sameValues\(/.test(text)?['sameValues']:[])])].sort();
  partFiles.push({path:'parts/Section'+String(index+1)+'.tsx',content:[
   '/** One part of this screen: it draws again only when what it reads changes. */',
   'import { '+(chunk.some(line=>line.includes('useState'))?'memo, useState':'memo')+" } from 'react';",
   importedModule('{ '+names.join(', ')+', type Ctx, type Go, type PageState, type Rows }',
    '../page.logic'),
   '',
   'type SectionProps = { page: PageState; rows: Rows; go: Go };','',
   'export '+chunk.join('\n'),''].join('\n')});
 });
 const sectionCode=splitSections?[]:sectionChunks.flat();
 const reactNames=[...(splitSections?[]:['memo']),...(starts.length?['useEffect']:[]),
  ...(!splitSections&&sections.some(section=>section.states.length)?['useState']:[])];
 const source=['/**',
  ' * This screen. Its state and rows come from ./page.logic, its look from ./page.css.',
  ' */','',
  "import { useNavigate } from 'react-router-dom';",
  'import { '+reactNames.join(', ')+" } from 'react';",
  "import { usePageFit } from '"+fitPath+"';",
  importedModule('{ '+(used.size?[...used].sort().join(', ')+', ':'')+'loadedObjects, usePageContext, usePageState,'
   +' usePageRows, '+(usesSameValues?'sameValues, ':'')+(input.totals?'loadedTotals, ':'')
   +'type Ctx, type Go, type PageState, type Rows }',
   './page.logic'),
  importedFile('./page.css'),
  ...(splitSections?partFiles.map((_part,index)=>importedModule('{ Section'+String(index)+' }',
   './parts/Section'+String(index+1))):[]),
  '',
  '/** What a section is given: the page\'s state, its typed rows and the router. */',
  'type SectionProps = { page: PageState; rows: Rows; go: Go };',
  ...sectionCode,
  '',
  'export default function '+input.name.charAt(0).toUpperCase()+input.name.slice(1)+'Page() {',
  '  const page = usePageState();',
  '  const rows = usePageRows(loadedObjects'+(input.totals?', loadedTotals':'')+');',
  '  const navigate = useNavigate();',
  '  const go: Go = (to) => { if (typeof to === \'number\') navigate(to); else navigate(to); };',
  ...(starts.length?['  const ctx: Ctx = usePageContext(page, rows, '+q(input.pageClass)+');']:[]),
  ...(starts.length?['',   '  // The screen start: it runs once, when the page opens.', '  useEffect(() => {',
   ...starts.map(name=>'    void '+name+'(ctx, go);'), '  }, []);']:[]),
  '  // The design is drawn at its own size: it is scaled to the window here.',
  '  const fit = usePageFit('+input.canvas.width+', '+input.canvas.height+');',
  '  return (',
  '    <div className="page-fit" style={fit.frame}>',
  '      <div className='+q('page-'+input.pageClass)+' style={fit.page}>',
  ...sections.map((_section,index)=>'        <Section'+String(index)+' page={page} rows={rows} go={go} />'),
  '      </div>',
  '    </div>',
  '  );',
  '}',
  ''
 ].join('\n');
 return {source,parts:partFiles};
}

/** A Table: its columns as headers instead of cards, and a row tap when it has one. */
function tableBody(indent:string,grid:{name:string;table:boolean},object:string,rowAction=''):string[]{
 const named=/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(object)?q(object):'""';
 return [
  indent+'<tbody>',
  indent+'  {(ctx.rows['+named+'] || []).map((row) => (',
  indent+'    <tr key={String(row.Id ?? \'\')}'
   +(rowAction?' onClick={() => void '+rowAction+'(withRow(ctx, row), go)}':'')+'>',
  indent+'      {'+grid.name+'(withRow(ctx, row)).map((cell) => (',
  indent+'        <td key={cell.label}>{cell.value}</td>',
  indent+'      ))}',
  indent+'    </tr>',
  indent+'  ))}',
  indent+'</tbody>'
 ];
}

/**
 * The rows of a Table, Cart or Ticket Board: one per record, with the controls the Une
 * component drew for you (a tap, a long press, a tick box, − / + and custom buttons).
 * Every action runs with the tapped row, so it reads that row's fields.
 */
function rowBlock(indent:string,input:{table:boolean;object:string;
 cells:Array<{expr:string}>;
 buttons:Array<{label:string;name:string}>;
 rowSelect:string;longPress:string;selectAction:string}):string[]{
 const named=/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(input.object)?q(input.object):'""';
 const lines:string[]=[indent+(input.table?'<tbody>':'<div className="data-rows">'),
  indent+'  {(ctx.rows['+named+'] || []).map((row, index) => ('];
 const rowProps:string[]=['key={String(row.Id ?? index)}'];
 if(input.rowSelect)rowProps.push('onClick={() => void '+input.rowSelect+'(withRow(ctx, row), go)}');
 if(input.longPress)rowProps.push('{...pressHold(() => void '+input.longPress+'(withRow(ctx, row), go))}');
 lines.push(indent+'    <'+(input.table?'tr':'div className="data-row"')+' '+rowProps.join(' ')+'>');
 if(input.selectAction)
  lines.push(indent+'      '+(input.table?'<td>':'<span>')+'<input type="checkbox" onChange={() => void '
   +input.selectAction+'(withRow(ctx, row), go)} />'+(input.table?'</td>':'</span>'));
 for(const cell of input.cells)
     lines.push(indent+'      '+(input.table?'<td>{':'<span className="data-row-text">{')+cell.expr
    +(input.table?'}</td>':'}</span>'));
 if(input.buttons.length){
  lines.push(indent+'      '+(input.table?'<td>':'<span className="data-row-actions">'));
  for(const button of input.buttons)
   lines.push(indent+'        <button type="button" onClick={(event) => { event.stopPropagation(); void '
    +button.name+'(withRow(ctx, row), go); }}>{'+q(button.label)+'}</button>');
  lines.push(indent+'      '+(input.table?'</td>':'</span>'));
 }
 lines.push(indent+'    </'+(input.table?'tr':'div')+'>',indent+'  ))}',
  indent+(input.table?'</tbody>':'</div>'));
 return lines;
}

/**
 * The cards of a Card Grid or an ID card grid: one per record, each formula read with that
 * record as the row (so it shows that record's fields).
 */
function cardRecords(indent:string,object:string,input:{header:string|null;image:string|null;
 badge:string|null;parts:Array<{call:string;label:string}>;
 buttons:Array<{label:string;name:string}>}):string[]{
 const onRow=(call:string)=>call.replace('(ctx)','(withRow(ctx, row))');
 const lines:string[]=[indent+'<div className="card-grid">',
  indent+'  {(ctx.rows['+q(object)+'] || []).map((row, index) => (',
  indent+'    <div className="card" key={String(row.Id ?? index)}>'];
 if(input.image){
  const source='String('+onRow(input.image)+" ?? '')";
  lines.push(indent+'      {'+source+' && <img src={'+source+'} alt="" />}');
 }
 if(input.header)lines.push(indent+'      <strong>{'+onRow(input.header)+'}</strong>');
 if(input.badge)lines.push(indent+'      <small>{'+onRow(input.badge)+'}</small>');

 for(const part of input.parts)
  lines.push(indent+'      <span className="card-field">'
   +(part.label?'{'+q(part.label)+'} ':'')+'{'+onRow(part.call)+'}</span>');
 // The card's own buttons (customButton1 "Edit", customButton2 "Show/Hide"): one per card.
 if(input.buttons.length){
  lines.push(indent+'      <span className="card-actions">');
  for(const button of input.buttons)
   lines.push(indent+'        <button type="button" onClick={(event) => { event.stopPropagation(); void '
    +button.name+'(withRow(ctx, row), go); }}>{'+q(button.label)+'}</button>');
  lines.push(indent+'      </span>');
 }
 lines.push(indent+'    </div>',indent+'  ))}',indent+'</div>');
 return lines;
}

/**
 * A Card Grid whose columns are its cards: one card per column, read at the page's level.
 */
function cardGrid(indent:string,grid:{name:string;table:boolean},object=''):string[]{
 if(grid.table)return [
  indent+'<thead>',
  indent+'  <tr>',
  indent+'    {'+grid.name+'(ctx).map((cell) => (',
  indent+'      <th key={cell.label}>{cell.label}</th>',
  indent+'    ))}',
  indent+'  </tr>',
  indent+'</thead>'
 ];
 if(!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(object))return [
  indent+'{'+grid.name+'(ctx).map((card) => (',
  indent+'  <div className="card" key={card.label}>',
  indent+'    <span className="card-value">{card.value}</span>',
  indent+'  </div>',
  indent+'))}'
 ];
 return [
  indent+'{(ctx.rows['+q(object)+'] || []).map((row, index) => (',
  indent+'  <div className="card" key={String(row.Id ?? index)}>',
  indent+'    {'+grid.name+'(withRow(ctx, row)).map((cell) => (',
  indent+'      <span className="card-value" key={cell.label}>{cell.value}</span>',
  indent+'    ))}',
  indent+'  </div>',
  indent+'))}'
 ];
}

/* ---------------- page.logic.ts ---------------- */
function pageLogic(input:{name:string;
 /** The page's API name: the key its server actions are called by (page.server.ts). */
 pageApi:string;formulas:FormulaFunction[];actions:ActionFunction[];
 cards:Cards[];helpers:Set<string>;objects:Set<string>;pageCode:PageCode;
 /** What the page reads: each Object, with the criteria the server can apply. */
 sources:Source[];
 /** The totals the server answers with the page's rows (SUMIFS/COUNTIFS it shows). */
 totals:TotalSource[];dataPath?:string;
 /** Where models.ts is from here: the page's rows are typed by the app's own models. */
 modelsPath?:string}):string{
 const used=new Set<string>();
 const helperLines:string[]=[];
 const seen=new Set<string>();
 for(const name of input.helpers)helperLines.push(helperSource(name,new Set(),seen));
 // A helper may call data.ts too (money() reads the tenant's currency): it is scanned as well.
 const code=[...input.formulas.map(item=>item.expr),...input.actions.map(item=>item.lines.join('\n')),
  ...helperLines].join('\n');
 for(const name of DATA_FUNCTIONS)if(new RegExp('\\b'+name+'\\s*\\(').test(code))used.add(name);
 used.add('list');
 used.add('sessionOf');
 used.add('pageSessionId');
 // The rows the page holds (one copy for every part of it), the totals, and the next pages.
 for(const name of ['rowsNow','mergeRows','onRows','totalsNow','onTotals','clientId',
  'objectsWithMore','loadMore'])used.add(name);
 // The page state starts with the record the address names (SCREEN(page, popup, id)).
 used.add('pageRecordId');
 // One request for the page's rows, and one stream for what changes elsewhere.
 used.add('loadRows');
 used.add('subscribeLive');
 // A browser action's writes are kept and sent together (one transaction).
 if(input.actions.some(action=>!action.server))used.add('actionWrites');
 // A data action is ONE server call, in ONE transaction, whatever it reads and writes.
 if(input.actions.some(action=>action.server))used.add('runAction');
   const formulaText=input.formulas.map(item=>'\n/** Display formula (the text a component shows). */\nexport function '+item.name
  +'(ctx: Ctx): ReactNode {\n  return ('+item.expr+') as unknown as ReactNode;\n}').join('\n');
 const actionText=input.actions.map(item=>item.server
  // One request to the server: it reads and saves inside ONE transaction and answers with
  // the effects to apply, in order (a page, a print, a value, a message).
  ?'\n/** Data action: ONE server call, ONE transaction, then its effects in order. */\nexport async function '+item.name
   +'(ctx: Ctx, go: Go): Promise<void> {\n  return runAction(ctx, '+q(input.pageApi)+', '+q(item.key)
   +', '+q(item.rowObject)+', go);\n}'
  :'\n/** Action: the steps the Une page ran; its writes are saved together, or not at all. */\nexport async function '+item.name
   +'(ctx: Ctx, go: Go): Promise<void> {\n  return actionWrites(async () => {\n'
   +item.lines.map(line=>'    '+line).join('\n')+'\n  });\n}').join('\n');
 const cardText=input.cards.map(item=>'\n/** The Card Grid\'s cards: one per column, as plain values. */\nexport function '+item.name+'(ctx: Ctx): Array<{ label: string; value: ReactNode }> {\n  return [\n'
  +item.items.map(card=>'    { label: '+q(card.label)+', value: ('+card.expr+') as unknown as ReactNode },').join('\n')
  +'\n  ];\n}').join('\n');
 return ['/**',
  ' * The logic of this screen: every formula, every action, and the rows it reads.',
  ' */','',
      "import { "+[...used].sort().join(', ')+", type ReadSource, type TotalSource, type Row } from '"
      +(input.dataPath??'../../data')+"';"
  ,"import { useEffect, useMemo, useState } from 'react';",
  "import type { ReactNode } from 'react';",
  ...(input.modelsPath?["import type { ModelRows } from '"+input.modelsPath+"';"]:[]),
  '',
  // The page's rows are the app's own models (models.ts), not a bag of unknown fields.
  ...(input.modelsPath?[
   '/** The rows of every Object this page reads: the app\'s own models (./models). */',
   'export type Rows = ModelRows & { [object: string]: Row[] | undefined };','']:
   [   '/** The rows of every Object this page reads. */',
   'export type Rows = { [object: string]: Row[] };','']),
  '/** The values the page keeps for its components ("Pin.Value", a typed word, a total). */',
  'export type PageValues = { [name: string]: unknown };','',
  '',
  'export type PageState = {',
  '  /** "<Component>.<Property>": the value a component keeps (an input, a total). */',
  '  values: PageValues;',
  '  set: (component: string, property: string, value: unknown) => void;',
  '};',
  '',
  'export type Ctx = {',
  '  row?: Row;',
  '  rows: Rows;',
  '  /** The totals the server answered with the rows (SUMIFS/COUNTIFS this page shows). */',
  '  totals: unknown[];',
  '  page: PageState;',
  '  company: Row;',
  '  user: Row;',
  '  tenantId: string;',
  '  sessionId: string;',
  '  cartId: string;',
  '  permissions: string[];',
  '  event?: { value?: unknown; recordId?: string; index?: number; label?: string; record?: Row };',
  '};',
  '',
  '/** Router navigation: a path, or -1 to close this page. */',
  'export type Go = (to: string | number) => void;',
  '',
  '/** A tap on a row: the action reads that row (ctx.row) and its id. */',
  'export function withRow(ctx: Ctx, row: Row): Ctx {',
  "  const id = row.Id === undefined || row.Id === null ? '' : String(row.Id);",
  '  return { ...ctx, row, event: { record: row, recordId: id } };',
  '}',
  '',
  '/** A long press (550 ms) on a row; a tap, a drag or a scroll cancels it. */',
  'export function pressHold(run: () => void) {',
  '  let timer: number | undefined;',
  '  const stop = () => { if (timer !== undefined) { window.clearTimeout(timer); timer = undefined; } };',
  '  return {',
  '    onPointerDown: () => { stop(); timer = window.setTimeout(run, 550); },',
  '    onPointerUp: stop,',
  '    onPointerLeave: stop,',
  '    onPointerCancel: stop,',
  '    onContextMenu: (event: { preventDefault: () => void }) => event.preventDefault(),',
  '  };',
  '}',
  '',
  ...helperLines,
  '',
  '/** The values the page keeps: plain React state (value(ctx.page, "Qty.Value")). */',
  'export function usePageState(): PageState {',
  '  // A page opened for a row (SCREEN(page, popup, id)) starts with that record\'s Id.',
  '  const [values, setValues] = useState<PageValues>(() => {',
  '    const recordId = pageRecordId();',
  "    return recordId ? { recordId, 'input.recordId': recordId, 'input.RecordId': recordId } : {};",
  '  });',
  '  return useMemo(() => ({',
  '    values,',
  '    set: (component: string, property: string, value: unknown) =>',
  '      setValues((current) => ({ ...current, [component + \'.\' + property]: value })),',
  '  }), [values]);',
  '}',
  '',
  '/** Whether the page values a section reads are the ones it drew (it need not draw again). */',
  'export function sameValues(a: PageValues, b: PageValues, keys: string[]): boolean {',
  '  for (const key of keys) if (a[key] !== b[key]) return false;',
  '  return true;',
  '}',
  '',
  '/**',
  ' * The rows of every object this page reads: ONE request for the whole page (all its tables',
  ' * together), however many rows each has. A save elsewhere then reads again only the tables',
  ' * of the Object that changed, and every other table keeps the rows it already shows.',
  ' */',
  'export function relatedSources(sources: ReadSource[], objects: string[]): ReadSource[] {',
  '  // A child read needs its parent\'s rows: a change in one Object reads its parents too.',
  '  const parents = new Set<string>();',
  '  for (const source of sources)',
  '    if (objects.indexOf(source.object) >= 0 && source.parent) parents.add(source.parent.object);',
  '  return sources.filter(source => objects.indexOf(source.object) >= 0 || parents.has(source.object));',
  '}',
  '',
  `/**
 * The rows of every object this page reads: ONE request for the whole page, its rows and the
 * totals it shows together. Only the first page of each list is read (100 rows); scrolling to
 * the end of the page reads the next page. A save elsewhere then reads again only the Object
 * that changed, and every other table keeps the rows it already shows.
 */
export function usePageRows(sources: ReadSource[], totals: TotalSource[] = []): Rows {
  const [rows, setRows] = useState<Rows>(() => rowsNow() as unknown as Rows);
  // The same reads must not start the load again: they are compared as text.
  const key = JSON.stringify(sources) + JSON.stringify(totals);
  useEffect(() => {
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
    const stopRows = onRows(next => { if (live) setRows(next as unknown as Rows); });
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
}`,
  '',
  '/** The totals the server answered with the page\'s rows (one request, no rows loaded). */',
  'export function useTotals(): unknown[] {',
  '  const [totals, setTotals] = useState<unknown[]>(() => totalsNow());',
  '  useEffect(() => onTotals(setTotals), []);',
  '  return totals;',
  '}',
  '',
  '/** The page context: its state, its rows, its totals and who is signed in. */',
  'export function usePageContext(page: PageState, rows: Rows, pageKey = \'\'): Ctx {',
  '  const totals = useTotals();',
  '  return useMemo(() => {',
  '    const session = sessionOf();',
  '    return { row: undefined, rows, totals, page, company: session.company, user: session.user,',
  '      tenantId: session.tenantId, sessionId: pageSessionId(pageKey), cartId: \'\',',
  '      permissions: session.permissions };',
  '  }, [page, rows, pageKey, totals]);',
  '}',
  '',
  '/** The reads of this page: its Objects, with the criteria of its record sets. */',
  'export const loadedObjects: ReadSource[] = ['+input.sources.map(source=>q(source)).join(', ')+'];',
  ...(input.totals.length?[
   '',
   '/** The totals this page shows: the server adds them up with its rows (one request). */',
   'export const loadedTotals: TotalSource[] = ['+input.totals.map(total=>q(total)).join(', ')+'];']:[]),
  formulaText,
  actionText,
  cardText,
  ''
 ].join('\n');
}

/* ---------------- the page A and B write ---------------- */

/** A name the page already has: its props/handlers are written in that scope. */
const PAGE_LOCALS=new Set(['ctx','go','page','rows','state','event','row','record','index',
 'value','values','props','children','key','style','className']);
/** The browser's and the language's own names: a handler may call them, nothing is imported. */
const GLOBALS=new Set(['String','Number','Boolean','Array','Object','JSON','Math','Date','Set','Map',
 'window','document','navigator','location','console','alert','confirm','prompt','parseInt',
 'parseFloat','isNaN','setTimeout','clearTimeout','encodeURIComponent','decodeURIComponent',
 'undefined','null','true','false','void','typeof','new','return','await','async','function',
 'if','else','for','while','switch','case','break','continue','try','catch','finally','throw',
 'const','let','var','this','instanceof','in','of','delete']);

/** The identifiers an expression calls (never a property after a dot, never a quoted word). */
function calledIn(text:string):string[]{
 const bare=String(text??'').replace(/(["'])(?:\.|(?!\1).)*\1/g,'""');
 const found=new Set<string>();
 for(const match of bare.matchAll(/(^|[^.\w$])([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g)){
  const name=match[2]!;
  if(!GLOBALS.has(name))found.add(name);
 }
 return [...found];
}

/** The names an expression reads (for a prop that is a plain variable, like a typed value). */
function readIn(text:string):string[]{
 const bare=String(text??'').replace(/(["'])(?:\.|(?!\1).)*\1/g,'""');
 const found=new Set<string>();
 for(const match of bare.matchAll(/(^|[^.\w$])([A-Za-z_$][A-Za-z0-9_$]*)(?![\w$(])/g)){
  const name=match[2]!;
  if(!GLOBALS.has(name))found.add(name);
 }
 return [...found];
}

/** The state a page keeps, as its logic declares it: the hook, and the names it returns. */
function pageState(input:{logic:string;pageClass:string}):{hook:string;fields:string[]}{
 const text=input.logic;
 // The page's own hook (useBillingState) when it has one, else the plain usePageState.
 const own='use'+input.pageClass.replace(/[^A-Za-z0-9]/g,'')
  .replace(/^./,letter=>letter.toUpperCase())+'State';
 const hook=text.includes('export function '+own+'(')?own
  :text.includes('export function usePageState(')?'usePageState':'';
 if(!hook)return {hook:'',fields:[]};
 const body=text.slice(text.indexOf('export function '+hook+'('));
 const returned=/return \{([\s\S]*?)\};/.exec(body)?.[1]??'';
 const fields=[...returned.matchAll(/(^|,)\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*(?=[,}]|$)/g)]
  .map(match=>match[2]!).filter(name=>name!=='page');
 // `page` first: it is what the page context is built from.
 return {hook,fields:[...new Set(fields)]};
}

/**
 * `pages/<page>/page.tsx` once A (components) and B (page logic) are wired in: A's layout
 * tree decides the frame (rows, columns and overlays read from the design's positions, no
 * canvas scaling), A's renderComponent writes each component with B's bindings, and this file
 * is only the shell - the page's state, its rows, its context and the router.
 *
 * The bindings are JSX expressions B writes, so everything they name is in this scope: `ctx`,
 * `go`, `page`, `rows`, the page's own state (`use<Page>State`: a typed value and its setter)
 * and the page's handlers and formula functions, imported from ./page.logic.
 */
export function renderWiredPage(input:{
 pageApi:string;
 pageClass:string;
 components:PageComponentLike[];
 wiring:StandaloneWiring;
 /** Component id -> the props and handlers B gave that component. */
 bindings:Map<string,ComponentBindings>;
 /** The logic B wrote for this page: its state hook and the names it exports. */
 logic:string;
 dataPath?:string;
}):string{
 const componentsPath=(input.dataPath??'../../data').replace(/data$/,'components');
 const names=componentNames(input.components);
 const empty:ComponentBindings={props:{},handlers:{}};
 /** Every component file this page imports, by name: one per component type. */
 const imported=new Map<string,string>();
 /** The names the bindings call or read: only those are imported (nothing unused). */
 const referenced=new Set<string>();
 const pad=(text:string,indent:string):string[]=>
  text.split('\n').map(line=>line.trim()?indent+line:line);
 const render=(node:LayoutNode,indent:string):string[]=>{
  if(node.kind==='component'){
   const id=componentId(node.component);
   // The instance's own name (PayButton): it is the class the page's CSS positions, and it
   // tells two buttons of the same type apart. A writes the tag, which names the file.
   const name=node.name||names.get(id)||'';
   const bindings=input.bindings.get(id)??empty;
   for(const text of [...Object.values(bindings.props),...Object.values(bindings.handlers)])
    for(const called of calledIn(text))referenced.add(called);
   for(const text of Object.values(bindings.props))
    for(const read of readIn(text))referenced.add(read);
   const jsx=name?input.wiring.renderComponent(node.component,name,
    node.children.flatMap(child=>render(child,indent+'  ')).join('\n'),bindings):'';
   // A component A cannot render yet is left out, never written as broken JSX.
   const tag=/^\s*<([A-Za-z][A-Za-z0-9_]*)/.exec(jsx)?.[1]??'';
   if(!jsx.trim()||!tag)return [];
   // ONE file per type: every Button on the page imports the same components/Button.tsx.
   imported.set(tag,componentsPath+'/'+tag);
   return pad(jsx,indent);
  }
  const children=node.children.flatMap(child=>render(child,
   node.kind==='overlay'?indent+'    ':indent+'  '));
  if(!children.length)return [];
  // Absolute only for what sits on top of the page: an overlay, never a flow element.
  if(node.kind==='overlay')
   return [indent+'<div className="layout-overlay">',...children,indent+'</div>'];
  const gap=node.gap===undefined?'':' style={{ gap: '+String(node.gap)+' }}';
  return [indent+'<div className="layout-'+(node.kind==='row'?'row':'column')+'"'+gap+'>',
   ...children,indent+'</div>'];
 };
 const body=input.wiring.layoutTree(input.components).flatMap(node=>render(node,'      '));
 // What the written JSX actually names: only that is imported, so a page imports nothing unused.
 const bodyText=body.join('\n');
 const written=(name:string):boolean=>
  new RegExp('(^|[^.\\w$])'+name.replace(/[$]/g,'\\$&')+'([^\\w$]|$)').test(bodyText);
 const pageName=input.pageClass.replace(/[^A-Za-z0-9]+(.)?/g,(_match,next:string|undefined)=>
  next?next.toUpperCase():'');
 const state=pageState({logic:input.logic,pageClass:pageName||input.pageApi});
 // What the page keeps: `page` (its values) and the typed state the bindings name.
 const fields=state.fields.filter(field=>referenced.has(field));
 const setters=state.fields.filter(field=>field.startsWith('set')
  &&referenced.has(field)&&!fields.includes(field));
 const locals=new Set([...PAGE_LOCALS,...state.fields]);
 // The handlers and formula functions B exports: everything the bindings name that is not
 // the page's own scope, imported by name from ./page.logic.
 const importedNames=[...referenced].filter(name=>!locals.has(name)&&!GLOBALS.has(name)
  &&/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)&&written(name));
 const fromLogic=[...new Set(['loadedObjects','usePageContext','usePageRows',
  ...(state.hook?[state.hook]:[]),...importedNames])].sort();
 // `page` is the first name: it is what the page context is built from.
 const destructure=[...(state.hook?['page']:[]),...fields,...setters];
 const todayPage=pageName.charAt(0).toUpperCase()+pageName.slice(1)||'Page';
 return ['/**',
  ' * This screen: the layout comes from the design, the components from ../components.',
  ' * Its state and its rows come from ./page.logic, its look from ./page.css.',
  ' */','',
  "import { useNavigate } from 'react-router-dom';",
  importedModule('{ '+fromLogic.join(', ')+', type Ctx, type Go }','./page.logic'),
  ...[...imported.entries()].map(([component,path])=>importedModule(component,path)),
  importedFile('./page.css'),
  '',
  'export default function '+todayPage+'Page() {',
  ...(destructure.length?['  const { '+destructure.join(', ')+' } = '+state.hook+'();']:
   ['  const page = usePageState();']),
  '  const rows = usePageRows(loadedObjects);',
  '  const navigate = useNavigate();',
  "  const go: Go = (to) => { if (typeof to === 'number') navigate(to); else navigate(to); };",
  '  const ctx: Ctx = usePageContext(page, rows, '+q(input.pageClass)+');',
  '  return (',
  '    <div className='+q('page-'+input.pageClass)+'>',
  ...body,
  '    </div>',
  '  );',
  '}',''].join('\n');
}
