import test from 'node:test';
import assert from 'node:assert/strict';
import {brokenPageLinks,linkedPages,pagesExcept,screenTargetsIn} from '../src/core/builders/PageBuilder/pageLinkCheck';
import {runtimeAppScreenScale,runtimeCanvasExtra,runtimeVerticalComponentStyle} from '../src/core/pages/PageRuntime/runtimeCanvasSizing';
import type {PageComponentMetadata} from '../src/core/metadata/Definitions/metadata';

test('SCREEN, Navigate and @navigate links are found at any depth',()=>{
 assert.deepEqual(screenTargetsIn('=SCREEN(Dashboard)'),['Dashboard']);
 assert.deepEqual(screenTargetsIn('=IF(@x=1,SCREEN("Pay",popup),SCREEN(Kitchen))'),['Pay','Kitchen']);
 assert.deepEqual(screenTargetsIn('@a := 1; SCREEN(Reports, current)'),['Reports']);
 assert.deepEqual(screenTargetsIn('=SUM(1,2)'),[]);
 assert.deepEqual(linkedPages({items:[{action:{formula:'=SCREEN(Dashboard)'}}],
  actionFlows:{click:{actionType:'Navigate',navigationTargetType:'App Page',navigationPageApiName:'Tables'}},
  other:'@navigate.page := "SMARTTILL/Kitchen"'}).sort(),['Dashboard','Kitchen','Tables']);
});

test('only links to pages that no longer exist are broken (any letter case)',()=>{
 const components=[
  {id:'dock',label:'Dock',properties:{navigatorName:'Dock',items:[{formula:'=SCREEN(Dashboard)'},{formula:'=SCREEN(till)'}]}},
  {id:'ok',label:'Ok',properties:{formula:'=SCREEN(Till)'}},
 ];
 const broken=brokenPageLinks(components,[{apiName:'till'}]);
 assert.equal(broken.length,1);
 assert.equal(broken[0].componentId,'dock');
 assert.equal(broken[0].page,'Dashboard');
 assert.match(broken[0].message,/no longer exists/);
});

const at=(id:string,x:number,y:number,width:number,height:number):PageComponentMetadata=>
 ({id,type:'Custom:smart_label',label:id,visible:true,properties:{},position:{x,y,width,height}});
const page={canvasWidth:1920,canvasHeight:1080,components:[] as PageComponentMetadata[]};

test('a page deleted with the page bar × (not saved yet) counts as gone: its links are broken',()=>{
 const pages=[{apiName:'Till'},{apiName:'Reports'}];
 const deleting=new Set(['reports']);
 const left=pagesExcept(pages,deleting);
 assert.deepEqual(left.map(page=>page.apiName),['Till']);
 assert.equal(pagesExcept(pages,deleting),left,'same list back, so the canvas check stays cached');
 assert.equal(pagesExcept(pages,new Set()),pages);
 const button={id:'b',label:'Reports button',type:'Button',properties:{onClick:'=SCREEN(Reports)'}} as PageComponentMetadata;
 assert.deepEqual(brokenPageLinks([button],pages),[]);
 assert.equal(brokenPageLinks([button],left)[0]?.page,'Reports');
});

test('SIGNIN and PAIRDISPLAY page names are checked too (not INFOSCREEN text)',()=>{
 assert.deepEqual([...screenTargetsIn('=SIGNIN(@ThisPage.Staff.Value, @ThisPage.Pin.Value, TillPage)')],['TillPage']);
 assert.deepEqual([...screenTargetsIn('=PAIRDISPLAY(CustomerDisplay)')],['CustomerDisplay']);
 assert.deepEqual([...screenTargetsIn('=SIGNIN(@ThisPage.Staff.Value, @ThisPage.Pin.Value)')],[]);
 // Action plans (several steps) are read without the parser.
 assert.deepEqual([...screenTargetsIn('=ACTIONS(SIGNIN(@ThisPage.Staff.Value, @ThisPage.Pin.Value, TillPage); @x := 1)')].sort(),['TillPage']);
 assert.deepEqual([...screenTargetsIn('=ACTIONS(PAIRDISPLAY(Shown); INFOSCREEN("Card reader"); @x := 1)')],['Shown']);
});

