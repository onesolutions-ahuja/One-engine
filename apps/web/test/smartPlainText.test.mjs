import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

globalThis.React=React;
// The app's formula converter (page code): the one formula engine components use.
const {formulaCompilers}=await import('../src/core/pages/PageCompiler/formulaText.ts');
const {default:SmartRuntime}=await import('../src/component-libraries/smart/shared/SmartRuntime.jsx');
const {resolveComponentFormulaProps}=await import('../src/core/components/RegisteredComponent/componentFormulaProps.ts');

const converter=()=>{const {compile,compileNode}=formulaCompilers(()=>({pageState:undefined,rowObject:''}));return {functions:new Map(),compile,compileNode};};
const render=(kind,p={})=>renderToStaticMarkup(React.createElement(SmartRuntime,{kind,records:[],__formulaCode:converter(),...p}));

test('the answer of a formula is shown as it is: a date or an email address is never run again',()=>{
 for(const [source,answer] of [['=FORMAT(@Customer.LastVisitDate, "DD/MM/YYYY")','22/12/2026'],
  ['="Email " & @Customer.Email','Email qa@example.com'],['=TEXT(@Order.Table)','2-4']]){
  const p=resolveComponentFormulaProps({label:source},'smart_label',new Map([[source,()=>answer]]));
  const html=render('smart_label',p);
  assert.ok(html.includes('>'+answer+'<'),html);
  assert.doesNotMatch(html,/FORMULAERROR/);
 }
 // A formula nobody ran yet is still run.
 assert.match(render('smart_label',{label:'=1 + 1'}),/>2</);
});

test('a value given to a text box is text: a birthday stays a birthday',()=>{
 assert.match(render('smart_text',{label:'Birthday',readonly:false,value:'25/12/1990'}),/value="25\/12\/1990"/);
 assert.match(render('smart_label',{value:'25/12/1990'}),/>25\/12\/1990</);
 assert.match(render('smart_text',{label:'Sum',readonly:false,value:'=1 + 1'}),/value="2"/);
});

test('a caption with brackets does not make a text box read-only',()=>{
 for(const label of ['Amount (£)','Note (needed for Other)'])assert.match(render('smart_text',{label}),/<input/,label);
});

test('Tabs show every tab of their collection when no Count is set; a Count still limits them',()=>{
 const items=['Customers','Bookings','Gift cards','Groups'].map(Name=>({Id:Name,Name,__collectionValue:Name,__collectionLabel:Name}));
 const tabs=p=>(render('smart_tabs',{records:items,dataCollection:{name:'T',items},...p}).match(/<button/g)??[]).length;
 assert.equal(tabs({}),4);
 assert.equal(tabs({tabCount:2}),2);
});

test('a PIN box is not a password box the browser saves and fills',()=>{
 const before=globalThis.CSS;
 try{
  globalThis.CSS={supports:()=>true};
  const pin=render('smart_text',{label:'PIN',maskInput:true,keypad:'number'});
  assert.match(pin,/type="text"/);assert.match(pin,/text-security:disc/i);assert.match(pin,/autoComplete="off"/i);
  assert.match(render('smart_text',{label:'Password',maskInput:true}),/type="password"/);
  // A browser that cannot draw dots keeps the password box: a PIN is never readable.
  globalThis.CSS={supports:()=>false};
  assert.match(render('smart_text',{label:'PIN',maskInput:true,keypad:'number'}),/type="password"/);
 }finally{globalThis.CSS=before;}
});

test('a tab made from a plain word list stays picked (it used to jump back to the first)',()=>{
 const words=['Today','Tomorrow','Waitlist'];
 const records=words.map((word,index)=>({Id:'',Name:word,__collectionLabel:word,__collectionValue:word,__collectionManual:true,__collectionIndex:index}));
 const picked=html=>[...html.matchAll(/aria-selected="(true|false)"[^>]*>([^<]*)</g)].filter(match=>match[1]==='true').map(match=>match[2]);
 const tabs=pageState=>picked(render('smart_tabs',{records,dataCollection:{name:'Days',items:words},pageState}));
 assert.deepEqual(tabs({}),['Today']);
 assert.deepEqual(tabs({collectionSelections:{Days:{Id:'Waitlist',Name:'Waitlist',Value:'Waitlist'}}}),['Waitlist']);
});
