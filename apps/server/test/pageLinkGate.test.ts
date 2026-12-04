import test from 'node:test';
import assert from 'node:assert/strict';
import {pageLinkIssues} from '../src/page-compiler/source/pageLinkGate.js';

const pages=[{apiName:'smart_till_billing_mp',pageType:'App Page'},{apiName:'smart_till_age_check',pageType:'In-Screen Page'},
 {apiName:'smart_till_eod_print',pageType:'Print Template'}];
const button=(formula:string)=>[{id:'b1',properties:{navigatorName:'Btn',actionFlows:{click:{actionType:'Formula',formula}}}}];

test('a missing page blocks publish',()=>{
 assert.match(pageLinkIssues(button('=SCREEN(no_such_page, popup)'),pages)[0],/no_such_page.*does not exist/);
 assert.equal(pageLinkIssues(button('=PRINT(missing_print, @recordId)'),pages).length,1);
});
test('an in-screen page opened in the current screen blocks publish',()=>{
 assert.equal(pageLinkIssues(button('=SCREEN(smart_till_age_check)'),pages).length,1);
 assert.equal(pageLinkIssues(button('=SCREEN(smart_till_age_check, current)'),pages).length,1);
});
test('valid links pass',()=>{
 for(const formula of ['=SCREEN(smart_till_age_check, popup, @event.recordId, smartmultipage1, 4)',
  '=SCREEN(smart_till_billing_mp, current, BillingPages, 7)','=SCREEN(smart_till_billing_mp)',
  '=ACTIONS(INFOSCREEN("Done"), CLOSESCREEN(), PRINT(smart_till_eod_print, cc.Id))'])
  assert.deepEqual(pageLinkIssues(button(formula),pages),[],formula);
});
