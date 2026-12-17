import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {publishedAppIdFromPath,readAppRuntimeMetadata,cachedAppRuntimeMetadata,rememberAppRuntimeMetadata,
 pageCanvasOf,appRuntimeCacheKey} from '../src/core/workspace/AppShell/appRuntimeMetadata.ts';
import {isGoAppId,goAppPath,appRoutePathWithoutBase,appRoutePathForWindow,keepScreenParams,parseAppRoute} from '../src/core/workspace/Navigation/appRouting.ts';
import {shortAppEntry} from '../src/core/workspace/Navigation/shortAppEntry.ts';
import {rememberBootAppRuntime,takeBootAppRuntime} from '../src/core/workspace/AppShell/bootAppRuntime.ts';

const src=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../src');
const read=(file:string)=>readFileSync(path.join(src,file),'utf8');
const user={id:'u1',profileId:'p1',permissions:[],fieldAccess:{},recordTypeAccess:{}};
const sample=(appId='SMARTTILL')=>({appId,objects:[{apiName:'Product'}],apps:[{apiName:appId}],user,
 pages:[{apiName:'smart_till_billing',pageType:'App Page',status:'Active',canvasWidth:1366,canvasHeight:1024,standalonePresentation:true},
  {apiName:'payment_popup',pageType:'In-Screen Page',status:'Active',canvasWidth:600,canvasHeight:400}]});

test('only published app page addresses open in the app shell',()=>{
 assert.equal(publishedAppIdFromPath('/une/apps/CRM/pages/billing'),'CRM');
 assert.equal(publishedAppIdFromPath('/une/apps/Kiosk/home'),'Kiosk');
 assert.equal(publishedAppIdFromPath('/une/apps/Kiosk/home/'),'Kiosk');
 for(const other of ['/une/setup/home','/une/o/Product/list','/une/r/Product/1/view','/une/apps/X/routes/y',
  '/display','/login','/une/apps/X/pages/a/b','/une/apps/1bad/home'])
  assert.equal(publishedAppIdFromPath(other),undefined,other);
});

test('runtime metadata is accepted only for the same app and gets empty component lists',()=>{
 const data=readAppRuntimeMetadata(sample(),'SMARTTILL');
 assert.ok(data);
 assert.deepEqual(data.pages.map(page=>page.components),[[],[]]);
 assert.equal(readAppRuntimeMetadata(sample(),'OTHER'),undefined);
 assert.equal(readAppRuntimeMetadata({...sample(),user:undefined},'SMARTTILL'),undefined);
 assert.equal(readAppRuntimeMetadata(null,'SMARTTILL'),undefined);
});

test('the sign-in refresh answer is used once, for its own app',()=>{
 rememberBootAppRuntime(sample());
 assert.equal(takeBootAppRuntime('OTHER'),undefined);
 assert.equal(takeBootAppRuntime('SMARTTILL')?.appId,'SMARTTILL');
 assert.equal(takeBootAppRuntime('SMARTTILL'),undefined);
});

test('the browser copy belongs to one user and one app',()=>{
 const store=new Map<string,string>();
 const storage={getItem:(key:string)=>store.get(key)??null,setItem:(key:string,value:string)=>{store.set(key,value);},
  removeItem:(key:string)=>{store.delete(key);}};
 rememberAppRuntimeMetadata(storage,'u1',readAppRuntimeMetadata(sample(),'SMARTTILL')!);
 assert.ok(store.has(appRuntimeCacheKey));
 assert.equal(cachedAppRuntimeMetadata(storage,'u1','SMARTTILL')?.objects.length,1);
 assert.equal(cachedAppRuntimeMetadata(storage,'u2','SMARTTILL'),undefined);
 assert.equal(cachedAppRuntimeMetadata(storage,'u1','OTHER'),undefined);
 assert.equal(cachedAppRuntimeMetadata(storage,undefined,'SMARTTILL'),undefined);
 // Sign-out removes it with the landing copy.
 assert.match(read('core/authentication/Client/authClient.ts'),/removeItem\('une\.appRuntime\.v1'\)/);
});

test('popups are sized from the page summaries',()=>{
 const pages=readAppRuntimeMetadata(sample(),'SMARTTILL')!.pages;
 assert.deepEqual(pageCanvasOf(pages,'payment_popup'),{canvasWidth:600,canvasHeight:400});
 assert.deepEqual(pageCanvasOf(pages,'Payment_Popup'),{canvasWidth:600,canvasHeight:400});
 assert.equal(pageCanvasOf(pages,'missing'),undefined);
});