test('app screens fit like a slide (never stretched); a much taller page still scrolls',()=>{
 assert.equal(runtimeAppScreenScale(1920,1080,1920,1080),1);
 assert.equal(runtimeAppScreenScale(1920,1080,1920,890),890/1080);
 assert.equal(runtimeAppScreenScale(1920,1080,1920,600),600/1080);
 assert.equal(runtimeAppScreenScale(1920,1080,768,1024),768/1920);
 assert.equal(runtimeAppScreenScale(1920,1080,2560,1440),2560/1920);
 assert.equal(runtimeAppScreenScale(1440,3000,1440,900),1);
 assert.deepEqual(runtimeCanvasExtra(1920,1080,1,1920,1200),{x:0,y:120});
 assert.deepEqual(runtimeCanvasExtra(1920,1080,1000/1080,1920,1000),{x:153,y:0});
 // Portrait tablet: spare height is capped so the grid is not several screens long.
 assert.deepEqual(runtimeCanvasExtra(1920,1080,820/1920,820,1100),{x:0,y:270});
});

test('extra height moves bottom bars down and grows tall surfaces only',()=>{
 assert.deepEqual(runtimeVerticalComponentStyle(page,at('dock',360,975,1100,85)),
  {top:'calc(975px + var(--md-runtime-canvas-extra-y, 0px))'});
 assert.deepEqual(runtimeVerticalComponentStyle(page,at('grid',10,150,1200,790)),
  {height:'calc(790px + var(--md-runtime-canvas-extra-y, 0px))','--md-grow-y':'var(--md-runtime-canvas-extra-y, 0px)'});
 assert.deepEqual(runtimeVerticalComponentStyle(page,at('tabs',20,85,1190,50)),{});
 assert.deepEqual(runtimeVerticalComponentStyle(page,{...at('nested',0,975,10,10),parentId:'x'}),{});
});

test('a Formula that replaced "Open another page" is checked by its formula, not the old page name',()=>{
 const pages=[{apiName:'smart_till_billing_mp'}];
 const dock={id:'d',properties:{navigatorName:'TestDock',actionFlows:{dockItem2:{actionType:'Formula',
  formula:'=SCREEN(smart_till_billing_mp, BillingPages, 0)',navigationTargetType:'App Page',
  navigationAppId:'SMARTTILL',navigationPageApiName:'smart_till_dashboard'}}}};
 assert.deepEqual(brokenPageLinks([dock],pages),[]);
 const old={id:'o',properties:{actionFlows:{dockItem3:{actionType:'Navigate',navigationTargetType:'App Page',
  navigationPageApiName:'smart_till_reports'}}}};
 assert.equal(brokenPageLinks([old],pages)[0]?.page,'smart_till_reports');
});

test('notices about something to fix are red and stay; ordinary ones fade',async()=>{
 const {isProblemNotice}=await import('../src/core/workspace/SetupShell/toastTone');
 for(const text of ['Not published (saved as version 3). 13 broken links …','Saved app version 2. 1 broken link (red on the canvas)',
  'Unable to publish the app','Saved. 2 formula errors to fix: x'])assert.equal(isProblemNotice(text),true,text);
 for(const text of ['Saved app version 4','Page layout published','Published app version 5'])assert.equal(isProblemNotice(text),false,text);
});

