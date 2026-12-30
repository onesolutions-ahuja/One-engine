/**
 * A list row that shows a value of the record it points at (@Product.Price on a stock row) follows
 * that record, wherever it is saved: this page, a popup, another page, another device. Only the
 * related values are read again; the values of before stay until the new ones are here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

const bus=new EventTarget();
Object.assign(globalThis,{window:Object.assign(bus,{location:{search:'',pathname:'/'}})});
const {createLinkedRecords,createLinkedValues}=await import('../src/core/pages/PageCompiler/linkedRecords');
const {createTabGate}=await import('../src/core/pages/PageRuntime/keptTabs');
type LiveEvent=import('../src/core/pages/PageCompiler/liveChanges').LiveEvent;

type Row=Record<string,unknown>;
const text=(apiName:string)=>({apiName,label:apiName,dataType:'Text',required:false,unique:false});
const lookup=(apiName:string,targetObject:string)=>({...text(apiName),dataType:'Lookup('+targetObject+')',relationship:{relationshipName:apiName,targetObject}});
const object=(apiName:string,fields:unknown[])=>({apiName,label:apiName,pluralLabel:apiName,kind:'Custom Object',description:'',fields});
const objects=[
 object('Category',[text('Name')]),
 object('Product',[text('Name'),text('Price'),lookup('Category','Category'),
  {...text('Sold'),rollup:{childObject:'SaleLine',summaryType:'COUNT'}}]),
 object('ProductLocation',[text('Name'),lookup('Product','Product')]),
 object('CartLine',[text('Name'),lookup('Product','Product')]),
 object('SaleLine',[text('Name'),lookup('Product','Product')])
] as never;
const tick=(ms=0)=>new Promise(resolve=>setTimeout(resolve,ms));
const stops:Array<()=>void>=[];
test.afterEach(()=>{for(const stop of stops.splice(0))stop();});

function till(options:{properties?:Row;gate?:ReturnType<typeof createTabGate>;connected?:boolean;hiddenWaitMs?:number}={}){
 const tables:Record<string,Row[]>={
  Product:[{Id:'p1',Name:'Cola',Price:'9.99',Category:'c1',Sold:1},{Id:'p2',Name:'Water',Price:'1.00',Category:'c1',Sold:1},{Id:'p9',Name:'Not shown',Price:'5',Category:'c9',Sold:1}],
  Category:[{Id:'c1',Name:'Drinks'},{Id:'c9',Name:'Other'}]};
 const reads:string[]=[],drawn:unknown[][]=[],fresh:boolean[]=[],values=new Map<string,unknown>();
 let live:(event:LiveEvent)=>void=()=>{};
 const net={down:false,hold:null as Promise<void>|null};
 const linked=createLinkedRecords(objects,'till',{connected:()=>options.connected??true,
  subscribe:listener=>{live=listener;return ()=>{live=()=>{};};}});
 const rows=[{Id:'l1',Product:'p1'},{Id:'l2',Product:'p2'}];
 const properties=options.properties??{cardTitle:'@ProductLocation.Product.Name',cardText:'@ProductLocation.Product.Price'};
 const list=createLinkedValues({objects,values,limit:2000,gate:options.gate,waitMs:5,hiddenWaitMs:options.hiddenWaitMs??20,retryMs:[15,15],recent:linked.recent,
  async getRecords(name,ids,isFresh){
   reads.push(name);fresh.push(isFresh);
   if(net.down)throw Error('Failed to fetch');
   const found=structuredClone(tables[name]!.filter(row=>ids.includes(String(row.Id))));
   if(net.hold)await net.hold;
   return found;
  },
  async getRecord(){throw Object.assign(Error('Record not found'),{status:404});},
  draw:shown=>{drawn.push(shown.rows);},failed:error=>{throw error;}});
 stops.push(linked.start(),list.start(linked.watch));
 const show=(on:Row[]=rows)=>list.show({key:JSON.stringify(on),root:'ProductLocation',rows:on,properties});
 show();
 const price=(row='l1',ref='@ProductLocation.Product.Price')=>(values.get(row) as Row|undefined)?.[ref];
 const save=(id:string,change:Row)=>{const all=Object.values(tables).flat();Object.assign(all.find(row=>row.Id===id)!,change);};
 const say=(detail:Row)=>bus.dispatchEvent(new CustomEvent('metadrive:page-flow-mutated',{detail}));
 return {tables,reads,drawn,fresh,values,net,show,price,save,say,live:(event:LiveEvent)=>live(event),linked,
  async ready(){await tick(3);assert.equal(price(),'9.99');reads.length=0;drawn.length=0;fresh.length=0;}};
}
const changed=(name:string,ids:string[],operation='update'):LiveEvent=>({kind:'change',change:{object:name,ids,count:ids.length,operation}});

test('a price saved on this page shows by itself',async()=>{
 const page=till();await page.ready();
 page.save('p1',{Price:'8.99'});
 page.say({pageSessionKey:'till',objectApiNames:['Product'],savedIds:{Product:['p1']}});
 await tick(20);
 assert.equal(page.price(),'8.99');
 assert.deepEqual(page.reads,['Product']);
 assert.deepEqual(page.fresh,[true],'never from a copy read before the save');
});

test('a price saved in a popup, or on another page of the app, shows by itself',async()=>{
 const page=till();await page.ready();
 page.save('p1',{Price:'8.99'});
 page.say({pageSessionKey:'popup-1',objectApiNames:['Product'],recordChanges:[{objectApiName:'Product',operation:'update',record:{Id:'p1',Price:'8.99'}}]});
 await tick(20);
 assert.equal(page.price(),'8.99');
 // What the popup hands over as it closes names the Object only.
 page.save('p2',{Price:'2.00'});
 page.say({pageSessionKey:'till',objectApiNames:['Product']});
 await tick(20);
 assert.equal(page.price('l2'),'2.00');
});

test('a price saved on another device shows by itself, also when only named or tapped there',async()=>{
 const page=till();await page.ready();
 page.save('p1',{Price:'8.99'});page.live(changed('Product',['p1']));
 await tick(20);
 assert.equal(page.price(),'8.99');
 page.save('p1',{Price:'7.99'});page.live({kind:'change',change:{object:'Product',ids:[],count:500,operation:'update'}});
 await tick(20);
 assert.equal(page.price(),'7.99');
 page.save('p1',{Price:'6.99'});
 page.live({kind:'settled',tap:{batch:'b',ok:true,changes:[{objectApiName:'Product',operation:'update',record:{Id:'p1'}}]}});
 await tick(20);
 assert.equal(page.price(),'6.99');
 // The stream was down: anything may have changed meanwhile.
 page.save('p1',{Price:'5.99'});page.live({kind:'resync'});
 await tick(20);
 assert.equal(page.price(),'5.99');
});

test('a save that has nothing to do with the shown records reads nothing',async()=>{
 const page=till();await page.ready();
 page.say({pageSessionKey:'till',objectApiNames:['CartLine'],savedIds:{CartLine:['x']}});
 page.say({pageSessionKey:'till',objectApiNames:[]});
 page.say({pageSessionKey:'till',objectApiNames:['Product'],optimistic:'b1'});
 page.say({pageSessionKey:'till',objectApiNames:['Product'],savedIds:{Product:['p9']}});
 page.live(changed('CartLine',['x']));page.live(changed('Product',['p9']));page.live(changed('Category',['c1']));
 // Another page did not say what it saved: the live stream does.
 page.say({pageSessionKey:'other'});
 // A sale changes a roll-up of the product, which these rows do not show.
 page.live(changed('SaleLine',['s1'],'insert'));
 await tick(30);
 assert.deepEqual(page.reads,[]);
 assert.equal(page.drawn.length,0);
});

test('without the live stream an unnamed save of another page is read',async()=>{
 const page=till({connected:false});await page.ready();
 page.save('p1',{Price:'8.99'});page.say({pageSessionKey:'other'});
 await tick(20);
 assert.equal(page.price(),'8.99');
});

test('a roll-up of the linked record follows the records it counts',async()=>{
 const page=till({properties:{cardText:'@ProductLocation.Product.Price',badge:'@ProductLocation.Product.Sold'}});await page.ready();
 page.save('p1',{Sold:2});page.live(changed('SaleLine',['s1'],'insert'));
 await tick(20);
 assert.equal(page.price('l1','@ProductLocation.Product.Sold'),2);
});

test('the values of before stay while the new ones are read, and quick changes are one read',async()=>{
 const page=till();await page.ready();
 let go=()=>{};page.net.hold=new Promise(resolve=>{go=resolve;});
 for(const price of ['8.99','7.99','6.99']){page.save('p1',{Price:price});page.live(changed('Product',['p1']));}
 await tick(20);
 assert.equal(page.price(),'9.99');assert.equal(page.drawn.length,0);
 go();page.net.hold=null;await tick(5);
 assert.equal(page.price(),'6.99');
 assert.deepEqual(page.reads,['Product']);assert.equal(page.drawn.length,1);
 // Saved again to the same values: no redraw.
 page.live(changed('Product',['p1']));await tick(20);
 assert.equal(page.drawn.length,1);
});

test('a save during a read is read after it, and a late older answer is not shown',async()=>{
 const page=till();
 await page.ready();
 // The rows are read (as on opening) and the answer is slow: it carries the old price.
 let slow=()=>{};page.net.hold=new Promise(resolve=>{slow=resolve;});
 page.show([{Id:'l1',Product:'p1'}]);await tick(2);
 page.net.hold=null;
 page.save('p1',{Price:'8.99'});page.live(changed('Product',['p1']));
 await tick(20);
 assert.equal(page.price(),'8.99');
 slow();await tick(5);
 assert.equal(page.price(),'8.99');
});

test('more than one step away: the category of the product',async()=>{
 const properties={cardText:'@ProductLocation.Product.Category.Name',price:'@ProductLocation.Product.Price'},ref='@ProductLocation.Product.Category.Name';
 const page=till({properties});await page.ready();
 page.save('c1',{Name:'Cold drinks'});page.live(changed('Category',['c1']));
 await tick(20);
 assert.equal(page.price('l1',ref),'Cold drinks');
 // The product moves to a category no row pointed at before; that one then changes.
 page.save('p1',{Category:'c9'});page.live(changed('Product',['p1']));await tick(20);
 assert.equal(page.price('l1',ref),'Other');
 page.save('c9',{Name:'Snacks'});page.live(changed('Category',['c9']));await tick(20);
 assert.equal(page.price('l1',ref),'Snacks');
});

test('a category changed while the rows are first read is not missed',async()=>{
 const ref='@ProductLocation.Product.Category.Name';
 const page=till({properties:{cardText:ref,price:'@ProductLocation.Product.Price'}});await page.ready();
 let slow=()=>{};page.net.hold=new Promise(resolve=>{slow=resolve;});
 page.show([{Id:'l1',Product:'p1'}]);await tick(2);
 page.live(changed('Category',['c1']));
 slow();page.net.hold=null;page.reads.length=0;
 page.save('c1',{Name:'Cold drinks'});
 await tick(20);
 assert.equal(page.price('l1',ref),'Cold drinks');
});

test('a deleted record shows nothing',async()=>{
 const page=till();await page.ready();
 page.tables.Product=page.tables.Product!.filter(row=>row.Id!=='p1');page.live(changed('Product',['p1'],'delete'));
 await tick(20);
 assert.equal(page.price(),'');assert.equal(page.price('l2'),'1.00');
});

test('no network: the values stay, and the read is tried again',async()=>{
 const page=till();await page.ready();
 page.net.down=true;page.save('p1',{Price:'8.99'});page.live(changed('Product',['p1']));
 await tick(12);
 assert.equal(page.price(),'9.99');
 page.net.down=false;await tick(40);
 assert.equal(page.price(),'8.99');
});

test('a page kept out of sight is ready with the new price, or reads it as it opens',async()=>{
 const gate=createTabGate(null),page=till({gate});await page.ready();
 gate.hide(true);
 page.save('p1',{Price:'8.99'});page.say({pageSessionKey:'back-office',objectApiNames:['Product'],savedIds:{Product:['p1']}});
 await tick(5);
 assert.deepEqual(page.reads,[],'the page in use goes first');
 await tick(40);
 assert.equal(page.price(),'8.99');
 const other=createTabGate(null),quick=till({gate:other,hiddenWaitMs:60_000});await quick.ready();
 other.hide(true);
 quick.save('p1',{Price:'8.99'});quick.live(changed('Product',['p1']));await tick(10);
 assert.equal(quick.price(),'9.99');
 other.hide(false);await tick(5);
 assert.equal(quick.price(),'8.99');
 assert.deepEqual(quick.reads,['Product']);
});

test('rows shown later do not take a copy read before a live change; a closed page reads nothing',async()=>{
 const page=till();await page.ready();
 page.show([{Id:'l1',Product:'p1'}]);await tick(3);
 assert.deepEqual(page.fresh,[false]);
 page.live(changed('Product',['p9']));
 page.show([{Id:'l3',Product:'p9'}]);await tick(3);
 assert.deepEqual(page.fresh,[false,true]);
 for(const stop of stops.splice(0))stop();
 page.live(changed('Product',['p9']));page.say({pageSessionKey:'till'});await tick(20);
 assert.equal(page.reads.length,2);
});
