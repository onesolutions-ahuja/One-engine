/**
 * The app link, end to end on the server's side:
 *
 *  - a build is opened at its own address, named by its content hash (a navigation cannot send
 *    the API's bearer token, and the refresh cookie is scoped to /api/auth);
 *  - only a published build's three files answer that address, and nothing else;
 *  - the served bundle carries React, so the browser needs no import map to run it;
 *  - a page.server.ts that cannot be read says which page and which line, not just
 *    "Transform failed with 3 errors".
 */
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {bundleApp,parseStandaloneAssetPath,standaloneAssetPath,standaloneFailure,STANDALONE_FILES}
 from '../src/page-compiler/standalone/standaloneStore.js';
import {pageServerSource,serverModuleJs} from '../src/page-compiler/standalone/serverActions.js';

const KEY='AbCdEfGhIjKlMnOpQrStUvWxYz012345';

test('a build is opened at its own address, named by its content hash',()=>{
 const url=standaloneAssetPath('SMARTTILL',KEY,'index.html');
 assert.equal(url,'/api/apps/SMARTTILL/standalone/'+KEY+'/index.html');
 assert.deepEqual(parseStandaloneAssetPath(url),{appApi:'SMARTTILL',buildKey:KEY,file:'index.html'});
 for(const file of STANDALONE_FILES)
  assert.equal(parseStandaloneAssetPath(standaloneAssetPath('SMARTTILL',KEY,file))?.file,file);
});

test('nothing but a published build of this app answers the address',()=>{
 for(const path of [
  '/api/apps/SMARTTILL/standalone/'+KEY+'/page.server.ts',
  '/api/apps/SMARTTILL/standalone/'+KEY+'/../index.html',
  '/api/apps/SMARTTILL/standalone/'+KEY+'/index.html/extra',
  '/api/apps/SMARTTILL/standalone/short/index.html',
  '/api/apps/SMARTTILL/standalone/'+KEY,
  '/api/apps/SMARTTILL/standalone/index.html',
  '/api/apps/SMARTTILL/'+KEY+'/index.html'
 ]) assert.equal(parseStandaloneAssetPath(path),null,path);
});

