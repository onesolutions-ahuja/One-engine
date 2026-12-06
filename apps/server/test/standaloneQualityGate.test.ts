/**
 * The quality gate of the converter (Agent C): what must hold for EVERY app and every
 * component type, not only for one.
 *
 *  - every component library the builder offers has a plain element and a page that draws;
 *  - every formula of formulaDictionary.ts has a plain version;
 *  - a converted app passes a strict typecheck (the app's own tsconfig, `tsc --noEmit`);
 *  - no app carries a builder header, a builder id or the word Une;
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
import {componentCoverage,missingFormulas}
 from '../src/page-compiler/standalone/coverage.js';
import {domTag} from '../src/page-compiler/standalone/tags.js';
import {generateStandaloneApp,generateStandaloneAppAsync,loadStandaloneWiring}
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
  const page=app.files.find(file=>file.path==='pages/billing/page.tsx');
  assert.ok(page,'there is a page for '+library);
  const tag=domTag(library).tag;
  assert.ok(page.content.includes('<'+tag),library+' is not drawn as <'+tag+'>: '+page.content);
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
 const logic=app.files.find(file=>file.path==='pages/billing/page.logic.ts');
 assert.ok(logic);
 assert.match(logic.content,/import type \{ ModelRows \} from '\.\.\/\.\.\/models';/);
 assert.match(logic.content,/export type Rows = ModelRows & \{ \[object: string\]: Row\[\] \| undefined \};/);
 assert.doesNotMatch(logic.content,/Record<string, unknown>/);
 const page=app.files.find(file=>file.path==='pages/billing/page.tsx');
 assert.ok(page);
 assert.match(page.content,/rows: Rows;/);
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

test('the app A and B write together passes the same strict typecheck', async () => {
 // Both halves have to be in this tree; on a branch that has only one, the app is written
 // by pageFiles.ts alone and the fallback above is what is checked.
 if(!await loadStandaloneWiring())return;
 const all=componentLibraries().map(library=>componentOf(library));
 all.push({id:'pay',type:'smart_button',position:{x:20,y:20,width:120,height:40},
  properties:{navigatorName:'payButton',label:'Pay',objectApiName:'Cart',
   actionFlows:{click:{formula:'=ACTIONS(CREATERECORD(InvoiceLine, Item, "x", Qty, 2), '
    +'UPDATERECORD(Cart, @recordId, Status, "Paid"))'}}}});
 all.push({id:'qty',type:'smart_textbox',position:{x:20,y:80,width:120,height:40},
  properties:{navigatorName:'qtyBox',label:'Quantity',defaultValue:'2',
   objectApiName:'Cart',valueField:'Quantity'}});
 const app=await generateStandaloneAppAsync({appApi:'shop',title:'Shop',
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
 for(const path of ['package.json','index.html','main.tsx','App.tsx','data.ts','models.ts',
  'app.css','vite.config.ts','tsconfig.json','eslint.config.js','.prettierrc.json','usePageFit.ts',
  'print.tsx','pages/billing/page.tsx','pages/billing/page.css','pages/billing/page.logic.ts'])
  assert.ok(app.files.some(file=>file.path===path),'the app has '+path);
});
