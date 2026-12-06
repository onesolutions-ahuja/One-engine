import {checkScriptCode} from '../../system-support/script-sandbox.js';
import {legacyHost,runLegacyAction,runLegacyValue} from '../../system-support/legacy-isolate.js';

/**
 * Page converter: a saved page -> its real code.
 *
 * For every Smart component on the page:
 *  - each display formula becomes one plain function   (row, $) => value
 *  - each action formula becomes one async function     async ($) => { ... }
 *    The browser runs it first on the rows on screen (the button function: the
 *    change shows at once); the server runs the same code on SQL in ONE
 *    transaction (the server function) and returns the saved rows.
 *  - the rows the page needs for instant taps and totals ("record sets") are
 *    listed once, so page open loads them with the first data.
 *
 * The code is generated from the page metadata in SQL (the master copy) on save
 * / publish and cached per page revision. The Builder never edits this code.
 */
import {COMPILED_OBJECTS,COMPILED_SOURCE,type CompiledPage} from '../compilePage.js';
import {modernizeFormula} from '../../expression-engine/PageReferences.js';
import {looksLikeFormula,bareFieldsOnRow,ROW_FIELDS,pageTextKey,expressionSource} from './formulaTexts.js';
import {normalizeFlowCalls} from '../../expression-engine/ActionFormulas.js';
import type {Expression} from '../../expression-engine/FormulaParser.js';
import {ACTION_KEY_MARK,withFieldTypes,compileActionFormula,compileActionNode,compileDisplayFormula,compileDisplayNode,parseFormula,FormulaCodeError,type RecordSetNeed} from './generateCode.js';
import {F,O} from './formulaLibrary.js';

export const PAGE_CODE_VERSION=2;
export type PageCodeAction={key:string;componentId:string;event:string;objectApiName:string;js:string;
 data:boolean;reads:string[];writes:string[];ui:string[]};
export type PageCodeFormula={key:string;componentId:string;property:string;source:string;objectApiName:string;js:string};
export type PageCodeIssue={componentId:string;where:string;source:string;error:string};
/** A formula text the page shows that is not a "=" property formula (a label with @mentions, a row
 * text, a column value): converted HERE, at publish, so the till never converts anything itself. */
export type PageCodeText={key:string;js:string};
export type PageCode={
 version:number;formulas:PageCodeFormula[];actions:PageCodeAction[];recordSets:RecordSetNeed[];
 /** Every other formula text of the page, already converted (key: rowObject + "\u0000" + text). */
 texts?:PageCodeText[];
 /** Formulas/actions the converter could not turn into code (shown in the Builder). */
 issues:PageCodeIssue[];
};

/** Drop a held set when another set of the same rows has a subset of its criteria (it already holds them). */
/**
 * The fields each held set sends: every name the page code spells (a field, or a part of an
 * `Object.Field` path), plus Id, the criteria fields and the parent link. Generated code
 * names fields only as quoted literals, so this is a superset of what it can read.
 */
