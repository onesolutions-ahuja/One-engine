/** A page with formulas is written out, checked and accepted for the device copy. IF was refused before. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {buildPageCode} from '../src/page-compiler/code/pageCode.js';
import {compilePage} from '../src/page-compiler/compilePage.js';
import {generatePageSource} from '../src/page-compiler/source/generatePageSource.js';
import {checkServerPageFiles} from '../src/page-compiler/source/serverPageCodeFromFiles.js';
const objects=[{apiName:'Cart',label:'Cart',fields:[{apiName:'Status',label:'Status',dataType:'Text'},{apiName:'Total',label:'Total',dataType:'Number'}]}];
for(const [name,formula] of Object.entries({
 IF:'IF(@ThisPage.T.Value = "a", SCREEN(Till), "")',
 GETRECORD:'ACTIONS(GETRECORD(Cart, Status,"Open", AS(c)), @ThisPage.T.Value = c.Total)',
 FOREACH:'FOREACH(Cart, Status,"Open", AS(c), UPDATERECORD(Cart, c.Id, Status,"Held"))'}))
 test('a page using '+name+' passes the page check',async()=>{
  const item=(id:string,type:string,properties:object)=>({id,type,label:id,region:'main',visible:true,properties});
  const page={apiName:'Till',label:'Till',pageType:'App Page',components:[
   item('b','Custom:smart_button',{navigatorName:'Pay',label:'Pay',actionFlows:{click:{actionType:'Formula',formula}}}),
   item('t','Custom:smart_text',{navigatorName:'T'})]};
  const made=generatePageSource({appApi:'SHOP',pageApi:'Till',variant:'Custom',page,pageCode:buildPageCode(compilePage(page as never,objects as never))} as never) as unknown;
  const list=(Array.isArray(made)?made:(made as {files:unknown}).files) as Array<{path:string;content:string}>;
  assert.ok(list.length);
  await checkServerPageFiles(Object.fromEntries(list.map(file=>[file.path,file.content])),'Till');
 });
