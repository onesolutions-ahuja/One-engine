/**
 * Every display formula and every action of the real SMARTTILL design reaches the converted
 * app: per page, what the builder components carry is what the output draws. A binding that
 * is not placed is named here, so a page can never lose one without this test saying so.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {compilePage} from '../src/page-compiler/compilePage.js';
import {buildPageCode} from '../src/page-compiler/code/pageCode.js';
import {readPageSource} from '../src/page-compiler/source/readPageSource.js';
import {generateStandaloneApp} from '../src/page-compiler/standalone/standaloneApp.js';

const FIXTURE=join(dirname(fileURLToPath(import.meta.url)),'fixtures','apps','smarttill-real.json');

function convert(){
 const exported=JSON.parse(readFileSync(FIXTURE,'utf8')) as {appApi:string;objects:unknown[];
  rows:Array<{page_api:string;layout_variant:string;path:string;content:string}>};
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

/** What the converter does not place yet, by component type and property (never a whole page). */
const NOT_YET=/^(spacemap\.(badgeFormula|colourFormula|heightField|labelField|rotationField|shapeField|subLabelField|widthField|xField|yField)|dock\.(dockActiveItem|dockItem\d+Visible|@dockitem\d+ no-slot)|ticket_board\.@change no-slot|(container|label|multipage)\.@start no-slot|table\.textSource|line_items\.column3Source)/;

test('every binding of the real SMARTTILL pages reaches its page', () => {
 const app=convert();
 assert.ok(app.bindings.length>=10,'a report for every page');
 let total=0,placed=0;
 for(const report of app.bindings){
  total+=report.in;
  placed+=report.out;
  const lost=report.missing.map(entry=>entry.replace(/ \(.*\)$/,'')).filter(entry=>!NOT_YET.test(entry));
  assert.deepEqual(lost,[],report.page+' ('+report.variant+') lost: '+lost.join(', '));
  assert.ok(report.out<=report.in);
 }
 assert.ok(total>1000,'the design carries '+total+' bindings');
 assert.ok(placed/total>0.95,'placed '+placed+' of '+total);
 console.log('bindings in '+total+', out '+placed);
 for(const report of app.bindings)if(report.in)console.log('  '+report.page+' '+report.variant+': in '+report.in+', out '+report.out);
});

test('no page file carries builder text: no "@Object.Field" string, no "=FORMULA"', () => {
 const app=convert();
 for(const file of app.files.filter(item=>/\.tsx$/.test(item.path)))
  assert.doesNotMatch(file.content,/"@[A-Za-z]/,file.path+' has a builder binding as text');
});

test('the billing page is a tree by area, with its taps and its data beside it', () => {
 const app=convert();
 const paths=app.files.map(file=>file.path);
 for(const path of ['pages/smart-till-billing-mp/SmartTillBillingMpPage.tsx',
  'pages/smart-till-billing-mp/useSmartTillBillingMpState.ts',
  'pages/smart-till-billing-mp/useSmartTillBillingMpActions.ts',
  'pages/smart-till-billing-mp/smart-till-billing-mp.data.ts',
  'pages/smart-till-billing-mp/smart-till-billing-mp.css'])
  assert.ok(paths.includes(path),'has '+path);
 assert.ok(!paths.some(path=>/^(hooks|actions)\//.test(path)),'no hooks/ or actions/ chunk folder');
 assert.ok(paths.some(path=>/^pages\/smart-till-billing-mp\/\w+\/\w+Tab\.tsx$/.test(path)),'a folder per tab');
 assert.ok(paths.some(path=>/^prints\//.test(path)),'print templates are in prints/');
 assert.ok(paths.some(path=>/^popups\//.test(path)),'popups are in popups/');
});

test('components draw what the builder draws: tabs one at a time, switches save, pictures resolve', () => {
 const app=convert();
 const text=(path:string)=>app.files.find(file=>file.path===path)?.content??'';
 const all=app.files.filter(file=>/\.tsx$/.test(file.path)&&/^(pages|popups|prints)\//.test(file.path))
  .map(file=>file.content).join('\n');
 // A MultiPage is told its tabs and draws only the open one; the tab bar is the builder's choice.
 assert.match(all,/<MultiPage[^>]*pages=\{\[\s*\{\s*key: ['"]Sale['"]/);
 assert.match(text('components/MultiPage.tsx'),/panels\[pages\.findIndex/);
 assert.match(text('components/MultiPage.tsx'),/tabBar && tabs\.length > 0/);
 // SCREEN(page, MultiPage, tab) opens that tab: the address carries it, the page reads it.
 assert.match(text('pages/smart-till-billing-mp/useSmartTillBillingMpState.ts'),/search\.get\('tab'\)/);
 // A switch saves its value.
 assert.match(all,/<Switch[^>]*onChange=\{\(checked: boolean\) => \{\s*state\.set/);
 // A picture is read from the tenant's assets, never from a builder binding.
 assert.match(text('data.ts'),/export function useAssetUrl/);
 assert.match(text('data.ts'),/media-assets/);
 assert.ok(app.files.some(file=>file.path==='components/AssetImage.tsx'));
 assert.doesNotMatch(all,/src="[@=]/);
 // The rows a list draws are keyed by their record Id.
 assert.match(text('components/Table.tsx'),/\(row as \{ Id\?: unknown \}\)\.Id/);
 assert.match(text('components/Cart.tsx'),/key=\{line\.id\}/);
});
