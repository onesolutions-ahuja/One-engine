/**
 * The page logic of a converted app (Agent B):
 *
 *  - every pure formula of formulaDictionary.ts compiles to one named helper, and the value it
 *    gives is the value the builder's own formula library (code/formulaLibrary.ts) gives;
 *  - every wrapper formula (IF, AND, BLANKVALUE, IFERROR …) does the same;
 *  - a page keeps ONE typed state per component value and ONE handler per component event, and
 *    its formula props are expressions over that state (no `value(ctx.page, "X.Y")`), not one
 *    function per property;
 *  - a page's server module holds the runtime and the helpers ONCE, whatever its action count
 *    (the 431 KB file): each action keeps only its own steps.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {transform} from 'esbuild';
import {FORMULA_DICTIONARY} from '../src/page-compiler/code/formulaDictionary.js';
import {F} from '../src/page-compiler/code/formulaLibrary.js';
import {compileActionFormula,compileDisplayFormula,compileServerActionFormula}
 from '../src/page-compiler/standalone/plainFormulas.js';
import {helperSource, ALL_HELPERS, hasHelper, formulasLibrarySource}
 from '../src/page-compiler/standalone/helpers.js';
import {pruneUnusedFiles} from '../src/page-compiler/standalone/pruneUnused.js';
import {pageLogicSource, sharedServerSource}
 from '../src/page-compiler/standalone/pageLogic.js';
import {pageServerSource, pageServerEntries}
 from '../src/page-compiler/standalone/serverActions.js';

const CLOCK={now:()=>new Date('2026-12-06T10:20:30Z'),timeZone:()=>'UTC'};
/** data.ts is not loaded here: the tenant's currency is the only thing a helper reads from it. */
const PRELUDE="const tenantValue = (name: unknown): unknown =>\n"
 +"  String(name ?? '').trim() === 'Currency' ? 'GBP' : undefined;\n";

/** The plain expression, as the page's code runs it: its helpers, then the value. */
async function runPlain(expr:string,helpers:ReadonlySet<string>):Promise<unknown>{
 // One copy of each helper: the first one that needs `text` writes it.
 const seen=new Set<string>();
 // A helper that is exported for the page module is a plain function inside this one.
 const helperCode=[...helpers].map(name=>helperSource(name,new Set(),seen))
  .join('\n').replace(/^export /gm,'');
 const js=await transform('(function () {\n'+PRELUDE+helperCode+'\nreturn ('+expr+');\n})',
  {loader:'ts',target:'es2022'});
 return (new Function('return '+js.code)() as () => unknown)();
}

/** One sample of a formula: its text, the values the builder's library is given, and how to check. */
type Sample={source:string;values:unknown[];
 /** The builder's own answer is available (a pure formula, with the same meaning). */
 same?:boolean;
 /** A check of the plain value when the builder's shape differs (a collection, a range). */
 check?:(value:unknown)=>void};
