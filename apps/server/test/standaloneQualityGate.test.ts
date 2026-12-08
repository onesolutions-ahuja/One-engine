/**
 * The quality gate of the converter (Agent C): what must hold for EVERY app and every
 * component type, not only for one.
 *
 *  - every component library the builder offers has a plain element and a page that draws;
 *  - every formula of formulaDictionary.ts has a plain version;
 *  - a converted app passes a strict typecheck (the app's own tsconfig, `tsc --noEmit`);
 *  - no app carries a builder header, a builder id or the word Une;
 *  - the clean-output helpers report builder words with file and line (merged here
 *    from standaloneCleanOutput.test.ts), and every `$.` function has a plain
 *    version (merged here from standaloneCoverage.test.ts).
 *  - a page's rows are typed by the app's models, not by `Record<string, unknown>`.
 */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {FORMULA_DICTIONARY} from '../src/page-compiler/code/formulaDictionary.js';
import type {PageComponentLike} from '../src/page-compiler/source/generatePageSource.js';
import {AGGREGATE_METHODS} from '../src/page-compiler/code/generateCode.js';
import {PLAIN_SCOPES,componentCoverage,missingFormulas,plainFormulaSupport}
 from '../src/page-compiler/standalone/coverage.js';
import {PLAIN_DATA_STEPS} from '../src/page-compiler/standalone/plainFormulas.js';
import {PLAIN_COMPONENTS} from '../src/page-compiler/standalone/tags.js';
import {assertCleanOutput,builderWordsIn,cleanGeneratedFile}
 from '../src/page-compiler/standalone/appFiles.js';
import {generateStandaloneApp}
 from '../src/page-compiler/standalone/standaloneApp.js';

const ROOT=fileURLToPath(new URL('../../../',import.meta.url));
const read=(...parts:string[]):string=>readFileSync(join(ROOT,...parts),'utf8');

/** Every component library the builder offers: the manifest, and the folders themselves. */
function componentLibraries():string[]{
 const manifest=JSON.parse(read('apps/web/src/component-libraries/manifest.json')) as
  {components?:string[]};
 const names=new Set<string>();
 for(const entry of manifest.components??[])names.add(String(entry).split('/')[0]!);
 for(const entry of readdirSync(join(ROOT,'apps/web/src/component-libraries')))
  if(entry.startsWith('smart_'))names.add(entry);
 return [...names].sort();
}

/** The properties a component of that kind needs to draw at all (an image with no source). */
const PROPS:Readonly<Record<string,Record<string,unknown>>>={
 image:{imageSource:'https://example.test/picture.png'},
 video:{videoSource:'https://example.test/film.mp4'},
 icon:{iconName:'star'},
 toggle:{on:true},
 textbox:{placeholder:'Search'},
 table:{textSource:'=TABLE(Cart, @Cart.Name)'},
 cart:{},
 line_items:{},
 card_grid:{},
 ticket_board:{},
 id_card:{},
 dock:{dockItem1Label:'Home',dockItem1Visible:true,
  actionFlows:{dockItem1:{formula:'=SCREEN(billing)'}}},
 numpad:{},
 keyboard:{},
 tabs:{tabs:['One','Two']},
 qr:{qrValue:'https://example.test/code'},
 chart:{chartType:'bar'},
 calendar:{},
 paired_screens:{}
};

const componentOf=(library:string):PageComponentLike=>({
 id:'c-'+library,type:library,position:{x:20,y:20,width:200,height:60},
 properties:{label:'Pay',objectApiName:'Cart',...PROPS[library.replace(/^smart_/,'')]}
});

const pageOf=(components:PageComponentLike[],extra:Record<string,unknown>={})=>
 ({apiName:'billing',variant:'Desktop',
  page:{components,canvasWidth:1200,canvasHeight:800,...extra},
  pageCode:{actions:[],recordSets:[],formulas:[]} as never});

const objects=[{apiName:'Cart',fields:[{apiName:'Status',dataType:'picklist'},
 {apiName:'Total',dataType:'currency'},{apiName:'Paid',dataType:'boolean'}]}];

