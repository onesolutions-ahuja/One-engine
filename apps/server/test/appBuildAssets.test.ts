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
import {serverModuleJs} from '../src/page-compiler/standalone/serverActions.js';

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

test('an error with no detail still gives one readable line',()=>{
 assert.equal(standaloneFailure(new Error('boom\n  at somewhere')),'boom');
 assert.equal(standaloneFailure(null),'unknown error');
});
