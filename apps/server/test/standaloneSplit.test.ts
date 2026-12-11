import assert from 'node:assert/strict';
import {test} from 'node:test';
import {CHUNK,parseStandaloneAssetPath,standaloneChunk} from '../src/page-compiler/standalone/standaloneStore.js';
import {appFiles} from '../src/page-compiler/standalone/appFiles.js';

test('a split build serves its page files by name, and nothing else',()=>{
 const base='/api/apps/SMARTTILL/standalone/Qw8_92BWB40YHrU8WhH9TPCYlOTumlKy/';
 assert.equal(parseStandaloneAssetPath(base+'chunk-IWUMDN5D.js')?.file,'chunk-IWUMDN5D.js');
 assert.equal(parseStandaloneAssetPath(base+'chunk-../x.js'),null);
 assert.equal(parseStandaloneAssetPath(base+'other.js'),null);
 assert.ok(CHUNK.test('chunk-AB12.js'));
 const build={chunks:{'chunk-AB12.js':'export{}'}};
 assert.equal(standaloneChunk(build,'chunk-AB12.js'),'export{}');
 assert.equal(standaloneChunk(build,'chunk-ZZ99.js'),null);
 assert.equal(standaloneChunk(build,'app.js'),null);
 // A build made before pages were split has no page files.
 assert.equal(standaloneChunk({},'chunk-AB12.js'),null);
});

test('App.tsx loads each page when it shows, after every component style',()=>{
 const files=appFiles({appApi:'SHOP',title:'Shop',home:'till',
  componentCss:['components/Button.css','components/Cart.css'],
  pages:[{apiName:'till',folder:'till',module:'pages/till/TillPage'},
   {apiName:'kds',folder:'kds',module:'pages/kds/KdsPage'}] as never});
 const app=files.find(file=>file.path==='App.tsx')!.content;
 assert.match(app,/const Page0 = lazy\(pageFiles\[0\]!\);/);
 assert.match(app,/\(\) => import\(["']\.\/pages\/kds\/KdsPage["']\)/);
 assert.doesNotMatch(app,/import Page0 from/);
 const cartCss=app.search(/import ["']\.\/components\/Cart\.css["'];/);
 assert.ok(cartCss>0&&cartCss<app.indexOf('const pageFiles'));
 assert.match(app,/<Suspense fallback=\{null\}>/);
 const main=files.find(file=>file.path==='main.tsx')!.content;
 assert.match(main,/requestAnimationFrame/);
 assert.match(main,/designSizes/);
});
