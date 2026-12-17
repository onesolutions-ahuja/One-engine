import test from 'node:test';
import assert from 'node:assert/strict';
import {resolvePageActionRoute,signInOpensInApp} from '../src/core/pages/PageRuntime/pageActionRouting.ts';
import {appRoutePathForWindow} from '../src/core/workspace/Navigation/appRouting.ts';

// Live bug 2026-12-17: /quidtill -> Till 1 -> Owner PIN -> Unlock -> "Restoring
// session…" -> same PIN prompt, forever. SIGNIN's target page path is /quidtill,
// equal to the current path, so the old path comparison forced a full reload
// back to the app start (login) page instead of opening the till page in-app.
test('SIGNIN opens a different page in-app even when both share /quidtill',()=>{
 assert.equal(signInOpensInApp('smart_till_billing_mp','smart_till_login'),true);
 assert.equal(signInOpensInApp('smart_till_login','smart_till_login'),false);
 assert.equal(signInOpensInApp('','smart_till_login'),false);
 // The reload fallback (full sign-in read failed, same page, …) names the page:
 // assigning bare /quidtill would reopen the login start page and loop.
 assert.equal(appRoutePathForWindow({kind:'app-page',appId:'quidtill',pageApiName:'smart_till_billing_mp'}),
  '/quidtill?page=smart_till_billing_mp');
});

const context={
 objects:[{apiName:'Product'}],
 apps:[{apiName:'quidtill',navigationPageApiNames:['smart_till_billing_mp']}],
 pages:[{apiName:'smart_till_billing_mp',pageType:'App Page',status:'Active',
  activationAssignments:[{appId:'SMARTTILL'}]}],
 currentAppId:'quidtill',defaultObjectApiName:'Product'
};

test('saved SMARTTILL navigation resolves to quidtill',()=>{
 assert.deepEqual(
  resolvePageActionRoute({navigationTargetType:'App Page',navigationAppId:'SMARTTILL',
   navigationPageApiName:'smart_till_billing_mp'},context),
  {kind:'app-page',appId:'quidtill',pageApiName:'smart_till_billing_mp'});
 assert.deepEqual(
  resolvePageActionRoute({navigationTargetType:'App Home',navigationAppId:'SMARTTILL'},context),
  {kind:'app-home',appId:'quidtill'});
});
