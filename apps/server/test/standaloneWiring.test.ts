/**
 * The two halves of the converter, wired into the app (Agent C):
 *
 *  - A's components are written once (components/<Type>.tsx) and imported by the page that
 *    uses them; B's page logic is the page's own page.logic.ts;
 *  - A's layout decides the frame (rows and columns, no canvas scaling), A's theme is
 *    theme.css and B's server runtime is written once (server/runtime.ts);
 *  - a half that is not in the tree cannot write half an app: the page keeps the renderer
 *    pageFiles.ts has, and `loadStandaloneWiring()` returns null;
 *  - whatever writes a file, the app that comes out has none of the builder in it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type {ComponentBindings,StandaloneWiring} from '../src/page-compiler/standalone/contract.js';
import type {PageComponentLike} from '../src/page-compiler/source/generatePageSource.js';
import {cleanGeneratedFile,cleanGeneratedFiles} from '../src/page-compiler/standalone/appFiles.js';
import {generateStandaloneApp,loadStandaloneWiring}
 from '../src/page-compiler/standalone/standaloneApp.js';

const button:PageComponentLike={id:'c1',type:'smart_button',position:{x:10,y:10,width:120,height:40},
 properties:{label:'Pay',objectApiName:'Cart',navigatorName:'payButton',
  actionFlows:{click:{formula:'=ACTIONS(CREATERECORD(InvoiceLine, Item, "x", Qty, 1))'}}}};
const table:PageComponentLike={id:'c2',type:'smart_table',position:{x:10,y:60,width:400,height:200},
 properties:{objectApiName:'Cart',textSource:'=TABLE(Cart, @Cart.Name)'}};

/** "smart_card_grid" -> "CardGrid": the component file of a type (as A names it). */
const tagOf=(type:unknown):string=>String(type??'').replace(/^.*:/,'').replace(/^smart_/,'')
 .split('_').map(word=>word.charAt(0).toUpperCase()+word.slice(1)).join('')||'Container';

/** A and B's exports, as the day they land: the shape contract.ts fixes. */
const wiring:StandaloneWiring={
 componentTemplates(used){
  // One file per component type, named as the type: components/Button.tsx.
  return [...used].sort().flatMap(type=>{
   const name=tagOf(type);
   return [
    {path:'components/'+name+'.tsx',content:'export default function '+name+'() { return null; }'},
    {path:'components/'+name+'.css',content:'.'+name.toLowerCase()+' { display: block; }'}];
  });
 },
 renderComponent(component,name,children,props:ComponentBindings){
  // A writes the tag of the component's type, and the instance's name as its class.
  const tag=tagOf(component.type);
  // Each prop and handler is already a JSX expression (B writes them, contract.ts).
  const written=['className={"'+name.toLowerCase()+'"}',
   ...[...Object.entries(props.props),...Object.entries(props.handlers)]
    .map(([key,value])=>key+'={'+value+'}')].join(' ');
  return '<'+tag+' '+written+'>'+children+'</'+tag+'>';
 },
 layoutTree(components){
  return [{kind:'column',gap:8,children:components.map(component=>(
   {kind:'component',component,name:'',children:[]}))}];
 },
 themeCss(brand){
  return ':root {\n  --brand: '+(brand.Primary??'#2453d6')+';\n}\n';
 },
 // A names each instance's class, and writes its saved look as a rule on it.
 componentClassName(name){
  return name.replace(/([a-z0-9])([A-Z])/g,'$1-$2').toLowerCase();
 },
 pageLookCss(components,classes){
  return components.map(component=>'.'+classes.get(component)
   +' { background: #2453d6; }').join('\n');
 },
 pageLogicSource(input){
  const bindings=new Map<string,ComponentBindings>([['c1',
   {props:{label:'"Pay"'},handlers:{onClick:'() => void pay(ctx, go)'}}]]);
  // The action is its own entry (the runtime is written once, by sharedServerSource).
  return {logic:'/** The logic B writes for '+input.page+'. */\nexport const pay = async () => {};\n',
   bindings,serverActions:[{key:'payButton.click',
    code:'"payButton.click": async (db: ServerDb, input: ServerActionInput) '
     +'=> { return { effects: [] }; }'}]};
 },
 sharedServerSource(){return '/** The server runtime, once per app. */\nexport const actionScope = 1;\n';}
};

/** The app an Agent-C test writes: one page, two components, the app's own Object. */
const appWith=(wired:StandaloneWiring|null|undefined,properties?:Record<string,unknown>)=>
 generateStandaloneApp({appApi:'shop',title:'Shop',wiring:wired,tenantBrand:{Primary:'#101828'},
  objects:[{apiName:'Cart',fields:[{apiName:'Status',dataType:'picklist'}]}],
  pages:[{apiName:'billing',variant:'Desktop',
   page:{components:[{...button,properties:{...button.properties,...properties}},table],
    canvasWidth:1200,canvasHeight:800},
   pageCode:{actions:[],recordSets:[],formulas:[]} as never}]});

const fileOf=(files:ReadonlyArray<{path:string;content:string}>,path:string):string=>{
 const file=files.find(item=>item.path===path);
 assert.ok(file,'the app has '+path+': '+files.map(item=>item.path).join(', '));
 return file.content;
};