test('every component library the builder offers is drawn by the converted app', () => {
 const libraries=componentLibraries();
 const coverage=componentCoverage(libraries);
 assert.deepEqual(coverage.missing,[],'No plain element for: '+coverage.missing.join(', '));
 assert.ok(libraries.length>=30,'the builder offers '+libraries.length+' libraries');
 for(const library of libraries){
  const app=generateStandaloneApp({appApi:'shop',title:'Shop',objects,
   pages:[pageOf([componentOf(library)])]});
  assert.deepEqual(app.issues,[],library+' reported: '+app.issues.join(' | '));
  const page=app.files.find(file=>file.path==='pages/billing/BillingPage.tsx');
  assert.ok(page,'there is a page for '+library);
  // The page imports the component of that type, and its file is written once with the app.
  const pageFiles=app.files.filter(file=>/^pages\/billing\/.*\.tsx$/.test(file.path));
  const used=pageFiles.flatMap(file=>[...file.content.matchAll(/import (\w+) from ['"](?:\.\.\/)+components\/\w+['"];/g)].map(match=>match[1]!));
  assert.ok(used.length>0,library+' is not imported from components/: '+pageFiles.map(file=>file.content).join('\n'));
  for(const name of used)
   assert.ok(app.files.some(file=>file.path==='components/'+name+'.tsx'),
    library+' has no components/'+name+'.tsx');
  // The page it writes is the app's own code, whatever the component.
  assert.doesNotMatch(page.content,/GENERATED|\bUne\b|data-library-component-id/);
 }
 console.log('component libraries drawn: '+libraries.length+' of '+libraries.length);
});

test('every formula of the dictionary is converted, in every app', () => {
 const names=Object.keys(FORMULA_DICTIONARY);
 assert.deepEqual(missingFormulas(names),[],'No plain version for: '
  +missingFormulas(names).join(', '));
 console.log('formulas converted: '+names.length+' of '+names.length);
});

test('the page rows are the app models, not a bag of unknown fields', () => {
 const app=generateStandaloneApp({appApi:'shop',title:'Shop',objects,
  pages:[pageOf([componentOf('smart_table')])]});
 const models=app.files.find(file=>file.path==='models.ts');
 assert.ok(models,'models.ts is written for the app');
 assert.match(models.content,/export type Cart = \{/);
 assert.match(models.content,/export type Cart = \{[^}]*\bId: string/);
 const page=app.files.find(file=>file.path==='pages/billing/BillingPage.tsx');
 assert.ok(page);
 assert.doesNotMatch(page.content,/Record<string, unknown>/);
});

/** Write the app into the repo, then typecheck it with the tsconfig it ships. */
function typecheckApp(app:{files:ReadonlyArray<{path:string;content:string}>}):void{
 const dir=mkdtempSync(join(ROOT,'.tmp-standalone-'));
 try{
  for(const file of app.files){
   const target=join(dir,file.path);
   mkdirSync(dirname(target),{recursive:true});
   writeFileSync(target,file.content,'utf8');
  }
  // Inside the repo, so the compiler finds the modules a generated app installs.
  execFileSync(process.execPath,[join(ROOT,'node_modules','typescript','bin','tsc'),
   '-p',join(dir,'tsconfig.json')],{stdio:'pipe',cwd:dir});
 }finally{
  rmSync(dir,{recursive:true,force:true});
 }
}

test('a converted app passes a strict typecheck (its own tsconfig, tsc --noEmit)', () => {
 const all=componentLibraries().map(library=>componentOf(library));
 // A real action, so the server module and the plain formulas are typechecked too.
 all.push({id:'pay',type:'smart_button',position:{x:20,y:20,width:120,height:40},
  properties:{navigatorName:'payButton',label:'Pay',objectApiName:'Cart',
   actionFlows:{click:{formula:'=ACTIONS(CREATERECORD(InvoiceLine, Item, "x", Qty, 2), '
    +'UPDATERECORD(Cart, @recordId, Status, "Paid"), SCREEN(billing))'}},
   textSource:'=Cart.Total * 2'}});
 const app=generateStandaloneApp({appApi:'shop',title:'Shop',objects:[...objects,
  {apiName:'InvoiceLine',fields:[{apiName:'Item',dataType:'text'},{apiName:'Qty',dataType:'number'}]}],
  pages:[pageOf(all)]});
 assert.deepEqual(app.issues,[],'the app reported: '+app.issues.join(' | '));
 typecheckApp(app);
});

test('the app A and B write together passes the same strict typecheck', () => {
 const all=componentLibraries().map(library=>componentOf(library));
 all.push({id:'pay',type:'smart_button',position:{x:20,y:20,width:120,height:40},
  properties:{navigatorName:'payButton',label:'Pay',objectApiName:'Cart',
   actionFlows:{click:{formula:'=ACTIONS(CREATERECORD(InvoiceLine, Item, "x", Qty, 2), '
    +'UPDATERECORD(Cart, @recordId, Status, "Paid"))'}}}});
 all.push({id:'qty',type:'smart_textbox',position:{x:20,y:80,width:120,height:40},
  properties:{navigatorName:'qtyBox',label:'Quantity',defaultValue:'2',
   objectApiName:'Cart',valueField:'Quantity'}});
 const app=generateStandaloneApp({appApi:'shop',title:'Shop',
  objects:[...objects,{apiName:'InvoiceLine',fields:[{apiName:'Item',dataType:'text'},
   {apiName:'Qty',dataType:'number'}]}],
  tenantBrand:{Primary:'#123456'},
  pages:[pageOf(all)]});
 assert.deepEqual(app.issues,[],'the app reported: '+app.issues.join(' | '));
 // The components are written once each, whatever the page count.
 assert.ok(app.files.some(file=>file.path==='components/Button.tsx'));
 assert.ok(app.files.some(file=>file.path==='components/Button.css'));
 assert.ok(app.files.some(file=>file.path==='server/runtime.ts'));
 assert.ok(app.files.some(file=>file.path==='theme.css'));
 typecheckApp(app);
});

test('a converted app carries no builder words, in any file', () => {
 const app=generateStandaloneApp({appApi:'shop',title:'Shop',objects,
  pages:[pageOf(componentLibraries().map(library=>componentOf(library)))]});
 for(const file of app.files){
  // The platform's own address (/une/apps/<APP>) is part of the app API: it stays.
  const text=file.content.split('/une/apps/').join('/');
  assert.doesNotMatch(text,/GENERATED/,file.path+' still carries a generated header');
  assert.doesNotMatch(text,/data-library-component-id/,file.path+' still carries a builder id');
  assert.doesNotMatch(text,/\bUne\b|\bune[-.:]/,file.path+' still has a builder word');
  assert.doesNotMatch(text,/smartbutton\d+|smart_?[a-z]+\d+/i,file.path+' still has a builder id');
 }
});

test('the app is one folder per page, and a page has its own files', () => {
 const app=generateStandaloneApp({appApi:'shop',title:'Shop',objects,
  pages:[pageOf([componentOf('smart_button')])]});
 for(const path of ['package.json','index.html','main.tsx','App.tsx','data/index.ts','data/records.ts','models.ts',
  'app.css','vite.config.ts','tsconfig.json','eslint.config.js','.prettierrc.json',
  'print.tsx','pages/billing/BillingPage.tsx','pages/billing/billing.css','pages/billing/billing.data.ts','pages/billing/useBillingState.ts'])
  assert.ok(app.files.some(file=>file.path===path),'the app has '+path);
});

const clean=(path:string,content:string)=>
 cleanGeneratedFile(path,content);

test('a real word that only looks like the builder\'s is left alone',()=>{
 const text=[
  'export const label = "June.";',
  'export const promo = "A tune-up week: 10% off.";',
  'export const note = "Fortune-tellers and tunes.";',
  'export const cls = "tune-up";'
 ].join('\n');
 const out=clean('components/Promo.tsx',text+'\n');
 for(const line of text.split('\n'))assert.ok(out.includes(line),line+' was changed');
 assert.deepEqual(builderWordsIn([{path:'components/Promo.tsx',content:out}]),[]);
});

test('the builder\'s header comment and id attribute are removed',()=>{
 const out=clean('pages/shop/page.tsx',[
  '/**',
  ' * GENERATED by the Une converter. Do not edit this file by hand.',
  ' */',
  "import { Button } from 'components/Button';",
  '',
  'export const Shop = () => <div data-library-component-id="c4">',
  '  <Button label="Pay" />',
  '</div>;',''].join('\n'));
 assert.doesNotMatch(out,/GENERATED/);
 assert.doesNotMatch(out,/Une/);
 assert.doesNotMatch(out,/data-library-component-id/);
 assert.match(out,/import \{ Button \}/);
 assert.match(out,/<Button label="Pay" \/>/);
});

test('a builder word left in code is reported, with its file and line',()=>{
 const files=[{path:'app.css',content:'a { color: red; }\n.une-card { padding: 8px; }\n'}];
 assert.deepEqual(builderWordsIn(files),['app.css:2: .une-card { padding: 8px; }']);
 assert.throws(()=>assertCleanOutput(files),/app\.css:2/);
 assert.deepEqual(builderWordsIn([{path:'a.ts',content:"import x from '@une/runtime';\n"}]).length,1);
 assert.deepEqual(builderWordsIn([{path:'a.ts',content:'const p = "/une/apps/X/page";\n'}]),[]);
});

test('a clean app raises nothing',()=>{
 assertCleanOutput([{path:'main.tsx',content:'export const x = "June";\n'}]);
});

const CODE_DIR = join(ROOT, 'apps/server/src/page-compiler/code');

/** The generated files a plain version lives in, as their generator's source. */
const WHERE: Record<string, string> = {
  'data.ts': ['auth','records','queries','values','writes','actions','screens','live']
    .map((name) => read('apps/server/src/page-compiler/standalone/dataRuntime/' + name + '.ts')).join('\n'),
  'page.logic.ts': read('apps/server/src/page-compiler/standalone/pageFiles.ts'),
  'helpers.ts': read('apps/server/src/page-compiler/standalone/helpers.ts'),
};

/** Every `$.name(` the page generator writes out, plus the set totals it builds by name. */
function emittedScopes(): string[] {
  const names = new Set<string>();
  for (const file of readdirSync(CODE_DIR)) {
    if (!file.endsWith('.ts')) continue;
    const text = readFileSync(join(CODE_DIR, file), 'utf8');
    for (const match of text.matchAll(/\$\.([A-Za-z][A-Za-z0-9]*)\(/g)) names.add(match[1]!);
  }
  // COUNTIFS -> $.count(…): the call name comes from AGGREGATE_METHODS, not from source text.
  for (const method of Object.values(AGGREGATE_METHODS)) names.add(method);
  return [...names].sort();
}

test('every $. function the page generator emits has a plain version', () => {
  const scopes = emittedScopes();
  const missing = scopes.filter(name => !PLAIN_SCOPES[name]?.plain);
  assert.deepEqual(missing, [], 'No plain version for $.' + missing.join(', $.'));
  // The mapping names the code that does it: at least one name it mentions is in that file.
  for (const name of scopes) {
    const scope = PLAIN_SCOPES[name]!;
    const source = WHERE[scope.where] ?? '';
    const words = (scope.plain.match(/[A-Za-z_][A-Za-z0-9_]{3,}/g) ?? []).map(word => word.toLowerCase());
    assert.ok(words.some(word => source.toLowerCase().includes(word)),
      '$.' + name + ' says it is ' + scope.where + ', but that file never mentions it: ' + scope.plain);
  }
  console.log('$. functions covered: ' + scopes.length + ' of ' + scopes.length);
});

test('every formula of the formula dictionary has a plain version', () => {
  const names = Object.keys(FORMULA_DICTIONARY);
  const missing = missingFormulas(names);
  assert.deepEqual(missing, [], 'No plain version for: ' + missing.join(', '));
  // An action with its own case: the case is really in the step converter, not only in a list.
  const steps = read('apps/server/src/page-compiler/standalone/plainFormulas.ts');
  for (const [name, entry] of Object.entries(FORMULA_DICTIONARY)) {
    if (entry.kind !== 'action' || PLAIN_DATA_STEPS[name] || name === 'AS') continue;
    // A step is a case of the switch, or a check of its own name (ACTIONS runs its steps in order).
    assert.ok(steps.includes("case '" + name + "'") || steps.includes("node.name==='" + name + "'"),
      name + ' is listed as covered, but plainFormulas.steps() has no case for it');
  }
  const converted = names.filter(name => plainFormulaSupport(name) === 'converted');
  console.log('formulas covered: ' + converted.length + ' of ' + names.length);
});

test('every component library has a plain element', () => {
  const libraries = componentLibraries();
  const missing = libraries.filter(name => !PLAIN_COMPONENTS[name.replace(/^smart_/, '')]);
  assert.deepEqual(missing, [], 'No plain element for: ' + missing.join(', '));
  assert.ok(libraries.length >= 30, 'Expected the Builder\'s 30 component libraries, found '
    + libraries.length);
  console.log('component libraries covered: ' + libraries.length + ' of ' + libraries.length);
});
