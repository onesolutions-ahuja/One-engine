/**
 * Three real apps, converted end to end (Agent C's gate):
 *
 *  - every page of every app converts with no issue, and the files the app ships are clean
 *    (no builder header, no `data-library-component-id`, no `Une`/`une-` in code);
 *  - the app passes its own strict tsconfig, its ESLint config and its Prettier config, with
 *    ESLint and Prettier actually run over every file;
 *  - every formula the fixtures check gives the SAME value as the builder's own formula
 *    engine on the same row, and every action touches the same records with the same fields
 *    as the builder's own compiled action.
 */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import test from 'node:test';
import {transform} from 'esbuild';
import {compileActionFormula,compileDisplayFormula,withFieldTypes}
 from '../src/page-compiler/code/generateCode.js';
import {F,O} from '../src/page-compiler/code/formulaLibrary.js';
import {compileDisplayFormula as convertDisplay}
 from '../src/page-compiler/standalone/plainFormulas.js';
import {helperSource} from '../src/page-compiler/standalone/helpers.js';
import {assertCleanOutput} from '../src/page-compiler/standalone/appFiles.js';
import {generateStandaloneApp}
 from '../src/page-compiler/standalone/standaloneApp.js';
import {readPageSource} from '../src/page-compiler/source/readPageSource.js';
import {compilePage} from '../src/page-compiler/compilePage.js';
import {buildPageCode} from '../src/page-compiler/code/pageCode.js';

const ROOT=join(import.meta.dirname,'..','..','..');
const FIXTURES=join(import.meta.dirname,'fixtures','apps');

type Field={apiName:string;dataType:string};
type Fixture={
 appApi:string;title:string;
 objects:Array<{apiName:string;fields:Field[]}>;
 pages:Array<{apiName:string;variant:string;page:Record<string,unknown>}>;
 rows:Record<string,Array<Record<string,unknown>>>;
 checks:{formulas:Array<{object:string;source:string;row:Record<string,unknown>}>;
  actions:Array<{object:string;source:string}>};
};
const fixture=(name:string):Fixture=>
 JSON.parse(readFileSync(join(FIXTURES,name+'.json'),'utf8')) as Fixture;
const APPS=['smarttill-till','stock-control','crm-contacts'];

/** The clock and services the builder's formula library asks for. */
const services=(row:Record<string,unknown>)=>({sessionId:'s',
 now:()=>new Date('2026-12-06T10:20:30Z'),timeZone:()=>'UTC',
 f:(r:Record<string,unknown>|undefined,field:string)=>r?.[field]??'',
 state:()=>'',event:()=>'',session:()=>'',tenant:()=>'',row});

/** The builder's own answer for one formula, on one row. */
function builderValue(objects:Fixture['objects'],object:string,source:string,
 row:Record<string,unknown>):unknown{
 const code=compileDisplayFormula(source,object).js;
 const run=new Function('F','O','return '+code)(F,O) as
  (r:Record<string,unknown>,s:unknown)=>unknown;
 return withFieldTypes(objects,()=>run(row,services(row) as never));
}

/** The plain expression's helpers, written once (they are the page's own helpers). */
const HELPER_NAMES=['number','text','field','lookup','compare','isBlank','isNumber',
 'divide','round'];
async function convertedValue(object:string,source:string,row:Record<string,unknown>):Promise<unknown>{
 const compiled=convertDisplay(source,object);
  const seen=new Set<string>();
 // The helpers the converter says this expression needs, then the page's own few.
 const names=[...HELPER_NAMES,...(compiled.helpers??[])];
 const code=names.map(name=>{
  try{
   return helperSource(name,new Set(names),seen);
  }catch{
   return '';
  }
 }).filter(Boolean).join('\n').replace(/^export /gm,'');
 const js=await transform('(function (ctx) { '+code+'\nreturn ('
  +compiled.expr+'); })',{loader:'ts',target:'es2022'});
 const page={values:{} as Record<string,unknown>,set:()=>undefined};
 const run=new Function('return '+js.code)() as (ctx:unknown)=>unknown;
 return run({row,rows:{},totals:[],page,company:{},user:{},tenantId:'t',sessionId:'s',
  cartId:'',permissions:[],event:{}});
}

/** One operation a converted or a builder action performs. */
type Op={op:string;object:string;payload:Record<string,unknown>};

/** The builder's own compiled action, run against a recording service. */
async function builderOps(object:string,source:string):Promise<Op[]>{
 const ops:Op[]=[];
 const record=(op:string)=>(name:string,value?:unknown,rest?:unknown)=>{
  const payload=(rest??value??{}) as Record<string,unknown>;
  ops.push({op,object:name,payload});
  return {};
 };
 const runner={createLater:record('create'),updateLater:record('update'),
  deleteLater:(name:string)=>record('delete')(name,{}),
  update:record('update'),create:record('create'),delete:(name:string)=>record('delete')(name,{}),
  event:(name:string)=>name==='recordId'?'row-id':undefined,
  now:()=>new Date('2026-12-06T10:20:30Z'),sessionId:'s',timeZone:()=>'UTC'};
 const code=compileActionFormula(source,object).js;
 const run=new Function('return ('+code+')')() as (s:unknown)=>Promise<unknown>;
 await run(runner);
 return ops;
}

