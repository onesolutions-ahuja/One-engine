/**
 * Converter coverage: every formula name has a conversion and a test, and the formula fixes
 * of the coverage review (blank = 0, business-zone days, #DIV/0!, TRUE/FALSE text, one truth
 * rule, LOOP/DEVICE, editor names, IFERROR, row SUM, CALLOUT/REPEAT outside the save).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {compileDisplayFormula,compileActionFormula,withFieldTypes,NUMBER_FUNCTIONS,DATE_FUNCTIONS,DATETIME_FUNCTIONS,formulaSource,parseFormula} from '../../server/src/page-compiler/code/generateCode';
import {F,O} from '../../server/src/page-compiler/code/formulaLibrary';
import {FORMULA_DICTIONARY} from '../../server/src/page-compiler/code/formulaDictionary';
import {supportedFunctions,formulaFunctionCatalog,validateFormulaFunctions,pageMinimumArgumentsFor} from '../../server/src/expression-engine/FormulaFunctionRegistry';
import {ACTION_FORMULA_FUNCTIONS} from '../../server/src/expression-engine/FormulaActions';
import {Parser,pageFormulaTruth} from '../../server/src/expression-engine/FormulaParser';
import {tokenize} from '../../server/src/expression-engine/FormulaTokenizer';
import {executePageCodeAction,parsePageCodeRequest} from '../../server/src/system-support/page-code-runtime';
import {hiddenByShowWhen,disabledWhen} from '../src/component-libraries/shared/showWhen.js';
import {formulaFunction,formulaScope} from '../src/core/pages/PageCompiler/formulaText';

type Row=Record<string,unknown>;
// eslint-disable-next-line @typescript-eslint/no-implied-eval
const fn=(js:string)=>new Function('F','O','return '+js)(F,O);
const $=(zone='UTC')=>({sessionId:'s',now:()=>new Date('2026-06-30T23:30:00Z'),timeZone:()=>zone,
 f:(row:Row,field:string)=>row?.[field]??'',state:()=>'',event:()=>'',session:()=>'',tenant:()=>''});
const objects=[{apiName:'P',fields:[{apiName:'N',dataType:'Number'},{apiName:'B',dataType:'Checkbox'},
 {apiName:'D',dataType:'Date'},{apiName:'DT',dataType:'DateTime'},{apiName:'Name',dataType:'Text'}]}];
const run=(source:string,row:Row={},zone='UTC')=>withFieldTypes(objects,()=>fn(compileDisplayFormula(source,'P').js))(row,$(zone));

/** Names that are not page formulas: validation-rule only, or retired with a guided error. */
const NOT_PAGE=new Set(['ISNEW','ISCHANGED','PRIORVALUE']);
/** TABLE(...) is a list's data source (collectionSource.js); as a value it is a clear save error. */
const DATA_SOURCE_ONLY=new Set(['TABLE']);

test('every registered and action formula has a conversion; the dictionary has no unknown name',()=>{
 const known=new Set([...supportedFunctions,...ACTION_FORMULA_FUNCTIONS]);
 const missing=[...known].filter(name=>!NOT_PAGE.has(name)&&!DATA_SOURCE_ONLY.has(name)&&!(name in FORMULA_DICTIONARY));
 assert.deepEqual(missing,[],'add these to formulaDictionary.ts (and a test here)');
 const unknown=Object.keys(FORMULA_DICTIONARY).filter(name=>!known.has(name));
 assert.deepEqual(unknown,[],'register these in FormulaFunctionRegistry.ts or FormulaActions.ts (the editor rejects them)');
});

test('the editor and the converter accept the same number of arguments',()=>{
 const differ:string[]=[];
 for(const [name,entry] of Object.entries(FORMULA_DICTIONARY)){
  const definition=formulaFunctionCatalog.get(name);
  if(!definition)continue;
  const min=pageMinimumArgumentsFor(name)??definition.signature.minimumArguments;
  if(min!==entry.min||definition.signature.maximumArguments!==entry.max)
   differ.push(name+' editor '+min+'-'+definition.signature.maximumArguments+' converter '+entry.min+'-'+entry.max);
 }
 assert.deepEqual(differ,[]);
 for(const name of [...NUMBER_FUNCTIONS,...DATE_FUNCTIONS,...DATETIME_FUNCTIONS])assert.ok(name in FORMULA_DICTIONARY,name+' kind hint');
});