test('A components are written once and imported by the page that uses them', () => {
 const app=appWith(wiring);
 // One file per component type the page uses (not per component, not per page).
 assert.ok(app.files.some(file=>file.path==='components/Button.tsx'));
 assert.ok(app.files.some(file=>file.path==='components/Table.tsx'));
 assert.equal(app.files.filter(file=>file.path==='components/Button.tsx').length,1);
 const page=fileOf(app.files,'pages/billing/page.tsx');
 assert.match(page,/import Button from "\.\.\/\.\.\/components\/Button";/);
 assert.match(page,/<Button className=\{"paybutton"\} label=\{"Pay"\} onClick=\{\(\) => void pay\(ctx, go\)\}><\/Button>/);
 assert.match(page,/import Table from "\.\.\/\.\.\/components\/Table";/);
});

test('B writes the page logic, and the page is the shell around the layout A writes', () => {
 const app=appWith(wiring);
 const logic=fileOf(app.files,'pages/billing/page.logic.ts');
 assert.match(logic,/The logic B writes for billing/);
 const page=fileOf(app.files,'pages/billing/page.tsx');
 // The rows and the state come from the logic; the frame is A's layout, with no scaling.
 assert.match(page,/usePageState\(\)/);
 assert.match(page,/usePageRows\(loadedObjects\)/);
 assert.match(page,/usePageContext\(page, rows, "billing"\)/);
 assert.match(page,/className="layout-column"/);
 assert.doesNotMatch(page,/usePageFit/);
 assert.doesNotMatch(page,/position: absolute/);
 // The page has no markup of its own beyond the layout: no component is written twice.
 assert.doesNotMatch(page,/<button/);
});

test('the page data actions become its page.server.ts, written from the steps B gives', () => {
 const app=appWith(wiring);
 const server=fileOf(app.files,'pages/billing/page.server.ts');
 assert.match(server,/"payButton\.click"/);
 assert.doesNotMatch(server,/^\s*import /m);
});

test('the app gets its theme, its shared server runtime and its models, once', () => {
 const app=appWith(wiring);
 assert.match(fileOf(app.files,'theme.css'),/--brand: #101828;/);
 assert.match(fileOf(app.files,'main.tsx'),/import "\.\/theme\.css";/);
 assert.match(fileOf(app.files,'server/runtime.ts'),/The server runtime, once per app/);
 assert.match(fileOf(app.files,'models.ts'),/export interface Cart \{/);
 assert.equal(app.files.filter(file=>file.path==='theme.css').length,1);
});

test('a half that is missing writes no app: the page keeps its own renderer', () => {
 for(const missing of [null,undefined]){
  const app=appWith(missing);
  assert.equal(app.files.some(file=>file.path.startsWith('components/')),false);
  assert.equal(app.files.some(file=>file.path==='theme.css'),false);
  // The page is the one pageFiles.ts writes: its own markup, its own logic.
  const page=fileOf(app.files,'pages/billing/page.tsx');
  assert.match(page,/<button/);
  assert.match(fileOf(app.files,'pages/billing/page.logic.ts'),/usePageState/);
 }
});

test('loadStandaloneWiring reads both halves, or neither', async () => {
 const loaded=await loadStandaloneWiring();
 if(!loaded)return;                       // one half is not in this tree: the app falls back
 // When both are there, all six functions are the contract's, not a subset.
 for(const name of ['componentTemplates','renderComponent','layoutTree','themeCss',
  'pageLogicSource','sharedServerSource'] as const)
  assert.equal(typeof loaded[name],'function',name+' is missing from the wiring');
});

test('the app that comes out has no builder header, id or vocabulary', () => {
 const app=appWith(wiring,{libraryComponentId:'smartbutton59'});
 for(const file of app.files){
  const text=file.content.split('/une/apps/').join('/');
  assert.doesNotMatch(text,/GENERATED/,file.path+' still says GENERATED');
  assert.doesNotMatch(text,/data-library-component-id/,file.path+' still carries the builder id');
  assert.doesNotMatch(text,/\bUne\b/,file.path+' still says Une');
  assert.doesNotMatch(text,/\bune[-.:]/,file.path+' still has a une- name');
  assert.doesNotMatch(text,/smartbutton\d+/,file.path+' still has a builder id in it');
 }
 // The platform's own address is part of the app API: it is untouched.
 assert.match(fileOf(app.files,'data.ts'),/\/une\/apps\//);
});

test('a page is routed by its own name, and an old link still opens it', () => {
 const app=appWith(wiring);
 const routes=fileOf(app.files,'App.tsx');
 assert.match(routes,/path="\/billing"/);
 assert.match(routes,/Navigate to="\/billing" replace/);
 // The old /pages/<page> link redirects instead of 404ing.
 assert.match(routes,/path="\/pages\/billing"/);
});

test('the app is lint- and type-check ready: ESLint, Prettier and a strict tsconfig', () => {
 const app=appWith(wiring);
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
 const app=appWith(wiring);
 const once=cleanGeneratedFiles(app.files);
 const twice=cleanGeneratedFiles(once);
 assert.deepEqual(twice,once);
 assert.equal(cleanGeneratedFile('a.ts','// GENERATED by the Une converter.\nlet x = 1;\n'),
  'let x = 1;\n');
});