const SAMPLE:Readonly<Record<string,Sample>>={
 TEXT:{source:'TEXT(2.5)',values:[2.5],same:true},
 VALUE:{source:'VALUE("3.5")',values:['3.5'],same:true},
 UPPER:{source:'UPPER("ab")',values:['ab'],same:true},
 LOWER:{source:'LOWER("AB")',values:['AB'],same:true},
 PROPER:{source:'PROPER("ada lovelace")',values:['ada lovelace'],same:true},
 LEN:{source:'LEN("héllo")',values:['héllo'],same:true},
 CHAR:{source:'CHAR(65)',values:[65],same:true},
 LEFT:{source:'LEFT("hello", 2)',values:['hello',2],same:true},
 RIGHT:{source:'RIGHT("hello", 2)',values:['hello',2],same:true},
 MID:{source:'MID("hello", 2, 3)',values:['hello',2,3],same:true},
 FIND:{source:'FIND("l", "hello")',values:['l','hello'],same:true},
 SUBSTITUTE:{source:'SUBSTITUTE("a-b", "-", "+")',values:['a-b','-','+'],same:true},
 TRIM:{source:'TRIM("  a   b ")',values:['  a   b '],same:true},
 LPAD:{source:'LPAD(5, 3, "0")',values:[5,3,'0'],same:true},
 RPAD:{source:'RPAD(5, 3, "0")',values:[5,3,'0'],same:true},
 FORMAT:{source:'FORMAT("2026-12-06T10:20:30Z", "DD/MM/YYYY")',
  values:['2026-12-06T10:20:30Z','DD/MM/YYYY'],same:true},
 CONTAINS:{source:'CONTAINS("abc", "b")',values:['abc','b'],same:true},
 BEGINS:{source:'BEGINS("abc", "a")',values:['abc','a'],same:true},
 CONCAT:{source:'CONCAT("a", 1)',values:['a',1],same:true},
 CONCATENATE:{source:'CONCATENATE("a", TRUE)',values:['a',true],same:true},
 ISPICKVAL:{source:'ISPICKVAL("A", "A")',values:['A','A'],same:true},
 INCLUDES:{source:'INCLUDES("a;b", "b")',values:['a;b','b'],same:true},
 ISNUMBER:{source:'ISNUMBER("3.5")',values:['3.5'],same:true},
 ISBLANK:{source:'ISBLANK("")',values:[''],same:true},
 ISNULL:{source:'ISNULL(NULL)',values:[null],same:true},
 ROUND:{source:'ROUND(2.345, 2)',values:[2.345,2],same:true},
 ROUNDUP:{source:'ROUNDUP(2.341, 2)',values:[2.341,2],same:true},
 ROUNDDOWN:{source:'ROUNDDOWN(2.349, 2)',values:[2.349,2],same:true},
 ABS:{source:'ABS(-3)',values:[-3],same:true},
 INT:{source:'INT(-1.5)',values:[-1.5],same:true},
 FLOOR:{source:'FLOOR(2.9)',values:[2.9],same:true},
 CEILING:{source:'CEILING(2.1)',values:[2.1],same:true},
 MOD:{source:'MOD(-3, 2)',values:[-3,2],same:true},
 RANDBETWEEN:{source:'RANDBETWEEN(1, 1)',values:[1,1],same:true},
 MIN:{source:'MIN(3, 1, 2)',values:[3,1,2],same:true},
 MAX:{source:'MAX(3, 1, 2)',values:[3,1,2],same:true},
 DATE:{source:'DATE(2026, 12, 6)',values:[2026,12,6],same:true},
 DATEVALUE:{source:'DATEVALUE("2026-12-06T10:00:00Z")',values:['2026-12-06T10:00:00Z'],same:true},
 DAY:{source:'DAY("2026-12-06")',values:['2026-12-06'],same:true},
 MONTH:{source:'MONTH("2026-12-06")',values:['2026-12-06'],same:true},
 YEAR:{source:'YEAR("2026-12-06")',values:['2026-12-06'],same:true},
 HOUR:{source:'HOUR("2026-12-06T10:20:30Z")',values:['2026-12-06T10:20:30Z'],same:true},
 MINUTE:{source:'MINUTE("2026-12-06T10:20:30Z")',values:['2026-12-06T10:20:30Z'],same:true},
 SECOND:{source:'SECOND("2026-12-06T10:20:30Z")',values:['2026-12-06T10:20:30Z'],same:true},
 WEEKDAY:{source:'WEEKDAY("2026-12-06")',values:['2026-12-06'],same:true},
 TIMEVALUE:{source:'TIMEVALUE("10:20:30")',values:['10:20:30'],same:true},
 ADDDAYS:{source:'ADDDAYS("2026-12-06", 5)',values:['2026-12-06',5],same:true},
 ADDMONTHS:{source:'ADDMONTHS("2026-12-06", 2)',values:['2026-12-06',2],same:true},
 GEOLOCATION:{source:'GEOLOCATION(51.5, -0.12)',values:[51.5,-0.12],same:true},
 DISTANCE:{source:'DISTANCE(GEOLOCATION(51.5, -0.12), GEOLOCATION(53.48, -2.24), "km")',
  values:[{latitude:51.5,longitude:-0.12},{latitude:53.48,longitude:-2.24},'km'],
  check:value=>assert.ok(Math.abs(Number(value)-262)<2,'distance is ~262 km: '+String(value))},
 COLLECTION:{source:'COLLECTION("Reason", "a", "b")',values:['Reason','a','b'],
  check:value=>assert.deepEqual((value as {items:unknown[]}).items,['a','b'])},
 SUM:{source:'SUM(1, 2, 3)',values:[1,2,3],check:value=>assert.equal(value,6)},
 // The clock itself is the device's: only its shape is checked here.
 TODAY:{source:'TODAY()',values:[],check:value=>
  assert.match(String(value),/^\d{4}-\d{2}-\d{2}$/)},
 NOW:{source:'NOW()',values:[],check:value=>
  assert.match(String(value),/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/)},
 TIMENOW:{source:'TIMENOW()',values:[],check:value=>
  assert.match(String(value),/^\d{2}:\d{2}:\d{2}$/)}
};

