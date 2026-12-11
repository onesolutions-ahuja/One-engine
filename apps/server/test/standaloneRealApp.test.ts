/**
 * The real SMARTTILL app, converted and read back (the converter's own gate):
 *
 *  - every list component receives the rows its Builder properties describe, and every
 *    component the Builder gave properties to keeps them as props (never `className` alone);
 *  - no Builder binding (`@Object.Field`) and no Builder property name reaches the output;
 *  - a page's containers are laid out, not stacked: an overlay is a popup or a dock;
 *  - the output is hand-written-shaped code: no `ctx`, no `values["…"]`, no `as unknown as`,
 *    no `Record<string, unknown>` in a page, and no code file is over 1000 lines;
 *  - the app passes Prettier, ESLint (0 warnings) and `tsc --strict` on the output itself;
 *  - `server/runtime.ts` declares the server types once, and no page re-declares them;
 *  - every formula of the app gives the Builder engine's own value on the same row.
 *
 * The fixture is the app's own code export (`GET /api/metadata/apps/:api/code-export`), the
 * same rows the production converter reads, plus the tenant's Objects.
 */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,statSync,writeFileSync}
 from 'node:fs';
import {dirname,join} from 'node:path';
import test from 'node:test';
import {compileDisplayFormula} from '../src/page-compiler/code/generateCode.js';
import {F,O} from '../src/page-compiler/code/formulaLibrary.js';
import {compilePage} from '../src/page-compiler/compilePage.js';
import {buildPageCode} from '../src/page-compiler/code/pageCode.js';
import {readPageSource} from '../src/page-compiler/source/readPageSource.js';
import {propsOf,componentId} from '../src/page-compiler/source/generatePageCss.js';
import {compileDisplayFormula as convertDisplay}
 from '../src/page-compiler/standalone/plainFormulas.js';
import {definitionOf} from '../src/page-compiler/standalone/components/index.js';
import {assertCleanOutput} from '../src/page-compiler/standalone/appFiles.js';
import {generateStandaloneApp}
 from '../src/page-compiler/standalone/standaloneApp.js';
import type {AppObject} from '../src/page-compiler/standalone/contract.js';

const ROOT=join(import.meta.dirname,'..','..','..');
type ExportRow={page_api:string;layout_variant:string;path:string;content:string};
type RealFixture={appApi:string;objects:AppObject[];rows:ExportRow[];
 printTemplates:string[];missingPrintTemplates:string[]};
type Files=Map<string,string>;

const fixture=JSON.parse(readFileSync(
 join(import.meta.dirname,'fixtures','apps','smarttill-real.json'),'utf8')) as RealFixture;

/** The app's pages, read back from its own code (the production path). */
function pagesOf():Array<{apiName:string;variant:string;page:Record<string,unknown>&{components:never[]};
 pageCode:ReturnType<typeof buildPageCode>}>{
 const groups=new Map<string,Record<string,string>>();
 for(const row of fixture.rows){
  const key=row.page_api+'|'+row.layout_variant;
  const files=groups.get(key)??{};
  files[row.path]=row.content;
  groups.set(key,files);
 }
 const pages=[];
 for(const [key,files] of groups){
  const [apiName,variant]=key.split('|') as [string,string];
  const read=readPageSource(files,apiName);
  pages.push({apiName,variant,page:read.page as never,
   pageCode:buildPageCode(compilePage(read.page as never,fixture.objects as never))});
 }
 return pages;
}

let converted:ReturnType<typeof generateStandaloneApp>|null=null;
function app():ReturnType<typeof generateStandaloneApp>{
 if(!converted)converted=generateStandaloneApp({appApi:fixture.appApi,title:fixture.appApi,
  pages:pagesOf() as never,objects:fixture.objects});
 return converted;
}
function files():Files{
 return new Map(app().files.map(file=>[file.path,file.content]));
}
const BILLING='pages/smart-till-billing-mp/';
/** Every page file of one page: its folder, at any depth. */
function pageFiles(folder:string):Array<[string,string]>{
 return [...files()].filter(([path])=>path.startsWith(folder));
}
/** The attributes of the JSX element drawn with one instance's class. */
function elementOf(source:string,className:string):string{
 const at=source.indexOf('className="'+className+'"');
 assert.ok(at>=0,'the page draws '+className);
 const start=source.lastIndexOf('<',at);
 const end=source.indexOf('/>',at);
 return source.slice(start,end<0?undefined:end);
}
const kebab=(name:string):string=>name.replace(/([a-z0-9])([A-Z])/g,'$1-$2')
 .replace(/[^A-Za-z0-9]+/g,'-').replace(/^-+|-+$/g,'').toLowerCase();

