import test from 'node:test';
import assert from 'node:assert/strict';
import {vbCodeToFormula,formulaToVbCode} from '../../server/src/expression-engine/VbCode';
import {buildPageCode} from '../../server/src/page-compiler/code/pageCode';
import {isActionPlan,compileActionPlan} from '../../server/src/expression-engine/ActionFormulas';

const page=(formula:string)=>buildPageCode({apiName:'pay',components:[{id:'btn',objectApiName:'Cart',formulas:[],
 actions:[{event:'click',kind:'Formula',formula}]}]} as never);

test('one line is that step, two lines run in order',()=>{
 assert.equal(vbCodeToFormula('FLOW(Approve)').formula,'FLOW(Approve)');
 assert.equal(vbCodeToFormula('FLOW(Approve)\nSCREEN(Orders)').formula,'ACTIONS(FLOW(Approve), SCREEN(Orders))');
});

test('comments, Sub lines and blank lines are ignored',()=>{
 const result=vbCodeToFormula("Private Sub Button1_Click()\n  ' open orders\n\n  SCREEN(Orders)\nEnd Sub");
 assert.deepEqual(result.issues,[]);
 assert.equal(result.formula,'SCREEN(Orders)');
});

test('If / ElseIf / Else become nested IF',()=>{
 const result=vbCodeToFormula([
  'If @ThisPage.Cart1.Total > 100 Then','  SCREEN(Big)',
  'ElseIf @ThisPage.Cart1.Total > 10 Then','  SCREEN(Medium)',
  'Else','  SCREEN(Small)','  FLOW(Log)','End If'].join('\n'));
 assert.deepEqual(result.issues,[]);
 assert.equal(result.formula,
  'IF(@ThisPage.Cart1.Total > 100, SCREEN(Big), IF(@ThisPage.Cart1.Total > 10, SCREEN(Medium), ACTIONS(SCREEN(Small), FLOW(Log))))');
});

test('single-line If with Else',()=>{
 assert.equal(vbCodeToFormula('If @ThisPage.A.Value = "x" Then SCREEN(One) Else SCREEN(Two)').formula,
  'IF(@ThisPage.A.Value = "x", SCREEN(One), SCREEN(Two))');
});

test('Dim takes a record and becomes AS(name)',()=>{
 const result=vbCodeToFormula('Dim c As Record = GETRECORD(Cart, Id, @ThisPage.Cart1.recordId)\nUPDATERECORD(Cart, c.Id, Status, "Paid")');
 assert.deepEqual(result.issues,[]);
 assert.equal(result.formula,'ACTIONS(GETRECORD(Cart, Id, @ThisPage.Cart1.recordId, AS(c)), UPDATERECORD(Cart, c.Id, Status, "Paid"))');
 assert.deepEqual(page('='+result.formula).issues,[]);
});

test('For Each and For … To become FOREACH and LOOP; the counter reads .Index',()=>{
 const each=vbCodeToFormula('For Each line In CartLine, CartId, @ThisPage.Cart1.recordId\n  DELETERECORD(CartLine, line.Id)\nNext');
 assert.deepEqual(each.issues,[]);
 assert.equal(each.formula,'FOREACH(CartLine, CartId, @ThisPage.Cart1.recordId, AS(line), DELETERECORD(CartLine, line.Id))');
 assert.deepEqual(page('='+each.formula).issues,[]);
 const loop=vbCodeToFormula('For i = 1 To 3\n  CREATERECORD(Ticket, Number, i)\nNext i');
 assert.equal(loop.formula,'LOOP(3, AS(i), CREATERECORD(Ticket, Number, i.Index))');
 assert.deepEqual(page('='+loop.formula).issues,[]);
});

test('FORMULA(...) keeps an old formula exactly, also over several lines',()=>{
 const old='ACTIONS(GETRECORD(Cart, Id, "1", AS(sc)), IF(sc.Total > 5, INFOSCREEN("Short"), UPDATERECORD(Cart, sc.Id, Status, "Paid")))';
 assert.equal(formulaToVbCode('='+old),'FORMULA('+old+')');
 assert.equal(vbCodeToFormula('FORMULA(ACTIONS(\n  FLOW(A),\n  FLOW(B)\n))').formula,'ACTIONS( FLOW(A), FLOW(B) )');
 assert.equal(vbCodeToFormula(formulaToVbCode('='+old)).formula,old);
 assert.equal(formulaToVbCode('=FLOW(Approve)'),'FLOW(Approve)');
 assert.equal(vbCodeToFormula(formulaToVbCode('@navigate.page := "App/Orders"')).formula,'@navigate.page := "App/Orders"');
});

test('made formulas are action plans the old checks accept',()=>{
 const {formula}=vbCodeToFormula('If @ThisPage.A.Value > 1 Then\n FLOW(X)\nEnd If\nSCREEN(Orders)');
 assert.equal(isActionPlan(formula),true);
 assert.doesNotThrow(()=>compileActionPlan(formula));
});

test('mistakes are reported on their line',()=>{
 const result=vbCodeToFormula('If @ThisPage.A.Value > 1 Then\n  SCREEN(Orders\nNext\nDo While x\nDim total = 5');
 assert.deepEqual(result.issues,[
  {line:1,message:'This If has no End If'},
  {line:2,message:'A bracket ( is not closed'},
  {line:3,message:'Next without a For above it'},
  {line:4,message:'Do is not supported yet'},
  {line:5,message:'Dim takes a record: Dim total = GETRECORD(Object, Field, value). Plain values are not supported yet'}]);
});

test('loops inside loops are refused, as the engine does',()=>{
 const result=vbCodeToFormula('For i = 1 To 2\nFor j = 1 To 2\nFLOW(A)\nNext\nNext');
 assert.deepEqual(result.issues,[{line:2,message:'A loop inside another loop is not supported'}]);
});