test('every formula of the dictionary compiles, with the value the builder gives', async()=>{
 const missing:Array<string>=[];
 for(const [name,entry] of Object.entries(FORMULA_DICTIONARY)){
  if(entry.kind!=='pure'||!SAMPLE[name])continue;
  const sample=SAMPLE[name]!;
  const compiled=compileDisplayFormula(sample.source,'');
  // One named helper of page.logic.ts / lib/formulas.ts, never formula text.
  assert.ok(compiled.helpers.size>0,name+' has no helper');
  assert.ok([...compiled.helpers].every(helper=>hasHelper(helper)),
   name+' names a helper that does not exist: '+[...compiled.helpers].join(', '));
  const plain=await runPlain(compiled.expr,compiled.helpers);
  if(sample.check){sample.check(plain);continue;}
  if(sample.same){
   const library=(F as unknown as Record<string,(...args:unknown[])=>unknown>)[name];
   assert.ok(typeof library==='function','the builder has no F.'+name);
   const built=entry.clock?library(CLOCK,...sample.values):library(...sample.values);
   assert.deepEqual(plain,built,name+' gives a different value in the page');
  }
 }
 // A pure formula without a sample would otherwise pass untested.
 for(const [name,entry] of Object.entries(FORMULA_DICTIONARY))
  if(entry.kind==='pure'&&!SAMPLE[name])missing.push(name);
 assert.deepEqual(missing,[],'No sample for: '+missing.join(', '));
 console.log('formulas with the same value as the builder: '+Object.keys(SAMPLE).length);
});

test('the wrappers are JavaScript itself, and give the builder value', async()=>{
 const cases:Array<{source:string;value:unknown}>=[
  {source:'IF(1 < 2, "yes", "no")',value:'yes'},
  {source:'AND(TRUE, 1 = 1)',value:true},
  {source:'OR(FALSE, 1 = 1)',value:true},
  {source:'NOT(FALSE)',value:true},
  {source:'BLANKVALUE("", "fallback")',value:'fallback'},
  {source:'NULLVALUE(NULL, "fallback")',value:'fallback'},
  {source:'IFERROR(VALUE("abc"), 7)',value:7}
 ];
 for(const item of cases){
  const compiled=compileDisplayFormula(item.source,'');
  assert.deepEqual(await runPlain(compiled.expr,compiled.helpers),item.value,item.source);
 }
});

