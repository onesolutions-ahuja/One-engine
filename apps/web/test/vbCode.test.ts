import test from 'node:test';
import assert from 'node:assert/strict';
import {vbCodeToFormula,formulaToVbCode,readableCode,generalSubs,splitEventCode,autoNumberDuplicateSubs} from '../../server/src/expression-engine/VbCode';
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

test('an old formula opens as VB lines (FORMULA(...) only when lines would change it), and converts back the same',()=>{
 const old='ACTIONS(GETRECORD(Cart, Id, "1", AS(sc)), IF(sc.Total > 5, INFOSCREEN("Short"), UPDATERECORD(Cart, sc.Id, Status, "Paid")))';
 assert.equal(formulaToVbCode('='+old),'Dim sc = GETRECORD(Cart, Id, "1")\nIf sc.Total > 5 Then\n  MsgBox "Short"\nElse\n  UPDATERECORD(Cart, sc.Id, Status, "Paid")\nEnd If');
 assert.equal(readableCode('FORMULA('+old+')'),formulaToVbCode('='+old));
  // Exit For needs a loop around it: outside one the formula stays FORMULA(…).
 assert.equal(formulaToVbCode('=ACTIONS(FLOW(A), EXITLOOP())'),'FORMULA(ACTIONS(FLOW(A), EXITLOOP()))');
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

/* ---------- Subs and Functions with inputs, App Modules, other pages ---------- */
const general=generalSubs([
 'Public Sub AddLine(qty, Optional note = "x")','  Dim total = qty * 2','  @ThisPage.Box.Value = total & note','End Sub',
 'Function Double(n)','  Double = n * 2','End Function'].join('\n')).subs;
const payments=generalSubs(['Public Sub OpenTill()','  SCREEN(Till)','  Helper','End Sub',
 'Private Sub Helper()','  FLOW(Log)','End Sub'].join('\n'),'Payments').subs;
const subs=[...general,...payments];

test('a Sub takes inputs: Dim input = value, then its steps; names the event uses get a new name',()=>{
 const result=vbCodeToFormula('Dim total = 1\nAddLine 3',{subs});
 assert.deepEqual(result.issues,[]);
 assert.equal(result.formula,'ACTIONS(LET(total, 1), LET(qty, 3), LET(note, "x"), LET(total_2, qty * 2), @ThisPage.Box.Value = total_2 & note)');
 assert.equal(vbCodeToFormula('Call AddLine(5, "y")',{subs}).formula,
  'ACTIONS(LET(qty, 5), LET(note, "y"), LET(total, qty * 2), @ThisPage.Box.Value = total & note)');
 assert.deepEqual(vbCodeToFormula('AddLine',{subs}).issues,[{line:1,message:'AddLine needs qty'}]);
 assert.deepEqual(vbCodeToFormula('AddLine 1, 2, 3',{subs}).issues,[{line:1,message:'AddLine takes 2 inputs, not 3'}]);
});

test('a Function gives its answer: its steps run first, the call becomes the answer',()=>{
 const result=vbCodeToFormula('Dim x = Double(4) + 1\nIf Double(x) > 3 Then\n  SCREEN(A)\nEnd If',{subs});
 assert.deepEqual(result.issues,[]);
 assert.equal(result.formula,'ACTIONS(LET(Double_r, ""), LET(n, 4), LET(Double_r, n * 2), LET(x, Double_r + 1), '
  +'LET(Double_r_2, ""), LET(n_2, x), LET(Double_r_2, n_2 * 2), IF(Double_r_2 > 3, SCREEN(A), ""))');
 assert.match(vbCodeToFormula('Do While Double(1) < 3\nLoop',{subs}).issues[0].message,/Dim before this line/);
 const page=buildPageCode({apiName:'pay',components:[{id:'btn',objectApiName:'Cart',formulas:[],
  actions:[{event:'click',kind:'Formula',formula:'='+result.formula}]}]} as never);
 assert.deepEqual(page.issues,[]);
});

test('App Modules: Public Subs by name or Module.Name; Private only inside the module',()=>{
 assert.equal(vbCodeToFormula('OpenTill',{subs}).formula,'ACTIONS(SCREEN(Till), FLOW(Log))');
 assert.equal(vbCodeToFormula('Payments.OpenTill',{subs}).formula,'ACTIONS(SCREEN(Till), FLOW(Log))');
 assert.match(vbCodeToFormula('Helper',{subs}).issues[0].message,/Private/);
 assert.match(vbCodeToFormula('Payments.Helper',{subs}).issues[0].message,/Private/);
 const stock=generalSubs('Public Sub OpenTill()\n  SCREEN(Stock)\nEnd Sub','Stock').subs;
 assert.match(vbCodeToFormula('OpenTill',{subs:[...payments,...stock]}).issues[0].message,/write Payments\.OpenTill/);
 assert.equal(vbCodeToFormula('Stock.OpenTill',{subs:[...payments,...stock]}).formula,'SCREEN(Stock)');
 // A page's own Sub wins over a module's (the more local one, as in VB).
 const own=generalSubs('Sub OpenTill()\n  SCREEN(Mine)\nEnd Sub').subs;
 assert.equal(vbCodeToFormula('OpenTill',{subs:[...own,...payments]}).formula,'SCREEN(Mine)');
});

test('Exit Sub inside a called Sub would stop the whole event: Debug says so',()=>{
 const stop=generalSubs('Sub Stop()\n  If 1 = 1 Then Exit Sub\nEnd Sub').subs;
 assert.match(vbCodeToFormula('Stop',{subs:stop}).issues[0].message,/would stop this whole event/);
});

test('headings: inputs, Optional, Private, names already taken',()=>{
 const parsed=generalSubs(['Private Sub A(ByVal x As Integer, Optional y = 2)','End Sub',
  'Sub If()','End Sub','Function F(a, a)','End Function','Sub G(Optional a, b)','End Sub'].join('\n'));
 assert.deepEqual(parsed.subs[0].params,[{name:'x',optional:false},{name:'y',optional:true,fallback:'2'}]);
 assert.equal(parsed.subs[0].isPublic,false);
 assert.deepEqual(parsed.issues.map(issue=>issue.line),[3,5,7]);
});

test('other pages: @Pages.Page.Component.Property = value and @Pages.Page.Sub',()=>{
 const result=vbCodeToFormula('@Pages.CustomerDisplay.Cart.Value = @ThisPage.Cart1.Total\n@Pages.Promo.PlayLoop');
 assert.deepEqual(result.issues,[]);
 assert.equal(result.formula,'ACTIONS(PAGEVALUE(CustomerDisplay, Cart, Value, @ThisPage.Cart1.Total), RUNONPAGE(Promo, PlayLoop))');
 assert.doesNotThrow(()=>compileActionPlan(result.formula));
 const page=buildPageCode({apiName:'pay',components:[{id:'btn',objectApiName:'Cart',formulas:[],
  actions:[{event:'click',kind:'Formula',formula:'='+result.formula}]}]} as never);
 assert.deepEqual(page.issues,[]);
 assert.match(page.actions[0].js,/\$\.ui\("PAGEVALUE", "CustomerDisplay", "Cart", "Value", /);
 assert.match(page.actions[0].js,/\$\.ui\("RUNONPAGE", "Promo", "PlayLoop"\)/);
 assert.match(vbCodeToFormula('@Pages.X').issues[0].message,/@Pages\.Page\.SubName/);
});

test('Subs written under an event move to (General); the event wrapper stays',()=>{
 assert.deepEqual(splitEventCode('SCREEN(A)\nPublic Sub X(a)\n  FLOW(B)\nEnd Sub','Pay_Click'),
  {body:'SCREEN(A)',extracted:'Public Sub X(a)\n  FLOW(B)\nEnd Sub'});
 const wrapped='Private Sub Pay_Click()\n  SCREEN(A)\nEnd Sub';
 assert.deepEqual(splitEventCode(wrapped,'Pay_Click'),{body:wrapped,extracted:''});
});

test('empty actions show as nothing; ACTIONS(x) inside lines is the same steps (no FORMULA left)',()=>{
 assert.equal(formulaToVbCode('=""'),'');
 assert.equal(readableCode('FORMULA("")'),'');
 assert.equal(formulaToVbCode('=ACTIONS(SCREEN(Pay, popup))'),'SCREEN(Pay, popup)');
 assert.equal(formulaToVbCode('=ACTIONS(FLOW(A), ACTIONS(@ThisPage.Tab.Value = "Made"))'),'FLOW(A)\n@ThisPage.Tab.Value = "Made"');
});

test('duplicate Subs are auto-numbered MySub2, MySub3; calls are never rewritten',()=>{
 const code=['Public Sub MySub()','  FLOW(A)','End Sub','','Public Sub MySub()','  FLOW(B)','End Sub','',
  'Public Sub mysub()','  FLOW(C)','End Sub','','Public Sub Caller()','  MySub','  MySub2','End Sub'].join('\n');
 const done=autoNumberDuplicateSubs(code);
 assert.deepEqual(done.renames,[{from:'MySub',to:'MySub2',line:5},{from:'mysub',to:'mysub3',line:9}]);
 assert.match(done.code,/Public Sub MySub2\(\)/);
 assert.match(done.code,/Public Sub mysub3\(\)/);
 // Old calls stay exactly as written: MySub runs the first, MySub2 the second.
 assert.match(done.code,/ {2}MySub\n {2}MySub2\nEnd Sub$/);
 assert.deepEqual(generalSubs(done.code).issues,[]);
 assert.deepEqual(generalSubs(done.code).subs.map(sub=>sub.name),['MySub','MySub2','mysub3','Caller']);
});

test('auto-number: underscore is significant, reserved still errors, unclosed block untouched',()=>{
 const kept=autoNumberDuplicateSubs('Sub My_Sub()\nEnd Sub\nSub MySub()\nEnd Sub');
 assert.deepEqual(kept.renames,[]);
 const reserved=autoNumberDuplicateSubs('Sub Screen()\nEnd Sub\nSub Screen()\nEnd Sub');
 assert.deepEqual(reserved.renames,[]);
 assert.ok(generalSubs(reserved.code).issues.some(issue=>/already uses/.test(issue.message)));
 const typing=autoNumberDuplicateSubs('Sub MySub()\nEnd Sub\nSub MySub()\n');
 assert.deepEqual(typing.renames,[]);
 // A Function's answer line follows its renamed heading.
 const fn=autoNumberDuplicateSubs('Function Double(n)\n  Double = n * 2\nEnd Function\nFunction Double(n)\n  Double = n * 3\nEnd Function');
 assert.match(fn.code,/Function Double2\(n\)\n {2}Double2 = n \* 3/);
 // Same name in a different scope is not passed in, so it keeps its name.
 assert.deepEqual(autoNumberDuplicateSubs('Sub MySub()\nEnd Sub').renames,[]);
});