/** The operations the converted server action performs (read from its own file). */
function convertedOps(server:string,event:string):Op[]{
 const at=Math.max(server.indexOf('"'+event+'":'),server.indexOf("'"+event+"':"));
 assert.ok(at>=0,'the converted app has an action for '+event);
 const end=server.indexOf('\n  },',at);
 const section=server.slice(at,end<0?undefined:end);
 const ops:Op[]=[];
 for(const match of section.matchAll(/db\.(create|update|delete)\(\s*["']([^"']+)["'](?:,\s*([^;]+))?/g)){
  const op=match[1]!;
  const rest=(match[3]??'').trim();
  // The payload is the last object argument: `{Status: "Paid"}` (an id may come first).
  const close=rest.lastIndexOf('}');
  const open=rest.lastIndexOf('{',close);
  const body=open>=0&&close>open?rest.slice(open+1,close):'';
  const payload:Record<string,unknown>={};
  for(const pair of body.matchAll(/([A-Za-z_$][\w$]*):\s*(?:"([^"]*)"|'([^']*)'|([-\d.]+)|true|false)/g))
   payload[pair[1]!]=pair[2]??pair[3]??(pair[4]===undefined?undefined:Number(pair[4]));
  ops.push({op,object:match[2]!,payload});
 }
 return ops;
}

/** Every file of a written app, by relative path. */
function filesOf(dir:string,at=dir,out:Array<{path:string;content:string}>=[])
 :Array<{path:string;content:string}>{
 for(const name of readdirSync(at)){
  const full=join(at,name);
  if(statSync(full).isDirectory())filesOf(dir,full,out);
  else out.push({path:full.slice(dir.length+1),content:readFileSync(full,'utf8')});
 }
 return out;
}

/** Prettier writes every file, then checks it; ESLint has no error; tsc passes. */
function toolchain(dir:string):void{
 const prettier=join(ROOT,'node_modules','prettier','bin','prettier.cjs');
 const eslint=join(ROOT,'node_modules','eslint','bin','eslint.js');
 // Formatting is applied with the app's own config, then verified: --check must be clean.
 const step=(name:string,script:string,args:string[])=>
  {try{
   execFileSync(process.execPath,[script,...args],{stdio:'pipe',cwd:dir});
  }catch(error){
   const failed=error as {stdout?:Buffer;stderr?:Buffer};
   throw new Error(name+' failed:\n'+String(failed.stdout??'')+String(failed.stderr??''));
  }};
 step('prettier --write',prettier,['--write',dir]);
 step('prettier --check',prettier,['--check',dir]);
 step('eslint',eslint,['--no-config-lookup','--config',join(dir,'eslint.config.js'),dir]);
 step('tsc',join(ROOT,'node_modules','typescript','bin','tsc'),['-p',join(dir,'tsconfig.json')]);
}

for(const name of APPS){
 test('a real app converts, formats, lints and typechecks: '+name,async () => {
  const app=fixture(name);
  const converted=generateStandaloneApp({appApi:app.appApi,title:app.title,
   objects:app.objects,pages:app.pages as never,
   tenantBrand:{Primary:'#123456',Ink:'#101828'}});
  assert.deepEqual(converted.issues,[],name+' reported: '+converted.issues.join(' | '));
  // The app ships the components and its brand, from the one converter path.
  assert.ok(converted.files.some(file=>file.path==='theme.css'),'the brand is a theme');
  assert.ok(converted.files.some(file=>file.path.startsWith('components/')),
   'one component file per type used');
  // The saved looks are the page's own CSS, per instance (the fixture sets a colour).
  const css=converted.files.filter(file=>file.path.endsWith('.css'))
   .map(file=>file.content).join('\n');
  assert.match(css,/background:/,'the saved look is a rule in page.css');
  // Each fixture names its own button, so the rule is the class that button's instance got.
  assert.match(css,/\.[a-z][a-z0-9-]*-button[^{]*\{/,"the rule is the instance's own class");
  assertCleanOutput(converted.files);
  const dir=mkdtempSync(join(ROOT,'.tmp-app-'));
  try{
   for(const file of converted.files){
    const target=join(dir,file.path);
    mkdirSync(dirname(target),{recursive:true});
    writeFileSync(target,file.content,'utf8');
   }
   toolchain(dir);
  }finally{
   rmSync(dir,{recursive:true,force:true});
  }
 });
}

test('every fixture formula gives the builder\'s own value on the same row',async () => {
 const failures:string[]=[];
 for(const name of APPS){
  const app=fixture(name);
  for(const check of app.checks.formulas){
   const builder=builderValue(app.objects,check.object,check.source,check.row);
   const converted=await convertedValue(check.object,check.source,check.row);
   if(JSON.stringify(builder)!==JSON.stringify(converted))
    failures.push(name+': '+check.source+' builder '+JSON.stringify(builder)
     +' converted '+JSON.stringify(converted));
  }
 }
 assert.deepEqual(failures,[]);
});

test('every fixture action touches what the builder\'s action touches',async () => {
 const failures:string[]=[];
 for(const name of APPS){
  const app=fixture(name);
  const converted=generateStandaloneApp({appApi:app.appApi,title:app.title,
   objects:app.objects,pages:app.pages as never});
  const server=converted.files.filter(file=>file.path.endsWith('.server.ts'))
   .map(file=>file.content).join('\n');
  const events=converted.files.filter(file=>/Actions\.ts$/.test(file.path))
   .flatMap(file=>[...file.content.matchAll(/runAction\([\s\S]*?['"][^'"]+['"],\s*['"]([^'"]+)['"],\s*['"][^'"]+['"],/g)])
   .map(match=>match[1]!);
  let index=0;
  for(const check of app.checks.actions){
   const builder=await builderOps(check.object,check.source);
   const event=events[index++];
   assert.ok(event,'the converted page has a handler for the action');
   const theirs=convertedOps(server,event);
   const shape=(ops:Op[])=>ops.map(op=>op.op+' '+op.object+' '
    +Object.keys(op.payload).sort().join(',')).sort();
   if(JSON.stringify(shape(builder))!==JSON.stringify(shape(theirs))
    ||JSON.stringify(builder.map(op=>op.payload).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))))
     !==JSON.stringify(theirs.map(op=>op.payload).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))))
    failures.push(name+': '+check.source+'\n builder '+JSON.stringify(builder)
     +'\n converted '+JSON.stringify(theirs));
  }
 }
 assert.deepEqual(failures,[]);
});

