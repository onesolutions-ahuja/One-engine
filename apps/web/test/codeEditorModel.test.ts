import test from 'node:test';
import assert from 'node:assert/strict';
import {eventsFor,actionToCode,codeToAction,debugCode,subName,pageWithCode,applyCodeChanges,upgradePageActions,mentionChoices,pageCodeHost,dotChoices,codeSubs,pageCodeText,parsePageCode,debugPageCode,pageEvents,eventStub,PAGE_ID,GENERAL_ID,PAGE_LOAD} from '../src/core/builders/PageBuilder/codeEditor/codeEditorModel';

const button={id:'b1',type:'Custom:smart_button',label:'Pay',properties:{navigatorName:'Pay',
 actionFlows:{click:{actionType:'Flow',flowApiName:'Approve'}}}};
const cart={id:'c1',type:'Custom:smart_cart',label:'Cart',properties:{navigatorName:'Cart1',objectApiName:'CartLine'}};
const page={apiName:'Till',label:'Till',pageType:'App Page',layoutMode:'free-canvas',canvasWidth:800,canvasHeight:600,
 targetObject:'',components:[button,cart]};
const objects=[{apiName:'Cart',label:'Cart',fields:[{apiName:'Id',label:'Id',dataType:'Text'},{apiName:'Status',label:'Status',dataType:'Text'},{apiName:'Total',label:'Total',dataType:'Currency'}]},
 {apiName:'CartLine',label:'Cart Line',fields:[{apiName:'Id',label:'Id',dataType:'Text'},{apiName:'CartId',label:'Cart',dataType:'Text'}]}];
const context={page,componentId:'b1',event:'click',objects,pages:[{apiName:'Orders'},{apiName:'Till'}],
 flows:[{apiName:'Approve',label:'Approve',status:'Active'}]};

test('events: the ones the component supports, marked when they have code',()=>{
 const events=eventsFor(button);
 assert.deepEqual(events.find(item=>item.key==='click'),{key:'click',label:'Click',hasCode:true});
 assert.ok(events.some(item=>item.key==='start'));
 assert.ok(!events.some(item=>item.key==='qtyIncrease'));
 assert.ok(eventsFor(cart).some(item=>item.key==='qtyIncrease'));
 assert.equal(subName('Pay','click'),'Private Sub Pay_Click()');
});

test('old actions open as code: Flow, Open page, formulas',()=>{
 assert.equal(actionToCode({actionType:'Flow',flowApiName:'Approve'},'click','Pay'),'FLOW(Approve)');
 assert.equal(actionToCode({actionType:'Navigate',navigationTargetType:'App Page',navigationAppId:'Till',navigationPageApiName:'Orders'},'click','Pay'),'SCREEN(Orders)');
 assert.equal(actionToCode({actionType:'Navigate',navigationTargetType:'App Home',navigationAppId:'Till'},'click','Pay',{homePageOf:()=>'Home'}),'SCREEN(Home)');
 assert.equal(actionToCode({actionType:'Navigate',navigationTargetType:'Record List',navigationObjectApiName:'Cart'},'click','Pay'),'@navigate.list := "Cart"');
 assert.equal(actionToCode({actionType:'Formula',formula:'=FLOW(Approve)'},'click','Pay'),'FLOW(Approve)');
 assert.equal(actionToCode({actionType:'Formula',formula:'=ACTIONS(FLOW(A), FLOW(B))',code:'FLOW(A)\nFLOW(B)'},'click','Pay'),'FLOW(A)\nFLOW(B)');
});

test('Save keeps the code and the formula made from it; empty code removes the event',()=>{
 assert.deepEqual(codeToAction({actionType:'Flow',flowApiName:'Approve',inputs:{}},'FLOW(Approve)\nSCREEN(Orders)'),
  {inputs:{},actionType:'Formula',formula:'ACTIONS(FLOW(Approve), SCREEN(Orders))',code:'FLOW(Approve)\nSCREEN(Orders)'});
 assert.equal(codeToAction({actionType:'Flow'},'  \n'),null);
 const next=pageWithCode(page,'b1','click','');
 assert.deepEqual(next.components[0].properties.actionFlows,{});
});

test('Debug: good code has no problems',()=>{
 assert.deepEqual(debugCode([
  'Dim c = GETRECORD(Cart, Id, @ThisPage.Cart1.recordId)',
  'If c.Total > 100 Then','  FLOW(Approve)','Else','  UPDATERECORD(Cart, c.Id, Status, "Paid")','End If',
  'SCREEN(Orders)'].join('\n'),context),[]);
});