test('names the converter has are accepted by the editor (page formulas), additive only',()=>{
 const check=(source:string)=>validateFormulaFunctions(new Parser(tokenize(source)).parse(),'ribbon_binding');
 for(const source of ['MID("abc", 2, 1)','TRIM(" a ")','LPAD(5, 3, "0")','RPAD("a", 3)','CONCAT("a", "b")',
  'CONCATENATE("a", "b")','ABS(-1)','INT(1.5)','FLOOR(1.5)','CEILING(1.5)','MOD(5, 2)','IF(TRUE, 1)'])check(source);
 // Flows and validation rules keep the full IF form.
 assert.throws(()=>validateFormulaFunctions(new Parser(tokenize('IF(TRUE, 1)')).parse(),'flow_formula'),/argument count/);
});

/** One behaviour row (or more) per dictionary name. Values: run in the browser-like `$`. */
const VALUE_CASES:Record<string,Array<[string,unknown]>>={
 IF:[['=IF(5, "y", "n")','y'],['=IF(FALSE, 1)',false]],IFERROR:[['=IFERROR(1/0, "bad")','bad']],
 AND:[['=AND(TRUE, 5)',true]],OR:[['=OR(FALSE, 0)',false]],NOT:[['=NOT(0)',true]],
 BLANKVALUE:[['=BLANKVALUE(@P.Name, "x")','x']],NULLVALUE:[['=NULLVALUE(@P.Missing, "x")','x']],
 TEXT:[['=TEXT(FALSE)','FALSE']],VALUE:[['=VALUE("2.5")',2.5]],UPPER:[['=UPPER("a")','A']],LOWER:[['=LOWER("A")','a']],
 PROPER:[['=PROPER("ab cd")','Ab Cd']],LEN:[['=LEN("abc")',3]],CHAR:[['=CHAR(65)','A']],LEFT:[['=LEFT("abc", 2)','ab']],
 RIGHT:[['=RIGHT("abc", 2)','bc']],MID:[['=MID("abcd", 2, 2)','bc']],FIND:[['=FIND("c", "abc")',3]],
 SUBSTITUTE:[['=SUBSTITUTE("a-b", "-", "+")','a+b']],TRIM:[['=TRIM("  a  b ")','a b']],LPAD:[['=LPAD(5, 3, "0")','005']],
 RPAD:[['=RPAD("a", 3, "-")','a--']],FORMAT:[['=FORMAT(2.5, "0.00")','2.50']],CONTAINS:[['=CONTAINS("abc", "b")',true]],
 BEGINS:[['=BEGINS("abc", "a")',true]],CONCAT:[['=CONCAT("a", 1)','a1']],CONCATENATE:[['=CONCATENATE("a", "b")','ab']],
 ISPICKVAL:[['=ISPICKVAL("x", "x")',true]],INCLUDES:[['=INCLUDES("a;b", "b")',true]],ISNUMBER:[['=ISNUMBER("1")',true]],
 ISBLANK:[['=ISBLANK(@P.Name)',true]],ISNULL:[['=ISNULL(@P.Missing)',true]],ROUND:[['=ROUND(2.345, 2)',2.35]],
 ROUNDUP:[['=ROUNDUP(2.341, 2)',2.35]],ROUNDDOWN:[['=ROUNDDOWN(2.349, 2)',2.34]],ABS:[['=ABS(-2)',2]],INT:[['=INT(2.7)',2]],
 FLOOR:[['=FLOOR(2.7)',2]],CEILING:[['=CEILING(2.1)',3]],MOD:[['=MOD(7, 3)',1]],RANDBETWEEN:[['=RANDBETWEEN(4, 4)',4]],MIN:[['=MIN(3, 1, 2)',1]],MAX:[['=MAX(3, 1, 2)',3]],
 DATE:[['=DATE(2026, 1, 31)','2026-01-31']],DATEVALUE:[['=DATEVALUE("2026-01-31")','2026-01-31']],TODAY:[['=TODAY()','2026-06-30']],
 NOW:[['=LEFT(NOW(), 10)','2026-06-30']],TIMENOW:[['=LEFT(TIMENOW(), 5)','23:30']],DAY:[['=DAY("2026-06-30")',30]],
 MONTH:[['=MONTH("2026-06-30")',6]],YEAR:[['=YEAR("2026-06-30")',2026]],HOUR:[['=HOUR("2026-06-30T23:30:00Z")',23]],
 MINUTE:[['=MINUTE("2026-06-30T23:30:00Z")',30]],SECOND:[['=SECOND("2026-06-30T23:30:05Z")',5]],WEEKDAY:[['=WEEKDAY("2026-06-28")',1]],
 TIMEVALUE:[['=TIMEVALUE("09:05")','09:05:00.000']],ADDDAYS:[['=ADDDAYS("2026-06-30", 1)','2026-07-01']],
 ADDMONTHS:[['=ADDMONTHS("2026-01-31", 1)','2026-02-28']],GEOLOCATION:[['=GEOLOCATION(1, 2)',{latitude:1,longitude:2}]],
 DISTANCE:[['=ROUND(DISTANCE(GEOLOCATION(0, 0), GEOLOCATION(0, 1), "km"), 0)',111]],
 COLLECTION:[['=COLLECTION("Tabs", "a", @P.Name, "b")',{name:'Tabs',items:['a','b']}]],
 SUM:[['=SUM(COLLECTION("N", 1, 2))',3]],CONNECTED:[],VERIFYPIN:[],PINSTATUS:[],CHANGEPIN:[]
};
const AGGREGATES=new Set(['COUNTIFS','SUMIFS','AVERAGEIFS','MINIFS','MAXIFS']);

