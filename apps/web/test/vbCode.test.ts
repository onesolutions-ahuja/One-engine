import test from 'node:test';
import assert from 'node:assert/strict';
import {vbCodeToFormula,formulaToVbCode,generalSubs} from '../../server/src/expression-engine/VbCode';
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
 const result=vbCodeToFormula('If @ThisPage.A.Value > 1 Then\n  SCREEN(Orders\nNext\nLoop\nDo\nFLOW(A)\nLoop\nExit For');
 assert.deepEqual(result.issues,[
  {line:1,message:'This If has no End If'},
  {line:2,message:'A bracket ( is not closed'},
  {line:3,message:'Next without a For above it'},
  {line:4,message:'Loop without a Do above it'},
  {line:5,message:'This Do loop has no While or Until, so it never stops'},
  {line:8,message:'Exit For must be inside a For loop'}]);
});

test('Dim values and x = … become LET; Do loops become WHILE',()=>{
 assert.equal(vbCodeToFormula('Dim total As Integer\ntotal = total + 2').formula,'ACTIONS(LET(total, 0), LET(total, total + 2))');
 assert.equal(vbCodeToFormula('Dim name = "Ann"').formula,'LET(name, "Ann")');
 assert.equal(vbCodeToFormula('Dim n = 0\nDo While n < 3\n  n = n + 1\nLoop').formula,
  'ACTIONS(LET(n, 0), WHILE(n < 3, LET(n, n + 1)))');
 assert.equal(vbCodeToFormula('Dim n = 0\nDo Until n >= 3\n  n = n + 1\nLoop').formula,
  'ACTIONS(LET(n, 0), WHILE(NOT(n >= 3), LET(n, n + 1)))');
 assert.equal(vbCodeToFormula('Dim n = 0\nDo\n  n = n + 1\nLoop While n < 3').formula,
  'ACTIONS(LET(n, 0), ACTIONS(LET(n, n + 1), WHILE(n < 3, LET(n, n + 1))))');
 assert.equal(vbCodeToFormula('Dim n = 0\nWhile n < 3\n  n = n + 1\nWend').formula,
  'ACTIONS(LET(n, 0), WHILE(n < 3, LET(n, n + 1)))');
 assert.deepEqual(vbCodeToFormula('Dim c = GETRECORD(Cart, Id, "1")\nc = 5').issues,
  [{line:2,message:'c holds a record; give it a new name with Dim'}]);
});

test('loops inside loops, Exit For / Exit Do / Exit Sub',()=>{
 const nested=vbCodeToFormula('For i = 1 To 2\nFor j = 1 To 3\nCREATERECORD(Seat, Row, i, Number, j)\nIf j = 2 Then Exit For\nNext\nNext\nExit Sub');
 assert.deepEqual(nested.issues,[]);
 assert.equal(nested.formula,'ACTIONS(LOOP(2, AS(i), LOOP(3, AS(j), ACTIONS(CREATERECORD(Seat, Row, i.Index, Number, j.Index), IF(j.Index = 2, EXITLOOP(), "")))), EXITSUB())');
 assert.deepEqual(page('='+nested.formula).issues,[]);
 const loop=vbCodeToFormula('Dim n = 0\nDo While n < 10\n  n = n + 1\n  If n = 3 Then Exit Do\nLoop');
 assert.match(page('='+loop.formula).actions[0].js,/break;/);
 assert.deepEqual(vbCodeToFormula('Exit Do').issues,[{line:1,message:'Exit Do must be inside a Do loop'}]);
});

test('MsgBox: a message, or a Yes/No question with steps for each answer',()=>{
 assert.equal(vbCodeToFormula('MsgBox "Saved"').formula,'INFOSCREEN("Saved")');
 assert.equal(vbCodeToFormula('MsgBox("Stock is low", vbExclamation)').formula,'INFOSCREEN("Stock is low", "", "danger")');
 const ask=vbCodeToFormula('If MsgBox("Clear this sale?", vbYesNo) = vbYes Then\n  FLOW(Clear)\nElse\n  SCREEN(Till)\nEnd If');
 assert.equal(ask.formula,'CONFIRMSCREEN("Clear this sale?", FLOW(Clear), SCREEN(Till))');
 assert.deepEqual(page('='+ask.formula).issues,[]);
 assert.equal(vbCodeToFormula('If MsgBox("Keep it?", vbYesNo) = vbNo Then FLOW(Drop)').formula,'CONFIRMSCREEN("Keep it?", "", FLOW(Drop))');
});

test('VB names: UCase, Len, CStr, Replace, True, Now …',()=>{
 assert.equal(vbCodeToFormula('@ThisPage.Box1.Value = UCase(Trim(@ThisPage.Name1.Value)) & CStr(Len("ab")) & Now').formula,
  '@ThisPage.Box1.Value = UPPER(TRIM(@ThisPage.Name1.Value)) & TEXT(LEN("ab")) & NOW()');
 assert.equal(vbCodeToFormula('If @ThisPage.T1.Value = True Then FLOW(A)').formula,'IF(@ThisPage.T1.Value = TRUE, FLOW(A), "")');
 // Inside quotes and inside @Object.Field names nothing changes.
 assert.equal(vbCodeToFormula('@ThisPage.Box1.Value = "UCase(x) Now" & @Product.Len').formula,'@ThisPage.Box1.Value = "UCase(x) Now" & @Product.Len');
});

test('Subs of the General code are used by name',()=>{
 const general=generalSubs("' shared\nPublic Sub OpenPay()\n  FLOW(Charge)\n  SCREEN(Payment)\nEnd Sub\nPrivate Sub Done\n  MsgBox \"Done\"\nEnd Sub");
 assert.deepEqual(general.issues,[]);
 assert.deepEqual(general.subs.map(sub=>sub.name),['OpenPay','Done']);
 const result=vbCodeToFormula('OpenPay\nCall Done',{subs:general.subs});
 assert.deepEqual(result.issues,[]);
 assert.equal(result.formula,'ACTIONS(FLOW(Charge), SCREEN(Payment), INFOSCREEN("Done"))');
 assert.deepEqual(result.steps.map(step=>step.line),[1,1,2]);
 assert.deepEqual(generalSubs('FLOW(A)\nSub X()').issues,[{line:1,message:'Put this line inside a Sub … End Sub'},{line:2,message:'Sub X has no End Sub'}]);
 const self=generalSubs('Sub Again()\nAgain\nEnd Sub');
 assert.deepEqual(vbCodeToFormula('Again',{subs:self.subs}).issues,[{line:1,message:'Sub Again calls itself'}]);
});