test('Debug: missing page, flow, object, field and component are marked on their lines',()=>{
 const issues=debugCode([
  'SCREEN(Ordrs)',
  'FLOW(Nope)',
  'CREATERECORD(Carts, Status, "x")',
  'UPDATERECORD(Cart, "1", Colour, "x")',
  '@ThisPage.Cart1.Value = @ThisPage.Box9.Value & @Cart.Totl'].join('\n'),context);
 assert.deepEqual(issues,[
  {line:1,message:'Page not found: Ordrs',mark:'Ordrs'},
  {line:2,message:'Active Flow not found: Nope',mark:'Nope'},
  {line:3,message:'Object not found: Carts',mark:'Carts'},
  {line:4,message:'Field not found: Cart.Colour',mark:'Colour'},
  {line:5,message:'Component not found on this page: Box9',mark:'Box9'},
  {line:5,message:'Field not found: Cart.Totl',mark:'Totl'}]);
});

test('Debug: a missing bracket and a broken block',()=>{
 const issues=debugCode('If @ThisPage.Pay.Value > 1 Then\n  SCREEN(Orders\n',context);
 assert.deepEqual(issues.map(issue=>[issue.line,issue.message]),[
  [1,'This If has no End If'],[2,'A bracket ( is not closed']]);
});

test('Debug: errors from the real page conversion come back too',()=>{
 const issues=debugCode('For i = 1 To 2\n  WAIT(0, 5)\nNext',context);
 assert.equal(issues.length,1);
 assert.match(issues[0].message,/WAIT cannot run inside/i);
});

test('(Page) Load and (General) Subs are kept on the page code host; a changed Sub reaches every caller',()=>{
 assert.equal(pageCodeHost(page)?.id,'b1');
 const first=applyCodeChanges(page,{[PAGE_ID+'|'+PAGE_LOAD]:'SCREEN(Orders)','c1|click':'Pay'},'Sub Pay()\n  FLOW(Approve)\nEnd Sub');
 const host=first.find(item=>item.id==='b1')!;
 assert.equal(host.properties.pageCodeHost,true);
 assert.equal((host.properties.actionFlows as any)[PAGE_LOAD].formula,'SCREEN(Orders)');
 assert.equal((first.find(item=>item.id==='c1')!.properties.actionFlows as any).click.formula,'FLOW(Approve)');
 // The Sub changes: the cart's click is made again without being opened.
 const second=applyCodeChanges({...page,components:first},{},'Sub Pay()\n  FLOW(Approve)\n  SCREEN(Orders)\nEnd Sub');
 assert.equal((second.find(item=>item.id==='c1')!.properties.actionFlows as any).click.formula,'ACTIONS(FLOW(Approve), SCREEN(Orders))');
 assert.equal(subName('','pageLoad'),'Private Sub Page_Load()');
 assert.ok(!eventsFor(second.find(item=>item.id==='b1')!).some(item=>item.key===PAGE_LOAD));
 assert.deepEqual(debugCode('Sub Pay()\n  SCREEN(Nowhere)\nEnd Sub',{...context,componentId:GENERAL_ID,event:'declarations'}),
  [{line:2,message:'Page not found: Nowhere',mark:'Nowhere'}]);
});

test('upgrade on Save: old actions get code; Flow settings stay; what cannot be code stays as it is',()=>{
 const old={...page,components:[
  {...button,properties:{...button.properties,actionFlows:{
   click:{actionType:'Flow',flowApiName:'Approve',inputs:{Amount:'@Cart.Total'}},
   change:{actionType:'Navigate',navigationTargetType:'App Page',navigationAppId:'Till',navigationPageApiName:'Orders'},
   start:{actionType:'Other'}}}},cart]};
 const next=upgradePageActions(old);
 const flows=next.components[0].properties.actionFlows as any;
 assert.deepEqual(flows.click,{actionType:'Flow',flowApiName:'Approve',inputs:{Amount:'@Cart.Total'},code:'FLOW(Approve)'});
 assert.equal(flows.change.code,'SCREEN(Orders)');
 assert.equal(flows.change.formula,'SCREEN(Orders)');
 assert.deepEqual(flows.start,{actionType:'Other'});
 assert.equal(upgradePageActions(next),next);
});

