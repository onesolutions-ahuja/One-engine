import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {runFormulaText} from '../src/core/pages/PageCompiler/formulaText';
import {parseRulesFormula,readRules,rulesFormula,writeRules} from '../src/core/builders/PageBuilder/editor/properties/conditionalFormatting';
import ConditionalFormatting from '../src/core/builders/PageBuilder/editor/properties/ConditionalFormatting';

const run=(formula:string,row:Record<string,unknown>)=>runFormulaText(formula,row,{rowObject:'Booking'}).value;

test('rules are saved as the colour / border formulas the Space Map already runs per seat',()=>{
 const out=writeRules('Booking',{field:'Status',rules:[
  {value:'Free',fill:'#86EFAC',border:''},
  {value:'Booked',fill:'#B91C1C',border:'#7F1D1D'},
  {value:'Say "hi"',fill:'#111111',border:''}]});
 assert.equal(out.colourFormula,'=IF(@Booking.Status = "Free", "#86EFAC", IF(@Booking.Status = "Booked", "#B91C1C", IF(@Booking.Status = "Say ""hi""", "#111111", "")))');
 assert.equal(out.borderFormula,'=IF(@Booking.Status = "Booked", "#7F1D1D", "")');
 assert.equal(run(out.colourFormula,{Status:'Free'}),'#86EFAC');
 assert.equal(run(out.colourFormula,{Status:'Booked'}),'#B91C1C');
 assert.equal(run(out.colourFormula,{Status:'Say "hi"'}),'#111111');
 assert.equal(run(out.colourFormula,{Status:'Other'}),'','no rule: the seat keeps its Appearance colour');
 assert.equal(run(out.borderFormula,{Status:'Free'}),'');
 assert.deepEqual(readRules(out.colourFormula,out.borderFormula,'Booking'),{field:'Status',rules:[
  {value:'Free',fill:'#86EFAC',border:''},
  {value:'Booked',fill:'#B91C1C',border:'#7F1D1D'},
  {value:'Say "hi"',fill:'#111111',border:''}]});
});

test('empty formulas are no rules; hand-written formulas are never read as rules',()=>{
 assert.deepEqual(readRules('','', 'Booking'),{field:'',rules:[]});
 assert.deepEqual(readRules(undefined,null,'Booking'),{field:'',rules:[]});
 for(const text of ['=@Booking.Colour','#ff0000','=IF(@Booking.Seats > 4, "#f00", "")',
  '=IF(@Other.Status = "Free", "#0f0", "")',
  '=IF(@Booking.Status = "A", "#1", IF(@Booking.Zone = "B", "#2", ""))',
  '=IF(@Booking.Status = "A", "#1", IF(@Booking.Status = "A", "#2", ""))'])
  assert.equal(parseRulesFormula(text,'Booking'),null,text);
 assert.equal(readRules('=IF(@Booking.Status = "A", "#1", "")','=IF(@Booking.Zone = "B", "#2", "")','Booking'),null);
 assert.equal(rulesFormula('Booking','',[['A','#1']]),'');
 assert.deepEqual(writeRules('Booking',{field:'Status',rules:[{value:'',fill:'#1',border:''}]}),{colourFormula:'',borderFormula:''});
});

const state=(id:string,value:string)=>({id,label:id==='colourFormula'?'Colour formula':'Border formula',kind:'expression',
 enabled:true,value,options:[],write:()=>{}});
const model=(fill:string,border:string,write:(values:Record<string,string>)=>void=()=>{})=>({
 fill:state('colourFormula',fill),border:state('borderFormula',border),objectName:'Booking',
 fields:[{apiName:'Status',label:'Status'}],write});

test('the section shows rules, and keeps a hand-written formula in its own boxes',()=>{
 const rules=renderToStaticMarkup(React.createElement(ConditionalFormatting,{model:model(
  '=IF(@Booking.Status = "Free", "#86EFAC", "")',''),custom:React.createElement('i',null,'custom')}));
 assert.match(rules,/aria-label="Conditional formatting field"/);
 assert.match(rules,/aria-label="Rule 1 value"[^>]*value="Free"|value="Free"[^>]*aria-label="Rule 1 value"/);
 assert.doesNotMatch(rules,/custom/);
 const custom=renderToStaticMarkup(React.createElement(ConditionalFormatting,{model:model('=@Booking.Colour',''),
  custom:React.createElement('i',null,'custom')}));
 assert.match(custom,/<i>custom<\/i>/);
 assert.doesNotMatch(custom,/Conditional formatting field/);
});
