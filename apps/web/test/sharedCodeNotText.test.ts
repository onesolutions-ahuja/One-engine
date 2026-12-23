/** A page's shared code (Subs) sits in generalCode on its first component. It is never worked out as text:
 * the QuidTill payment screen showed only "Formula exceeds the 8192-character limit" (23 Dec 2026). */
import assert from 'node:assert/strict';
import test from 'node:test';
import {resolveRegisteredTextProperties} from '../src/core/components/RegisteredComponent/fieldExpressionRuntime.js';
import {formulaCompilers} from '../src/core/pages/PageCompiler/formulaText.js';
const code='Public Sub CardCheck()\n'+'@ThisPage.PayMsg.Value="Waiting"\n'.repeat(300)+'End Sub';
const draw=(key:string,text:string)=>{
 const authored={[key]:text};
 return resolveRegisteredTextProperties([],{...authored,properties:authored,pageState:{},record:{Id:'1'}},{timeZone:'Europe/London'} as never,
  (()=>'Hello') as never,formulaCompilers({pageState:{},readComponent:()=>'Hello'} as never).compile as never);
};
test('shared page code longer than a formula may be does not break the page',()=>{
 assert.ok(code.length>8192);
 assert.equal(draw('generalCode',code).generalCode,code);
});
test('any other text with a page value is still worked out',()=>{
 // Nothing is on this test page, so the value reads empty; the formula itself never stays as text.
 assert.equal(draw('title','=@ThisPage.PayMsg.Value').title,'');
 assert.throws(()=>draw('title','='+code),/8192-character limit/);
});
