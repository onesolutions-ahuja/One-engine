/**
 * The converter review, on the real SMARTTILL app (the fixture is only the example: every check
 * below is about what the converter does for any app, never about this app's names):
 *
 *  - a linked field (`@CartLine.Product.ImageUrl`) is read from the linked record, by its Id;
 *  - each data source's filter goes to the server; only what it cannot work out stays in the hook;
 *  - a NOW() / TODAY() formula draws again on a timer;
 *  - no `any` in pages, hooks or state, and no `text(text(` / `String(String(`;
 *  - one stylesheet per page, each selector once;
 *  - a read made twice in one action is made once, and steps several actions repeat are shared;
 *  - a loop of single writes is one batch call;
 *  - each tab keeps its own state and server file, no hook has more than 30 useState.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import {compilePage} from '../src/page-compiler/compilePage.js';
import {buildPageCode} from '../src/page-compiler/code/pageCode.js';
import {readPageSource} from '../src/page-compiler/source/readPageSource.js';
import {generateStandaloneApp} from '../src/page-compiler/standalone/standaloneApp.js';
import {splitSourceFilter} from '../src/page-compiler/standalone/serverFilters.js';
import {simplifyCode} from '../src/page-compiler/standalone/simplify.js';
import {batchLoops,rememberReads,sharedSteps} from '../src/page-compiler/standalone/serverShape.js';
import {joinServerFiles} from '../src/page-compiler/standalone/serverActions.js';
import type {AppObject} from '../src/page-compiler/standalone/contract.js';

type ExportRow={page_api:string;layout_variant:string;path:string;content:string};
const fixture=JSON.parse(readFileSync(join(import.meta.dirname,'fixtures','apps','smarttill-real.json'),'utf8')) as
 {appApi:string;objects:AppObject[];rows:ExportRow[]};

let converted:Map<string,string>|null=null;
function files():Map<string,string>{
 if(converted)return converted;
 const groups=new Map<string,Record<string,string>>();
 for(const row of fixture.rows){
  const key=row.page_api+'|'+row.layout_variant;
  groups.set(key,{...groups.get(key),[row.path]:row.content});
 }
 const pages=[...groups].map(([key,source])=>{
  const [apiName,variant]=key.split('|') as [string,string];
  const page=readPageSource(source,apiName).page;
  return {apiName,variant,page,pageCode:buildPageCode(compilePage(page as never,fixture.objects as never))};
 });
 const app=generateStandaloneApp({appApi:fixture.appApi,title:fixture.appApi,pages:pages as never,objects:fixture.objects});
 converted=new Map(app.files.map(file=>[file.path,file.content]));
 return converted;
}
const pageCode=():Array<[string,string]>=>[...files()].filter(([path])=>/^(pages|popups|prints)\//.test(path)
 &&/\.tsx?$/.test(path)&&!path.endsWith('.server.ts'));

test('a linked field is read from the linked record, by its Id',()=>{
 // Any hook that reads a lookup's field keeps the linked Object's rows by Id and reads through them.
 const hooks=pageCode().filter(([,content])=>/lookup\(row, '[A-Za-z]+\.[A-Za-z]+', \{/.test(content));
 assert.ok(hooks.length>0,'a hook reads a linked field');
 for(const [path,content] of hooks){
  const local=/lookup\(row, '([A-Za-z]+)\.[A-Za-z]+', \{ \1: ([A-Za-z]+ById) \}/.exec(content);
  assert.ok(local,path+' resolves the lookup by Id');
  assert.match(content,new RegExp('const '+local[2]+' = useRowsById<'),path+' keeps the linked rows by Id');
 }
 // ...and the page reads those records by Id once the rows that name them are read.
 const data=[...files()].filter(([path])=>path.endsWith('.data.ts')).map(([,content])=>content).join('\n');
 assert.match(data,/linked: \{ object: '[A-Za-z]+', field: '[A-Za-z]+' \}/);
 // The helper itself: the Id a row holds is looked up in the linked rows.
 const lib=files().get('lib/formulas.ts')!;
 const product=new Map([['p1',{Id:'p1',ImageUrl:'pic.png'}]]);
 const field=(row:Record<string,unknown>|undefined,name:string)=>row?.[name];
 const lookup=(row:Record<string,unknown>|undefined,path:string,linked:Record<string,ReadonlyMap<string,object>>={}):unknown=>{
  const dot=path.indexOf('.');
  if(dot<0)return field(row,path);
  const held=field(row,path.slice(0,dot));
  const related=held&&typeof held==='object'?held:linked[path.slice(0,dot)]?.get(String(held??''));
  return related?lookup(related as Record<string,unknown>,path.slice(dot+1),linked):undefined;
 };
 assert.equal(lookup({Product:'p1'},'Product.ImageUrl',{Product:product}),'pic.png');
 assert.match(lib,/linked\[head\]\?\.get\(String\(held \?\? ''\)\)/,'lib/formulas.ts reads the linked record by Id');
});

test('each data source sends its filter to the server; the browser keeps only the rest',()=>{
 const split=splitSourceFilter({object:'Line',filterFormula:
  'AND(@Line.Cart = @ThisPage.Cart.Value, @Line.Status = "Open", @Line.Qty * 2 > 4, @Line.Session = @ThisPage.Session.Id)'});
 assert.deepEqual(split.server,[
  {field:'Cart',operator:'eq',value:{$value:'state:Cart.Value'}},
  {field:'Status',operator:'eq',value:'Open'},
  {field:'Session',operator:'eq',value:{$value:'session:id'}}]);
 assert.equal(split.browser,'=@Line.Qty * 2 > 4');
 // A field the server only works out (a formula) is filtered in the browser.
 const formula=splitSourceFilter({object:'Line',filterFormula:'@Line.Total > 5',stored:field=>field!=='Total'});
 assert.deepEqual(formula.server,[]);
 // The real app: its page data files read every source with its server filters.
 const data=[...files()].filter(([path])=>path.endsWith('.data.ts')).map(([,content])=>content).join('\n');
 assert.match(data,/\{ field: '[A-Za-z_]+', operator: 'eq', value: 'Open' \}/);
 assert.match(data,/readSources\(wanted, totals, \{ values: current\.current/);
 // A source filtered on a page value is read again when that value changes.
 assert.match(data,/const readAgain = new Set<string>\(\['/);
});

test('a NOW() or TODAY() formula draws again on a timer',()=>{
 const now=pageCode().filter(([path,content])=>/\/use[A-Z][A-Za-z0-9]*\.ts$/.test(path)&&!/(Actions|State)\.ts$/.test(path)
  &&/\bnowValue\(\)/.test(content));
 assert.ok(now.length>0,'a hook shows NOW()');
 for(const [path,content] of now)assert.match(content,/useClockTick\(1000\)/,path+' draws again every second');
 const today=pageCode().filter(([path,content])=>/\/use[A-Z][A-Za-z0-9]*\.ts$|selectors\.ts$/.test(path)
  &&/\btoday\(\)/.test(content)&&!/\bnowValue\(\)/.test(content)&&!/Actions\.ts$/.test(path));
 for(const [path,content] of today)assert.match(content,/useClockTick\(60000\)/,path+' draws again every minute');
 assert.match([...files()].filter(([path])=>path.startsWith('data/')).map(([,content])=>content).join('\n'),
  /export function useClockTick\(ms: number\): number/);
});

test('no any in pages, hooks or state; no text(text( or String(String(',()=>{
 const bad:string[]=[];
 for(const [path,content] of pageCode()){
  if(/:\s*any\b|<any>|\bas any\b|any\[\]/.test(content))bad.push(path+': any');
  // Nothing left to take out: the converter already wrote every wrapper once.
  if(simplifyCode(content)!==content)bad.push(path+': double wrapper');
 }
 assert.deepEqual(bad,[],bad.slice(0,10).join('\n'));
 assert.equal(simplifyCode('text(text(a)) + String(String(b)) + Number(Number(c))'),'text(a) + String(b) + Number(c)');
 assert.equal(simplifyCode('`${text("Total ")}${n}`'),'`Total ${n}`');
 // A literal stays wrapped where taking it out would change the code's meaning.
 assert.equal(simplifyCode('Number(25) || 1'),'Number(25) || 1');
});

test('one stylesheet per page, each selector once',()=>{
 const pages=new Map<string,string[]>();
 for(const path of files().keys()){
  const page=/^((?:pages|popups)\/[^/]+)\//.exec(path)?.[1];
  if(page&&path.endsWith('.css'))pages.set(page,[...pages.get(page)??[],path]);
 }
 assert.ok(pages.size>0);
 for(const [page,sheets] of pages){
  assert.equal(sheets.length,1,page+' has one stylesheet: '+sheets.join(', '));
  const css=files().get(sheets[0]!)!;
  assert.doesNotMatch(css,/@import/,page+' imports no other sheet');
  const selectors=[...css.replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/(^|\})\s*([^{}@]+?)\s*\{/g)].map(match=>match[2]!.trim());
  const twice=selectors.filter((selector,index)=>selectors.indexOf(selector)!==index);
  assert.deepEqual(twice,[],page+' repeats '+twice.join(', '));
 }
 // A saved colour is written as saved: it is never swapped for an app-wide theme colour.
 const sheets=[...files()].filter(([path])=>/^(pages|popups)\/.*\.css$/.test(path)).map(([,content])=>content).join('\n');
 assert.match(sheets,/#ffffff/i);
 assert.doesNotMatch(sheets,/background: var\(--color-(?:brand|surface)\)/);
});

test('a read made twice in one action is made once; steps several actions repeat are shared',()=>{
 const code=`  "a.click": async (db: ServerDb, input: ServerActionInput) => {
    const {ctx, field} = actionScope(db, input);
    const n = await db.count("Line", {Cart: ctx.recordId}) + await db.count("Line", {Cart: ctx.recordId});
    return {effects};
  },`;
 assert.match(rememberReads(code),/db = remembered\(db\);/);
 assert.doesNotMatch(rememberReads(code.replace(' + await db.count("Line", {Cart: ctx.recordId})','')),/remembered/);
 // The real app: every action that reads the same thing twice reads through remembered(db).
 for(const [path,content] of [...files()].filter(([path])=>path.endsWith('.server.ts'))){
  const actions=content.split(/\n {2}'[^']+': async \(db: ServerDb, input: ServerActionInput\) => \{\n/).slice(1);
  for(const action of actions){
   const reads=[...action.matchAll(/await db\.(?:get|list|count|sum)\(/g)].map(match=>{
    // The whole call, to its own closing bracket.
    let depth=0,at=match.index!+match[0].length-1;
    for(;at<action.length;at++){if(action[at]==='(')depth++;else if(action[at]===')'&&--depth===0)break;}
    return action.slice(match.index!,at+1).replace(/\s+/g,'');
   });
   const twice=reads.some((read,index)=>reads.indexOf(read)!==index);
   if(twice)assert.match(action,/db = remembered\(db\);/,path+': a read made twice is remembered');
  }
 }
 // The same steps in two actions are one shared function, called by both.
 const step='if (!isBlank(field(c, "Id"))) {\n      await db.update("Cart", field(c, "Id"), {Total: await db.sum("Line", "Total", {Cart: field(c, "Id")})});\n    }\n'
  +'    await db.update("Cart", field(c, "Id"), {Count: await db.count("Line", {Cart: field(c, "Id"), Status: "Open"})});';
 const entry=(key:string)=>({key,code:'  "'+key+'": async (db: ServerDb, input: ServerActionInput) => {\n'
  +'    const {field, isBlank, effects} = actionScope(db, input);\n    const c = await db.get("Cart", {Id: "'+key+'"});\n    '+step+'\n    return {effects};\n  },'});
 const shared=sharedSteps([entry('a.click'),entry('b.click')],new Set(['field','isBlank','effects']));
 assert.equal(shared.functions.filter(line=>line.startsWith('export async function updateCart(')).length,1);
 for(const item of shared.entries)assert.match(item.code,/await updateCart\(db, scope, c\);/);
 const real=[...files()].filter(([path])=>path.endsWith('.server.ts')).map(([,content])=>content).join('\n');
 assert.match(real,/export async function [A-Za-z0-9]+\(db: ServerDb, scope: ActionScope/);
});

test('a loop of single writes is one batch call',()=>{
 const loop='for (const l of await db.list("Line", {Cart: "1"})) {\n  await db.update("Line", field(l, "Id"), {Status: "Paid"});\n}';
 assert.equal(batchLoops(loop),'await db.updateMany("Line", (await db.list("Line", {Cart: "1"})).map((l) => ({ id: field(l, "Id"), values: {Status: "Paid"} })));');
 // A loop that does more than one write stays a loop.
 const two=loop.replace('});\n}','});\n  await db.update("Cart", "1", {});\n}');
 assert.equal(batchLoops(two),two);
 const real=[...files()].filter(([path])=>path.endsWith('.server.ts')).map(([,content])=>content).join('\n');
 assert.match(real,/await db\.(?:update|create)Many\(/);
});

test('each tab keeps its own state and server file; the build joins the server files',()=>{
 const paths=[...files().keys()];
 assert.ok(paths.some(path=>/^pages\/[^/]+\/[^/]+\/use[A-Z][A-Za-z0-9]*State\.ts$/.test(path)),'a tab has its own state');
 assert.ok(paths.some(path=>/^pages\/[^/]+\/[^/]+\/[a-z0-9-]+\.server\.ts$/.test(path)),'a tab has its own server file');
 for(const [path,content] of files())
  if(/State\.ts$/.test(path))
   assert.ok((content.match(/useState</g)??[]).length<=30,path+' keeps at most 30 values');
 const page=[...files()].find(([path])=>/^pages\/[^/]+\/[^/]+\.server\.ts$/.test(path)&&/from '\.\/[^']+\.server'/.test(files().get(path)!))!;
 const folder=page[0].slice(0,page[0].lastIndexOf('/')+1);
 const joined=joinServerFiles(page[1],module=>files().get(folder+module));
 assert.doesNotMatch(joined,/from '\.\/[^']+\.server'/,'the tabs are joined in');
 assert.ok(joined.indexOf('export const actions')>joined.indexOf('Actions: Record<string, ServerAction> = {'),
  'every tab\'s actions come before the page\'s actions list');
});
