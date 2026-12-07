/**
 * A page with 160 taps used to be one `<page>.actions.ts` of 1600 lines. The converter now cuts
 * it into `actions/<Name>.ts` behind the page's own file, which re-exports them:
 *
 *  - every file of the page's actions is under 500 lines, the index included;
 *  - the index is the page's hook: it calls the chunks and merges what they return, so the page
 *    still imports `use<Page>Actions` from `<page>.actions` and nothing else changes;
 *  - what is written is Prettier's own output for the app's settings, so the app's format check
 *    accepts it without a write;
 *  - none of the builder's machinery is in it: no `ctx.`, no `values["…"]`, no `as unknown as`.
 */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import {generateStandaloneApp} from '../src/page-compiler/standalone/standaloneApp.js';
import {readPageSource} from '../src/page-compiler/source/readPageSource.js';
import {compilePage} from '../src/page-compiler/compilePage.js';
import {buildPageCode} from '../src/page-compiler/code/pageCode.js';

const ROOT=join(import.meta.dirname,'..','..','..');
const FIXTURES=join(import.meta.dirname,'fixtures','apps');
const LIMIT=500;
const PAGE='pages/smart_till_billing_mp/';

type File={path:string;content:string};

/** The code export of a real app -> its pages, exactly as the publish build reads them. */
function realApp(name:string):{files:File[]}{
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

/** The page's own actions file, and the chunks it re-exports. */
const isPageActions=(path:string):boolean=>
 path===PAGE+'smart_till_billing_mp.actions.ts'||/^pages\/smart_till_billing_mp\/actions\/[^/]+\.ts$/.test(path);
const lines=(file:File):number=>file.content.split('\n').length;
const app=realApp('smarttill-real');
const files=app.files.filter(file=>file.path.startsWith(PAGE));
const actions=files.filter(file=>isPageActions(file.path));

test('a page past 500 lines is cut into actions/ behind its own file',()=>{
 assert.deepEqual(app.issues,[],'the app converts with no issue');
 const index=actions.find(file=>file.path===PAGE+'smart_till_billing_mp.actions.ts');
 assert.ok(index,'the page keeps its actions file');
 const chunks=actions.filter(file=>/\/actions\/[^/]+\.ts$/.test(file.path));
 assert.ok(chunks.length>1,"the page's taps are in more than one chunk");
 // Nothing of the page's actions is a file a person cannot read in one sitting.
 for(const file of [index,...chunks])
  assert.ok(lines(file)<=LIMIT,file.path+' is '+lines(file)+' lines');
 // The index is the page's one hook: it calls each chunk and merges them.
 for(const chunk of chunks){
  const hook=/export function (use[A-Za-z0-9_$]+Actions)\(/.exec(chunk.content)?.[1];
  assert.ok(hook,chunk.path+' exports its hook');
  assert.match(index.content,new RegExp('\\.\\.\\.'+hook+'\\('),'the index merges '+hook);
  assert.match(index.content,/from '\.\/actions\//,'the index imports its chunks');
 }
 assert.match(index.content,/export function useSmartTillBillingMpActions\(/,"the page's hook is the index");
});

test('the split files carry no builder machinery',()=>{
 for(const file of actions){
  assert.doesNotMatch(file.content,/\bctx\./,file.path+': no context object');
  assert.doesNotMatch(file.content,/as unknown as/,file.path+': no cast through unknown');
  assert.doesNotMatch(file.content,/\(\$v\)\s*=>/,file.path+': no shorthand value lambda');
  assert.doesNotMatch(file.content,/\bfield\(row\./,file.path+': no row read through a builder');
  assert.doesNotMatch(file.content,/data-library-component-id/,file.path+": no builder id");
 }
});

test("the split files are what the app's Prettier check accepts",()=>{
 const prettier=join(ROOT,'node_modules','prettier','bin','prettier.cjs');
 const dir=mkdtempSync(join(ROOT,'.tmp-split-'));
 try{
  for(const file of actions){
   const written=execFileSync(process.execPath,
    [prettier,'--no-config','--single-quote','--print-width','100','--stdin-filepath',join(dir,'file.ts')],
    {input:file.content,encoding:'utf8'});
   assert.equal(written,file.content,file.path+' is not what Prettier writes');
  }
  assert.ok(actions.length>1,'the page has split files to check');
 }finally{rmSync(dir,{recursive:true,force:true});}
});
