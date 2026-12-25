import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldLoadFlowDefinitions } from '../src/core/workspace/SetupShell/useSetupMetadata';

test('Page Builder loads Flow definitions for component event bindings', () => {
  assert.equal(shouldLoadFlowDefinitions(true, 'page-builder'), true);
  assert.equal(shouldLoadFlowDefinitions(true, 'flow-builder'), true);
  assert.equal(shouldLoadFlowDefinitions(true, 'scheduled-flows'), true);
  assert.equal(shouldLoadFlowDefinitions(true, 'record-list'), false);
  assert.equal(shouldLoadFlowDefinitions(false, 'page-builder'), false);
});


import { readFileSync } from 'node:fs';
import { defaultAccessControl } from '../src/core/metadata/Definitions/metadata';

test('tenant RBAC renders no fictitious users, permissions, or profiles before SQL responds', () => {
  assert.deepEqual(defaultAccessControl.users, []);
  assert.deepEqual(defaultAccessControl.profiles, []);
  assert.deepEqual(defaultAccessControl.permissionSets, []);
  assert.deepEqual(defaultAccessControl.roles, []);
});

test('RBAC requests start before bulk metadata resolves and cannot display placeholder identities', () => {
  const loader = readFileSync(new URL('../src/core/workspace/SetupShell/useSetupMetadata.ts', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../src/core/workspace/SetupShell/setupShellPresentation.tsx', import.meta.url), 'utf8');
  const requestAt = loader.indexOf("void apiRequest<AccessControlMetadata>('/metadata/permissions')");
  const bulkAt = loader.indexOf('const [objectPayload, flowPayload,');
  assert.ok(requestAt > 0 && bulkAt > requestAt, 'permissions request must not wait for editor bootstrap');
  assert.match(page, /!accessControlLoaded\s*\?/);
  assert.match(page, /Loading live tenant users and permissions/);
  assert.match(page, /Unable to load tenant users and permissions/);
});

test('Setup Home never presents made-up audit entries as tenant events', () => {
  const home = readFileSync(new URL('../src/core/settings/SetupHome/setupHomeView.tsx', import.meta.url), 'utf8');
  assert.ok(home.includes("/auth/security-events?limit=15"));
  assert.ok(!home.includes('Renewal Risk Evaluation'));
  assert.ok(!home.includes('Alexandra Curtis'));
});


test('analytics and flow tabs do not present pending API results as empty lists', () => {
  const page=readFileSync(new URL('../src/core/workspace/SetupShell/setupShellPresentation.tsx',import.meta.url),'utf8');
  const loader=readFileSync(new URL('../src/core/workspace/SetupShell/useSetupMetadata.ts',import.meta.url),'utf8');
  // (The Reports and Dashboards builders were removed; Flows keep their loading state.)
  assert.match(page,/loading=\{!flowDefinitionsLoaded\s*\|\|\s*!advancedMetadataLoaded\}/);
  assert.match(page,/!flowDefinitionsLoaded \|\| !advancedMetadataLoaded \? <SetupLoadingState label="Flows" \/>/);
  assert.match(loader,/setFlowDefinitionsLoaded\(true\)/);
});


test('landing bootstrap reuses its tenant metadata instead of fetching objects, pages and apps again', () => {
  const loader = readFileSync(new URL('../src/core/workspace/SetupShell/useSetupMetadata.ts', import.meta.url), 'utf8');
  // Login's bootstrap first, else the one prefetched at sign-in, else one request.
  assert.match(loader, /entryTiming\?\.landing\s*\? Promise\.resolve\(entryTiming\.landing\)/);
  assert.match(loader, /takeLandingPrefetch<Landing>\(\) \?\? apiRequest<\{ landing\?: Landing \}>\('\/metadata\/landing-bootstrap'\)/);
  assert.match(loader, /if \(landing\) \{\s*pending\.set\('\/metadata\/objects', Promise\.resolve\(\{ objects: landing\.objects \}\)\);\s*pending\.set\('\/metadata\/pages', Promise\.resolve\(\{ pages: landing\.pages \}\)\);\s*pending\.set\('\/metadata\/apps', Promise\.resolve\(\{ apps: landing\.apps \}\)\);\s*pending\.set\('\/auth\/me', Promise\.resolve\(\{ user: landing\.user \}\)\);\s*\}/);
  assert.match(loader, /const existing = pending\.get\(path\);\s*if \(existing\) return existing as Promise<T>;/);
  // The server-authorised page/home-page endpoint remains in the runtime; this
  // optimization only removes redundant bootstrap fetches, not RBAC checks.
  const runtime = readFileSync(new URL('../src/core/pages/PageRuntime/pageRuntimeViews.tsx', import.meta.url), 'utf8');
  assert.match(runtime, /`\/apps\/\$\{app\}\/pages\/\$\{encodeURIComponent\(pageApiName\)\}/);
  assert.match(runtime, /`\/apps\/\$\{app\}\/home-page/);
});


test('session restore does not automatically spend a second timeout after a hung refresh', () => {
  const app = readFileSync(new URL('../src/core/workspace/App/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const timedOut = error instanceof DOMException && error\.name === 'AbortError';/);
  assert.match(app, /if \(timedOut \|\| !retryableNetworkFailure \|\| attempt === retryDelaysMs\.length\)/);
  assert.match(app, /The workspace API is not responding yet\. Check the API connection and retry\./);
  assert.match(app, /onRetry=\{\(\) => \{ setAuthError\(''\); setAuthState\('anonymous'\); void restoreSession\(\); \}\}/);
});


test('shared API coalesces only identical default GETs and preserves explicit request options', () => {
  const client = readFileSync(new URL('../src/core/authentication/Client/authClient.ts', import.meta.url), 'utf8');
  assert.match(client, /if \(init !== undefined\) return performApiRequest<T>\(path, init\);/);
  assert.match(client, /const key = JSON\.stringify\(\[accessToken \?\? null, path,/);
  assert.match(client, /path\.startsWith\('\/records\/'\)\?recordReadGeneration:0/);
  assert.match(client, /function invalidateRecordReadRequests\(\):void \{ recordReadGeneration\+\+; \}/);
  assert.match(client, /window\.addEventListener\('metadrive:page-flow-mutated',invalidateRecordReadRequests\)/);
  assert.match(client, /const existing = inFlightGetRequests\.get\(key\);\s*if \(existing\) return existing as Promise<T>;/);
  assert.match(client, /if \(inFlightGetRequests\.get\(key\) === request\) inFlightGetRequests\.delete\(key\);/);
});


test('home-page authorization and profile reads run concurrently before assignment resolution', () => {
  const server = readFileSync(new URL('../../server/src/system-support/server.ts', import.meta.url), 'utf8');
  assert.match(server, /const \[\,session\]=await Promise\.all\(\[\s*rbac\.require\(actor\.tenant_id,actor\.user_id,'App:'\+req\.params\.appId,'read'\),\s*sessionMetadata\(db,actor\.tenant_id,actor\.user_id[^)]*\)\s*\]\);/);
  // Primary and optional Custom assignments are independent reads that start
  // only after the authorization and session lookup have both succeeded.
  assert.match(server, /const \[assigned,customHome\]=await Promise\.all\(\[/);
  assert.match(server, /apps\.homePage\(actor\.tenant_id,req\.params\.appId,\s*appHomeFormFactor\(factor\),session\.user\.profileId\)/);
  assert.match(server, /apps\.homePage\(actor\.tenant_id,req\.params\.appId,appHomeFormFactor\('Custom'\),session\.user\.profileId\)/);
  assert.match(server, /if\(!targeted&&assignedResult\.error\)throw assignedResult\.error/);
});


test('Lightning page loading uses its metadata query instead of a redundant existence round trip', () => {
  const runtime = readFileSync(new URL('../../server/src/system-files/page-runtime.ts', import.meta.url), 'utf8');
  assert.match(runtime, /const page=rows\[0\];if\(!page\)throw new Error\('Page not found'\);/);
  assert.match(runtime, /const page=await this\.metadata\(tenantId,pageApi,variant\)\.catch\(error=>\{\s*if\(error instanceof Error&&error\.message==='Page not found'\)return null;\s*throw error;\s*\}\);/);
  // Legacy pages retain the per-request entitlement check and must never
  // become permission-bypassing entries in the published page cache.
  assert.match(runtime, /if\(!page\)return this\.loadLegacy\(tenantId,pageApi\);/);
  assert.match(runtime, /const key=this\.publishedCacheKey\(tenantId,pageApi,variant\);/);
  assert.match(runtime, /this\.invalidatePublishedCache\(tenantId,pageApi\);/);
  assert.doesNotMatch(runtime, /SELECT EXISTS\(\s*SELECT 1 FROM md_page_definitions p JOIN md_lightning_page_details/);
});


test('cached page navigation never mounts previous route components', () => {
  const runtime = readFileSync(new URL('../src/core/pages/PageRuntime/pageRuntimeViews.tsx', import.meta.url), 'utf8');
  assert.match(runtime, /const page=previewPage\?\?packaged\?\.page\?\?\(routePending\?cached:pageLoad\.page\)/);
  // A new route shows only a copy of that same page (or nothing) while it loads, never the previous page.
  assert.match(runtime, /pageLoadRef\.current\.identity===pageIdentity\?pageLoadRef\.current\.page:null/);
  assert.match(runtime, /setPageLoad\(\{routeKey,identity:pageIdentity,appId,page:showing,error:'',loading:!showing\}\);/);
  assert.match(runtime, /JSON\.stringify\(\[appId,pageApiName\?\?'__home__',layout,viewportWidth\]\)/);
  assert.doesNotMatch(runtime, /pageLoad\.appId===appId\?pageLoad\.page/);
});

test('login and MFA include landing bootstrap; session restore uses one authenticated bootstrap request', () => {
  const server = readFileSync(new URL('../../server/src/system-support/server.ts', import.meta.url), 'utf8');
  const login = readFileSync(new URL('../src/core/authentication/Login/loginView.tsx', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/core/workspace/App/App.tsx', import.meta.url), 'utf8');
  const loader = readFileSync(new URL('../src/core/workspace/SetupShell/useSetupMetadata.ts', import.meta.url), 'utf8');
  assert.match(server, /const landingBootstrap=async\(tenantId:string,userId:string\)=>\{/);
  assert.match(server, /rbac\.require\(tenantId,userId,'ObjectDefinition','read'\)/);
  assert.match(server, /rbac\.require\(tenantId,userId,'PageDefinition','read'\)/);
  assert.match(server, /app\.get\('\/api\/metadata\/landing-bootstrap'/);
  assert.match(server, /req\.query\.landing==='1'\?await landingBootstrap\(tenantId,userId\)/);
  assert.match(server, /req\.query\.landing==='1'\?await landingBootstrap\(actor\.tenant_id,actor\.user_id\)/);
  assert.match(login, /challenge\?'\/auth\/mfa\/verify\?landing=1'/);
  assert.match(login, /'\/auth\/login\?landing=1'/);
  assert.match(app, /fetch\(`\$\{apiBase\}\/auth\/refresh/);
  assert.doesNotMatch(app, /fetch\(`\$\{apiBase\}\/auth\/refresh\?landing=1/);
  assert.match(loader, /apiRequest<\{ landing\?: Landing \}>\('\/metadata\/landing-bootstrap'\)/);
});


test('authorised page responses avoid broad record prefetch and use paged RecordEngine queries', () => {
  const server = readFileSync(new URL('../../server/src/system-support/server.ts', import.meta.url), 'utf8');
  const runtime = readFileSync(new URL('../src/core/pages/PageRuntime/pageRuntimeViews.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(server, /pageInitialRecords/);
  // App pages and home pages are answered by appPageAnswer / homePageAnswer: RBAC first, then resolution.
  const appAnswer = server.slice(server.indexOf('const appPageAnswer'), server.indexOf('const appPageAnswer') + 1500);
  const appRbacAt = appAnswer.indexOf('await rbac.require');
  const appResolutionAt = appAnswer.indexOf('pages.resolveAppPage');
  assert.ok(appRbacAt >= 0 && appRbacAt < appResolutionAt);
  const homeAnswer = server.slice(server.indexOf('const homePageAnswer'), server.indexOf('const homePageAnswer') + 2000);
  assert.ok(homeAnswer.indexOf("'App:'+req.params.appId,'read'") >= 0 && homeAnswer.indexOf('apps.homePage') > homeAnswer.indexOf("'App:'+req.params.appId,'read'"));
  for (const route of ["app.get('/api/apps/:appId/home-page'", "app.get('/api/apps/:appId/pages/:pageApiName'"]) {
    const body = server.slice(server.indexOf(route), server.indexOf(route) + 400);
    assert.match(body, /res\.setHeader\('Cache-Control','private, no-store'\);\s*res\.setHeader\('Vary','Authorization, Cookie'\);\s*res\.json\(body\)/, route);
  }
  assert.match(runtime, /loadFlowScreenRecordPage\(objectApiName/);
  assert.match(runtime, /recordPagination/);
  assert.match(runtime, /const interval = chatter \? window\.setInterval\(onVisible, 5000\) : undefined;/);
});


test('navigation diagnostics label the measured authentication/bootstrap request accurately', () => {
  const timing = readFileSync(new URL('../src/core/workspace/Navigation/appNavigationView.tsx', import.meta.url), 'utf8');
  assert.match(timing, /session request: \$\{requestSeconds \?\? 'unknown'\}s\./);
  assert.doesNotMatch(timing, /API authentication:/);
});
