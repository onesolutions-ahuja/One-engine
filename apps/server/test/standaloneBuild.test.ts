/**
 * The converter as production runs it: the compiled build, not the source.
 *
 * Production starts `node dist-system/system-support/entrypoint.js` after `npm run build:system`,
 * and tsc emits only the files a static import reaches. This test builds once, imports the
 * converter from dist-system (never from src) and converts a real fixture, so a half of the
 * converter that the build does not ship fails here instead of silently writing the old app.
 */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';

const SERVER=join(import.meta.dirname,'..');
const DIST=join(SERVER,'dist-system');
const FIXTURE=join(import.meta.dirname,'fixtures','apps','smarttill-till.json');

type ConvertedFile={path:string;content:string};
type Converter={generateStandaloneApp(input:{appApi:string;title?:string;pages:unknown[];
 objects?:unknown[];tenantBrand?:Record<string,string>}):{files:ConvertedFile[];issues:string[]}};

test('the built converter writes the one wired app: components, no page-fit, no per-property code',
 {timeout:900_000},async () => {
  // One build for the whole test: the same command production runs.
  execFileSync('npm',['run','build:system'],{cwd:SERVER,stdio:'pipe',
   shell:process.platform==='win32',maxBuffer:64*1024*1024});
  const standalone=join(DIST,'page-compiler','standalone');
  for(const emitted of [join('components','index.js'),'pageLogic.js','standaloneApp.js'])
   assert.ok(existsSync(join(standalone,emitted)),'the build did not emit '+emitted);

  const converter=await import(pathToFileURL(join(standalone,'standaloneApp.js')).href) as Converter;
  const app=JSON.parse(readFileSync(FIXTURE,'utf8')) as {appApi:string;title:string;
   objects:unknown[];pages:unknown[]};
  const converted=converter.generateStandaloneApp({appApi:app.appApi,title:app.title,
   objects:app.objects,pages:app.pages,tenantBrand:{Primary:'#123456'}});

  assert.deepEqual(converted.issues,[],'the build reported: '+converted.issues.join(' | '));
  assert.ok(converted.files.some(file=>file.path.startsWith('components/')),
   'the app has no components/ folder: '+converted.files.map(file=>file.path).join(', '));
  assert.equal(converted.files.some(file=>file.path.split('/').pop()==='usePageFit.ts'),false,
   'the app still has usePageFit.ts (the old converter ran)');
  const old=/usePageFit|_filterFormula|_column[2-5]Source|_visibleFormula|data-library-component-id/;
  for(const file of converted.files)
   assert.doesNotMatch(file.content,old,file.path+' still has output of the old converter');
 });
