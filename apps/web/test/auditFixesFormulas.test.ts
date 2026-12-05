/**
 * Audit fixes (Dec 2026): formulas give Excel's answers on comparisons, money, MOD, powers,
 * percent, TEXT/SUM forms and backslashes. Run through the same compile-and-run path pages use.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {runFormulaText} from '../src/core/pages/PageCompiler/formulaText';
import {evaluateFormulaBinary,formulaEquals,cleanFormulaNumber} from '../../server/src/expression-engine/FormulaParser';

const now=new Date('2026-12-05T11:00:00Z');
const run=(formula:string,row:Record<string,unknown>={},pageState:Record<string,unknown>={})=>{
 const result=runFormulaText(formula,row,{now,rowObject:'Item',pageState});
 assert.equal(result.error,undefined,formula+': '+result.error);
 return result.value;
};

test('= and <> follow Excel: typed numbers, blanks and letter case (F6)',()=>{
 const typed={qty:'5',name:'alice'};
 assert.equal(run('=@ThisPage.Input.qty = 5',{},typed),true);
 assert.equal(run('=@ThisPage.Input.qty <> 5',{},typed),false);
 assert.equal(run('=IF(@ThisPage.Input.qty = 5, "y", "n")',{},typed),'y');
 assert.equal(run('=@ThisPage.Input.name = "ALICE"',{},typed),true);
 assert.equal(run('="abc" = "ABC"'),true);
 assert.equal(run('=@Item.Total = 0',{Total:null}),true);
 assert.equal(run('=@Item.Total = ""',{Total:null}),true);
 assert.equal(run('=@Item.Qty = 5',{Qty:'5'}),true);
 assert.equal(run('=@Item.Name = "bob"',{Name:'Bob'}),true);
 assert.equal(run('=@Item.Name = "bobby"',{Name:'Bob'}),false);
 assert.equal(run('=@Item.Qty = 6',{Qty:'5'}),false);
 assert.equal(formulaEquals('TRUE',true),true);
 assert.equal(formulaEquals('abc',0),false);
 assert.equal(evaluateFormulaBinary('=','5',5),true);
});

test('money maths has no floating-point noise (F7)',()=>{
 assert.equal(run('=@ThisPage.Input.cash - @ThisPage.Input.due',{},{cash:'20.10',due:'20'}),0.1);
 assert.equal(run('=@Item.Price * @Item.Qty',{Price:1.1,Qty:3}),3.3);
 assert.equal(run('=0.1 + 0.2'),0.3);
 assert.equal(run('=10 / 3'),3.3333333333);
 assert.equal(cleanFormulaNumber(1234567.89),1234567.89);
 assert.equal(evaluateFormulaBinary('+',0.1,0.2),0.3);
});

test('Excel parity: MOD, powers, unary minus, CONCATENATE (F17)',()=>{
 assert.equal(run('=MOD(-3, 2)'),1);
 assert.equal(run('=-3 % 2'),1);
 assert.equal(run('=-2^2'),4);
 assert.equal(run('=2^3^2'),64);
 assert.equal(run('=CONCATENATE("a", 1, TRUE)'),'a1TRUE');
});

test('common Excel forms are accepted (F18) and backslashes are kept (F19)',()=>{
 assert.equal(run('=TEXT(1234.5, "0.00")'),'1234.50');
 assert.equal(run('=TEXT(1234.5, "#,##0.00")'),'1,234.50');
 assert.equal(run('=SUM(1.1, 2.2)'),3.3);
 assert.equal(run('=10%'),0.1);
 assert.equal(run('=50% * 8'),4);
 assert.equal(run('=7 % 4'),3);
 assert.equal(run('=1e3'),1000);
 assert.equal(run('="C:\\new"'),'C:\\new');
 assert.equal(run('="say \\"hi\\""'),'say "hi"');
});
