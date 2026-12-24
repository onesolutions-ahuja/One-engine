/**
 * Two things arrive a moment after a page opens: the Company settings (@ThisTenant.Company.*) and which
 * Till this device is (@ThisPage.Till.*). A refreshed till page starts before them. Its Page Load must not
 * stop with "Unknown tenant value", and a list filtered by the Till must not stay empty.
 */
import test,{beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {buildPageCode,pageCodeModule} from '../../server/src/page-compiler/code/pageCode';
import {F,O} from '../../server/src/page-compiler/code/formulaLibrary';
import {createPageCodeRuntime,type PageCode} from '../src/core/pages/PageCompiler/pageCodeRuntime';
import {createCompiledDataLayer} from '../src/core/pages/PageCompiler/compiledPageStore';
import {compiledSourceLoader} from '../src/core/pages/PageCompiler/compiledSourceLoader';
import {lateValuesReady,readsTill,whenTillChanges} from '../src/core/pages/PageCompiler/lateSignInValues';
import {assignDeviceTill,loadDeviceTill,resetDeviceTillForTests} from '../src/core/authentication/TillDevice/deviceTill';
import {clearTenantBrand,setTenantBrand} from '../src/component-libraries/shared/TenantBrand.js';

type Row=Record<string,any>;
const tick=(ms=5)=>new Promise(resolve=>setTimeout(resolve,ms));
const company={id:'t',name:'Shop',usekds:true};
beforeEach(()=>{clearTenantBrand();resetDeviceTillForTests();});

function page(formula:string,arrive:()=>Promise<unknown>=async()=>undefined){
 const code=buildPageCode({apiName:'till',components:[{id:'page',objectApiName:'Cart',formulas:[],
  actions:[{event:'pageLoad',kind:'Formula',formula}]}]} as never);
 const browser=(new Function('F','O',pageCodeModule(code).replace(/export /g,'')+'\nreturn createCode(F, O);') as (f:unknown,o:unknown)=>PageCode)(F,O);
 const sent:string[]=[];
 const runtime=createPageCodeRuntime(browser,{endpoint:'/apps/X',build:{buildId:'b'},sessionId:()=>'s',state:()=>({}),company:arrive,
  request:(async(path:string)=>{sent.push(path.split('/').at(-1)!);
   return path.endsWith('/execute')?{ok:true,changes:[],state:{answer:'from server'},effects:[],sets:{}}:{ok:true,sets:{},values:[]};}) as never});
 const run=async()=>{const state:Row={},screens:unknown[]=[];
  await runtime.run(Object.keys(browser.actions)[0]!,{},'Cart',{show:update=>{Object.assign(state,update.state);},
   effects:async list=>{screens.push(...list.map(item=>item.args[0]));}});
  return {state,screens};};
 return {run,sent};
}
const SAVES='=ACTIONS(@ThisPage.Kds.Value = IF(@ThisTenant.Company.UseKDS, "Y", "N"), CREATERECORD(Cart, Name, "Till sale"))';
const SCREEN_ONLY='=IF(@ThisTenant.Company.UseKDS, SCREEN(tables), SCREEN(shop))';

test('a Page Load before the company settings arrive runs on the server, with no error',async()=>{
 const {run,sent}=page(SAVES);
 assert.deepEqual((await run()).state,{answer:'from server'});
 assert.deepEqual(sent,['execute']);
});

test('an action with nothing to save waits for the company settings and runs here',async()=>{
 const {run,sent}=page(SCREEN_ONLY,async()=>{await tick();setTenantBrand({name:'Shop',company});});
 assert.deepEqual((await run()).screens,['tables']);
 assert.deepEqual(sent,[]);
});

test('a setting that does not exist is still an error once the settings are here',async()=>{
 setTenantBrand({name:'Shop',company:{id:'t'}});
 await assert.rejects(page(SAVES).run(),/Unknown tenant value @ThisTenant\.Company\.usekds/);
});

const till=(Location:string)=>({Id:'till-1',Name:'Till 1',Code:'T1',Location,LocationCode:'L'});
const fields=['Active','Location'].map(apiName=>({apiName,label:apiName,dataType:apiName==='Active'?'Checkbox':'Text'}));
function grid(answer:()=>Promise<Row>){
 const source={id:'grid',objectApiName:'ProductLocation',components:['c'],scope:{kind:'none'},complete:false,filters:[],filterLogic:'',
  filterFormula:'AND(@ProductLocation.Active = TRUE, @ProductLocation.Location = @ThisPage.Till.Location)',stateInputs:[]};
 const compiled={apiName:'till',components:[{id:'c',objectReads:['ProductLocation']}],dataSources:[source]} as never;
 const asked:string[]=[];
 const request=(async()=>answer()) as never;
 const load=compiledSourceLoader([{apiName:'ProductLocation',label:'Product Location',fields}] as never,()=>({sessionId:'s'}),
  (async(_object:string,options:Row)=>{
   const at=(options.filters as Row[]).find(item=>item.field==='Location')!.value;asked.push(at);
   return {records:[{Id:'row-'+at,Active:true,Location:at}],total:1};}) as never,null,
  item=>lateValuesReady(item,{till:()=>loadDeviceTill(request),company:async()=>undefined}));
 const layer=createCompiledDataLayer(compiled,load,()=>({}));
 const drawn:number[]=[];layer.subscribe('grid',()=>{const now=layer.get('grid');drawn.push(now.loading?-1:now.records.length);});
 return {layer,asked,drawn,request,source};
}

test('a list filtered by the Till waits for it: read once, never drawn empty',async()=>{
 const {layer,asked,drawn}=grid(async()=>{await tick(20);return {till:till('shop')};});
 const started=layer.start({shownFirst:true});
 await tick();
 assert.deepEqual(asked,[],'not asked without the Till');assert.equal(layer.get('grid').loading,true);
 await started;
 assert.deepEqual(asked,['shop']);assert.deepEqual(drawn,[1]);
 layer.stop();
});

test('no Till, or no answer about it: an empty list, and the next refresh asks again',async()=>{
 let works=false;
 const {layer,asked}=grid(async()=>{if(!works)throw Error('offline');return {till:till('shop')};});
 await layer.start({shownFirst:true});
 assert.equal(layer.get('grid').loading,false);assert.deepEqual(asked,[]);
 works=true;await layer.reload('grid',true);
 assert.deepEqual(asked,['shop']);
 layer.stop();
});

test('another Till picked on this page: only the lists filtered by it are read again, at once',async()=>{
 const {layer,asked,source}=grid(async()=>({till:till('shop')}));
 const other={...source,id:'other',filterFormula:'@ProductLocation.Active = TRUE'};
 const read:string[]=[];
 const stop=whenTillChanges([source,other] as never,id=>{read.push(id);void layer.reload(id,true);});
 await layer.start({shownFirst:true});
 assert.deepEqual(read,[],'the first answer is what the list waited for: no second read');
 await assignDeviceTill((async()=>({till:till('bar')})) as never,'till-2');await tick();
 assert.deepEqual(read,['grid']);assert.deepEqual(asked,['shop','bar']);
 stop();await assignDeviceTill((async()=>({till:till('shop')})) as never,'till-1');
 assert.deepEqual(read,['grid']);
 layer.stop();
});

test('only a list that reads a late value waits',()=>{
 const never={till:async()=>{throw Error('not asked');},company:async()=>{throw Error('not asked');}};
 const list=(filterFormula:string)=>({filterFormula,filters:null}) as never;
 assert.equal(lateValuesReady(list('@Product.Active = TRUE'),never),undefined);
 assert.equal(lateValuesReady(list('@Product.Name = "@ThisPage.Till.Location"'),never),undefined,'text, not a value');
 assert.equal(readsTill(list('@ProductLocation.Location = @ThisPage.Till.Location')),true);
 setTenantBrand({name:'Shop',company});
 assert.equal(lateValuesReady(list('@Product.Currency = @ThisTenant.Company.Currency'),never),undefined,'already here');
});
