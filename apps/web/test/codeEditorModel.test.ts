import test from 'node:test';
import assert from 'node:assert/strict';
import {eventsFor,actionToCode,codeToAction,debugCode,subName,pageWithCode} from '../src/core/builders/PageBuilder/codeEditor/codeEditorModel';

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
 assert.equal(actionToCode({actionType:'Navigate',navigationTargetType:'Record List',navigationObjectApiName:'Cart'},'click','Pay'),'FORMULA(@navigate.list := "Cart")');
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
  '@ThisPage.Box9.Value = @Cart.Totl'].join('\n'),context);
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
 const issues=debugCode('FOREACH(Cart, AS(a), FOREACH(Cart, AS(b), FLOW(Approve)))',context);
 assert.equal(issues.length,1);
 assert.match(issues[0].message,/nested/i);
});