test('Publish checks each page in the layout it opens in, not an old Desktop copy',async()=>{
 const {appBrokenLinks}=await import('../src/core/builders/PageBuilder/editor/management/appVersions');
 const layouts:Record<string,unknown[]>={
  Desktop:[{id:'d',properties:{navigatorName:'TestDock',actionFlows:{dockItem2:{actionType:'Navigate',
   navigationTargetType:'App Page',navigationPageApiName:'smart_till_dashboard'}}}}],
  Custom:[{id:'d',properties:{navigatorName:'TestDock',actionFlows:{dockItem2:{actionType:'Formula',
   formula:'=SCREEN(smart_till_billing_mp, BillingPages, 5)'}}}}]};
 const request=(async(path:string)=>({page:{components:layouts[path.split('/')[5]]}})) as never;
 const pages=[{apiName:'smart_till_catalogue',label:'Catalogue'},{apiName:'smart_till_billing_mp',label:'Till'}] as never;
 assert.equal((await appBrokenLinks(request,['smart_till_catalogue'],pages,new Map())).length,1,'Desktop copy is broken');
 assert.deepEqual(await appBrokenLinks(request,['smart_till_catalogue'],pages,new Map(),()=>'Custom'),[]);
});

test('deleting a container or MultiPage tab deletes what is inside it',async()=>{
 const {withDescendants,removePageComponentSelection}=await import('../src/core/builders/PageBuilder/pageComponentTree');
 const c=(id:string,parent?:string)=>({id,type:'Custom:smart_container',label:id,properties:parent?{layoutParentId:parent}:{}});
 const list=[c('mp'),c('tab1','mp'),c('tab2','mp'),c('img','tab2'),c('box','tab2'),c('inner','box'),c('other')] as never[];
 assert.deepEqual(withDescendants(list,['tab2']),['tab2','img','box','inner']);
 const result=removePageComponentSelection(list,withDescendants(list,['tab2']));
 assert.deepEqual(result.components.map((x:{id:string})=>x.id),['mp','tab1','other'],'no contents left behind as new tabs');
});

test('component finder: open tab of the MultiPage; hidden components no formula uses',async()=>{
 const {multiPageNavigatorScope,unusedHiddenComponents}=await import('../src/core/builders/PageBuilder/multiPageBuilder');
 const c=(id:string,type:string,parent?:string,extra:Record<string,unknown>={},visible=true)=>({id,type,label:id,visible,
  properties:{...(parent?{layoutParentId:parent}:{}),navigatorName:id,...extra}});
 const list=[c('uP','Custom:smart_label',undefined,{},false),c('junk','Custom:smart_label',undefined,{},false),
  c('mp','Custom:smart_multipage'),c('sale','Custom:smart_container','mp'),c('grid','Custom:smart_card_grid','sale',
   {actionFlows:{click:{actionType:'Formula',formula:'@ThisPage.uP.Value = 1'}}}),
  c('refund','Custom:smart_container','mp'),c('btn','Custom:smart_button','refund')] as never[];
 const scope=multiPageNavigatorScope(list,'grid');
 assert.deepEqual([...scope!.ids].sort(),['grid','mp','sale']);
 assert.equal(scope!.label,'Tab "sale"');
 assert.deepEqual([...multiPageNavigatorScope(list,'grid',{mp:'refund'})!.ids].sort(),['grid','mp','sale'],'selection wins over the remembered tab');
 const page=multiPageNavigatorScope(list,'',{mp:'refund'})!;
 assert.deepEqual([...page.ids].sort(),['junk','mp','uP'],'page selected: only top-level components, MultiPage but not its contents');
 assert.equal(page.label,'Page');
 assert.deepEqual([...multiPageNavigatorScope(list,'uP')!.ids].sort(),['junk','mp','uP'],'top-level component selected: page list');
 const names=new Map((list as {id:string}[]).map(x=>[x.id,x.id]));
 assert.deepEqual([...unusedHiddenComponents(list,names)],['junk'],'uP is read by a formula, junk is not');
});