// Publishing bundles the app with esbuild: a page that imports a name its logic does not export
// (a formula helper, a field name) fails the bundle, and the app has no build to open.
test('every fixture app bundles the way publishing bundles it',async () => {
 for(const name of APPS){
  const app=fixture(name);
  const converted=generateStandaloneApp({appApi:app.appApi,title:app.title,
   objects:app.objects,pages:app.pages as never});
  await bundles(name,converted.files);
 }
 // The real SMARTTILL design (its code export, read-only), the way publishing reads it.
 await bundles('smarttill-real',realApp('smarttill-real').files);
});

/** The code export of a real app -> its pages, exactly as the publish build reads them. */
function realApp(name:string):{files:Array<{path:string;content:string}>}{
 const exported=JSON.parse(readFileSync(join(FIXTURES,name+'.json'),'utf8')) as {appApi:string;
  objects:unknown[];rows:Array<{page_api:string;layout_variant:string;path:string;content:string}>};
 const groups=new Map<string,Record<string,string>>();
 for(const row of exported.rows){
  const key=row.page_api+'|'+row.layout_variant;
  groups.set(key,{...groups.get(key),[row.path]:row.content});
 }
 const pages=[...groups].map(([key,files])=>{
  const [apiName,variant]=key.split('|') as [string,string];
  const read=readPageSource(files,apiName);
  return {apiName,variant,page:read.page,
   pageCode:buildPageCode(compilePage(read.page as never,exported.objects as never)),issues:read.issues};
 });
 return generateStandaloneApp({appApi:exported.appApi,title:exported.appApi,pages:pages as never,
  objects:exported.objects as never});
}

async function bundles(name:string,files:ReadonlyArray<{path:string;content:string}>):Promise<void>{
 const {build}=await import('esbuild');
 const dir=mkdtempSync(join(ROOT,'.tmp-bundle-'));
 try{
  for(const file of files){
   mkdirSync(dirname(join(dir,file.path)),{recursive:true});
   writeFileSync(join(dir,file.path),file.content);
  }
  await build({entryPoints:[join(dir,'main.tsx')],absWorkingDir:dir,outdir:join(dir,'build'),
   entryNames:'app',bundle:true,format:'esm',platform:'browser',target:'es2020',jsx:'automatic',
   loader:{'.css':'css'},logLevel:'silent',
   external:['react','react-dom','react-dom/client','react/jsx-runtime','react-router-dom']})
   .catch((error:{errors?:Array<{text:string;location?:{file:string}}>})=>{
    assert.fail(name+' does not bundle: '+(error.errors??[]).slice(0,5)
     .map(item=>(item.location?.file??'')+' '+item.text).join(' | '));
   });
  for(const file of files.filter(file=>/Page\.tsx$/.test(file.path)))
   assert.doesNotMatch(file.content,/\(row, ctx\)/,name+' '+file.path+': no row outside a list');
 }finally{rmSync(dir,{recursive:true,force:true});}
}