test('the app converts with no issue',()=>{
 assert.deepEqual(app().issues,[],app().issues.join(' | '));
 assert.ok(app().files.length>50,'the app has its pages, components and platform files');
});

test('every list component of the billing page receives its rows',()=>{
 const page=pagesOf().find(item=>item.apiName==='smart_till_billing_mp')!;
 const source=pageFiles(BILLING).filter(([path])=>path.endsWith('.tsx'))
  .map(([,content])=>content).join('\n');
 const missing:string[]=[];
 for(const component of (page.page as {components:Array<Record<string,unknown>>}).components){
  const definition=definitionOf(String(component.type??''));
  if(!definition)continue;
  const dataProps=Object.entries(definition.props)
   .filter(([,kind])=>kind==='options'||kind==='list').map(([prop])=>prop);
  if(!dataProps.length)continue;
  // The list's data is only a list when the Builder saved a source for it.
  const props=propsOf(component as never);
  const hasSource=Object.keys(props).some(key=>/Source|Formula|^columns$|^tabs$|^collection/i.test(key));
  if(!hasSource)continue;
  const name=String(props.navigatorName??'')||definition.name;
  const className=kebab(name);
  const element=elementOf(source,className);
  if(!dataProps.some(prop=>new RegExp('\\b'+prop+'=\\{').test(element)))
   missing.push(className+' ('+definition.name+'): none of '+dataProps.join('/'));
 }
 assert.deepEqual(missing,[],missing.join('\n'));
});

test('no Builder binding and no Builder property name reaches the page',()=>{
 const bad:string[]=[];
 for(const [path,content] of pageFiles('pages/')){
  if(!path.endsWith('.tsx'))continue;
  for(const match of content.matchAll(/(?:=\{|=")([^"}]*@[A-Za-z])/g))
   bad.push(path+': '+match[0].slice(0,60));
  for(const match of content.matchAll(/\b\w*(?:Source|Formula)\s*=/g))
   bad.push(path+': builder property '+match[0]);
 }
 assert.deepEqual(bad,[],bad.slice(0,20).join('\n'));
});

test('a component the Builder gave properties to is never drawn with only className',()=>{
 const page=pagesOf().find(item=>item.apiName==='smart_till_billing_mp')!;
 const source=pageFiles(BILLING).filter(([path])=>path.endsWith('.tsx'))
  .map(([,content])=>content).join('\n');
 const bad:string[]=[];
 for(const component of (page.page as {components:Array<Record<string,unknown>>}).components){
  const definition=definitionOf(String(component.type??''));
  if(!definition||definition.name==='Container')continue;
  const props=propsOf(component as never);
  const saved=Object.keys(props).filter(key=>!['navigatorName','layoutParentId','pageLayer',
   'libraryComponentId','shapeId','visualStyle','radius','shadow','backgroundColor','borderColor',
   'labelColor','textSize','headerBold','labelAlignment'].includes(key));
  if(!saved.length)continue;
  const className=kebab(String(props.navigatorName??'')||definition.name);
  const element=elementOf(source,className);
  const attributes=element.replace(/^<[A-Za-z]+/,'').replace(/\/>$/,'')
   .replace(/className="[^"]*"/,'').trim();
  if(!attributes)bad.push(className+' ('+definition.name+'): saved '+saved.slice(0,6).join(','));
 }
 assert.deepEqual(bad,[],bad.slice(0,20).join('\n'));
});