test('an operator is plain JavaScript, not a helper', async()=>{
 const cases:Array<{source:string;code:RegExp;value:unknown}>=[
  // = and <> compare the way Une does (case-insensitive, "5" = 5, * wildcards): equalValue.
  {source:'=@ThisPage.Qty.Value = ""',code:/equalValue\(/,value:true},
  {source:'=1 <> 2',code:/!equalValue\(|!\(?equalValue\(/,value:true},
  {source:'=1 < 2',code:/1 < 2/,value:true},
  {source:'=1 + 2 * 3',code:/1 \+ \(2 \* 3\)/,value:7},
  {source:'="a" & "b"',code:/`\$\{/,value:'ab'},
  {source:'=AND(TRUE, NOT(FALSE))',code:/&&/,value:true}
 ];
 for(const item of cases){
  const compiled=compileDisplayFormula(item.source,'');
  assert.match(compiled.expr,item.code,item.source+' -> '+compiled.expr);
  assert.doesNotMatch(compiled.expr,/compare\(|truth\(|number\(/,
   item.source+' still calls an operator helper: '+compiled.expr);
  // Run it too: the page value is what the page module's typed state holds.
  const value=await runPlain(compiled.expr.replace(/value\(ctx\.page, "Qty\.Value"\)/g,"''"),
   compiled.helpers);
  assert.deepEqual(value,item.value,item.source+' -> '+compiled.expr);
 }
});

test('lib/formulas.ts is one module with every helper, and it compiles', async()=>{
 const source=formulasLibrarySource();
 for(const name of ALL_HELPERS)assert.ok(hasHelper(name),'missing helper '+name);
 // Each helper is exported once, so a page can import the one its formula became.
 for(const name of ['left','trim','compare','countRows','formatValue'])
  assert.match(source,new RegExp('export const '+name+' '),name+' is not exported');
 assert.match(source,/export type Row = Record<string, unknown>;/);
 await assert.doesNotReject(transform(source,{loader:'ts',target:'es2022'}));
});

/** The server module of a page with `count` data actions: one per button. */
function serverOf(count:number):string{
 const entries=pageServerEntries(Array.from({length:count},(_value,index)=>({
  key:'payButton'+index+'.click',name:'handlePayButton'+index+'Click',
  lines:['const cart = await db.get("Cart", {"Status": "Open"});',
   'await db.update("Cart", cart.Id, {Status: "Paid"});'],
  helpers:new Set(['text']),data:true})));
 return pageServerSource({pageApi:'shop',entries})!;
}
const countOf=(text:string,pattern:RegExp):number=>(text.match(pattern)??[]).length;

test('a page with many actions writes the server runtime and its helpers ONCE', ()=>{
 const one=serverOf(1);
 const twelve=serverOf(12);
 // The runtime: the effects, the page values, the context: one copy each.
 assert.equal(countOf(twelve,/function actionScope\(/g),1);
 assert.equal(countOf(twelve,/const effects: Effect\[\] = \[\];/g),1);
 assert.equal(countOf(twelve,/const pageValues = /g),1);
 assert.equal(countOf(twelve,/const ctx = \{/g),1);
 // Every action is still there, with its own steps only.
 assert.equal(countOf(twelve,/": async \(db: ServerDb, input: ServerActionInput\) => \{/g),12);
 assert.equal(countOf(twelve,/= actionScope\(db, input\);/g),12);
 // Twelve actions do not cost twelve runtimes: the file grows with the steps alone.
 assert.ok(twelve.length<one.length*5,
  '12 actions are '+twelve.length+' bytes against '+one.length+' for one');
 console.log('page.server.ts: one action '+one.length+' bytes, twelve actions '
  +twelve.length+' bytes');
 // sharedServerSource is the same block, once per app.
 const shared=sharedServerSource(['text','field']);
 assert.match(shared,/function actionScope\(db: ServerDb, input: ServerActionInput\)/);
 assert.match(shared,/const text = /);
 assert.equal(countOf(shared,/function actionScope\(/g),1);
});

test('the entries of a page hold their steps only, and the file writes the runtime once', ()=>{
 const steps='  const c = await db.get("Cart", {"Status": "Open"});';
 const entries=pageServerEntries(Array.from({length:5},(_value,index)=>({
  key:'payButton'+index+'.click',name:'handlePay'+index,lines:[steps],helpers:new Set(['text']),
  data:true})));
 for(const entry of entries){
  assert.doesNotMatch(entry.code,/const effects: Effect\[\]/);
  assert.doesNotMatch(entry.code,/function actionScope/);
  assert.match(entry.code,/actionScope\(db, input\)/);
 }
 const source=pageServerSource({pageApi:'shop',entries})!;
 assert.equal(countOf(source,/function actionScope\(/g),1);
 assert.equal(countOf(source,/const text = /g),1);
});

test('one typed state per component value, one handler per event, short formulas inline', async()=>{
 const components=[
  {id:'qty',type:'smart_textbox',properties:{navigatorName:'QtyBox',objectApiName:'CartLine'}},
  {id:'search',type:'smart_search',properties:{navigatorName:'SearchBox'}},
  {id:'hint',type:'smart_text',properties:{navigatorName:'hintText',
   textSource:'=@ThisPage.Input.Search'}},
  {id:'pay',type:'smart_button',properties:{navigatorName:'payButton',label:'Pay',objectApiName:'Cart',
   visibleFormula:'=@ThisPage.QtyBox.Value = ""',
   actionFlows:{click:{formula:'=ACTIONS(GETRECORD(Cart, Status, "Open", AS(c)), '+
    'UPDATERECORD(Cart, c.Id, Status, "Paid"), SCREEN(confirm))'}}}}
 ];
 const logic=pageLogicSource({page:'shop',components:components as never,
  pageCode:{actions:[],recordSets:[],formulas:[]} as never,
  names:new Map([['qty','QtyBox'],['search','SearchBox'],['hint','HintText'],['pay','PayButton']]),
  models:new Map([['CartLine',{typeName:'CartLine',fields:{Quantity:'number'}}]])});
 // Typed state per page value, from the model: `QtyBox.Value` and the page's own input.
 const stateText=logic.state!.content;
 assert.match(stateText,/const \[qtyBoxValue, setQtyBoxValue\] = useState<string>\(''\);/);
 assert.match(stateText,/setQtyBoxValue: \(value: string\) => void;/);
 assert.match(stateText,/inputSearch: string;/);
 assert.match(stateText,/export function useShopState\(\): ShopState/);
 assert.match(stateText,/export type ShopValues = \{/);
 // ONE handler per event, named from the component (C's names map), not one per property.
 assert.match(logic.logic,
  /export async function handlePayButtonClick\(context: Ctx, go: Go, event\?: PageEvent\): Promise<void>/);
 assert.equal(countOf(logic.logic,/export async function handlePayButtonClick\(/g),1);
 assert.doesNotMatch(logic.logic,/payButton_click/);
 // The page's values are read by their own names, in their own types: no generic lookup
 // through the data module, and no compatibility hook.
 assert.match(logic.logic,/export type Ctx = \{/);
 assert.match(stateText,/"QtyBox\.Value": string;/);
 assert.doesNotMatch(logic.logic,/value\(/);
 assert.doesNotMatch(logic.logic,/usePageState/);
 // The short formula is plain JavaScript over the typed state, not a compare() call.
 assert.doesNotMatch(logic.logic,/compare\(/);
 const pay=logic.bindings.get('pay')!;
 // The wire renames these to the page's typed state (checked in standaloneWiring).
 assert.equal(pay.props.visibleFormula,'(equalValue(ctx.page.values["QtyBox.Value"], ""))');
 // Its tap is one handler of the page; the converter wires it to the button's onClick.
 assert.ok(logic.handlers?.some(handler=>handler.name==='handlePayButtonClick'&&handler.event==='click'&&handler.componentId==='pay'));
 // A field shows its own typed value.
 const qty=logic.bindings.get('qty')!;
 assert.equal(qty.props.value,'ctx.page.values["QtyBox.Value"]');
 // A page input is typed state too, not a value of a generic bucket.
 assert.equal(logic.bindings.get('hint')!.props.textSource,'ctx.page.values["input.Search"]');
 // ONE server call for the data action: its steps only, never its own runtime.
 assert.equal(logic.serverActions.length,1);
 assert.match(logic.serverActions[0]!.code,/actionScope\(db, input\)/);
 assert.doesNotMatch(logic.serverActions[0]!.code,/const effects: Effect\[\]/);
 assert.match(logic.logic,/const ctx = actionInput\(context, event\);/);
 assert.match(logic.logic,/return runAction\(ctx, /);
 assert.match(logic.logic,/['"]shop['"],\s+['"]payButton\.click['"],\s+['"]Cart['"],\s+go\s*\)/);
 // The page module keeps what belongs to it: `withRow` is not a data.ts export.
 assert.doesNotMatch(logic.logic,/import \{[^}]*\bwithRow\b[^}]*\} from/);
 assert.doesNotMatch(logic.logic,/import \{[^}]*\btruth\b[^}]*\} from/);
 // Only the helpers this page calls are written: none here, its formula is JavaScript.
 await assert.doesNotReject(transform(logic.logic,{loader:'ts',target:'es2022'}));
 assert.deepEqual(logic.issues,[],'the page converted with no issue: '+(logic.issues??[]).join('; '));
});

test('a page with no component values keeps no State type of its own', ()=>{
 const components=[{id:'pay',type:'smart_button',
  properties:{navigatorName:'payButton',label:'Pay',objectApiName:'Cart',
   actionFlows:{click:{formula:'=ACTIONS(SCREEN(confirm))'}}}}];
 const logic=pageLogicSource({page:'shop',components:components as never,
  pageCode:{actions:[],recordSets:[],formulas:[]} as never,
  names:new Map([['pay','PayButton']]),models:new Map()});
 // The record it shows is its only value, so there is no empty State type to fill in.
 assert.doesNotMatch(logic.logic,/export type ShopState/);
 assert.doesNotMatch(logic.logic,/\{\};/);
 assert.match(logic.logic,/export type PageValues = \{\n  recordId: string;/);
 // Its handler is still a plain function of the page's context.
 assert.match(logic.logic,/export async function handlePayButtonClick\(_?ctx: Ctx, go: Go/);
 assert.deepEqual(logic.issues,[]);
});

test('an action variable is declared once, then assigned (Dim x, then x = …)',()=>{
 // Live Quidtill v668: a Function call inlines as LET(NegBlocked_r, "") then
 // LET(NegBlocked_r, <answer>); declaring at each LET emitted `let NegBlocked_r` twice and
 // the standalone build failed with "already been declared".
 const neg='ACTIONS(LET(NegBlocked_r, ""), LET(pr, 1), LET(NegBlocked_r, pr > 0),'
  +' IF(NegBlocked_r, INFOSCREEN("Out of stock")))';
 for(const compile of [compileActionFormula,compileServerActionFormula]){
  const lines=compile(neg,'').lines;
  assert.equal(lines.filter(line=>/\blet\b.*NegBlocked_r/.test(line)).length,1,lines.join('\n'));
  assert.ok(lines.includes('NegBlocked_r = (pr > 0);'),lines.join('\n'));
 }
 // The same for a record fetched twice under one name, and a variable first set in a branch.
 const twice=compileActionFormula(
  'ACTIONS(GETRECORD(Product, Id, 1, AS(prx)), GETRECORD(Product, Id, 2, AS(prx)))','').lines;
 assert.equal(twice.filter(line=>/\b(?:let|const)\b.*\bprx\b/.test(line)).length,1,twice.join('\n'));
 const branch=compileActionFormula('ACTIONS(IF(TRUE, LET(nb, 1)), LET(nb, nb + 1))','').lines;
 assert.equal(branch[0],'let nb;');
 assert.ok(!branch.slice(1).some(line=>line.includes('let nb')),branch.join('\n'));
});

test('no action shape re-declares a name: results, loop items, converter counters',async ()=>{
 // Every way one action can set the same name twice, or a converter-made name can meet the
 // action's own: each must still compile as one function body.
 const shapes=[
  'ACTIONS(CREATEPDF("a", AS(file)), CREATEPDF("b", AS(file)), LET(file, 1))',
  'ACTIONS(FOREACH(Product, AS(item), ACTIONS(LET(item, item), LET(total, item))), LET(total, total))',
  'ACTIONS(LOOP(3, AS(item), LET(item, item)), LET(item, 1))',
  'ACTIONS(LET(rounds, 5), WHILE(rounds < 10, LET(rounds, rounds + 1)))',
  'ACTIONS(LET(tries, 1), LET(most, 2), REPEAT(GETRECORD(Product, Id, tries, AS(prx)), prx, 1, most),'
   +' GETRECORD(Product, Id, 2, AS(prx)))',
  'ACTIONS(LET(index, 1), LOOP(index + 2, AS(item), LET(total, item.Index)), LET(total, total))',
  'ACTIONS(IF(TRUE, GETRECORD(Product, Id, 1, AS(prx)), GETRECORD(Product, Id, 2, AS(prx))),'
   +' LET(prx, prx))',
 ];
 for(const shape of shapes)for(const compile of [compileActionFormula,compileServerActionFormula]){
  const lines=compile(shape,'').lines;
  const body='async function action(ctx, go) {\n'+lines.join('\n')+'\n}';
  // esbuild refuses a duplicate declaration in one scope, as the standalone build does.
  await transform(body,{loader:'ts'});
 }
 // The converter's counter never shadows the action's own variable of the same name.
 const rounds=compileActionFormula(shapes[3],'').lines.join('\n');
 assert.match(rounds,/for \(let rounds2 = 0; \(rounds < 10\); rounds2\+\+\)/);
});

test('a top-declared variable assigned once becomes a const at its assignment',()=>{
 // Action variables are declared once at the top; one assigned once and only read after it
 // must not stay a `let` (the generated app lints prefer-const with no warnings).
 const source=[
  'export async function action() {',
  '  let pr, total, nb, item, early, saved;',
  '  pr = await getRecord("Product");',
  '  saved = await saveRecord("Product", pr);',
  '  total = pr;',
  '  if (total) {',
  '    nb = 1;',
  '    show(nb);',
  '  }',
  '  for (item of [1, 2]) show(item);',
  '  show(early);',
  '  early = 2;',
  '  return total;',
  '}',
  '',
 ].join('\n');
 const out=pruneUnusedFiles([{path:'action.ts',content:source}])[0]!.content;
 assert.match(out,/let item, early;/);
 assert.match(out,/const pr = await getRecord\("Product"\);/);
 assert.match(out,/const total = pr;/);
 assert.match(out,/const nb = 1;/);
 assert.doesNotMatch(out,/let pr|let total|let nb/);
 // Assigned and never read: the step runs, the name goes.
 assert.match(out,/await saveRecord\("Product", pr\);/);
 assert.doesNotMatch(out,/saved/);
});
