/**
 * The till answers a tap from the rows it holds: Pay and the first item no longer wait for the server,
 * and an answer that carries only the lists the tap changed never leaves an old row on screen.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createPageCodeRuntime,requestAfter,saveBehindPopup,type PageCode} from '../src/core/pages/PageCompiler/pageCodeRuntime';

type Row=Record<string,unknown>;
type Sets=Record<string,{rows:Row[];complete:boolean}>;
type Scope={sessionId:string;row:Row;getRecord:(object:string,where:Row)=>Promise<Row>;list:(object:string,where:Row)=>Promise<Row[]>;
 count:(object:string,where:Row)=>unknown;create:(object:string,values:Row)=>Promise<Row>;update:(object:string,id:unknown,values:Row)=>Promise<Row>;ui:(name:string,...args:unknown[])=>Promise<void>};
const CART='Cart|SessionKey=$.sessionId',LINES='CartLine||Cart<'+CART,PRODUCTS='Product||Id<@shown:CartLine.Product',SHIFTS='Shift|Status="Open"';
const id=(n:number)=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [cart,tea,beer,line1,line2,shift]=[1,2,3,4,5,6].map(id) as [string,string,string,string,string,string];

function till(held:{carts:Row[];lines:Row[]},live=true){
 const sent:Array<{path:string;body:Row&{objects?:string[];allSets?:boolean};answer:(result:Row)=>void}>=[];
 const code={version:2,formulas:{},sources:{},texts:{},actions:{
  pay:{data:true,reads:['Cart','CartLine'],writes:['Cart'],ui:['SCREEN'],run:async($:Scope)=>{
   const open=await $.getRecord('Cart',{Status:'Open',SessionKey:$.sessionId});
   // The table's own sale, when a table is picked: none is.
   await $.getRecord('CartLine',{Cart:'none',Status:'Open'});
   const line=await $.getRecord('CartLine',{Cart:open.Id||'none',Status:'Open'});
   if(!line.Id){await $.ui('INFO','No items');return;}
   await $.update('Cart',open.Id,{Method:'Cash'});
   await $.ui('SCREEN',$.count('CartLine',{Cart:open.Id,Status:'Open','Product.AgeRestricted':true})===0?'payment':'age_check','popup',open.Id);
  }},
  add:{data:true,reads:['Cart','CartLine'],writes:['Cart','CartLine'],ui:[],run:async($:Scope)=>{
   let open=await $.getRecord('Cart',{Status:'Open',SessionKey:$.sessionId});
   const same=await $.getRecord('CartLine',{Cart:open.Id??'',Product:tea,Status:'Open'});
   if(!open.Id)open=await $.create('Cart',{Status:'Open',SessionKey:$.sessionId});
   if(!same.Id)await $.create('CartLine',{Cart:open.Id,Product:tea,Status:'Open'});
  }},
  orphan:{data:true,reads:['CartLine'],writes:['CartLine'],ui:[],run:async($:Scope)=>{
   for(const line of await $.list('CartLine',{Cart:''}))await $.update('CartLine',line.Id,{Status:'Void'});
  }},
  shift:{data:true,reads:['Shift'],writes:['Shift'],ui:[],run:async($:Scope)=>{await $.update('Shift',shift,{Name:'Late'});}},
 },recordSets:[
  {key:CART,object:'Cart',criteria:($:Scope)=>({SessionKey:$.sessionId})},
  {key:LINES,object:'CartLine',parent:{key:CART,field:'Cart'},criteria:()=>({})},
  {key:PRODUCTS,object:'Product',parent:{key:'@shown:CartLine.Product',field:'Id'},criteria:()=>({})},
  {key:SHIFTS,object:'Shift',criteria:()=>({Status:'Open'})},
 ]} as unknown as PageCode;
 const rt=createPageCodeRuntime(code,{endpoint:'/apps/'+Math.random(),build:{buildId:'b'},sessionId:()=>'s',state:()=>({}),live:()=>live,
  shownRows:rows=>rows==='CartLine.Product'?held.lines.map(line=>String(line.Product)):[],
  request:(async(path:string,init:{body:string})=>new Promise(resolve=>{sent.push({path:path.split('/page-code')[1]!,body:JSON.parse(init.body),answer:resolve as never});})) as never});
 const all:Sets={[CART]:{rows:held.carts,complete:true},[LINES]:{rows:held.lines,complete:true},
  [PRODUCTS]:{rows:[{Id:tea,Name:'Tea'},{Id:beer,Name:'Beer',AgeRestricted:true}],complete:true},[SHIFTS]:{rows:[{Id:shift,Name:'Early',Status:'Open'}],complete:true}};
 const opened:string[]=[];
 const tap=(key:string)=>rt.run(key,{},'',{show:()=>undefined,effects:async effects=>{for(const effect of effects)opened.push(String(effect.args[0]??effect.name));}});
 return {rt,sent,tap,opened,rows:(key:string)=>rt.setsFor(key)?.rows??[],
  load:async()=>{const loading=rt.loadSets();await tick();sent.shift()!.answer({ok:true,sets:all});await loading;}};
}
const tick=()=>new Promise(resolve=>setTimeout(resolve,3));
const done=(sets:Sets={},changes:Row[]=[],effects:Row[]=[])=>({ok:true,changes,state:{},effects,sets});
const openCart=[{Id:cart,Status:'Open',SessionKey:'s'}];
const lineOf=(lineId:string,product:string)=>({Id:lineId,Cart:cart,Product:product,Status:'Open'});

test('Pay opens before the server has answered',async()=>{
 const page=till({carts:openCart,lines:[lineOf(line1,tea)]});await page.load();
 const paying=page.tap('pay');await tick();
 assert.deepEqual(page.opened,['payment'],'open while the save is on its way');
 assert.equal(page.sent.length,1);
 page.sent[0]!.answer(done({[CART]:{rows:[{...openCart[0],Method:'Cash'}],complete:true}},[],[{name:'SCREEN',args:['payment','popup',cart]}]));
 await paying;
 assert.deepEqual(page.opened,['payment'],'not opened twice');
});

test('what opens over a save that is still on its way reads after it',async()=>{
 const page=till({carts:openCart,lines:[lineOf(line1,tea)]});await page.load();
 assert.equal(saveBehindPopup(),null);
 for(const ok of [true,false]){
  const paying=page.tap('pay').catch((error:Error)=>error.message);await tick();
  const asked:string[]=[];
  const request=requestAfter(saveBehindPopup(),(async(path:string)=>{asked.push(path);}) as never);
  const reading=request('/sets');await tick();
  assert.deepEqual(asked,[],'the total to pay is not saved yet');
  page.sent.shift()!.answer(ok?done({[CART]:{rows:openCart,complete:true}},[],[{name:'SCREEN',args:['payment','popup',cart]}]):{...done(),ok:false,error:'No'});
  await paying;await reading;
  assert.deepEqual(asked,['/sets'],'read once the tap is answered, saved or not');
  assert.equal(saveBehindPopup(),null);
 }
});

test('an age-restricted item goes to the age check, never to payment first',async()=>{
 const page=till({carts:openCart,lines:[lineOf(line1,tea),lineOf(line2,beer)]});await page.load();
 void page.tap('pay').catch(()=>undefined);await tick();
 assert.deepEqual(page.opened,['age_check']);
});

test('an item whose product this page does not hold: the server decides',async()=>{
 const page=till({carts:openCart,lines:[lineOf(line1,id(99))]});await page.load();
 void page.tap('pay').catch(()=>undefined);await tick();
 assert.deepEqual(page.opened,[],'nothing is guessed about the age check');
 assert.equal(page.sent.length,1);
});

test('the first item of a sale shows at once',async()=>{
 const page=till({carts:[],lines:[]});await page.load();
 const adding=page.tap('add');await tick();
 assert.equal(page.rows(CART).length,1);assert.equal(page.rows(LINES).length,1);
 page.sent[0]!.answer(done({[CART]:{rows:openCart,complete:true},[LINES]:{rows:[lineOf(line1,tea)],complete:true}}));
 await adding;
 assert.deepEqual(page.rows(LINES).map(row=>row.Id),[line1],'the saved line takes its place');
});

test('rows without a parent are the server\'s to say: such a tap is always sent',async()=>{
 const page=till({carts:openCart,lines:[]});await page.load();
 const tapped=page.tap('orphan');await tick();
 assert.equal(page.sent.length,1);
 page.sent[0]!.answer(done());await tapped;
});

test('an older answer arriving last still brings the lists the newer one did not have',async()=>{
 const page=till({carts:openCart,lines:[lineOf(line1,tea)]});await page.load();
 const first=page.tap('shift');await tick();const second=page.tap('pay');await tick();
 assert.equal(page.sent.length,2);
 page.sent[1]!.answer(done({[CART]:{rows:[{...openCart[0],Method:'Cash',Total:5}],complete:true}},[],[{name:'SCREEN',args:['payment','popup',cart]}]));await second;
 page.sent[0]!.answer(done({[SHIFTS]:{rows:[{Id:shift,Name:'Late',Status:'Open',Saved:true}],complete:true},[CART]:{rows:openCart,complete:true}}));await first;
 assert.equal(page.rows(SHIFTS)[0]!.Saved,true,'its own list');
 assert.equal(page.rows(CART)[0]!.Total,5,'but never an older copy of a list the newer answer brought');
});

test('the server saved something else than the page guessed: the guess is read again',async()=>{
 const page=till({carts:openCart,lines:[lineOf(line1,tea)]});await page.load();
 const tapped=page.tap('shift');await tick();
 assert.equal(page.rows(SHIFTS)[0]!.Name,'Late');
 page.sent[0]!.answer(done());await tapped;await tick();
 assert.deepEqual([page.sent[1]!.path,page.sent[1]!.body.objects],['/sets',['Shift']]);
 page.sent[1]!.answer({ok:true,sets:{[SHIFTS]:{rows:[{Id:shift,Name:'Early',Status:'Open'}],complete:true}}});await tick();
 assert.equal(page.rows(SHIFTS)[0]!.Name,'Early');
});

test('a failed tap after another one saved: everything is read again',async()=>{
 const page=till({carts:openCart,lines:[lineOf(line1,tea)]});await page.load();
 const first=page.tap('shift');await tick();const second=page.tap('pay').catch((error:Error)=>error.message);await tick();
 page.sent[0]!.answer(done({[SHIFTS]:{rows:[{Id:shift,Name:'Late',Status:'Open'}],complete:true}}));await first;
 page.sent[1]!.answer({ok:false,error:'No',changes:[],state:{},effects:[],sets:{}});
 assert.equal(await second,'No');await tick();
 assert.deepEqual([page.sent[2]!.path,page.sent[2]!.body.objects],['/sets',undefined]);
});

test('another screen saved: only the lists over what it saved are read, one read at a time',async()=>{
 const page=till({carts:openCart,lines:[]});await page.load();
 void page.rt.liveChanged(['Cart']);void page.rt.liveChanged(['Shift']);void page.rt.liveChanged(['CartLine']);await tick();
 assert.deepEqual(page.sent.map(item=>item.body.objects),[['Cart']]);
 page.sent[0]!.answer({ok:true,sets:{}});await tick();
 assert.deepEqual(page.sent.map(item=>item.body.objects),[['Cart'],['Shift','CartLine']]);
});

test('without the live stream a tap asks for every list, as before',async()=>{
 for(const live of [true,false]){
  const page=till({carts:openCart,lines:[]},live);await page.load();
  void page.tap('shift').catch(()=>undefined);await tick();
  assert.equal(page.sent[0]!.body.allSets,live?undefined:true);
 }
});