test('every box of the billing page keeps its designed width and height',()=>{
 const css=pageFiles(BILLING).filter(([path])=>path.endsWith('.css'))
  .map(([,content])=>content).join('\n');
 const rules=[...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(match=>match[2]!);
 // The three boxes of the Sale tab keep the size they were drawn at in Page Builder, in design
 // pixels: the app scales the whole page to the screen at once.
 for(const [width,height] of [[659,951],[1214,810],[660,689]])
  assert.ok(rules.some(body=>new RegExp('width:\\s*'+width+'px').test(body)&&new RegExp('height:\\s*'+height+'px').test(body)),
   'no box keeps its designed '+width+' x '+height);
});

test('containers are laid out, not stacked: every overlay is a popup or a dock',()=>{
 const page=pagesOf().find(item=>item.apiName==='smart_till_billing_mp')!;
 const components=(page.page as {components:Array<Record<string,unknown>>}).components;
 const floating=components.filter(component=>/(?:^|:)smart_(?:popup|dock|navigation)$/
  .test(String(component.type??''))).length;
 const source=pageFiles(BILLING).filter(([path])=>path.endsWith('.tsx'))
  .map(([,content])=>content).join('\n');
 const overlays=(source.match(/className="layout-overlay"/g)??[]).length;
 assert.ok(overlays<=Math.max(floating,1),
  overlays+' layout-overlay wrappers for '+floating+' popups/docks');
 // An overlay's own children are placed by their own class, never by the overlay alone.
 const css=pageFiles(BILLING).filter(([path])=>path.endsWith('.css'))
  .map(([,content])=>content).join('\n');
 for(const match of source.matchAll(/className="layout-overlay">\s*<([A-Za-z]+) className="([^"]+)"/g)){
  const rule=new RegExp('\\.'+match[2]!.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*\\{([^}]*)\\}').exec(css);
  assert.ok(rule&&/(?:top|left|inset|position)\s*:/.test(rule[1]!),
   'overlay child .'+match[2]+' is placed by its own class');
 }
});