test('old page layers become MultiPage tabs (same numbers) and SCREEN(page, n) gets the MultiPage name',async()=>{
 const {convertLayersToMultiPage,rewriteLayerScreens,multiPageTabs}=await import('../src/core/builders/PageBuilder/multiPageBuilder');
 assert.equal(rewriteLayerScreens('=SCREEN(smart_till_tables, 2)','smart_till_tables','Screens'),'=SCREEN(smart_till_tables, Screens, 2)');
 assert.equal(rewriteLayerScreens('IF(x, SCREEN(smart_till_tables, popup, 3), SCREEN(other, 1))','smart_till_tables','Screens'),
  'IF(x, SCREEN(smart_till_tables, popup, Screens, 3), SCREEN(other, 1))');
 assert.equal(rewriteLayerScreens('=SCREEN(smart_till_tables, Screens, 2)','smart_till_tables','Screens'),'=SCREEN(smart_till_tables, Screens, 2)');
 const c=(id:string,layer:number|undefined,extra:Record<string,unknown>={},visible=true)=>({id,type:'Custom:smart_label',label:id,visible,
  position:{x:5,y:6,width:10,height:10},properties:{navigatorName:id,...(layer===undefined?{}:{pageLayer:layer}),...extra}});
 const list=[c('uP',0,{},false),c('Head0',0),c('Tabs1',1,{actionFlows:{click:{actionType:'Formula',formula:'=SCREEN(smart_till_tables, 0)'}}}),
  {...c('kid',1),properties:{navigatorName:'kid',pageLayer:1,layoutParentId:'Tabs1'}},c('free',undefined)] as never[];
 const out=convertLayersToMultiPage(list,{apiName:'smart_till_tables',canvasWidth:1920,canvasHeight:1080},
  {multiPage:'Screens',tab:n=>'Screen'+n}) as {id:string;type:string;label:string;properties:Record<string,unknown>}[];
 const mp=out.find(x=>x.type==='Custom:smart_multipage')!;
 const tabs=multiPageTabs(out as never,mp.id) as {id:string;properties:Record<string,unknown>}[];
 assert.deepEqual(tabs.map(t=>t.properties.pageIndex),[0,1]);
 const by=(id:string)=>out.find(x=>x.id===id)!;
 assert.equal(by('Head0').properties.layoutParentId,tabs[0].id);
 assert.equal(by('Tabs1').properties.layoutParentId,tabs[1].id);
 assert.equal(by('kid').properties.layoutParentId,'Tabs1','nested items keep their parent');
 assert.equal(by('uP').properties.layoutParentId,undefined,'hidden value holders stay on the page');
 assert.equal(by('free').properties.layoutParentId,undefined);
 assert.ok(out.every(x=>x.properties.pageLayer===undefined));
 assert.equal((by('Tabs1').properties.actionFlows as {click:{formula:string}}).click.formula,'=SCREEN(smart_till_tables, Screens, 0)');
});

test('a component put straight into a MultiPage gets its own tab and becomes movable',async()=>{
 const {repairLooseMultiPageTabs,looseMultiPageTabs,multiPageTabs}=await import('../src/core/builders/PageBuilder/multiPageBuilder');
 const list=[{id:'mp',type:'Custom:smart_multipage',label:'mp',visible:true,position:{x:0,y:0,width:400,height:300},properties:{}},
  {id:'img',type:'Custom:smart_image',label:'Photo',visible:true,position:{x:0,y:0,width:900,height:300},properties:{layoutParentId:'mp',pageIndex:3}}] as never[];
 assert.equal(looseMultiPageTabs(list).length,1);
 const out=repairLooseMultiPageTabs(list,n=>'tab'+n) as {id:string;type:string;label:string;position:{width:number};properties:Record<string,unknown>}[];
 const tabs=multiPageTabs(out as never,'mp') as typeof out;
 assert.equal(tabs.length,1);
 assert.equal(tabs[0].type,'Custom:smart_container');
 assert.equal(tabs[0].properties.pageIndex,3,'tab keeps its id');
 const img=out.find(x=>x.id==='img')!;
 assert.equal(img.properties.layoutParentId,tabs[0].id);
 assert.equal(img.position.width,400,'no wider than the MultiPage');
 assert.equal(looseMultiPageTabs(out as never).length,0);
});

