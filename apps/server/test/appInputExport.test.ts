import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import type {SqlPersistence} from '../src/system-files/sql-persistence.js';
import {appInputExport,registerAppCodeExport} from '../src/system-support/app-code-export.js';
import {registerPublishGoRoute} from '../src/system-support/publish-go-route.js';
import {PublishFormulaError} from '../src/page-compiler/source/publishedPageCode.js';
import {generatePageSource} from '../src/page-compiler/source/generatePageSource.js';
import {buildPageCode} from '../src/page-compiler/code/pageCode.js';
import {compilePage} from '../src/page-compiler/compilePage.js';

/** One page design of the app, as Page Builder stores it. */
const design=(apiName:string,layoutVariant:string)=>({apiName,layoutVariant,label:apiName,pageType:'App Page',
 canvasWidth:1024,canvasHeight:768,layoutMode:'free-canvas',
 components:[{id:'pay',type:'Custom:smart_button',label:'Pay',visible:true,
  position:{x:10,y:20,width:120,height:40},properties:{navigatorName:'Pay',caption:'Pay'}}]});

type StoredPage={pageApi:string;variant:string;version:number;page:unknown};

/** The newest package row, with pages_json written as publish writes it (page + code files). */
const packageRow=(pages:Record<string,StoredPage>,files:Record<string,string>|null={})=>({
 hash:'hash-1',code:'window.__uneAppPackage={};',created_at:new Date('2026-12-08T09:00:00Z'),
 pages_json:JSON.stringify(Object.fromEntries(Object.entries(pages).map(([key,screen])=>[key,
  {pageApi:screen.pageApi,variant:screen.variant,version:screen.version,page:screen.page,
   ...(files?{files}:{})}])))
});

/** The app's Settings row (md_tenant_app_metadata) with the values the dialog edits. */
const appRow={app_id:'app-1',api_name:'SMARTTILL',label:'Smart Till',description:'Point of sale',
 brand_color:'#123456',revision:4,lock_enabled:true,lock_idle_minutes:3,guest_enabled:true,
 guest_page:'guest_home',guest_profile:'SMARTTILL_Guest',guest_object:'ServicePoint',run_published_code:true};

/** The app block every download must carry: page apiNames, never ids. */
const expectedApp={apiName:'SMARTTILL',label:'Smart Till',
 homePages:{desktop:'login',tablet:'login',phone:'login',custom:'login'},
 signIn:{enabled:true,idleMinutes:3},
 settings:{description:'Point of sale',brandColor:'#123456',
  guestAccess:{enabled:true,pageApiName:'guest_home',profile:'SMARTTILL_Guest',objectApiName:'ServicePoint'},
  navigationItems:['Product'],navigationPageApiNames:['login'],
  navigationOrder:[{type:'App Page',apiName:'login'},{type:'Object',apiName:'Product'}],
  utilityItems:['Notes'],runPublishedCode:true,revision:4}};

type Fixture={packages?:unknown[];app?:Record<string,unknown>|null;homes?:unknown[];
 navigation?:unknown[];utilities?:string[];versionPages?:unknown[];asked?:Array<{published:boolean;params:unknown[]}>};

/** A database that answers each of the export's read-only queries from the fixture. */
function database(fixture:Fixture):SqlPersistence{
 const app=fixture.app===undefined?appRow:fixture.app;
 return {query:async(sql:string,params?:unknown[])=>{
  if(/FROM md_app_version_pages/.test(sql)){
   fixture.asked?.push({published:/published=true/.test(sql),params:params??[]});
   return {rows:fixture.versionPages??[]};
  }
  if(/FROM md_app_packages/.test(sql))return {rows:fixture.packages??[]};
  if(/FROM md_app_home_pages/.test(sql))return {rows:fixture.homes??[]};
  if(/FROM md_tenant_app_navigation/.test(sql))return {rows:fixture.navigation??[]};
  if(/FROM md_tenant_app_utilities/.test(sql))
   return {rows:(fixture.utilities??[]).map(utility_name=>({utility_name}))};
  if(/md_tenant_app_metadata/.test(sql))return {rows:app?[app]:[]};
  return {rows:[]};
 }} as unknown as SqlPersistence;
}