function withUsedFields(sets:RecordSetNeed[],code:string[]):RecordSetNeed[]{
 const names=new Set<string>();
 for(const js of code)for(const match of js.matchAll(/(['"])((?:\\.|(?!\1).)*)\1/g))
  for(const part of match[2].split(/[^A-Za-z0-9_]+/))if(/^[A-Za-z_]\w*$/.test(part))names.add(part);
 return sets.map(set=>({...set,fields:[...new Set(['Id',...set.criteria.map(c=>c.field),...(set.parent?[set.parent.field]:[]),...names])].sort()}));
}
function reduceSets(sets:RecordSetNeed[]):RecordSetNeed[]{
 const covers=(wide:RecordSetNeed,narrow:RecordSetNeed)=>wide!==narrow&&wide.object===narrow.object
  &&JSON.stringify(wide.parent??null)===JSON.stringify(narrow.parent??null)
  &&wide.criteria.length<narrow.criteria.length
  &&wide.criteria.every(c=>narrow.criteria.some(n=>n.field===c.field&&n.js===c.js));
 const kept=sets.filter(set=>!sets.some(other=>covers(other,set)));
 // Children of a dropped parent point at the set that holds those rows now.
 const replaced=new Map(sets.filter(set=>!kept.includes(set))
  .map(set=>[set.key,kept.find(other=>covers(other,set))!.key]));
 return kept.map(set=>set.parent&&replaced.has(set.parent.key)?{...set,parent:{...set.parent,key:replaced.get(set.parent.key)!}}:set);
}

/** Top-level arguments of NAME(...), split at commas outside quotes and brackets. */
function topLevelArguments(source:string,name:string):string[]|null{
 const match=new RegExp('^\\s*=?\\s*'+name+'\\s*\\(','i').exec(source);
 if(!match)return null;
 const args:string[]=[];let depth=0,quote='',start=match[0].length;
 for(let i=start;i<source.length;i++){
  const ch=source[i];
  if(quote){if(ch==='\\'){i++;continue;}if(ch===quote)quote='';continue;}
  if(ch==='"'||ch==="'"){quote=ch;continue;}
  if(ch==='('||ch==='[')depth++;
  else if(ch===')'||ch===']'){
   if(depth===0){
    args.push(source.slice(start,i));
    return source.slice(i+1).trim()?null:args;
   }
   depth--;
  }else if(ch===','&&depth===0){args.push(source.slice(start,i));start=i+1;}
 }
 return null;
}
/** INFOSCREEN(message, [then], [style], [size]) / CONFIRMSCREEN(message, [yes], [no], [style], [size]). */
export function messageScreenParts(source:string){
 const confirm=topLevelArguments(source,'CONFIRMSCREEN');
 if(confirm){
  if(confirm.length<1||confirm.length>5)throw new FormulaCodeError('CONFIRMSCREEN needs a message, then optional steps after Yes, steps after No, style and size');
  return {kind:'CONFIRM',message:confirm[0],yes:confirm[1]??'',no:confirm[2]??'',yesLabel:'',noLabel:'',style:confirm[3]??'',size:confirm[4]??''};
 }
 const info=topLevelArguments(source,'INFOSCREEN');
 if(info){
  if(info.length<1||info.length>4)throw new FormulaCodeError('INFOSCREEN needs a message, then optional steps after OK, style and size');
  return {kind:'INFO',message:info[0],yes:info[1]??'',no:'',yesLabel:'',noLabel:'',style:info[2]??'',size:info[3]??''};
 }
 return null;
}

type ModuleParser=(code:string,options:{ecmaVersion:'latest';sourceType:'module'})=>unknown;
let moduleParser:ModuleParser|null|undefined;
/** acorn (already installed with the server's packages) parses with the browser's MODULE
 * rules, e.g. `await` outside an async function. Without it, the engine's own parser.
 * (Node's module loader is reached at run time: this file is also type-checked for the web.) */
function parserForModules():ModuleParser|null{
 if(moduleParser!==undefined)return moduleParser;
 try{
  const node=(globalThis as {process?:{getBuiltinModule?:(name:string)=>unknown}}).process;
  const loader=node?.getBuiltinModule?.('node:module') as {createRequire?:(url:string)=>(id:string)=>unknown}|undefined;
  moduleParser=loader?.createRequire?(loader.createRequire(import.meta.url)('acorn') as {parse:ModuleParser}).parse:null;
 }catch{moduleParser=null;}
 return moduleParser;
}
/**
 * Every converted piece must be valid JavaScript before it goes in the page file: one bad
 * piece would stop the WHOLE file from loading (the page then runs the old engine, slowly,
 * and shows FORMULAERROR). A piece that does not parse is listed in codeIssues instead.
 * Only parsed here (never run).
 */
export function assertCodeParses(js:string):string{
 try{
  // Only parsed, never run: acorn parses with the browser's MODULE rules. A runtime without it
  // (a browser, where a page's pieces are only shown) has nothing to parse with here.
  parserForModules()?.('const piece = '+js+';',{ecmaVersion:'latest',sourceType:'module'});
 }
 catch(error){throw new Error('Converted code is not valid JavaScript: '+(error instanceof Error?error.message:String(error)));}
 return js;
}

/** A list's data source formula (TABLE(@Order, @Order.Name, …)), kept as written. */
export const DATA_SOURCE=/^\s*=?\s*TABLE\s*\(/i;
export function buildPageCode(compiled:CompiledPage):PageCode{
 // Field types (number, text, true/false, date) let the code be plain JavaScript.
 return withFieldTypes(COMPILED_OBJECTS.get(compiled),()=>buildPageCodeTyped(compiled));
}
function buildPageCodeTyped(compiled:CompiledPage):PageCode{
 const formulas:PageCodeFormula[]=[],actions:PageCodeAction[]=[],issues:PageCodeIssue[]=[];
 const sets:RecordSetNeed[]=[];
 const addSets=(found:readonly RecordSetNeed[])=>{for(const set of found)if(!sets.some(s=>s.key===set.key))sets.push(set);};
 for(const component of compiled.components){
  const object=component.objectApiName??'';
  for(const formula of component.formulas){
   if(formula.property.startsWith('actionFlows.'))continue;
   // TABLE(@Object, …) is a list's data source: the list reads its rows itself (not a value).
   if(DATA_SOURCE.test(formula.source))continue;
   try{
    const code=compileDisplayFormula(formula.source,object);
    assertCodeParses(code.js);
    formulas.push({key:component.id+':'+formula.property,componentId:component.id,property:formula.property,
     source:formula.source,objectApiName:object,js:code.js});
    addSets(code.sets);
   }catch(error){
    issues.push({componentId:component.id,where:formula.property,source:formula.source,
     error:error instanceof Error?error.message:String(error)});
   }
  }
  for(const action of component.actions){
   const source=action.formula??'';
   if(action.kind!=='Formula'&&action.kind!=='ActionPlan'&&action.kind!=='PageState'&&action.kind!=='Navigate')continue;
   // A Page Builder navigation (dock, menu: open a page, a list, the app home): it runs on
   // this device as code, the same navigation the button did before.
   if(action.kind==='Navigate'&&!source.trim()){
    const binding=Object.fromEntries(Object.entries(action.binding??{}).filter(([field])=>field.startsWith('navigation')));
    if(Object.keys(binding).length)actions.push({key:component.id+':'+action.event,componentId:component.id,event:action.event,
     objectApiName:object,js:assertCodeParses('async ($) => {\n  await $.ui("OPEN", '+q(binding)+');\n}'),
     data:false,reads:[],writes:[],ui:['OPEN']});
    continue;
   }
   if(!source.trim())continue;
   // One action and its answer branches go in together or not at all.
   const actionsBefore=actions.length;
   try{
    const key=component.id+':'+action.event;
    const box=messageScreenParts(source);
    if(box){
     // CONFIRMSCREEN/INFOSCREEN: the box is a screen-only action; each answer is its own
     // action (key__yes, key__no), run after the user taps, like any other button.
     const branch=(suffix:string,branchSource:string)=>{
      // A blank answer ("" keeps a later argument in place) has no steps.
      if(/^\s*(?:""|'')?\s*$/.test(branchSource))return '';
      const code=compileActionFormula(branchSource,object);
      assertCodeParses(code.js);
      actions.push({key:key+suffix,componentId:component.id,event:action.event+suffix,objectApiName:object,
       js:code.js,data:code.data,reads:code.reads,writes:code.writes,ui:code.ui});
      addSets(code.sets);
      return key+suffix;
     };
     const yes=branch('__yes',box.yes),no=branch('__no',box.no);
     const text=(part:string)=>part.trim()?'('+compileDisplayFormula(part,object).js+')($.row, $)':'""';
     actions.push({key,componentId:component.id,event:action.event,objectApiName:object,
      js:assertCodeParses('async ($) => {\n  await $.ui('+q(box.kind)+', '+text(box.message)+', '+q(yes)+', '+q(no)+', '
       +text(box.yesLabel)+', '+text(box.noLabel)+', '+text(box.style)+', '+text(box.size)+');\n}'),
      data:false,reads:[],writes:[],ui:[box.kind]});
     continue;
    }
    // Message boxes inside the action: each answer (Yes/No/OK steps) is its own action.
    const add=(actionKey:string,event:string,code:ReturnType<typeof compileActionFormula>)=>{
     actions.push({key:actionKey,componentId:component.id,event,objectApiName:object,
      js:assertCodeParses(code.js.split(ACTION_KEY_MARK).join(actionKey)),data:code.data,reads:code.reads,writes:code.writes,ui:code.ui});
     addSets(code.sets);
     for(const box of code.boxes)for(const [part,branch] of [['__yes',box.yes],['__no',box.no]] as const)
      if(branch)add(actionKey+box.suffix+part,event+box.suffix+part,compileActionNode(branch,object));
    };
    add(key,action.event,compileActionFormula(source,object));
   }catch(error){
    if(!(error instanceof FormulaCodeError)&&!(error instanceof Error))throw error;
    actions.length=actionsBefore;
    issues.push({componentId:component.id,where:'actionFlows.'+action.event,source,error:error instanceof Error?error.message:String(error)});
   }
  }
 }
 const texts=pageTexts(compiled);
 return {version:PAGE_CODE_VERSION,formulas,actions,recordSets:withUsedFields(reduceSets(sets),[...formulas,...actions,...texts].map(f=>f.js)),issues,texts};
}
/** Every formula-shaped text in the page's component properties (any depth), converted for the
 * component's Object and for no Object. A text that does not convert is simply left out: it was
 * not a formula, or its error is already shown by the Save/Publish check. */
function pageTexts(compiled:CompiledPage):PageCodeText[]{
 const page=COMPILED_SOURCE.get(compiled) as {components?:Array<{id?:string;objectApiName?:string;properties?:unknown}>}|undefined;
 const texts=new Map<string,string>();
 const objectOf=new Map(compiled.components.map(component=>[component.id,component.objectApiName??'']));
 const add=(text:string,rowObject:string)=>{
  const key=pageTextKey(rowObject,text);
  if(texts.has(key)||texts.size>=4000)return;
  try{
   const body=text.trim().startsWith('=')?text.trim():'='+text.trim();
   const code=compileDisplayFormula(modernizeFormula(body),rowObject);
   texts.set(key,assertCodeParses(code.js));
  }catch{/* not convertible: left out */}
 };
 // Parts of a formula the page runs one by one (the values inside COLLECTION/TABLE, a FLOW choice).
 const addNode=(node:Expression,rowObject:string)=>{
  const key=pageTextKey(rowObject,'='+expressionSource(node));
  if(texts.has(key)||texts.size>=4000)return;
  try{texts.set(key,assertCodeParses(compileDisplayNode(node,rowObject).js));}catch{/* left out */}
 };
 const addParts=(text:string,rowObject:string)=>{
  let tree:Expression;
  try{tree=parseFormula(modernizeFormula(text.trim().replace(/^=\s*/,'')));}catch{return;}
  const walk=(node:Expression,depth:number)=>{
   if(depth>8)return;
   if(node.kind!=='literal'){addNode(node,rowObject);if(rowObject)addNode(node,'');}
   if(node.kind==='call')node.args.forEach(arg=>walk(arg,depth+1));
   else if(node.kind==='binary'){walk(node.left,depth+1);walk(node.right,depth+1);}
   else if(node.kind==='unary')walk(node.value,depth+1);
  };
  walk(tree,0);
 };
 const visit=(value:unknown,rowObject:string,depth:number)=>{
  if(depth>6)return;
  if(typeof value==='string'){
   if(value.length<=4000&&/\b(?:COLLECTION|TABLE)\s*\(/i.test(value))addParts(value,rowObject);
   if(value.length>4000||!looksLikeFormula(value))return;
   // A bare @Object is a data source, not a value.
   if(/^\s*@[A-Za-z][A-Za-z0-9_]*\s*$/.test(value))return;
   add(value,rowObject);if(rowObject)add(value,'');
   // Row texts over plain rows (@Quantity + 1) are run in their bare-field form.
   if(/@[A-Za-z]/.test(value))add(bareFieldsOnRow(value),ROW_FIELDS);
   return;
  }
  if(Array.isArray(value)){for(const item of value.slice(0,500))visit(item,rowObject,depth+1);return;}
  if(value&&typeof value==='object')for(const item of Object.values(value).slice(0,500))visit(item,rowObject,depth+1);
 };
 for(const component of page?.components??[]){
  const rowObject=objectOf.get(String(component.id??''))??String(component.objectApiName??'');
  visit(component.properties,rowObject,0);
 }
 // A FLOW(...) choice in an action is worked out on the device: converted here too.
 for(const component of compiled.components)for(const action of component.actions){
  const formula=action.formula??'';
  if(!/\bFLOW\s*\(/i.test(formula))continue;
  try{addNode(normalizeFlowCalls(parseFormula(modernizeFormula(formula.trim().replace(/^=\s*/,'')))),'');}catch{/* left out */}
 }
 return [...texts].map(([key,js])=>({key,js}));
}

const q=(value:unknown)=>JSON.stringify(value);
/** The object literal both the page module and the server evaluate. */
function codeBody(code:PageCode,withFormulas:boolean):string{
 const formulas=withFormulas?code.formulas.map(f=>'    /** '+f.property.replace(/\*\//g,'')+' */\n    '+q(f.key)+': '+f.js+',\n').join(''):'';
 const sources=withFormulas?code.formulas.map(f=>'    '+q(f.key)+': '+q(f.source)+',\n').join(''):'';
 const actions=code.actions.map(a=>'    '+q(a.key)+': {\n      data: '+a.data+', reads: '+q(a.reads)+', writes: '+q(a.writes)+', ui: '+q(a.ui)
  +',\n      run: '+a.js.replace(/\n/g,'\n      ')+'\n    },\n').join('');
 const sets=code.recordSets.map(set=>'    { key: '+q(set.key)+', object: '+q(set.object)+(set.parent?', parent: '+q(set.parent):'')
  +(set.fields?', fields: '+q(set.fields):'')
  +', criteria: ($) => ['+set.criteria.map(c=>'['+q(c.field)+', '+c.js+']').join(', ')+'] },\n').join('');
 // Formula texts converted at publish (the till never converts one itself).
 const texts=withFormulas?(code.texts??[]).map(t=>'    '+q(t.key)+': '+t.js+',\n').join(''):'';
 return '{\n  formulas: {\n'+formulas+'  },\n  sources: {\n'+sources+'  },\n  texts: {\n'+texts+'  },\n  actions: {\n'+actions+'  },\n  recordSets: [\n'+sets+'  ]\n}';
}
/** ES module text for the page file (appended to the page script the browser imports). */
export function pageCodeModule(code:PageCode):string{
 return `
/* ===================== Page code (v${code.version}) =====================
 * Generated from the saved page. Display formulas are plain functions; each
 * action is ONE function: the browser runs it on the rows on screen first (the
 * change shows at once), the server runs the same code in ONE SQL transaction.
 * ${code.issues.length} formula(s) could not be converted${code.issues.length?' (see codeIssues)':''}.
 */
export const codeVersion = ${code.version};
export const codeIssues = ${JSON.stringify(code.issues)};
export function createCode(F, O) {
  return ${codeBody(code,true).replace(/\n/g,'\n  ')};
}
`;
}
export type ServerPageCode={
 actions:Record<string,{data:boolean;reads:string[];writes:string[];ui:string[];run:(scope:unknown)=>Promise<void>}>;
 recordSets:Array<{key:string;object:string;parent?:{key:string;field:string};fields?:string[];criteria:(scope:unknown)=>Array<[string,unknown]>|Record<string,unknown>}>;
};
/** The server's own copy of the page code (built from the saved page, never from the browser). */
export function serverPageCode(code:PageCode):ServerPageCode{
 const body=codeBody(code,false);
 // This is NOT tenant text: every formula was compiled to a tree first, every name is checked
 // against a strict pattern and every literal goes through JSON.stringify, so a formula can
 // only ever become a string or a number here. `checkScriptCode` is the proof of that, run at
 // every build (it parses the code, so a piece that is not valid JavaScript refuses the build
 // too): a name or a member read that could reach the server (process, constructor, a computed
 // key) refuses it instead of running in it.
 checkScriptCode('('+body+')','server page code');
 // The object is made INSIDE a V8 isolate (legacy-isolate.ts): F, O and `$` are built in
 // there, so the code never holds a host value. What comes back are the names the runtime
 // calls (an action, a record set's criteria), each one run in that isolate.
 const source='var __une_page = ('+body+');';
 const at=(key:string)=>'__une_page.actions['+JSON.stringify(key)+']';
 const actions:ServerPageCode['actions']={};
 for(const action of code.actions)
  actions[action.key]={data:action.data,reads:action.reads,writes:action.writes,ui:action.ui,
   run:(scope:unknown)=>runLegacyAction({code:source,entry:at(action.key)+'.run',
    host:legacyHost(scope),filename:'server page code'}) as Promise<void>};
 const recordSets=code.recordSets.map((set,index)=>({key:set.key,object:set.object,
  ...(set.parent?{parent:set.parent}:{}),...(set.fields?{fields:set.fields}:{}),
  criteria:(scope:unknown)=>runLegacyValue({code:source,entry:'__une_page.recordSets['+index+'].criteria',
   host:legacyHost(scope),filename:'server page code'}) as Array<[string,unknown]>}));
 return {actions,recordSets};
}