test('Ctrl+A selects the area you are in, never the area itself or a tab',async()=>{
 const {selectAllInArea}=await import('../src/core/builders/PageBuilder/multiPageBuilder');
 const c=(id:string,type:string,parent?:string)=>({id,type,label:id,visible:true,properties:parent?{layoutParentId:parent}:{}});
 const list=[c('main','Custom:smart_container'),c('mp','Custom:smart_multipage','main'),c('till','Custom:smart_container','mp'),
  c('grid','Custom:smart_card_grid','till'),c('box','Custom:smart_container','till'),c('in','Custom:smart_button','box'),
  c('dash','Custom:smart_container','mp'),c('chart','Custom:smart_chart','dash'),c('dock','Custom:smart_dock','main'),c('loose','Custom:smart_label')] as never[];
 assert.deepEqual(selectAllInArea(list,''),['main','loose'],'page: its own components');
 assert.deepEqual(selectAllInArea(list,'mp',{mp:'dash'}),['chart'],'MultiPage: open tab components, not the tab');
 assert.deepEqual(selectAllInArea(list,'till'),['grid','box'],'tab selected: what is on it');
 assert.deepEqual(selectAllInArea(list,'grid'),['grid','box'],'component on a tab: the tab components');
 assert.deepEqual(selectAllInArea(list,'box'),['in'],'container selected: what is inside it');
 assert.deepEqual(selectAllInArea(list,'dock'),['mp','dock'],'inside Main: Main components, no tabs');
});

test('INFOSCREEN text is not a page link (formulas that only parse step by step)',async()=>{
 const {screenTargetsIn}=await import('../src/core/builders/PageBuilder/pageLinkCheck');
 const plan="=ACTIONS(CALLOUT('Card.StartPayment', 'Amount', 1), INFOSCREEN(\"No card reader\"), INFOSCREEN(\"Still waiting\"), CLOSESCREEN(), SCREEN(smart_till_customer_display, 2))";
 assert.deepEqual([...screenTargetsIn(plan)],['smart_till_customer_display']);
});

import {runtimeResponsiveComponentStyle} from '../src/core/pages/PageRuntime/runtimeCanvasSizing';
import {runtimeMultiPageChildStyle} from '../src/core/pages/PageRuntime/runtimeCanvasSizing';
test('a page that is one MultiPage: its tab\'s cart moves right and the grid widens on a wider screen', ()=>{
 const c=(id:string,parentId:string|undefined,x:number,y:number,width:number,height:number,type='Custom:smart_x')=>
  ({id,parentId,type,visible:true,position:{x,y,width,height}}) as never;
 const page={canvasWidth:1920,canvasHeight:1080,components:[
  c('mp',undefined,0,0,1920,1080,'Custom:smart_multipage'),c('tab','mp',0,0,1920,1080),
  c('grid','tab',10,250,1300,680),c('cart','tab',1330,130,560,800),c('dock','tab',300,940,1300,80)]};
 const parentOf=(item:{parentId?:string})=>item.parentId??null;
 const find=(id:string)=>(page.components as Array<{id:string}>).find(item=>item.id===id) as never;
 assert.match(String(runtimeMultiPageChildStyle(page as never,find('cart'),parentOf as never).left),/canvas-extra/);
 assert.match(String(runtimeMultiPageChildStyle(page as never,find('grid'),parentOf as never).width),/canvas-extra/);
 assert.deepEqual(runtimeMultiPageChildStyle(page as never,find('tab'),parentOf as never),{});
});

test('a widened grid is told how much it grew, so its cards can fill the extra width', ()=>{
 const page={canvasWidth:1920,canvasHeight:1080,components:[]} as never;
 const grid={id:'g',type:'Custom:smart_card_grid',visible:true,position:{x:10,y:250,width:1880,height:680}} as never;
 const style=runtimeResponsiveComponentStyle(page,grid,null) as Record<string,string>;
 assert.match(String(style.width),/canvas-extra/);
 assert.match(String(style['--md-grow-x']),/canvas-extra/);
});
