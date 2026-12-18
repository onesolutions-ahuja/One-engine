/**
 * The two halves of the converter, wired into the app (Agent C), through the one path there is:
 *
 *  - the components are written once (components/<Type>.tsx) and imported by the page that
 *    uses them; the page logic is the page's own page.logic.ts;
 *  - the layout decides the frame (rows and columns, no canvas scaling), the theme is
 *    theme.css and the server runtime is written once (server/runtime.ts);
 *  - there is no fallback: the components and the page logic are imported statically, so a
 *    half that is missing fails the build instead of writing half an app;
 *  - whatever writes a file, the app that comes out has none of the builder in it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type {PageComponentLike} from '../src/page-compiler/source/generatePageSource.js';
import {cleanGeneratedFile,cleanGeneratedFiles} from '../src/page-compiler/standalone/appFiles.js';
import {generateStandaloneApp}
 from '../src/page-compiler/standalone/standaloneApp.js';

const button:PageComponentLike={id:'c1',type:'smart_button',position:{x:10,y:10,width:120,height:40},
 properties:{label:'Pay',objectApiName:'Cart',navigatorName:'payButton',
  actionFlows:{click:{formula:'=ACTIONS(CREATERECORD(InvoiceLine, Item, "x", Qty, 1))'}}}};
const table:PageComponentLike={id:'c2',type:'smart_table',position:{x:10,y:60,width:400,height:200},
 properties:{objectApiName:'Cart',textSource:'=TABLE(Cart, @Cart.Name)'}};

/** The app an Agent-C test writes: one page, two components, the app's own Object. */
const appWith=(properties?:Record<string,unknown>)=>
 generateStandaloneApp({appApi:'shop',title:'Shop',tenantBrand:{Primary:'#101828'},
  objects:[{apiName:'Cart',fields:[{apiName:'Status',dataType:'picklist'}]}],
  pages:[{apiName:'billing',variant:'Desktop',
   page:{components:[{...button,properties:{...button.properties,...properties}},table],
    canvasWidth:1200,canvasHeight:800},
   pageCode:{actions:[],recordSets:[],formulas:[]} as never}]});

const fileOf=(files:ReadonlyArray<{path:string;content:string}>,path:string):string=>{
 // data.ts is the data/ folder now: its files, read as one.
 if(path==='data.ts')return files.filter(item=>item.path.startsWith('data/')).map(item=>item.content).join('\n');
 const file=files.find(item=>item.path===path);
 assert.ok(file,'the app has '+path+': '+files.map(item=>item.path).join(', '));
 return file.content;
};

