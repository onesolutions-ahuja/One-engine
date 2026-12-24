/**
 * "Add" on a product card and "+" on a cart line read the product the tapped row points at, then its
 * options. The page holds those rows for what is on screen, so the tap shows at once; the server still
 * runs the same action and its answer is what stays.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {compileActionFormula} from '../../server/src/page-compiler/code/generateCode';
import {F,O} from '../../server/src/page-compiler/code/formulaLibrary';
import {buildPageCode,pageCodeModule} from '../../server/src/page-compiler/code/pageCode';
import {serverPageCode} from '../../server/src/page-compiler/code/serverPageCode';
import {executePageCodeAction,loadPageRecordSets,parsePageCodeRequest} from '../../server/src/system-support/page-code-runtime';
import {createPageCodeRuntime,type PageCode} from '../src/core/pages/PageCompiler/pageCodeRuntime';

type Row=Record<string,any>;
const id=(n:number)=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');
const NOBODY='00000000-0000-4000-8000-000000000000';
const ADD='=ACTIONS(GETRECORD(Product, Id, @record.Product, AS(product)), LET(p, product), IF(COUNTIFS(Combo, Product, p.Id, Active, TRUE) > 0, SCREEN(combo, popup, p.Id), '
 +'IF(AND(p.TrackStock, p.Stock <= 0), INFOSCREEN("Out of stock"), ACTIONS(GETRECORD(Cart, Status, "Open", SessionKey, @ThisPage.Session.Id, AS(cart)), LET(cartId, cart.Id), '
 +'GETRECORD(Customer, Id, BLANKVALUE(cart.Customer, "'+NOBODY+'"), AS(who)), '
 +'CREATERECORD(CartLine, Cart, cartId, Product, p.Id, Name, p.Name, Quantity, 1, LineTotal, p.Price, Status, "Open"), '
 +'UPDATERECORD(Cart, cartId, Total, ROUND(SUMIFS(CartLine, LineTotal, Cart, cartId) * (1 - cart.DiscountPercent / 100), 2), Note, BLANKVALUE(who.Name, "")))))) ';
const PLUS='=ACTIONS(GETRECORD(Product, Id, @record.Product, AS(p)), UPDATERECORD(CartLine, @recordId, Quantity, @record.Quantity + 1, LineTotal, (@record.Quantity + 1) * p.Price))';
const compiled={apiName:'till',components:[
 {id:'grid',objectApiName:'ProductLocation',formulas:[],actions:[{event:'click',kind:'Formula',formula:ADD}]},
 {id:'cart',objectApiName:'CartLine',formulas:[],actions:[{event:'plus',kind:'Formula',formula:PLUS}]}]};

test('the page holds the records the shown rows point at, and what hangs off them',()=>{
 const sets=compileActionFormula(ADD,'ProductLocation').sets.map(set=>[set.object,set.parent?.key??'',set.parent?.field??'']);
 assert.deepEqual(sets.filter(([,parent])=>parent.startsWith('@shown:')),[
  ['Product','@shown:ProductLocation.Product','Id'],['Combo','@shown:ProductLocation.Product','Product']]);
 // `cartId = cart.Id`: the lines of the open cart, by the open cart's own set.
 assert.ok(sets.some(([object,parent])=>object==='CartLine'&&parent.startsWith('Cart|')));
 // A name of the action itself is not the tapped row; a page without a tapped row holds nothing.
 assert.equal(compileActionFormula('=ACTIONS(LET(record, 1), GETRECORD(Product, Id, record.Product, AS(p)))','CartLine').sets.length,0);
 assert.equal(compileActionFormula('=GETRECORD(Product, Id, @record.Product, AS(p))','').sets.length,0);
});

function shop(){
 const tables:Record<string,Row[]>={
  Product:[{Id:id(10),Name:'Water',Price:1,TrackStock:true,Stock:5},{Id:id(11),Name:'Meal',Price:5},{Id:id(12),Name:'Gone',Price:1,TrackStock:true,Stock:0}],
  ProductLocation:[10,11,12].map(n=>({Id:id(20+n),Product:id(n)})),
  Combo:[{Id:id(40),Product:id(11),Active:true}],Customer:[],
  Cart:[{Id:id(1),Status:'Open',SessionKey:'s',Total:0,DiscountPercent:10}],CartLine:[]};
 const reads:string[]=[];let next=100;
 const fits=(row:Row,filters:Row[])=>filters.every(f=>f.operator==='isBlank'?row[f.field]==null||row[f.field]===''
  :f.operator==='in'?f.value.includes(row[f.field]):String(row[f.field]??'')===String(f.value));
 const records={
  async list(_t:string,_u:string,object:string,limit:number,_o:number,options:Row={}){reads.push(object);
   const rows=(tables[object]??[]).filter(row=>fits(row,options.filters??[]));return {records:structuredClone(rows.slice(0,limit)),total:rows.length};},
  async get(_t:string,_u:string,object:string,key:string){const row=(tables[object]??[]).find(item=>item.Id===key);
   if(!row)throw Error('Record not found');return structuredClone(row);},
  async create(_t:string,_u:string,object:string,values:Row){const key=id(++next);(tables[object]??=[]).push({Id:key,...values});return key;},
  async update(_t:string,_u:string,object:string,key:string,values:Row){Object.assign(tables[object]!.find(row=>row.Id===key)!,values);},
  async remove(){throw Error('not used');}};
 const deps={db:{transaction:async(run:()=>unknown)=>run(),query:async()=>({rows:[]})},records} as never,actor={tenant_id:'t',user_id:'u'};
 const code=buildPageCode(compiled as never),server=serverPageCode(code);
 const browser=(new Function('F','O',pageCodeModule(code).replace(/export /g,'')+'\nreturn createCode(F, O);') as (f:unknown,o:unknown)=>PageCode)(F,O);
 const bodies:Array<{path:string;body:Row}>=[];let answers:Array<()=>void>=[];let held=false;
 const shownRows=(rows:string)=>{const [object,field='Id']=rows.split('.');
  return [...new Set((tables[object!]??[]).map(row=>String(row[field]??'')).filter(Boolean))];};
 const page=createPageCodeRuntime(browser,{endpoint:'/apps/X',build:{buildId:'b'},sessionId:()=>'s',state:()=>({}),shownRows,
  request:(async(path:string,init:{body:string})=>{
   const body=JSON.parse(init.body) as Row;bodies.push({path,body});
   const request=parsePageCodeRequest(body.request);
   if(path.endsWith('/sets'))return {ok:true,sets:await loadPageRecordSets(deps,actor,server,request,{shownOnly:body.shownOnly===true})};
   if(!path.endsWith('/execute'))return {ok:true,values:[]};
   if(held)await new Promise<void>(resolve=>answers.push(resolve));
   return executePageCodeAction(deps,actor,server,body.key,request,'');
  }) as never});
 const tap=async(key:string,object:string,row:Row)=>{
  const shown:Row[]=[],effects:string[]=[];held=true;
  const running=page.run(key,{recordId:row.Id,record:row},object,{show:update=>{shown.push(update as Row);},
   effects:async list=>{effects.push(...list.map(item=>item.name));}});
  await new Promise(resolve=>setTimeout(resolve,5));
  const before=shown.length,early=[...effects];
  held=false;answers.forEach(go=>go());answers=[];await running;
  return {instant:before>0,early,predicted:shown.find(item=>item.optimistic),saved:shown.at(-1)!,effects};
 };
 const settle=()=>new Promise(resolve=>setTimeout(resolve,160));
 return {tables,reads,page,bodies,tap,settle};
}
const plain=(changes:Row[])=>changes.map(change=>{const {Id:_id,CreatedAt:_at,...record}=change.record;return [change.objectApiName,change.operation,record];});

test('add and + show at once, with exactly what the server then saves',async()=>{
 const {tables,page,tap,settle}=shop();
 await page.loadSets();
 const add=await tap('grid:click','ProductLocation',tables.ProductLocation![0]!);
 assert.equal(add.instant,true,JSON.stringify(page.misses));
 const last=(changes:Row[])=>plain(changes).filter(([object])=>object==='Cart').at(-1);
 assert.deepEqual(last(add.predicted!.changes),last(add.saved.changes));
 assert.equal(tables.Cart![0]!.Total,.9,'the cart discount is in the total');
 page.shownChanged();await settle();
 const plus=await tap('cart:plus','CartLine',structuredClone(tables.CartLine![0]!));
 assert.equal(plus.instant,true,JSON.stringify(page.misses));
 assert.deepEqual(plain(plus.predicted!.changes),plain(plus.saved.changes));
 assert.equal(tables.CartLine![0]!.Quantity,2);
 assert.deepEqual(page.misses,[]);
});

test('a combo opens its popup and an empty shelf says so, without waiting for the server',async()=>{
 const {tables,page,tap,bodies}=shop();
 await page.loadSets();bodies.length=0;
 const combo=await tap('grid:click','ProductLocation',tables.ProductLocation![1]!);
 assert.deepEqual(combo.early,['SCREEN']);
 const gone=await tap('grid:click','ProductLocation',tables.ProductLocation![2]!);
 assert.deepEqual(gone.effects,['INFO']);
 assert.equal(bodies.filter(item=>item.path.endsWith('/execute')).length,0,'nothing to save, nothing sent');
 assert.equal(tables.CartLine!.length,0);
});

test('a tap neither sends nor reads again the products on screen',async()=>{
 const {tables,page,tap,bodies,reads}=shop();
 await page.loadSets();reads.length=0;bodies.length=0;
 await tap('grid:click','ProductLocation',tables.ProductLocation![0]!);
 const sent=bodies.find(item=>item.path.endsWith('/execute'))!.body.request;
 assert.ok(!Object.keys(sent.shown??{}).some(name=>name.includes('.')));
 // (The action itself counts the tapped product's combos once.)
 assert.equal(reads.filter(object=>object==='Combo').length,1);
 assert.equal(reads.filter(object=>object==='Product').length,0);
 // Its rows are still held afterwards: the next tap is instant too.
 assert.equal((await tap('grid:click','ProductLocation',tables.ProductLocation![0]!)).instant,true);
});

test('a new cart line reads only what is new on screen, not the grid\'s products again',async()=>{
 const {tables,page,tap,bodies,settle}=shop();
 await page.loadSets();
 await tap('grid:click','ProductLocation',tables.ProductLocation![0]!);
 bodies.length=0;page.shownChanged();await settle();
 const asked=bodies.filter(item=>item.path.endsWith('/sets'));
 assert.equal(asked.length,1);
 assert.deepEqual(Object.keys(asked[0]!.body.request.shown),['CartLine.Product']);
 // The products of the grid were not in the answer: still held.
 assert.equal((await tap('grid:click','ProductLocation',tables.ProductLocation![0]!)).instant,true);
});

test('a product changed elsewhere is changed here too, and one deleted waits for the server',async()=>{
 const {tables,page,tap}=shop();
 await page.loadSets();
 tables.Product![0]!.Price=3;
 page.applyLiveRows('Product',[structuredClone(tables.Product![0]!)]);
 const add=await tap('grid:click','ProductLocation',tables.ProductLocation![0]!);
 assert.equal(add.predicted!.changes[0].record.LineTotal,3);
 // The server decides whatever the screen predicted.
 tables.Product![0]!.Stock=0;
 const wrong=await tap('grid:click','ProductLocation',tables.ProductLocation![0]!);
 assert.equal(wrong.instant,true);
 assert.deepEqual(wrong.saved.changes,[],'not saved: the prediction is taken back');
 assert.equal(tables.CartLine!.length,1);
});