/** The pages of the published app version: login on Desktop, version 7. */
const loginVersion=[{page_api:'login',layout_variant:'Desktop',page_version:7}];
/** The fixture a published app has: one package, login on every device, a menu and Notes. */
const fixture=(packages:unknown[],versionPages:unknown[]=loginVersion):Fixture=>({packages,versionPages,
 homes:['desktop','tablet','phone','custom'].map(form_factor=>({form_factor,api_name:'login'})),
 navigation:[{entry_type:'App Page',api_name:'login'},{entry_type:'Object',api_name:'Product'}],
 utilities:['Notes']});

const onePage=[packageRow({'login.Desktop':{pageApi:'login',variant:'Desktop',version:7,
 page:design('login','Desktop')}})];

/** Published page versions as PageRuntime.version answers them (with its row-only fields). */
const loader=(designs:Record<string,unknown>={'login.Desktop.7':design('login','Desktop')})=>
 async(tenantId:string,pageApi:string,variant:string,version:number)=>{
  assert.equal(tenantId,'tenant-1');
  const found=designs[pageApi+'.'+variant+'.'+version];
  return found?{...found as object,updatedAt:'2026-12-09T21:00:00Z',draftRevision:9,readonlyVersion:true}:null;
 };

function client(db:SqlPersistence){
 const app=express();
 app.use((req,_res,next)=>{ (req as unknown as {actor?:unknown}).actor={tenant_id:'tenant-1',user_id:'user-1'}; next(); });
 registerAppCodeExport(app,db,{require:async()=>{}} as never,loader());
 return app;
}
/** Answer one request with its own server, then close it: no port is left behind. */
async function ask(db:SqlPersistence,path:string,init?:RequestInit){
 const server=client(db).listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 const origin='http://127.0.0.1:'+(server.address() as {port:number}).port;
 try{
  const response=await fetch(origin+'/api/metadata/apps/SMARTTILL'+path,init);
  return {status:response.status,headers:response.headers,body:await response.json() as unknown};
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
}

test('the input JSON carries the app settings, then one design per "<page>.<Layout>"',async()=>{
 const input=await appInputExport(database(fixture(onePage)),'tenant-1','SMARTTILL',loader());
 assert.ok(input);
 assert.deepEqual(input.app,expectedApp);
 assert.deepEqual(Object.keys(input).filter(key=>key!=='app'),['login.Desktop']);
 assert.deepEqual(input['login.Desktop'],design('login','Desktop'));
 // The output (code files, versions) is not in the input file.
 assert.doesNotMatch(JSON.stringify(input),/"files"|"version"|"rows"|"printTemplates"/);
});

test('an app with no settings row still exports the page designs, with defaults',async()=>{
 const input=await appInputExport(database({packages:onePage,app:null,versionPages:loginVersion}),'tenant-1','SMARTTILL',loader());
 assert.ok(input);
 assert.equal(input.app.apiName,'SMARTTILL');
 assert.equal(input.app.label,'SMARTTILL');
 assert.deepEqual(input.app.homePages,{desktop:'',tablet:'',phone:'',custom:''});
 assert.deepEqual(input.app.signIn,{enabled:false,idleMinutes:5});
 assert.equal(input.app.settings.revision,0);
 assert.deepEqual(Object.keys(input.app.settings.guestAccess),['enabled','pageApiName','profile','objectApiName']);
 assert.deepEqual(Object.keys(input).filter(key=>key!=='app'),['login.Desktop']);
});

test('the input JSON is what the Go converter reads: "app" is settings, not a page',async()=>{
 // The Go converter is not in every branch: read it when it is there.
 const modulePath='../src/go/steps/1-read-file.js';
 const go=await import(modulePath).catch(()=>null) as null|{readGoInput:(raw:unknown)=>
  {pages:Array<{key:string}>;issues:Array<{code:string;where:string}>}};
 if(!go)return;
 const read=go.readGoInput({app:expectedApp,
  'login.Desktop':design('login','Desktop'),
  'pay_popup.Custom':design('pay_popup','Custom')});
 assert.deepEqual(read.pages.map(page=>page.key),['login.Desktop','pay_popup.Custom']);
 // The sample menu has an Object ("Product") and a guest page that is not in the file:
 // the reader notes both, and nothing else.
 assert.deepEqual(read.issues.map(issue=>[issue.code,issue.where]),[
  ['app.menu-object','app.settings.navigationOrder'],
  ['app.guest','app.settings.guestAccess']]);
});

test('no published version is no input file',async()=>{
 assert.equal(await appInputExport(database(fixture(onePage,[])),'tenant-1','SMARTTILL',loader()),null);
 // A version whose page cannot be loaded is not a usable input file either.
 assert.equal(await appInputExport(database(fixture(onePage)),'tenant-1','SMARTTILL',loader({})),null);
});

test('every page of the published version is in the file, as saved, even when its code did not build',async()=>{
 // The package (built from code) holds only "kds"; the published version has three pages.
 const kds=[packageRow({'kds.Custom':{pageApi:'kds',variant:'Custom',version:2,page:design('kds','Custom')}})];
 const till={...design('till','Custom'),components:[{id:'HoldButton',type:'Custom:smart_button',label:'Hold',
  visible:true,position:{x:1,y:2,width:100,height:40},
  properties:{radius:12,borderWidth:1,borderColor:'#5b6f8e',shadow:'medium',headerBold:true,shapeId:'pause'}}]};
 const input=await appInputExport(database(fixture(kds,[
  {page_api:'kds',layout_variant:'Custom',page_version:2},
  {page_api:'till',layout_variant:'Custom',page_version:118},
  {page_api:'till',layout_variant:'Desktop',page_version:118}])),'tenant-1','SMARTTILL',
  loader({'kds.Custom.2':design('kds','Custom'),'till.Custom.118':till,'till.Desktop.118':design('till','Desktop')}));
 assert.ok(input);
 assert.deepEqual(Object.keys(input).filter(key=>key!=='app'),['kds.Custom','till.Custom','till.Desktop']);
 // The design exactly as saved: every property, and no row-only fields.
 assert.deepEqual(input['till.Custom'],till);
});

test('the code-export route answers the app settings and the page designs as JSON',async()=>{
 const answer=await ask(database(fixture(onePage)),'/code-export');
 assert.equal(answer.status,200);
 assert.deepEqual(answer.body,{app:expectedApp,'login.Desktop':design('login','Desktop')});
 assert.equal(answer.headers.get('cache-control'),'private, no-store');
});

test('the code-export route says to publish when there is no published version',async()=>{
 const answer=await ask(database(fixture([],[])),'/code-export');
 assert.equal(answer.status,400);
 assert.deepEqual(answer.body,{error:'Publish the app first'});
});

/** One published page whose code files are what publish writes, so the zip can be built from it. */
function publishedPage(){
 const page=design('till','Desktop');
 const pageCode=buildPageCode(compilePage(page as never,[],{strictLegacy:true}));
 const files=Object.fromEntries(generatePageSource({appApi:'SMARTTILL',pageApi:'till',variant:'Desktop',
  page:page as never,pageCode}).files.map(file=>[file.path,file.content]));
 return {page,files};
}

test('the zip route still answers the converted app',async()=>{
 const {page,files}=publishedPage();
 const answer=await ask(database(fixture([packageRow(
  {'till.Desktop':{pageApi:'till',variant:'Desktop',version:1,page}},files)])),
  '/code-export/zip?format=base64',{method:'POST'});
 assert.equal(answer.status,200);
 const body=answer.body as {fileName:string;base64:string;files:number};
 assert.equal(body.fileName,'SMARTTILL_app.zip');
 assert.ok(body.files>0);
 // A zip local file header: the route still returns a real archive, not JSON.
 assert.equal(Buffer.from(body.base64,'base64').readUInt32LE(0),0x04034b50);
});

test('a component Go cannot convert yet becomes a grey box that still builds',async()=>{
 // The Go converter is not in every branch: run it when it is there.
 const modulePath='../src/go/index.js';
 const go=await import(modulePath).catch(()=>null) as null|{runGo:(raw:unknown,o:{appApi:string})=>
  {files:Array<{path:string;content:string}>}};
 if(!go)return;
 const {transformSync}=await import('esbuild');
 const page={...design('login','Desktop'),components:[{id:'pad',type:'Custom:smart_numpad',label:'Pad',
  visible:true,position:{x:0,y:0,width:200,height:200},properties:{navigatorName:'Pad'}}]};
 const run=go.runGo({app:expectedApp,'login.Desktop':page},{appApi:'SMARTTILL'});
 const tsx=run.files.filter(file=>file.path.endsWith('.tsx'));
 assert.ok(tsx.some(file=>file.content.includes('Not supported: smart_numpad')));
 for(const file of tsx)assert.doesNotThrow(()=>transformSync(file.content,{loader:'tsx'}),file.path);
});

test('a given version is read whatever its published flag; no version reads the published one',async()=>{
 const asked:NonNullable<Fixture['asked']>=[];
 const db=database({...fixture(onePage),asked});
 const input=await appInputExport(db,'tenant-1','SMARTTILL',loader(),161);
 assert.ok(input);
 assert.deepEqual(Object.keys(input).filter(key=>key!=='app'),['login.Desktop']);
 await appInputExport(db,'tenant-1','SMARTTILL',loader());
 assert.deepEqual(asked,[
  {published:false,params:['tenant-1','SMARTTILL',161]},
  {published:true,params:['tenant-1','SMARTTILL']}]);
});

async function publishGo(body:unknown,assertFormulas:(...args:unknown[])=>Promise<void>=async()=>{}){
 const app=express();
 app.use(express.json());
 app.use((req,_res,next)=>{ (req as unknown as {actor?:unknown}).actor={tenant_id:'tenant-1',user_id:'user-1'}; next(); });
 registerPublishGoRoute(app,database(fixture(onePage)),{require:async()=>{}} as never,loader(),assertFormulas as never);
 const server=app.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 try{
  const response=await fetch('http://127.0.0.1:'+(server.address() as {port:number}).port+
   '/api/metadata/apps/SMARTTILL/publish-go',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  return {status:response.status,body:await response.json() as {error?:string}};
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
}

test('publish-go needs a positive whole version number',async()=>{
 for(const body of [{},{version:0},{version:-3},{version:1.5},{version:'x'}]){
  const answer=await publishGo(body);
  assert.equal(answer.status,400,JSON.stringify(body));
  assert.match(answer.body.error??'',/version/i);
 }
});

test('publish-go refuses a version with formula errors, naming the page',async()=>{
 const answer=await publishGo({version:161},async()=>{throw new PublishFormulaError(['Pay: bad formula'],'login');});
 assert.equal(answer.status,400);
 assert.match(answer.body.error??'',/Go app not made.*login: .*Pay: bad formula/);
});

/** A page with one button whose click runs `formula`: the converter's actions file. */
async function goActions(formula:string){
 const go=await import('../src/go/index.js');
 const {transformSync}=await import('esbuild');
 const page={...design('login','Desktop'),components:[{id:'b',type:'Custom:smart_button',label:'Go',
  visible:true,position:{x:0,y:0,width:200,height:60},properties:{navigatorName:'Go',
   actionFlows:{click:{actionType:'Formula',formula}}}}]};
 const run=go.runGo({app:expectedApp,'login.Desktop':page},{appApi:'SMARTTILL'});
 for(const file of run.files.filter(item=>/\.tsx?$/.test(item.path)))
  assert.doesNotThrow(()=>transformSync(file.content,{loader:file.path.endsWith('x')?'tsx':'ts'}),file.path);
 const actions=run.files.find(file=>file.path.endsWith('.actions.ts'))?.content??'';
 return {run,actions};
}

test('Go writes LOOP, REPEAT and LET as plain code',async()=>{
 const {run,actions}=await goActions('=ACTIONS(LET(n, 3), LOOP(n, AS(i), CREATERECORD(Row, Name, "A" & i.Index)), '
  +'REPEAT(CALLOUT(\'Card.CheckStatus\', \'PaymentId\', "x", AS(ck)), ck.Result <> "Pending", 2, 5))');
 assert.match(actions,/n = 3;/);
 assert.match(actions,/for \(let index = 1, most = loopTimes\(n\)/);
 assert.match(actions,/i = \{ Index: index \};/);
 assert.match(actions,/for \(let tries = 0, most = repeatTimes\(5\)/);
 assert.match(actions,/ck = await callout\("Card.CheckStatus", \{ "PaymentId": "x" \}\)/);
 assert.match(actions,/runAsync\(async \(\) =>/);
 assert.equal(run.issues.filter(item=>/unsupported|parse/.test(item.code)).length,0);
 assert.ok(run.files.some(file=>file.path==='src/lib/server.ts'));
 assert.ok(run.files.some(file=>file.path==='src/lib/ActionDevices.ts'));
});

test('Go ignores a blank formula "=" without an issue',async()=>{
 const {run,actions}=await goActions('=');
 assert.equal(run.issues.filter(item=>item.code.startsWith('formula.')).length,0);
 assert.equal(actions.includes('Go_click'),false);
});

test('Go sends DEVICE, PRINT and CREATEPDF to the server helpers',async()=>{
 const {actions}=await goActions('=ACTIONS(DEVICE("Cash Drawer", "Open"), CREATEPDF(my_receipt, @event.recordId, AS(pdf)), PRINT(my_receipt, @event.recordId))');
 assert.match(actions,/await deviceCommand\("Cash Drawer", "Open"\)/);
 assert.match(actions,/pdf = await createPdf\("my_receipt"/);
 assert.match(actions,/await printTemplate\("my_receipt"/);
});

test('a Print Template used by a published app cannot be deleted',async()=>{
 const {assertPrintTemplateUnused,appsUsingPrintTemplate}=await import('../src/system-support/print-template-lock.js');
 const tenant='11111111-1111-4111-8111-111111111111';
 const fake=(type:string,builder:string[],go:string[])=>({query:async(sql:string)=>({rows:
  /page_type FROM/.test(sql)?[{page_type:type}]:/md_app_versions/.test(sql)?builder.map(app_api=>({app_api})):go.map(app_api=>({app_api}))})}) as never;
 await assert.rejects(assertPrintTemplateUnused(fake('Print Template',['TILL'],[]),tenant,'receipt'),
  /Print Template "receipt" is used by the published version of app TILL/);
 await assert.rejects(assertPrintTemplateUnused(fake('Print Template',[],['TILL_GO']),tenant,'receipt'),/TILL_GO/);
 await assert.doesNotReject(assertPrintTemplateUnused(fake('Print Template',[],[]),tenant,'receipt'));
 // Only Print Templates are locked.
 assert.deepEqual(await appsUsingPrintTemplate(fake('App Page',['TILL'],[]),tenant,'receipt'),[]);
});

/** Runs Go on one page of the sample app: the files by path, and what it did with every property. */
async function convert(components:unknown[]){
 const go=await import('../src/go/index.js');
 const run=go.runGo({app:expectedApp,'login.Desktop':{...design('login','Desktop'),components}},{appApi:'SMARTTILL'});
 return {run,file:(path:string)=>run.files.find(item=>item.path===path)?.content??''};
}

test('Go reads the builder\'s own property catalog: a look it never listed becomes CSS, with the builder\'s default',async()=>{
 const {run,file}=await convert([
  {id:'cart',type:'Custom:smart_cart',label:'Cart',visible:true,position:{x:0,y:0,width:400,height:300},
   properties:{navigatorName:'Cart',cartColumn2CellFill:'#ff0000',cartColumn2HeaderFill:'#00ff00',currencyCode:'GBP',opacity:100}},
  // No Border width on a button: the builder draws 1px whenever a border colour is set.
  {id:'pay',type:'Custom:smart_button',label:'Pay',visible:true,position:{x:0,y:0,width:100,height:40},
   properties:{navigatorName:'Pay',label:'Pay',borderColor:'#112233',borderWidth:5}},
  // Nothing typed: the builder draws its default fill (#007aff) for a button.
  {id:'bare',type:'Custom:smart_button',label:'Bare',visible:true,position:{x:0,y:0,width:100,height:40},
   properties:{navigatorName:'Bare',label:'Bare'}}]);
 const css=file('src/styles/login-Desktop.css');
 assert.match(css,/--go-col2-cellFill:#ff0000/);
 assert.match(css,/--go-col2-headFill:#00ff00/);
 assert.match(css,/c-login-Pay \{[^}]*border:1px solid #112233/);
 assert.match(css,/c-login-Bare \{[^}]*background:#007aff/);
 const use=(component:string,property:string)=>run.properties.find(row=>row.component===component&&row.property===property);
 assert.equal(use('smart_cart','cartColumn2CellFill')?.used,'css');
 // A behaviour the plain component does not have is said so; a generic builder setting no Smart component draws is "not used".
 assert.equal(use('smart_cart','currencyCode')?.used,'not implemented');
 assert.match(use('smart_cart','currencyCode')?.effect??'',/not implemented yet/);
 assert.equal(use('smart_cart','opacity')?.used,'not used');
 assert.equal(use('smart_button','borderWidth')?.used,'not used');
});

test('Go copies exactly the icons the app uses from the builder\'s icon library, and draws them',async()=>{
 const {file}=await convert([
  // scan-barcode and list-filter were not in the 31 icons Go used to carry.
  {id:'scan',type:'Custom:smart_button',label:'Scan',visible:true,position:{x:0,y:0,width:100,height:40},
   properties:{navigatorName:'Scan',label:'Scan',shapeId:'scan-barcode'}},
  {id:'filter',type:'Custom:smart_icon',label:'Filter',visible:true,position:{x:0,y:0,width:40,height:40},
   properties:{navigatorName:'Filter',iconId:'list-filter',iconFillColor:'#336699'}},
  // A shape is not an icon.
  {id:'round',type:'Custom:smart_button',label:'Round',visible:true,position:{x:0,y:0,width:40,height:40},
   properties:{navigatorName:'Round',label:'Round',shapeId:'shape:circle'}}]);
 const icons=file('src/components/icons.ts');
 assert.deepEqual([...icons.matchAll(/^  "([a-z0-9-]+)": \{ body/gm)].map(match=>match[1]),['list-filter','scan-barcode']);
 assert.ok(!/lucide-react/.test(file('package.json')),'no icon package in the app');
 assert.match(icons,/<path d=/);
 assert.match(file('src/components/smart_icon.tsx'),/from '\.\/icons\.js'/);
 assert.match(file('src/pages/LoginPage.tsx'),/icon=\{"scan-barcode"\}/);
});

test('the Go catalog and icon library are the builder\'s current ones (run apps/server/scripts/build-go-catalog.mjs)',async()=>{
 const {readFileSync}=await import('node:fs');
 const {catalogSource,iconLibrarySource}=await import('../scripts/build-go-catalog.mjs') as
  {catalogSource:()=>string;iconLibrarySource:()=>string};
 const read=(name:string)=>readFileSync(new URL('../src/go/'+name,import.meta.url),'utf8');
 assert.equal(read('catalog.ts'),catalogSource());
 assert.equal(read('icon-library.ts'),iconLibrarySource());
});

test('Go opens SCREEN as Une does: second monitor, no MultiPage = the page itself, a MultiPage tab where it shows',async()=>{
 const second=(await goActions('SCREEN(smart_till_customer_display, "second")')).actions;
 assert.match(second,/openWindow\("smart_till_customer_display", "second"\);/);
 const plain=(await goActions('SCREEN(smart_till_customer_display, 0)')).actions;
 assert.match(plain,/openPage\("smart_till_customer_display"\);/);
 const tab=(await goActions('SCREEN(smart_till_customer_display, DisplayPages, 2)')).actions;
 assert.match(tab,/showTabHere\("smart_till_customer_display", 2\);/);
 assert.match(tab,/await showOnScreens\("smart_till_customer_display", "DisplayPages", 2\);/);
 for(const actions of [second,plain,tab])assert.doesNotMatch(actions,/TODO/);
});

test('Go prints a roll-paper template straight to the receipt printer, else the print window',async()=>{
 const {run}=await goActions('PRINT(receipt, "00000000-0000-4000-8000-000000000001")');
 const server=run.files.find(file=>file.path==='src/lib/server.ts')?.content??'';
 assert.ok(run.files.some(file=>file.path==='src/lib/renderTemplatePages.ts'),'Une\'s template painter is copied in');
 assert.match(server,/findDefaultDevice\(request as never, 'Receipt Printer'\)/);
 assert.match(server,/\/action-formulas\/print-html/);
 assert.match(server,/if \(await printOnReceiptPrinter\(template, recordId\)\) return;/);
 assert.match(server,/printPdf\(/);
});

test('Go opens a popup at the MultiPage tab the formula names, with its record',async()=>{
 const tab=(await goActions('SCREEN(smart_till_age_check, popup, smartmultipage1, 5)')).actions;
 assert.match(tab,/openPopup\("smart_till_age_check", undefined\);/);
 assert.match(tab,/setPageTab\("smart_till_age_check", 5\);/);
 const withRecord=(await goActions('SCREEN(smart_till_age_check, popup, @event.recordId, smartmultipage1, 4)')).actions;
 assert.match(withRecord,/openPopup\("smart_till_age_check", event\?\.\["recordId"\]\);/);
 assert.match(withRecord,/setPageTab\("smart_till_age_check", 4\);/);
 const current=(await goActions('SCREEN(smart_till_billing_mp, current, BillingPages, 7)')).actions;
 assert.match(current,/goTab\("smart_till_billing_mp", "BillingPages", 7\);/);
});

test('Go runs each dock item\'s own action, by its number in the design (hidden items do not shift it)',async()=>{
 const go=await import('../src/go/index.js');
 const dock={id:'dock',type:'Custom:smart_dock',label:'Dock',visible:true,position:{x:0,y:0,width:400,height:60},
  properties:{navigatorName:'Dock',dockItemCount:3,dockItem1Label:'Till',dockItem2Label:'Clock',dockItem2Visible:'=FALSE',
   dockItem3Label:'Settings',actionFlows:{dockItem3:{actionType:'Formula',formula:'SCREEN(settings, current)'}}}};
 const run=go.runGo({app:expectedApp,'login.Desktop':{...design('login','Desktop'),components:[dock]}},{appApi:'SMARTTILL'});
 const page=run.files.find(file=>file.path==='src/pages/LoginPage.tsx')?.content??'';
 assert.match(page,/\{ item: 3, label: "Settings"/);
 assert.match(page,/if \(item\.item === 3\) actions\.dock_dockItem3\(/);
});