test('every dictionary formula has a behaviour row (a new formula without one fails here)',()=>{
 const missing=Object.entries(FORMULA_DICTIONARY).filter(([name,entry])=>entry.kind!=='action'&&!AGGREGATES.has(name)
  &&!(name in VALUE_CASES)).map(([name])=>name);
 assert.deepEqual(missing,[]);
 for(const [name,cases] of Object.entries(VALUE_CASES))for(const [source,expected] of cases)
  assert.deepEqual(run(source),expected,name+': '+source);
 // Page/session formulas convert to their `$` calls.
 assert.match(compileDisplayFormula('=CONNECTED("whatsapp")').js,/\$\.connected\("whatsapp"\)/);
 assert.match(compileActionFormula('=IF(VERIFYPIN("1234"), CLOSESCREEN(), "")').js,/\$\.verifyPin\("1234"\)/);
 assert.match(compileActionFormula('=IF(PINSTATUS("s1", "TriesLeft") > 0, CLOSESCREEN(), "")').js,/\$\.pinStatus\("s1", "TriesLeft"\)/);
 for(const name of AGGREGATES)assert.match(compileDisplayFormula('='+name+'(P, '+(name==='COUNTIFS'?'':'N, ')+'Name, "x")').js,/\$\.(count|sum|average|min|max)\("P"/);
});

test('every action formula converts (a new action without a row fails here)',()=>{
 const cases:Record<string,string>={
  ACTIONS:'=ACTIONS(CLOSESCREEN(), LOCKSCREEN())',GETRECORD:'=GETRECORD(P, Name, "x", AS(p))',
  CREATERECORD:'=CREATERECORD(P, Name, "x")',UPDATERECORD:'=UPDATERECORD(P, @recordId, Name, "x")',
  DELETERECORD:'=DELETERECORD(P, @recordId)',FOREACH:'=FOREACH(P, Name, "x", AS(i), DELETERECORD(P, i.Id))',
  SCREEN:'=SCREEN(edit, popup)',CLOSESCREEN:'=CLOSESCREEN()',INFOSCREEN:'=INFOSCREEN("Hi")',CONFIRMSCREEN:'=CONFIRMSCREEN("Sure?", CLOSESCREEN(), "", "danger", "small")',LOCKSCREEN:'=LOCKSCREEN()',
  PAIRDISPLAY:'=PAIRDISPLAY(Show)',PAGEVALUE:'=PAGEVALUE(Show, Cart, Value, @ThisPage.Pin.Value)',RUNONPAGE:'=RUNONPAGE(Show, PlayLoop)',PAIRGUEST:'=PAIRGUEST(App, @recordId)',SIGNIN:'=SIGNIN(@ThisPage.Staff.Value, @ThisPage.Pin.Value)',GUESTLINK:'=GUESTLINK(App, @recordId, AS(g))',
  PRINT:'=PRINT(Receipt, @recordId)',CREATEPDF:'=CREATEPDF(Receipt, @recordId, AS(pdf))',FLOW:'=FLOW(MyFlow)',
  EMAIL:'=EMAIL(M, "a@b.co", "S", "B")',WHATSAPP:'=WHATSAPP(M, "1", "Hi")',SMS:'=SMS(M, "1", "Hi")',
  WAIT:'=ACTIONS(WAIT(1, 0), DELETERECORD(P, @recordId))',LOCATION:'=LOCATION(AS(here))',
  CALLOUT:"=CALLOUT('QR.Create', 'A', 1, AS(q))",
  REPEAT:"=REPEAT(CALLOUT('QR.Get', 'A', 1, AS(q)), q.Done, 2, 3)",AS:'=GETRECORD(P, Name, "x", AS(p))',
  LOOP:'=LOOP(3, AS(i), CREATERECORD(P, Name, i.Index))',DEVICE:'=DEVICE("Cash Drawer", "Open")',
  LET:'=ACTIONS(LET(n, 1), LET(n, n + 1), CREATERECORD(P, Name, n))',WHILE:'=ACTIONS(LET(n, 0), WHILE(n < 3, LET(n, n + 1)))',
  EXITLOOP:'=LOOP(3, AS(i), IF(i.Index = 2, EXITLOOP(), CREATERECORD(P, Name, i.Index)))',EXITSUB:'=ACTIONS(EXITSUB(), CLOSESCREEN())'};
 const actions=Object.entries(FORMULA_DICTIONARY).filter(([name,entry])=>entry.kind==='action').map(([name])=>name);
 assert.deepEqual(actions.filter(name=>!(name in cases)),[]);
 for(const name of actions)assert.doesNotThrow(()=>compileActionFormula(cases[name],'P'),name);
 assert.throws(()=>compileActionFormula('=STATE(a, 1)'),/STATE was removed: use @ThisPage\.Name\.Value/);
});

test('operators: blank number = 0, business-zone days, #DIV/0!, TRUE/FALSE as text, one truth rule',()=>{
 assert.equal(run('=@P.N = 0',{}),true,'a blank number is 0 in =, as in < and maths');
 assert.equal(run('=@P.N > -1',{}),true);
 // 23:30 UTC on 30 June is 1 July in Europe/Berlin: = TODAY() and DAY() agree.
 assert.equal(run('=@P.DT = DATE(2026, 7, 1)',{DT:'2026-06-30T23:30:00Z'},'Europe/Berlin'),true);
 assert.equal(run('=DAY(@P.DT)',{DT:'2026-06-30T23:30:00Z'},'Europe/Berlin'),1);
 assert.throws(()=>run('=TEXT(@P.N / 0)',{N:5}),/#DIV\/0!/);
 assert.equal(run('=@P.B & ""',{B:false}),'FALSE');
 assert.equal(run('="x" & @P.Missing',{}),'x');
 for(const [value,truth] of [[5,true],[0,false],['',false],['FALSE',false],['false',false],['0',false],['Yes',true],[true,true],[null,false]] as const)
  assert.equal(pageFormulaTruth(value),truth,String(value));
 assert.equal(run('=IF(@P.Name, 1, 2)',{Name:'Cola'}),1);
});

test('LOOP, DEVICE and TABLE: a loop, a device step after the save, a clear message',async()=>{
 const loop=compileActionFormula('=LOOP(3, AS(i), CREATERECORD(P, Name, i.Index))','P');
 const made:unknown[]=[];
 await fn(loop.js)({createLater:async(_o:string,v:Row)=>made.push(v.Name),f:(r:Row,k:string)=>r?.[k]??''});
 assert.deepEqual(made,[1,2,3]);
 assert.throws(()=>O.times(501),/0 to 500/);
 const device=compileActionFormula('=DEVICE("Receipt Printer", "Print", "Hi")','');
 assert.deepEqual(device.ui,['DEVICE']);
 assert.match(device.js,/\$\.ui\("DEVICE", "Receipt Printer", "Print", "Hi"\)/);
 assert.throws(()=>compileDisplayFormula('=SUM(TABLE(@P, @P.N))'),/data source/);
});

test('IFERROR never hides a total that is loading or a step the action pauses for',()=>{
 const loading=()=>{throw Object.assign(Error('loading'),{notHeld:true});};
 assert.throws(()=>O.tryOr(loading,()=>0),/loading/);
 assert.equal(O.tryOr(()=>{throw Error('bad');},()=>0),0);
});

test('SUM over a list is plain code that takes the list rows (converted once, not per render)',()=>{
 const code=compileDisplayFormula('="£ " & SUM(@P.N * 2)','P');
 assert.match(code.js,/^\(row, \$, rows\) => /);
 assert.match(code.js,/O\.sumRows\(rows, \(row\) => /);
 const sum=formulaFunction('=SUM(@P.N)','P');
 assert.equal(formulaFunction('=SUM(@P.N)','P'),sum,'the same function every time');
 assert.equal(sum({},formulaScope(),[{N:1},{N:2}]),3);
 assert.throws(()=>sum({},formulaScope(),{partial:true,loaded:50,total:80} as never),/50 of 80/);
 assert.throws(()=>sum({},formulaScope(),Array.from({length:201},()=>({N:1}))),/at most 200/);
});

test('Show when / Disable when: one truth rule; Disable when stays disabled while a total loads',()=>{
 const loading=()=>{throw Object.assign(Error('loading'),{notHeld:true});};
 const p={__formulaCode:{functions:new Map<string,unknown>([['=SUMIFS(Cart, Total, Status, "Open") = 0',loading],['=5',()=>5]])}};
 assert.equal(disabledWhen({...p,disabledFormula:'=SUMIFS(Cart, Total, Status, "Open") = 0'}),true,'fail closed while loading');
 assert.equal(hiddenByShowWhen({...p,visibleFormula:'=SUMIFS(Cart, Total, Status, "Open") = 0'}),false,'kept shown while loading');
 assert.equal(disabledWhen({...p,disabledFormula:'=5'}),true,'5 is TRUE, as in IF');
 assert.equal(hiddenByShowWhen({visibleFormula:'FALSE'}),true);
});

test('the steps after WAIT are saved as formula text and convert again the same way',()=>{
 const wait=compileActionFormula('=ACTIONS(GETRECORD(P, Name, "x", AS(p)), WAIT(0, 30), UPDATERECORD(P, p.Id, Name, "done \\"1\\""))','P');
 const later=JSON.parse(/\$\.service\("WAIT", \[0, 30, ("(?:[^"\\]|\\.)*")\], v\)/.exec(wait.js)![1]);
 assert.equal(formulaSource(parseFormula('='+later)),later,'stable text');
 assert.match(later,/^ACTIONS\(UPDATERECORD\(@P, @p\.Id, @Name, "done ""1"""\)\)$/);
 assert.throws(()=>compileActionFormula('=ACTIONS(WAIT(1, 0), SCREEN(edit))'),/SCREEN must run before WAIT/);
});

/** Databases whose transaction says when it is open: callouts and REPEAT waits must run outside. */
const records={list:async()=>({records:[],total:0}),get:async()=>({}),create:async()=>'',update:async()=>undefined,remove:async()=>undefined};
const serverCode=(source:string)=>{
 const code=compileActionFormula(source,'');
 return {actions:{tap:{data:true,reads:[],writes:[],ui:[],run:fn(code.js)}},recordSets:[]};
};

test('REPEAT waits with no transaction or page lock held',async()=>{
 const log:Array<{sql:string;open:boolean}>=[];
 const opened:boolean[]=[];
 const realTimeout=globalThis.setTimeout;
 let depth=0;
 const tracked={async transaction<T>(work:()=>Promise<T>){depth++;try{return await work();}finally{depth--;}},
  async query(sql:string){log.push({sql,open:depth>0});return {rows:[]};}};
 // The wait itself: note whether a transaction is open while it sleeps.
 (globalThis as {setTimeout:unknown}).setTimeout=((done:()=>void)=>{opened.push(depth>0);done();return 0;}) as never;
 try{
  const result=await executePageCodeAction({db:tracked as never,records:records as never},{tenant_id:'t',user_id:'u'},
   serverCode('=REPEAT(@ThisPage.A.Value = 1, FALSE, 2, 3)') as never,'tap',parsePageCodeRequest({sessionId:'s'}),'');
  assert.equal(result.ok,true);
 }finally{(globalThis as {setTimeout:unknown}).setTimeout=realTimeout;}
 assert.deepEqual(opened,[false,false],'two waits, both outside the transaction');
 assert.ok(log.filter(entry=>/advisory/.test(entry.sql)).every(entry=>entry.open),'the page lock is only taken inside a transaction');
});

test('CALLOUT runs after the transaction is rolled back (no DB connection or page lock held)',async()=>{
 let depth=0;
 const seen:boolean[]=[];
 const db={async transaction<T>(work:()=>Promise<T>){depth++;try{return await work();}finally{depth--;}},
  async query(){return {rows:[]};}};
 // The callout's first step (permission check) notes whether a transaction is open.
 const rbac={async require(){seen.push(depth>0);throw Error('no connector here');}};
 const result=await executePageCodeAction({db:db as never,records:records as never,rbac:rbac as never,namedCredentials:{} as never},
  {tenant_id:'t',user_id:'u'},serverCode("=CALLOUT('QR.Create', 'A', 1, AS(q))") as never,'tap',parsePageCodeRequest({sessionId:'s'}),'');
 assert.deepEqual(result,{ok:false,error:'no connector here',changes:[],state:{},effects:[],sets:{}});
 assert.deepEqual(seen,[false],'the callout ran once, outside the transaction');
});

test('names may come from a setting, a variable or nesting in every action that has one, as in Excel',async()=>{
 const {compileActionPlan}=await import('../../server/src/expression-engine/ActionFormulas.ts');
 const {convertFormula}=await import('../../server/src/go-converter/formula/convert.mjs');
 const setting='@ThisTenant.Company.Choice',nested='IF(TRUE, "one", "two")';
 const spots:Record<string,string>={
  CALLOUT:'CALLOUT(NAME & ".StartPayment", "Amount", 5, AS(r))',EMAIL:'EMAIL(NAME, "a", "b", "c")',SMS:'SMS(NAME, "a", "b")',
  WHATSAPP:'WHATSAPP(NAME, "a", "b")',PRINT:'PRINT(NAME, "x", NAME)',CREATEPDF:'CREATEPDF(NAME, "x", AS(r))',FLOW:'FLOW(NAME)',
  SCREEN:'SCREEN(NAME, popup, "x")',TAB:'SCREEN(Till, popup, "x", NAME, NAME)',RUNONPAGE:'RUNONPAGE(NAME, NAME)',
  PAGEVALUE:'PAGEVALUE(NAME, NAME, Value, 1)',PAIRDISPLAY:'PAIRDISPLAY(NAME)',PAIRGUEST:'PAIRGUEST(NAME, "x")',
  SIGNIN:'SIGNIN("a", "b", NAME)',GUESTLINK:'GUESTLINK(NAME, "x", AS(r))',DEVICE:'DEVICE(NAME, "Open")'};
 for(const [name,formula] of Object.entries(spots))for(const [from,value] of Object.entries({setting,nested,variable:'chosen'})){
  const source='ACTIONS(LET(chosen, "one"), '+formula.replaceAll('NAME',value)+')';
  for(const [engine,run] of [['plan',()=>compileActionPlan(source)],['page',()=>compileActionFormula(source,'')],
   ['GO',()=>convertFormula(source,{context:'action'})]] as const)
   assert.doesNotThrow(run,name+' from a '+from+' ('+engine+')');
 }
 // Typed names stay exactly as they were.
 assert.match(compileActionFormula('=PRINT(Receipt, "x")','').js,/\$\.ui\("PRINT", "Receipt", "x"\)/);
 assert.match(compileActionFormula('=SCREEN(Till, popup, "x", Pages, 2)','').js,/"SCREEN", "Till", "popup", "x", "Pages", "2"/);
 // A variable is its value, not a page called "chosen"; a blank setting says so.
 const said:unknown[][]=[];
 const run=compileActionFormula('=ACTIONS(LET(chosen, "Receipt"), PRINT(chosen, "x", "Front printer"))','');
 await fn(run.js)({ui:async(...args:unknown[])=>{said.push(args);}});
 assert.deepEqual(said,[['PRINT','Receipt','x','Front printer']]);
 assert.throws(()=>O.name('','Print Template'),/blank/);
 assert.throws(()=>O.name('a b','Print Template'),/Invalid/);
});