test('components are written once and imported by the page that uses them', () => {
 const app=appWith();
 // One file per component type the page uses (not per component, not per page).
 assert.equal(app.files.filter(file=>file.path==='components/Button.tsx').length,1);
 assert.equal(app.files.filter(file=>file.path==='components/Table.tsx').length,1);
 const page=fileOf(app.files,'pages/billing/BillingPage.tsx');
 assert.match(page,/import Button from ['"]\.\.\/\.\.\/components\/Button['"];/);
 assert.match(page,/import Table from ['"]\.\.\/\.\.\/components\/Table['"];/);
 assert.match(page,/<Button className="pay-button" label="Pay" onClick=\{\(\) => void actions\.payButtonClick\(\)\} \/>/);
});

test('the page logic is its own file, and the page is the shell around the layout', () => {
 const app=appWith();
 assert.match(fileOf(app.files,'pages/billing/useBillingState.ts'),/export function useBillingState/);
 const page=fileOf(app.files,'pages/billing/BillingPage.tsx');
 // The values are the page's own typed state; the rows come from the data read.
 assert.match(page,/useBillingState\(\)/);
 // A page whose every binding is state, hook or action has no context at all.
 assert.doesNotMatch(page,/\bctx\b/);
 assert.doesNotMatch(page,/page\.logic/);
 // A designed page is its own canvas: every box at its drawn place (page.css), no wrapper rows.
 assert.match(page,/className="page-billing"/);
 assert.doesNotMatch(page,/usePageFit/);
 assert.doesNotMatch(page,/position: absolute/);
 // The page has no markup of its own beyond the layout: no component is written twice.
 assert.doesNotMatch(page,/<button/);
 assert.equal(app.files.some(file=>file.path.endsWith('usePageFit.ts')),false);
});

test('the page data actions become its page.server.ts', () => {
 const app=appWith();
 const server=fileOf(app.files,'pages/billing/billing.server.ts');
 assert.match(server,/['"]payButton\.click['"]/);
 assert.doesNotMatch(server,/^\s*import (?!type )/m);
});

test('the app gets its theme, its shared server runtime and its models, once', () => {
 const app=appWith();
 assert.match(fileOf(app.files,'theme.css'),/:root \{/);
 assert.match(fileOf(app.files,'main.tsx'),/import ['"]\.\/theme\.css['"];/);
 assert.ok(fileOf(app.files,'server/runtime.ts').length>0);
 assert.match(fileOf(app.files,'models.ts'),/export type Cart = \{/);
 assert.equal(app.files.filter(file=>file.path==='theme.css').length,1);
 assert.equal(app.files.filter(file=>file.path==='server/runtime.ts').length,1);
});

test('there is one converter path: every app is written from the components and the page logic', () => {
 const app=appWith();
 assert.ok(app.files.some(file=>file.path.startsWith('components/')));
 assert.equal(app.files.some(file=>file.path==='usePageFit.ts'),false);
 for(const file of app.files)
  assert.doesNotMatch(file.content,/usePageFit/,file.path+' still has the old page-fit code');
});

test('the app that comes out has no builder header, id or vocabulary', () => {
 const app=appWith({libraryComponentId:'smartbutton59'});
 for(const file of app.files){
  const text=file.content.split('/une/apps/').join('/');
  assert.doesNotMatch(text,/GENERATED/,file.path+' still says GENERATED');
  assert.doesNotMatch(text,/data-library-component-id/,file.path+' still carries the builder id');
  assert.doesNotMatch(text,/\bUne\b/,file.path+' still says Une');
  assert.doesNotMatch(text,/\bune[-.:]/,file.path+' still has a une- name');
  assert.doesNotMatch(text,/smartbutton\d+/,file.path+' still has a builder id in it');
 }
 // The app talks to the platform through its own app API (/apps/<app>/...).
 assert.match(fileOf(app.files,'data.ts'),/'\/apps\/'/);
});

test('a page is routed by its own name, and an old link still opens it', () => {
 const app=appWith();
 const routes=fileOf(app.files,'App.tsx');
 assert.match(routes,/path="\/billing"/);
 assert.match(routes,/Navigate to="\/billing" replace/);
 // The old /pages/<page> link redirects instead of 404ing.
 assert.match(routes,/path="\/pages\/billing"/);
});

test('the app is lint- and type-check ready: ESLint, Prettier and a strict tsconfig', () => {
 const app=appWith();
 const pkg=JSON.parse(fileOf(app.files,'package.json')) as {scripts:Record<string,string>;
  devDependencies:Record<string,string>};
 assert.equal(pkg.scripts.lint,'eslint .');
 assert.equal(pkg.scripts.format,'prettier --write .');
 assert.equal(pkg.scripts.typecheck,'tsc --noEmit');
 for(const dep of ['eslint','typescript-eslint','eslint-plugin-react-hooks','prettier'])
  assert.ok(pkg.devDependencies[dep],'the app installs '+dep);
 const eslint=fileOf(app.files,'eslint.config.js');
 assert.match(eslint,/tseslint\.config/);
 assert.match(eslint,/react-hooks/);
 assert.match(fileOf(app.files,'.prettierrc.json'),/singleQuote/);
 const tsconfig=JSON.parse(fileOf(app.files,'tsconfig.json')) as
  {compilerOptions:Record<string,unknown>};
 assert.equal(tsconfig.compilerOptions.strict,true);
 assert.equal(tsconfig.compilerOptions.noImplicitOverride,true);
});

test('the clean pass is idempotent: a second pass changes nothing', () => {
 const app=appWith();
 const once=cleanGeneratedFiles(app.files);
 const twice=cleanGeneratedFiles(once);
 assert.deepEqual(twice,once);
 assert.equal(cleanGeneratedFile('a.ts','// GENERATED by the Une converter.\nlet x = 1;\n'),
  'let x = 1;\n');
});

test('table lookup column shows linked Name per row, row keeps its Id',()=>{
 const app=generateStandaloneApp({appApi:'shop',title:'Shop',tenantBrand:{Primary:'#101828'},
  objects:[{apiName:'ProductCategory',fields:[
   {apiName:'Name',dataType:'text'},
   {apiName:'ParentCategory',dataType:'reference',
    relationship:{targetObject:'ProductCategory',relationshipName:'ParentCategory'}}]}],
  pages:[{apiName:'catalog',variant:'Desktop',
   page:{components:[{id:'cats',type:'smart_table',position:{x:10,y:10,width:600,height:300},
    properties:{objectApiName:'ProductCategory',tableColumns:'Name,ParentCategory',
     navigatorName:'categoryTable'}}],canvasWidth:1200,canvasHeight:800},
   pageCode:{actions:[],recordSets:[],formulas:[]} as never}]});
 const hook=app.files.find(file=>file.content.includes('ParentCategory__name'));
 assert.ok(hook,'hook reads parent Name: '+app.files.map(file=>file.path).join(', '));
 assert.match(hook!.content,/useRowsById<[^>]+>\('ProductCategory'\)/);
 assert.match(hook!.content,/ParentCategory__name: text\(\s*lookup\(row, 'ParentCategory\.Name'/);
 assert.match(fileOf(app.files,'components/Table.tsx'),/__name/);
});