test('the served bundle needs no import map: React is inside app.js',{timeout:180_000},async()=>{
 const folder=mkdtempSync(join(tmpdir(),'une-bundle-'));
 try{
  writeFileSync(join(folder,'main.tsx'),
   'import {createElement} from "react";\n'
   +'import {createRoot} from "react-dom/client";\n'
   +'createRoot(document.getElementById("root")!).render(createElement("p",null,"ready"));\n');
  const bundled=await bundleApp(folder);
  const bare=[...bundled.js.matchAll(
   /^import\s[^;]*from\s*["'](react|react-dom|react-dom\/client|react\/jsx-runtime|react-router-dom)["']/gm)];
  assert.deepEqual(bare.map(match=>match[0]),[],
   'app.js imports React by name: a browser opening the build has no import map to resolve it');
  assert.match(bundled.js,/createRoot|react-dom/,'the bundle does not carry React');
  assert.equal(typeof bundled.css,'string','the build must answer a stylesheet too');
 } finally { rmSync(folder,{recursive:true,force:true}); }
});

test('a page.server.ts that cannot be transformed says what is wrong',async()=>{
 let error:unknown;
 try{
  await serverModuleJs('export const pageApi = "login";\n'
   +'export const actions = {};\nconst twice = 1;\nconst twice = 2;\n');
 }catch(caught){ error=caught; }
 assert.ok(error,'a duplicate declaration must fail the transform');
 const reason=standaloneFailure(error);
 assert.match(reason,/"twice" has already been declared/,
  'the reason does not say what is wrong: '+reason);
 assert.match(reason,/line \d+/,'the reason does not say where: '+reason);
 assert.doesNotMatch(reason,/^Transform failed with \d+ errors:\s*$/,
  'the reason is still only esbuild\'s header: '+reason);
 assert.ok(reason.length<=300,'the reason is too long for the app screen: '+reason.length);
});

test('a shared helper is declared once, however many helpers need it',async()=>{
 // compare and divide both read `text` and `number`: writing each helper's own dependencies
 // made page.server.ts declare `const text` twice, and esbuild refused the whole app build.
 const source=pageServerSource({pageApi:'login',entries:[
  {key:'a.click',helpers:['compare'],
   code:"  'a.click': async (db: ServerDb, input: ServerActionInput) => {\n"
    +"    const {compare} = actionScope(db, input);\n"
    +"    void compare;\n    return {effects: []};\n  },"},
  {key:'b.click',helpers:['divide'],
   code:"  'b.click': async (db: ServerDb, input: ServerActionInput) => {\n"
    +"    const {divide} = actionScope(db, input);\n"
    +"    void divide;\n    return {effects: []};\n  },"}
 ]});
 assert.ok(source,'the page has no server module');
 for(const name of ['text','number'])
  assert.equal((source.match(new RegExp('^const '+name+' =','gm'))??[]).length,1,
   name+' is declared more than once in page.server.ts');
 await serverModuleJs(source);
});

test('an error with no detail still gives one readable line',()=>{
 assert.equal(standaloneFailure(new Error('boom\n  at somewhere')),'boom');
 assert.equal(standaloneFailure(null),'unknown error');
});

test('a build is ONE app.js: a page opened later (a popup) loads no file of its own',{timeout:180_000},async()=>{
 // A split build was ~200 page files found one round after another (~7 s to open the till),
 // and a popup waited for its own files the first time it opened.
 const folder=mkdtempSync(join(tmpdir(),'une-bundle-'));
 try{
  writeFileSync(join(folder,'popup.tsx'),'export const Popup = () => "pay";\n');
  writeFileSync(join(folder,'main.tsx'),
   'import {createElement} from "react";\n'
   +'import {createRoot} from "react-dom/client";\n'
   // (the page file's name is joined here so the repo's import check does not read it as one)
   +'void import("./'+'popup").then(m=>createRoot(document.getElementById("root")!).render(createElement(m.Popup)));\n');
  const bundled=await bundleApp(folder);
  assert.deepEqual(Object.keys(bundled.chunks),[]);
  assert.match(bundled.js,/"pay"/);
 } finally { rmSync(folder,{recursive:true,force:true}); }
});

test('same-named tabs in two layouts get layout-prefixed server action names',async()=>{
 // Catalog's Products tab exists in Custom and Desktop: both groups were named
 // productsActions, so the joined page.server.ts declared it twice and publish kept
 // the old build live. The layout folder now prefixes each name; nothing is dropped.
 const entry=(key:string,dir?:string,name?:string)=>({key,
  ...(dir?{area:{dir,name:name??dir}}:{}),
  code:'  '+JSON.stringify(key)+': async (db: ServerDb, input: ServerActionInput) => {\n'
   +'    const {effects} = actionScope(db, input);\n    return {effects};\n  },'});
 const declared=(source:string,name:string)=>
  (source.match(new RegExp('^export const '+name+':','gm'))??[]).length;
 const two=pageServerSource({pageApi:'smart_catalog',entries:[
  entry('BtnPrArchive.click','custom/Products','Products'),
  entry('BtnPrArchiveDesktop.click','desktop/Products','Products')]});
 assert.ok(two,'the page has no server module');
 assert.equal(declared(two,'customProductsActions'),1,'Custom Products keeps its own name');
 assert.equal(declared(two,'desktopProductsActions'),1,'Desktop Products keeps its own name');
 assert.equal(declared(two,'productsActions'),0,'the clashing shared name is gone');
 assert.match(two,/BtnPrArchive\.click/,'first layout action is present');
 assert.match(two,/BtnPrArchiveDesktop\.click/,'second layout action is present');
 await serverModuleJs(two);
 // Same layout, same tab name in two folders: the number fallback keeps them apart.
 const same=pageServerSource({pageApi:'smart_catalog',entries:[
  entry('a.click','custom/first/Products','Products'),
  entry('b.click','custom/second/Products','Products')]});
 assert.ok(same,'the page has no server module');
 assert.equal(declared(same,'customProductsActions'),1);
 assert.equal(declared(same,'customProducts2Actions'),1,'fallback name for the second group');
 assert.match(same,/a\.click/);
 assert.match(same,/b\.click/);
 await serverModuleJs(same);
 // A tab named Page must not clash with the page's own pageActions.
 const page=pageServerSource({pageApi:'smart_catalog',entries:[
  entry('own.click'),
  entry('tab.click','custom/Page','Page'),
  entry('plain.click','Page','Page')]});
 assert.ok(page,'the page has no server module');
 assert.equal((page.match(/^const pageActions:/gm)??[]).length,1,'page actions declared once');
 assert.equal(declared(page,'customPageActions'),1,'Page tab is layout-prefixed');
 assert.equal(declared(page,'page2Actions'),1,'unprefixed Page tab falls back, never pageActions');
 assert.match(page,/own\.click/);
 assert.match(page,/tab\.click/);
 assert.match(page,/plain\.click/);
 await serverModuleJs(page);
 // One layout, tab at the top: the name is unchanged, as before.
 const one=pageServerSource({pageApi:'smart_catalog',entries:[
  entry('BtnPrArchive.click','Products','Products')]});
 assert.ok(one,'the page has no server module');
 assert.equal(declared(one,'productsActions'),1);
 assert.equal(declared(one,'products2Actions'),0,'no needless rename without a clash');
 await serverModuleJs(one);
 // A space in a tab name cleans away, an underscore the owner wrote stays: Products List and
 // Products_List are different tabs and keep different names (My_Sub is never cleaned to MySub).
 const names=pageServerSource({pageApi:'smart_catalog',entries:[
  entry('a.click','custom/Products List','Products List'),
  entry('b.click','custom/Products_List','Products_List'),
  entry('c.click','custom/My_Sub','My_Sub'),
  entry('d.click','custom/MySub','MySub')]});
 assert.ok(names,'the page has no server module');
 assert.equal(declared(names,'customProductsListActions'),1,'space cleans away');
 assert.equal(declared(names,'customProducts_ListActions'),1,'underscore stays');
 assert.equal(declared(names,'customMy_SubActions'),1,'My_Sub stays My_Sub');
 assert.equal(declared(names,'customMySubActions'),1,'MySub is a different tab, no number needed');
 await serverModuleJs(names);
});