test('Debug: code may not set a property a formula sets',()=>{
 const owned={...page,components:[button,{...cart,properties:{...cart.properties,visibleFormula:'=@ThisPage.Pay.Value > 0'}}]};
 assert.deepEqual(debugCode('@ThisPage.Cart1.Visible = FALSE',{...context,page:owned}),
  [{line:1,message:'Visible of Cart1 is set by a formula; change a value that formula reads instead',mark:'Visible'}]);
});

test('@ typing help lists components, values, Objects and fields',()=>{
 assert.deepEqual(mentionChoices('Th',objects,['Pay','Cart1']).map(item=>item.text),['ThisPage.','ThisTenant.']);
 assert.deepEqual(mentionChoices('ThisPage.Ca',objects,['Pay','Cart1']).map(item=>item.text),['ThisPage.Cart1.']);
 assert.deepEqual(mentionChoices('ThisPage.Cart1.v',objects,['Pay','Cart1']).map(item=>item.text),['ThisPage.Cart1.Value','ThisPage.Cart1.Visible']);
 assert.deepEqual(mentionChoices('Cart.Tot',objects,[]).map(item=>item.text),['Cart.Total']);
});

test('Debug: @ThisPage.Till, system fields like Id, and the right line in a formula over several lines',()=>{
 const code=['FORMULA(','IF(','COUNTIFS(Cart, Status, "Open", Id, @ThisPage.Till.Name) = 0,',
  'SCREEN(Orders),','SCREEN(Ordrs)))'].join('\n');
 assert.deepEqual(debugCode(code,context),[{line:5,message:'Page not found: Ordrs',mark:'Ordrs'}]);
 assert.deepEqual(debugCode('@ThisPage.Pay.Value = @Cart.Id & @ThisPage.Device.Key & @ThisPage.Session.Id',context),[]);
});

/* ---------- Modules, Subs under events, page Subs other pages run, typing help ---------- */
const modules=[{name:'Payments',code:'Public Sub OpenTill(n)\n  SCREEN(Orders)\nEnd Sub\nPublic Function WithVat(a)\n  WithVat = a * 1.2\nEnd Function'}];

test('Save: a Sub typed under an event moves to (General); module Subs are used',()=>{
 const components=applyCodeChanges(page,{'b1|click':'OpenTill 1\nHelloAll\nPublic Sub HelloAll()\n  FLOW(Approve)\nEnd Sub'},undefined,modules);
 const host=pageCodeHost({...page,components})!;
 assert.match(String(host.properties.generalCode),/Public Sub HelloAll\(\)\n  FLOW\(Approve\)\nEnd Sub/);
 const click=(components[0].properties.actionFlows as Record<string,{formula:string;code:string}>).click;
 assert.equal(click.code,'OpenTill 1\nHelloAll');
 assert.equal(click.formula,'ACTIONS(LET(n, 1), SCREEN(Orders), FLOW(Approve))');
});

test('a page\'s Public Subs become actions sub_<Name> of the code host (other pages run them); hidden from Events',()=>{
 const components=applyCodeChanges(page,{},'Public Sub PlayLoop()\n  SCREEN(Orders)\nEnd Sub\nPrivate Sub Inner()\nEnd Sub\nSub Needs(x)\nEnd Sub');
 const host=components.find(item=>item.properties.pageCodeHost===true)!;
 const actions=host.properties.actionFlows as Record<string,{formula:string}>;
 assert.deepEqual(Object.keys(actions).filter(key=>key.startsWith('sub_')),['sub_PlayLoop']);
 assert.equal(actions.sub_PlayLoop.formula,'SCREEN(Orders)');
 assert.ok(!eventsFor(host).some(item=>item.key.startsWith('sub_')));
 // The Sub removed: its action goes too.
 const again=applyCodeChanges({...page,components},{},'');
 assert.ok(!Object.keys(again.find(item=>item.id===host.id)!.properties.actionFlows as object).some(key=>key.startsWith('sub_')));
});

test('Debug: modules, other pages and module code itself',()=>{
 assert.deepEqual(debugCode('Dim t = WithVat(10)\nOpenTill t',{...context,modules}),[]);
 assert.deepEqual(debugCode('@Pages.Nope.Box.Value = 1',{...context,modules}),[{line:1,message:'Page not found: Nope',mark:'Nope'}]);
 assert.deepEqual(debugCode('@Pages.Orders.Box.Value = 1\n@Pages.Orders.PlayLoop',{...context,modules}),[]);
 const moduleIssues=debugCode('Public Sub A(x)\n  SCREEN(Ordrs)\nEnd Sub\nLoose line',{...context,componentId:GENERAL_ID,modules,module:'Payments'});
 assert.deepEqual(moduleIssues.map(issue=>[issue.line,issue.message]),[[2,'Page not found: Ordrs'],[4,'Put this line inside a Sub … End Sub']]);
});

