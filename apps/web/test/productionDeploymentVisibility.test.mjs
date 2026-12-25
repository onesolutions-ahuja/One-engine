import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {productionReleaseAlignment,isSupersededDirectOciFailure} from '../src/core/workspace/Navigation/productionReleaseStatus.ts';

test('global system popup never hides deployment control after a forbidden status response',()=>{
 const source=readFileSync('apps/web/src/core/workspace/Navigation/appNavigationView.tsx','utf8');
 assert.match(source,/aria-label="Production deployment"/);
 assert.match(source,/<button type="button" className="btn btn-small navigation-deployment-button"/);
 assert.match(source,/Platform OneEngine deployment permission required/);
 assert.match(source,/deploymentError && <p[^>]+role="alert"/);
 assert.doesNotMatch(source,/\{deployment && <div className="navigation-deployment-control"/);
 assert.doesNotMatch(source,/403\|permission\|denied/);
 assert.doesNotMatch(source,/Open GitHub workflow history/);
 assert.match(source,/Deploy latest to OCI/);
 assert.match(source,/OCI deployment failed at stage/);
 assert.match(source,/PlatformOperations manage permission is missing/);
 assert.match(source,/OneEngine permission set is not assigned/);
 assert.match(source,/Deployment is restricted to the platform tenant/);
 assert.doesNotMatch(source,/Platform Developer deployment permission required/);
 assert.match(source,/OCI deployment/);
 assert.doesNotMatch(source,/GitHub credential is required/);
});

test('OCI production status prefers the live API/frontend SHA over stale direct-job history',()=>{
 const main='a'.repeat(40),old='b'.repeat(40),other='c'.repeat(40);
 assert.equal(productionReleaseAlignment(main,main,main),'current');
 assert.equal(productionReleaseAlignment(main,main,old),'mismatch');
 assert.equal(productionReleaseAlignment(main,old,old),'behind');
 assert.equal(productionReleaseAlignment(null,main,main),'synced');
 assert.equal(productionReleaseAlignment(main,null,main),'unavailable');
 assert.equal(productionReleaseAlignment(main,main,null),'unavailable');
 const failedOld={state:'failed',sha:old,updatedAt:'2026-11-07T13:05:00Z'};
 assert.equal(isSupersededDirectOciFailure(failedOld,main,main,main,'2026-11-07T14:32:00Z'),true);
 assert.equal(isSupersededDirectOciFailure(failedOld,main,old,old,'2026-11-07T14:32:00Z'),false);
 assert.equal(isSupersededDirectOciFailure(failedOld,main,main,other,'2026-11-07T14:32:00Z'),false);
 assert.equal(isSupersededDirectOciFailure(
  {state:'failed',sha:main,updatedAt:'2026-11-07T13:05:00Z'},
  main,main,main,'2026-11-07T14:32:00Z'),true);
 assert.equal(isSupersededDirectOciFailure(
  {state:'failed',sha:main,updatedAt:'2026-11-07T14:45:00Z'},
  main,main,main,'2026-11-07T14:32:00Z'),false);
 assert.equal(isSupersededDirectOciFailure(
  {state:'running',sha:old,updatedAt:'2026-11-07T13:05:00Z'},
  main,main,main,'2026-11-07T14:32:00Z'),false);
});

test('production popup labels prior OCI job as separate from the live release',()=>{
 const source=readFileSync('apps/web/src/core/workspace/Navigation/appNavigationView.tsx','utf8');
 assert.match(source,/Live production status/);
 assert.match(source,/Direct OCI job \(separate\)/);
 assert.match(source,/Last direct job commit/);
 assert.match(source,/supersededDirectFailure/);
 assert.match(source,/OCI production is up to date/);
 assert.doesNotMatch(source,/<dt>OCI deployment<\/dt>/);
});