/** Every module the app shell loads up front (static imports only; import() loads on demand). */
function staticClosure(entry:string):Set<string>{
 const seen=new Set<string>();
 const visit=(file:string)=>{
  if(seen.has(file))return;seen.add(file);
  const text=readFileSync(file,'utf8');
  for(const match of text.matchAll(/^\s*import\s+(?!type\b)(?:[^'";]*?\s+from\s+)?['"](\.[^'"]+)['"]/gm)){
   const base=path.resolve(path.dirname(file),match[1]);
   const candidates=[base,base.replace(/\.js$/,'.ts'),base+'.ts',base+'.tsx',base+'.js',base+'.jsx',base+'.mjs',path.join(base,'index.ts')];
   const found=candidates.find(item=>existsSync(item)&&!item.endsWith('.css')&&/\.(tsx?|jsx?|mjs)$/.test(item));
   if(found)visit(found);
  }
 };
 visit(entry);
 return seen;
}

test('the app shell does not load the Setup shell or the landing bootstrap',()=>{
 const closure=[...staticClosure(path.join(src,'core/workspace/AppShell/AppPageShell.tsx'))];
 const setup=closure.filter(file=>/SetupShell|builders[\\/]|settings[\\/]|setupAppShell/.test(file));
 assert.deepEqual(setup,[],'Setup modules in the app shell: '+setup.join(', '));
 const shell=read('core/workspace/AppShell/AppPageShell.tsx');
 assert.doesNotMatch(shell,/landing-bootstrap|prefetchLandingBootstrap|cachedLanding/);
 // The live app is its published build, so the shell asks for the build, not the old metadata.
 assert.match(shell,/\/standalone/);
 assert.doesNotMatch(shell,/runtime-metadata/);
});

test('a published app runs in the page runtime full screen; only a Go app opens in the app shell',()=>{
 const app=read('core/workspace/App/App.tsx');
 assert.match(app,/const LazyAppPageShell = React\.lazy\(\(\) => import\('\.\.\/AppShell\/AppPageShell'\)\)/);
 assert.match(app,/return standaloneEntry!==null\|\|!appId\|\|!isGoAppId\(appId\);/);
 // Opening an app from Setup renders it here (no reload into the build), and moving between
 // its pages replaces the address: Back does not step through the app's pages.
 const setupShell=read('core/workspace/SetupShell/setupAppShell.tsx');
 assert.doesNotMatch(setupShell,/publishedAppIdFromPath\(path\) === routeWithApp\.appId/);
 assert.match(setupShell,/if \(withinApp\) window\.history\.replaceState\(\{\}, '', path\);/);
 // The runtime hides the platform header and fills the screen for a running app.
 assert.match(read('core/workspace/SetupShell/setupShellPresentation.tsx'),/' md-app-runtime'/);
 assert.match(app,/fullWorkspace\?<SetupApp/);
 // The refresh carries the app's runtime metadata; the Setup bootstrap is not requested.
 assert.match(app,/refreshQuery\.set\('app', bootApp\)/);
 assert.match(app,/if \(!session\.landing && !bootApp\) prefetchLandingBootstrap\(\)/);
 assert.match(app,/rememberBootAppRuntime\(session\.appRuntime\)/);
 const shell=read('core/workspace/AppShell/AppPageShell.tsx');
 assert.match(shell,/if \(!appRoute\) onLeave\(\)/);
 assert.match(shell,/keepScreenParams\(appRoutePath\(route\), window\.location\.search\)/);
 // The runtime is not a fallback any more: the build is opened, and a build that cannot be
 // made is shown as an error on screen (its reason comes from the server).
 assert.match(shell,/\/standalone/);
 assert.match(shell,/role="alert"/);
 assert.doesNotMatch(shell,/WorkspaceFormulaScreen|CompiledPageRuntime|LightningAppRuntime/);
});

test('a Go app lives at /s/<app>, a normal app at /une/apps/<APP>/home',()=>{
 assert.equal(isGoAppId('SMARTTILL_GO'),true);
 assert.equal(isGoAppId('SMARTTILL'),false);
 assert.equal(goAppPath('SMARTTILL_GO'),'/s/smarttill_go');
 assert.equal(appRoutePathWithoutBase({kind:'app-home',appId:'SMARTTILL_GO'}),'/s/smarttill_go');
 assert.equal(appRoutePathWithoutBase({kind:'app-home',appId:'CRM'}),'/une/apps/CRM/home');
 assert.equal(appRoutePathWithoutBase({kind:'app-page',appId:'SMARTTILL_GO',pageApiName:'kds'}),'/s/smarttill_go?page=kds');
 assert.equal(appRoutePathWithoutBase({kind:'app-page',appId:'CRM',pageApiName:'kds'}),'/une/apps/CRM/pages/kds');
});

test('/s/<app> opens the Go app in the app shell, never Setup Home',()=>{
 assert.deepEqual(parseAppRoute('/s/smarttill_go'),{kind:'app-home',appId:'SMARTTILL_GO'});
 assert.deepEqual(parseAppRoute('/s/smarttill_go','?page=kds'),{kind:'app-page',appId:'SMARTTILL_GO',pageApiName:'kds'});
 assert.equal(publishedAppIdFromPath('/s/smarttill_go'),'SMARTTILL_GO');
 assert.equal(publishedAppIdFromPath('/s/smarttill_go/'),'SMARTTILL_GO');
 // Anything that is not a Go app still falls through to Setup Home.
 assert.deepEqual(parseAppRoute('/s/smarttill'),{kind:'setup',workspace:'home'});
 assert.deepEqual(parseAppRoute('/s/'),{kind:'setup',workspace:'home'});
 assert.equal(publishedAppIdFromPath('/s/smarttill'),undefined);
});

test('the outer address never gains a hash from the app inside the frame',()=>{
 const shell=read('core/workspace/AppShell/AppPageShell.tsx');
 // The frame's source carries the search (?page=) but never the hash.
 assert.doesNotMatch(shell,/window\.location\.hash/);
 assert.doesNotMatch(shell,/syncHash|setInterval/);
 // A refresh opens the app at its home page; the address stays clean.
 assert.match(shell,/initialSearch\.current/);
});

test('the app address never changes to the build hash address',()=>{
 const shell=read('core/workspace/AppShell/AppPageShell.tsx');
 // The build is shown in a frame at /une/apps/<APP>/home; the hash address is only the frame's source.
 assert.match(shell,/<iframe/);
 assert.match(shell,/setOpening\(\{ url: answer\.url/);
 assert.doesNotMatch(shell,/window\.location\.replace\(answer\.url/);
 // A Go app link is a full page load to /s/<app>, never a pushState the workspace would render.
 const setup=read('core/workspace/SetupShell/setupAppShell.tsx');
 assert.match(setup,/isGoAppId\(routeWithApp\.appId\)/);
 assert.match(setup,/window\.location\.assign\(appRoutePath\(routeWithApp\)\)/);
 // /s/<app> serves the newest build's page directly, with no-store, instead of redirecting to it.
 const server=readFileSync(path.resolve(src,'../../server/src/system-support/server.ts'),'utf8');
 assert.match(server,/app\.get\('\/s\/:appApi'/);
 assert.doesNotMatch(server,/res\.redirect\(303,standaloneAssetPath\(appApi,found\.hash,'index\.html'\)\)/);
 assert.match(server,/res\.setHeader\('Cache-Control','private, no-store'\)/);
 // The frame would be blank under the global DENY headers, so the build's own page allows it.
 assert.match(server,/frame_policy:'SAMEORIGIN'/);
 // A newer build keeps the page in the hash (#/kds), instead of dropping the till on home.
 const appFiles=readFileSync(path.resolve(src,'../../server/src/page-compiler/standalone/appFiles.ts'),'utf8');
 assert.match(appFiles,/location\.replace\(latest\.url \+ window\.location\.hash\)/);
});

test('server: runtime metadata route and refresh option use the same permissions as the bootstrap',()=>{
 const server=readFileSync(path.resolve(src,'../../server/src/system-support/server.ts'),'utf8');
 assert.match(server,/app\.get\('\/api\/apps\/:appId\/runtime-metadata'/);
 assert.match(server,/await rbac\.require\(tenantId,userId,'App:'\+appId,'read'\)/);
 assert.match(server,/rbac\.allowed\(tenantId,userId,'ObjectDefinition','read'\)/);
 assert.match(server,/rbac\.allowed\(tenantId,userId,'PageDefinition','read'\)/);
 assert.match(server,/appRuntimeMetadata\(session\.tenant_id,session\.user_id,req\.query\.app\)/);
 assert.match(server,/components:\[\],\s*standalonePresentation:/);
});

test('quidtill lives at just /quidtill, page name never in the address, old links still open it',()=>{
 assert.deepEqual(parseAppRoute('/quidtill'),{kind:'app-home',appId:'quidtill'});
 assert.deepEqual(parseAppRoute('/smarttill'),{kind:'app-home',appId:'quidtill'});
 assert.deepEqual(parseAppRoute('/une/apps/SMARTTILL/home'),{kind:'app-home',appId:'quidtill'});
 assert.deepEqual(parseAppRoute('/une/apps/SMARTTILL/pages/kds'),{kind:'app-page',appId:'quidtill',pageApiName:'kds'});
 assert.equal(appRoutePathWithoutBase({kind:'app-home',appId:'quidtill'}),'/quidtill');
 assert.equal(appRoutePathWithoutBase({kind:'app-page',appId:'quidtill',pageApiName:'kds'}),'/quidtill');
 assert.equal(publishedAppIdFromPath('/quidtill'),'quidtill');
 assert.equal(publishedAppIdFromPath('/smarttill'),'quidtill');
 assert.equal(publishedAppIdFromPath('/une/apps/SMARTTILL/pages/kds'),'quidtill');
});

test('canonical /quidtill: any casing opens it, ?page= names the page a window reopens on',()=>{
 for(const path of ['/Quidtill','/QUIDTILL','/SMARTTILL','/SmartTill','/quidtill/']){
  assert.deepEqual(parseAppRoute(path),{kind:'app-home',appId:'quidtill'},path);
  assert.equal(publishedAppIdFromPath(path),'quidtill',path);
 }
 assert.equal(shortAppEntry('/LOGIN'),null);
 assert.equal(shortAppEntry('/Crm'),'Crm');
 // A fresh window / refresh has no in-app state: ?page= is the page identity.
 assert.deepEqual(parseAppRoute('/quidtill','?page=kds'),{kind:'app-page',appId:'quidtill',pageApiName:'kds'});
 assert.deepEqual(parseAppRoute('/SMARTTILL','?page=kds'),{kind:'app-page',appId:'quidtill',pageApiName:'kds'});
 assert.deepEqual(parseAppRoute('/quidtill','?page=bad page'),{kind:'app-home',appId:'quidtill'});
 // In-app navigation stays just /quidtill; a new window carries the page.
 assert.equal(appRoutePathForWindow({kind:'app-page',appId:'quidtill',pageApiName:'kds'}),'/quidtill?page=kds');
 assert.equal(appRoutePathForWindow({kind:'app-page',appId:'SMARTTILL',pageApiName:'kds'}),'/quidtill?page=kds');
 assert.equal(appRoutePathForWindow({kind:'app-page',appId:'CRM',pageApiName:'kds'}),'/une/apps/CRM/pages/kds');
 assert.equal(appRoutePathForWindow({kind:'app-home',appId:'quidtill'}),'/quidtill');
 // Tidying keeps ?page= (and mirror/tab) on the canonical address, drops junk.
 assert.equal(keepScreenParams('/quidtill','?page=kds&tab=Pages:2&junk=1'),'/quidtill?page=kds&tab=Pages%3A2');
 assert.equal(keepScreenParams('/une/setup/home','?page=kds'),'/une/setup/home');
 assert.equal(keepScreenParams('/quidtill','?page=<script>'),'/quidtill');
});

test('renamed app id: route alias, page-builder app, ?appId= all resolve SMARTTILL to quidtill',()=>{
 assert.deepEqual(parseAppRoute('/une/apps/SMARTTILL/routes/kds'),{kind:'route-alias',appId:'quidtill',slug:'kds'});
 assert.deepEqual(parseAppRoute('/une/setup/page-builder/app/SMARTTILL/kds'),
  {kind:'setup',workspace:'page-builder',appId:'quidtill',resourceApiName:'kds'});
 assert.deepEqual(parseAppRoute('/une/o/Product/list','?appId=SMARTTILL'),
  {kind:'record-list',objectApiName:'Product',appId:'quidtill'});
 assert.equal(appRoutePathWithoutBase({kind:'route-alias',appId:'SMARTTILL',slug:'kds'}),
  '/une/apps/quidtill/routes/kds');
 assert.match(appRoutePathWithoutBase({kind:'record-list',objectApiName:'Product',appId:'SMARTTILL'}),
  /appId=quidtill/);
 // Route-alias destinations may be canonical; the shell must not demand /une/.
 const setup=read('core/workspace/SetupShell/setupAppShell.tsx');
 assert.doesNotMatch(setup,/!path\.startsWith\('\/une\/'\)/);
 assert.match(setup,/renamedAppId\(destination\.appId\) !== renamedAppId\(pending\.appId\)/);
});

test('boot page endpoint: canonical /quidtill and ?page= bring the right page with the refresh',async()=>{
 const {bootPageEndpointFor}=await import('../src/core/authentication/Client/authClient.ts');
 assert.equal(bootPageEndpointFor('/quidtill','','Desktop',1920),
  '/apps/quidtill/home-page?formFactor=Desktop&viewportWidth=1920&script=1');
 assert.equal(bootPageEndpointFor('/Quidtill','?page=kds','Tablet',1024),
  '/apps/quidtill/pages/kds?formFactor=Tablet&viewportWidth=1024&script=1');
 assert.equal(bootPageEndpointFor('/une/apps/SMARTTILL/pages/kds','','Desktop',1920),
  '/apps/quidtill/pages/kds?formFactor=Desktop&viewportWidth=1920&script=1');
 assert.equal(bootPageEndpointFor('/display','','Desktop',1920),undefined);
 assert.equal(bootPageEndpointFor('/login','','Desktop',1920),undefined);
});