test('typing help: Name. lists the component, Module. lists its Subs, @Pages. lists pages',()=>{
 assert.deepEqual(dotChoices('cart1','Vi',['Pay','Cart1'],[]),[{insert:'@ThisPage.Cart1.Visible',text:'Cart1.Visible',label:'TRUE/FALSE'}]);
 const subs=codeSubs('',modules);
 assert.deepEqual(dotChoices('Payments','',[],subs).map(item=>item.insert),['Payments.OpenTill','Payments.WithVat(']);
 assert.deepEqual(mentionChoices('Pages.Cu',[],[],[{apiName:'CustomerDisplay',label:'Customer display'}]),
  [{text:'Pages.CustomerDisplay.',label:'Customer display'}]);
 assert.ok(mentionChoices('ThisPage.Cart1.Back',[],['Cart1']).some(item=>item.text==='ThisPage.Cart1.BackgroundColor'));
});

/* ---------- One window per page (VB6 code window) ---------- */
test('the page code is one text: (General) Subs, then every event with code as Private Sub Name_Event()',()=>{
 const withGeneral={...page,components:page.components.map((item,index)=>index===0
  ?{...item,properties:{...item.properties,generalCode:'Public Sub Hi()\n  FLOW(Approve)\nEnd Sub',pageCodeHost:true}}:item)};
 assert.equal(pageCodeText(withGeneral),'Public Sub Hi()\n  FLOW(Approve)\nEnd Sub\n\nPrivate Sub Pay_Click()\n  FLOW(Approve)\nEnd Sub\n');
 assert.ok(pageEvents(page).some(item=>item.name==='Cart1_QtyIncrease'));
 assert.equal(eventStub('Pay_Click'),'Private Sub Pay_Click()\n  \nEnd Sub');
});

test('the page text goes back into its events and (General); a deleted event Sub removes the event',()=>{
 const text=["' shared","Public Sub Hi(x)","  FLOW(Approve)","End Sub","",
  "Private Sub Cart1_QtyIncrease()","  If 1 = 1 Then","    SCREEN(Orders)","  End If","End Sub"].join('\n');
 const parsed=parsePageCode(text,page);
 assert.deepEqual(parsed.issues,[]);
 assert.equal(parsed.general,"' shared\n\nPublic Sub Hi(x)\n  FLOW(Approve)\nEnd Sub");
 assert.equal(parsed.events['c1|qtyIncrease'],'If 1 = 1 Then\n  SCREEN(Orders)\nEnd If');
 assert.equal(parsed.events['b1|click'],'');
 const components=applyCodeChanges(page,{'c1|qtyIncrease':parsed.events['c1|qtyIncrease'],'b1|click':''},parsed.general);
 assert.equal((components[0].properties.actionFlows as Record<string,unknown>).click,undefined);
 assert.equal((components[1].properties.actionFlows as Record<string,{formula:string}>).qtyIncrease.formula,'IF(1 = 1, SCREEN(Orders), "")');
 assert.deepEqual(parsePageCode('SCREEN(Orders)\nPrivate Sub Pay_Click()\n',page).issues.map(issue=>issue.line),[1,2]);
});

test('Debug of the whole page points at the line in the page text',()=>{
 const text=['Private Sub Pay_Click()','  FLOW(Approve)','  SCREEN(Ordrs)','End Sub','','Sub Help()','  FLOW(Nope)','End Sub'].join('\n');
 assert.deepEqual(debugPageCode(text,{page,objects,pages:context.pages,flows:context.flows}).map(issue=>[issue.line,issue.message]),
  [[3,'Page not found: Ordrs'],[7,'Active Flow not found: Nope']]);
});

test('Debug: a name the page gives a value to is a page value, not a missing component',()=>{
 assert.deepEqual(debugCode('@ThisPage.PrMsg.Value = "Enter a name"\nFLOW(Approve)',context),[]);
 const text=['Private Sub Pay_Click()','  @ThisPage.PrName.Value = "x"','End Sub','',
  'Private Sub Cart1_QtyIncrease()','  @ThisPage.Cart1.Value = @ThisPage.PrName.Value','End Sub'].join('\n');
 assert.deepEqual(debugPageCode(text,{page,objects,pages:context.pages,flows:context.flows}),[]);
});