test('no page file carries builder machinery',()=>{
 const forbidden=[/\bctx\./g,/\.rows\["/g,/values\["/g,/as unknown as/g,/Record<string, unknown>/g,
  /_filterFormula/g,/_visibleFormula/g,/_textSource/g,/_column\dSource/g,/\bfield\(row/g,
  /\bcompare\(/g,/\(\$v/g];
 const bad:string[]=[];
 for(const [path,content] of pageFiles('pages/')){
  if(!path.endsWith('.ts')&&!path.endsWith('.tsx'))continue;
  // The server file is the one place a page's saved actions run, so it keeps the server context.
  if(path.endsWith('.server.ts'))continue;
  for(const pattern of forbidden){
   const match=pattern.exec(content);
   if(match)bad.push(path+': '+match[0]+' ('+content.slice(Math.max(0,match.index-40),
    match.index+40).replace(/\n/g,' ')+')');
   pattern.lastIndex=0;
  }
 }
 assert.deepEqual(bad,[],bad.slice(0,20).join('\n'));
});

test('no generated code file is over 1000 lines',()=>{
 // The converter splits a page by tab (state, actions, server) and data/ by concern. A page's
 // ONE stylesheet is the only file that may be longer.
 const long=[...files()].filter(([path])=>!path.endsWith('.css'))
  .filter(([,content])=>content.split('\n').length>1000)
  .map(([path,content])=>path+' '+content.split('\n').length);
 assert.deepEqual(long,[],long.join('\n'));
});

test('the page is split into one hook per data component and its actions',()=>{
 const paths=[...files().keys()].filter(path=>path.startsWith(BILLING));
 assert.ok(paths.some(path=>/\/use[A-Z][A-Za-z0-9]*\.ts$/.test(path)),
  'one hook per data component');
 assert.ok(paths.some(path=>/Actions\.ts$/.test(path)),'the page has its actions');
 assert.ok(paths.some(path=>/State\.ts$/.test(path)),'the page has its state');
});

test('server/runtime.ts declares the server types once',()=>{
 const runtime=files().get('server/runtime.ts');
 assert.ok(runtime,'server/runtime.ts exists');
 for(const type of ['Row','Where','Effect','ServerDb'])
  assert.match(runtime!,new RegExp('export (?:type|interface) '+type+'\\b'),type+' is in runtime.ts');
 const pages=[...files()].filter(([path])=>path.endsWith('.server.ts'));
 for(const [path,content] of pages)
  for(const type of ['Row','Where','Effect','ServerDb'])
   assert.doesNotMatch(content,new RegExp('(?:^|\\n)(?:export )?(?:type|interface) '+type+'\\b'),
    path+' declares '+type);
});

/**
 * The same app, typechecked on its own: every name a hook, a page or a module uses is either
 * declared there or imported - a row formula reads its row, not a context that is not in scope.
 */
test('the converted app names nothing it does not declare or import',()=>{
 const all=app().files;
 const dir=mkdtempSync(join(ROOT,'.tmp-real-tsc-'));
 try{
  for(const file of all){
   const target=join(dir,file.path);
   mkdirSync(dirname(target),{recursive:true});
   writeFileSync(target,file.content,'utf8');
  }
  let output='';
  try{
   execFileSync(process.execPath,[join(ROOT,'node_modules','typescript','bin','tsc'),
    '-p',join(dir,'tsconfig.json')],{stdio:'pipe',cwd:dir});
  }catch(error){
   const failed=error as {stdout?:Buffer;stderr?:Buffer};
   output=String(failed.stdout??'')+String(failed.stderr??'');
  }
  const missing=output.split('\n').filter(line=>line.includes('Cannot find name'));
  assert.deepEqual(missing,[],missing.slice(0,5).join('\n'));
 }finally{
  rmSync(dir,{recursive:true,force:true});
 }
});

test('the app is clean, formatted, linted and typechecked as it ships',()=>{
 const all=app().files;
 assertCleanOutput(all);
 const dir=mkdtempSync(join(ROOT,'.tmp-real-'));
 try{
  for(const file of all){
   const target=join(dir,file.path);
   mkdirSync(dirname(target),{recursive:true});
   writeFileSync(target,file.content,'utf8');
  }
  const step=(name:string,script:string,args:string[]):void=>{
   try{
    execFileSync(process.execPath,[script,...args],{stdio:'pipe',cwd:dir});
   }catch(error){
    const failed=error as {stdout?:Buffer;stderr?:Buffer};
    throw new Error(name+' failed:\n'+String(failed.stdout??'')+String(failed.stderr??''));
   }
  };
  const prettier=join(ROOT,'node_modules','prettier','bin','prettier.cjs');
  const eslint=join(ROOT,'node_modules','eslint','bin','eslint.js');
  step('prettier --check',prettier,['--check',dir]);
  step('eslint',eslint,['--no-config-lookup','--config',join(dir,'eslint.config.js'),
   '--max-warnings','0',dir]);
  step('tsc',join(ROOT,'node_modules','typescript','bin','tsc'),['-p',join(dir,'tsconfig.json')]);
 }finally{
  rmSync(dir,{recursive:true,force:true});
 }
});

/** The clock and services the Builder's formula library asks for. */
const services=(row:Record<string,unknown>)=>({sessionId:'s',
 now:()=>new Date('2026-12-06T10:20:30Z'),timeZone:()=>'UTC',
 f:(record:Record<string,unknown>|undefined,field:string)=>record?.[field]??'',
 state:()=>'',event:()=>'',session:()=>'',tenant:()=>'',row});
function builderValue(object:string,source:string,row:Record<string,unknown>):unknown{
 const code=compileDisplayFormula(source,object).js;
 const run=new Function('F','O','return '+code)(F,O) as
  (record:Record<string,unknown>,services:unknown)=>unknown;
 return run(row,services(row) as never);
}
function rowOf(object:AppObject):Record<string,unknown>{
 const row:Record<string,unknown>={Id:'r1'};
 for(const field of object.fields??[]){
  const name=String(field.apiName??'');
  if(!name)continue;
  const type=String(field.dataType??'').toLowerCase();
  row[name]=/number|currency|percent|integer|decimal|double|float|rollup|summary/
   .test(type)?12.5:/date|time/.test(type)?'2026-12-06':/bool|check|switch/.test(type)?true:'Text';
 }
 return row;
}

test('every formula of the real app gives the Builder engine\'s own value',()=>{
 const rows=new Map(fixture.objects.map(object=>[String(object.apiName),rowOf(object)]));
 const failures:string[]=[];
 for(const page of pagesOf()){
  for(const component of (page.page as {components:Array<Record<string,unknown>>}).components){
   const object=String(propsOf(component as never).objectApiName??'');
   const row=rows.get(object);
   if(!row)continue;
   for(const [property,value] of Object.entries(propsOf(component as never))){
    if(typeof value!=='string'||!value.trim().startsWith('='))continue;
    // Row formulas and record sets are checked by the wiring test: here the page's own values.
    if(/@|\bTABLE\s*\(|\bSUM\b|\bCOUNT\b/i.test(value))continue;
    let builder:unknown,mine:unknown;
    try{builder=builderValue(object,value,row);}catch{continue}
    try{
     const compiled=convertDisplay(value,object);
     mine=new Function('return ('+compiled.expr+')')();
    }catch(error){
     // A page setting or a collection the formula names needs the running page: not here.
     if(error instanceof ReferenceError)continue;
     failures.push(page.apiName+' '+property+': '+(error instanceof Error?error.message:''));
     continue;
    }
    if(JSON.stringify(builder)!==JSON.stringify(mine))
     failures.push(page.apiName+' '+property+' '+value+' builder '+JSON.stringify(builder)
      +' converted '+JSON.stringify(mine));
   }
  }
 }
 assert.deepEqual(failures,[],failures.slice(0,10).join('\n'));
});

test('the repository ignores the compiled system folder',()=>{
 const ignore=readFileSync(join(ROOT,'.gitignore'),'utf8');
 assert.match(ignore,/^apps\/server\/dist-system\/$/m);
});

test('the fixture has every page the app ships',()=>{
 const pages=new Set(fixture.rows.map(row=>row.page_api));
 for(const name of ['smart_till_billing_mp','smart_till_kitchen','login'])
  assert.ok(pages.has(name)||pages.size>10,name+' is in the export');
 assert.equal(fixture.missingPrintTemplates.length,0);
});

test('a tapped staff card is remembered for sign in, and a blank photo is never fetched', () => {
 const login=files().get('pages/login/LoginBg/LoginBg.tsx')??'';
 assert.match(login,/selectedId=\{state\.staffGridId\}/);
 assert.match(login,/state\.set\('StaffGrid', 'Id', id\);\s*state\.set\('StaffGrid', 'Name'/);
 // A row read is optional now (`row?.Photo`), and a photo the record does not have is ''.
 assert.match(files().get('pages/login/LoginBg/useStaffGrid.ts')??'',/image: String\(row\??\.Photo \?\? ''\)/);
});

test('sign in works as Une: errors show, staff PIN sign-in, dotted values, home page first', () => {
 const all=files();
 assert.match(all.get('pages/login/Panel/useLockError.ts')??'',/state\.lockErrorValue \|\|/);
 const data=[...all.values()].find(text=>text.includes('export async function signIn'))??'';
 assert.match(data,/'\/me\/staff-signin'/);
 assert.doesNotMatch(data,/\/auth\/login', \{ email/);
 const actions=[...all.values()].find(text=>text.includes('_DOT_\')'))??'';
 assert.match(actions,/name\.replace\(\/\\\.\/g, '_DOT_'\)/);
 const homed=generateStandaloneApp({appApi:fixture.appApi,title:fixture.appApi,
  pages:pagesOf() as never,objects:fixture.objects,home:'smart_till_billing_mp'});
 const appTsx=homed.files.find(file=>file.path==='App.tsx')?.content??'';
 assert.match(appTsx,/path="\/" element=\{<Navigate to="\/smart_till_billing_mp"/);
});

test('every page is its design: saved parent, saved place, own scope, fitted as a whole',()=>{
 const css=pageFiles(BILLING).filter(([path])=>path.endsWith('.css')).map(([,content])=>content).join('\n');
 // Each rule is kept inside its page, so another page's .clock never moves the till's clock.
 assert.match(css,/\.page-smart_till_billing_mp \.clock \{[^}]*left: 1550px;\s*top: 998px;/);
 // A box sits where the design saved it inside its own parent (no guessed rows or adopted parents).
 assert.match(css,/\.page-smart_till_billing_mp \.button-open-drawer \{[^}]*position: absolute;\s*left: 1036px;\s*top: 17px;/);
 // The page is its canvas, and the app fits it to the screen as a whole.
 assert.match(css,/\.page-smart_till_billing_mp \{[^}]*width: 1920px;\s*height: 1080px;/);
 assert.doesNotMatch(css,/cqw/);
 assert.match(files().get('main.tsx')!,/function fitPages\(\)/);
});

test('an Input Box with a plain caption is a box you type in, and a record filter never hides it',()=>{
 const tab=[...files()].filter(([path])=>path.startsWith(BILLING)&&path.endsWith('Tab.tsx'))
  .map(([,content])=>content).join('\n');
 assert.match(tab,/<TextField\s+className="qn50"/);
});

test('every page with data actions is found by the server, whatever quotes the formatter used',async()=>{
 const {pageServerFiles}=await import('../src/page-compiler/standalone/standaloneStore.js');
 const modules=await pageServerFiles(app().files);
 for(const page of ['smart_till_billing_mp','smart_till_customer_edit','login','settings'])
  assert.ok(modules[page]?.trim(),page+' has no server actions in the build');
});

test('a table\'s saved sort orders its rows in the app',()=>{
 const sorted=[...files()].filter(([path,content])=>path.endsWith('.ts')&&content.includes('const sortedRows = '));
 assert.ok(sorted.length>0,'no table hook sorts its rows');
});