test('Debug: a Sub named like an event that is not one says so (VB6 keeps it as a plain Sub)',()=>{
 const text=['Private Sub Pay_Clik()','  FLOW(Approve)','End Sub'].join('\n');
 assert.deepEqual(debugPageCode(text,{page,objects,pages:context.pages,flows:context.flows}).map(issue=>issue.message),
  ['Pay_Clik is not an event of Pay. Did you mean Pay_Click? (it runs only when other code calls it)']);
});

/* ---------- Found on the real A Till page ---------- */
test('Debug accepts the event words the converter reads: @recordId, @value, @index, @label, @record.Field',()=>{
 assert.deepEqual(debugCode('Dim l = GETRECORD(Cart, Id, @recordId)\nDim s = GETRECORD(Cart, Status, @value)\n@ThisPage.Cart1.Value = @record.Status & @index & @label',context),[]);
});

test('lines outside every Sub are reported (Save keeps them as comments in General)',()=>{
 const parsed=parsePageCode('FLOW(Approve)\nPrivate Sub Pay_Click()\n  FLOW(Approve)\nEnd Sub',page);
 assert.deepEqual(parsed.loose,[{line:1,text:'FLOW(Approve)'}]);
 assert.deepEqual(parsed.issues.map(issue=>issue.message),['Put this line inside a Sub … End Sub']);
});

test('duplicate (General) Subs auto-number with a notice, not a problem; event duplicate keeps merge note',()=>{
 const text=['Public Sub MySub()','  FLOW(Approve)','End Sub','','Public Sub MySub()','  SCREEN(Orders)','End Sub','',
  'Private Sub Pay_Click()','  MySub','  MySub2','End Sub'].join('\n');
 const parsed=parsePageCode(text,page);
 assert.deepEqual(parsed.renames,[{from:'MySub',to:'MySub2',line:5}]);
 assert.match(parsed.general,/Public Sub MySub2\(\)/);
 assert.deepEqual(parsed.issues,[]);
 const issues=debugPageCode(text,{page,objects,pages:context.pages,flows:context.flows});
 assert.deepEqual(issues.map(issue=>[issue.severity,issue.message]),
  [['notice','Duplicate name: this Sub is now MySub2 (call MySub2 to run it)']]);
 // A (General) Sub named like an event (with inputs) is renamed; the event keeps its name.
 const clash=parsePageCode('Public Sub Pay_Click(x)\n  FLOW(Approve)\nEnd Sub\n\nPrivate Sub Pay_Click()\n  FLOW(Approve)\nEnd Sub',page);
 assert.deepEqual(clash.renames,[{from:'Pay_Click',to:'Pay_Click2',line:1}]);
 assert.equal(clash.events['b1|click'],'FLOW(Approve)');
 // A second copy of the same event Sub cannot auto-number (Pay_Click2 would never run):
 // it stays a problem and is kept as a comment, as before.
 const twice=parsePageCode('Private Sub Pay_Click()\n  FLOW(Approve)\nEnd Sub\n\nPrivate Sub Pay_Click()\n  SCREEN(Orders)\nEnd Sub',page);
 assert.deepEqual(twice.renames,[]);
 assert.match(twice.issues[0].message,/already a Sub Pay_Click/);
 assert.match(twice.general,/Duplicate of Pay_Click/);
});

test('module duplicate Subs auto-number in Debug; same name in another module/page is fine',()=>{
 const code='Public Sub OpenTill()\n  SCREEN(Till)\nEnd Sub\n\nPublic Sub OpenTill()\n  SCREEN(Orders)\nEnd Sub';
 const issues=debugCode(code,{page,componentId:GENERAL_ID,event:'',objects,pages:context.pages,flows:context.flows,
  modules:[{name:'Payments',code},{name:'Stock',code:'Public Sub OpenTill()\n  SCREEN(Till)\nEnd Sub'}],module:'Payments'});
 assert.deepEqual(issues.map(issue=>[issue.severity,issue.message]),
  [['notice','Duplicate name: this Sub is now OpenTill2 (call OpenTill2 to run it)']]);
 const subs=codeSubs('Sub OpenTill()\n  SCREEN(Till)\nEnd Sub',[{name:'Payments',code}]);
 assert.deepEqual(subs.map(sub=>sub.name),['OpenTill','OpenTill','OpenTill2']);
});
