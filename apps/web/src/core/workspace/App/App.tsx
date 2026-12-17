import { loadPageBuilderFactory, loadObjectManagerFactory } from '../../builders/Entries/optionalBuilderEntries';
import {installMobileAdminSheets} from '../SetupShell/mobileAdminSheets';
import { createLoginView } from '../../authentication/Login/loginView';
import { TillLockScreen } from '../../authentication/TillDevice/TillLockScreen';
import {holdScreenPage,onPairedScreenPage} from '../../authentication/PairedScreen/pairedScreen';
import {guestLinkPath,guestSessionHeaders,onGuestPage} from '../../authentication/GuestAccess/guestAccess';
// The corner code on a paired screen (loaded only there).
const ScreenCornerCode=React.lazy(()=>import('../../authentication/PairedScreen/ScreenCornerCode'));
import { tillPeople, activeTillUser, setActiveTillUser, stashTillWork, TILL_LOCK_EVENT, appLockHere, tillLockApplies, setTillLocked } from '../../authentication/TillDevice/tillDevice';
import { apiBase, getAccessToken, setAccessToken, setSessionUserId, forgetLanding, apiRequest, prefetchLandingBootstrap, prefetchPageEditorDraft, bootPageEndpoint, rememberBootPage, ApiRequestError, isAuthErrorMessage, withAuthRefreshLock, loadAppCommunicationHistory, loadConnectorMarketplaceApps, executeConnectorAppLifecycleFlow, loadFlowScreenRecords } from '../../authentication/Client/authClient';



import { parseAppRoute, appRoutePath, isGoAppId } from '../Navigation/appRouting';
import {resolveStandaloneEntry,standaloneCanonicalPath,standaloneEntryForAppId} from '../Standalone/standaloneEntries';
import {publishedAppIdFromPath} from '../AppShell/appRuntimeMetadata';
import {rememberBootAppRuntime} from '../AppShell/bootAppRuntime';








import * as React from 'react';

import { useEffect, useRef, useState, type ReactNode } from 'react';






































import { type ObjectMetadata, type RelatedLookupFilterMetadata, type FlowDefinitionMetadata, type LightningPageMetadata, type LightningAppMetadata } from '../../metadata/Definitions/metadata';

type NewFieldLookupFilterDraft = {
  id: string;
  relatedFieldApiName: string;
  operator: RelatedLookupFilterMetadata['operator'];
  valueMode: 'Value' | 'Field';
  value: string;
  valueFieldApiName: string;
  required: boolean;
};



const LazyOAuthConsent=React.lazy(()=>import('../../authentication/Login/OAuthConsent'));
const LazyMailboxAdmin=React.lazy(()=>import('../../mail/MailboxAdmin'));
function MailboxAdminAccessGate({onLogout}:{onLogout:()=>void}){
 const [access,setAccess]=React.useState<'checking'|'allowed'|'denied'|'error'>('checking');
 React.useEffect(()=>{
  let active=true;
  // The existing server endpoint enforces OneEngine Mailbox:read for the signed-in tenant.
  // Never mount the administration page before this server-side permission check succeeds.
  void apiRequest<{mailboxes:unknown[]}>('/mail/mailboxes')
   .then(()=>{if(active)setAccess('allowed');})
   .catch(error=>{
    if(!active)return;
    setAccess(error instanceof ApiRequestError && error.status===403?'denied':'error');
   });
  return()=>{active=false;};
 },[]);
 if(access==='checking')return <main role="status">Checking mailbox administration permission…</main>;
 if(access==='denied')return <main role="alert">Access denied. OneEngine Mailbox:read permission is required to access Mail Administration.</main>;
 if(access==='error')return <main role="alert">Unable to verify Mail Administration access. Please sign in again or contact your administrator.</main>;
 return <React.Suspense fallback={<main role="status">Opening mailbox administration…</main>}><LazyMailboxAdmin onLogout={onLogout}/></React.Suspense>;
}
type AuthState = 'restoring' | 'anonymous' | 'authenticated' | 'error';
type LandingBootstrap = {
  objects: ObjectMetadata[];
  pages: LightningPageMetadata[];
  apps: LightningAppMetadata[];
  user: {
    profileId: string;
    permissions: string[];
    fieldAccess: Record<string, { read: boolean; edit: boolean }>;
    recordTypeAccess: Record<string, boolean>;
    landingAppApi?: string;
  };
};
type EntryTiming = { kind: 'login' | 'restore'; startedAt: number; authenticatedAt: number; landing?: LandingBootstrap; landingAppApi?: string };


function App() {
  useEffect(()=>installMobileAdminSheets(),[]);
  // Handle bookmarked UNE app routes before the generic Setup shell initialises.
  const legacyStandalonePath=standaloneCanonicalPath(window.location.pathname,window.location.search,import.meta.env.BASE_URL);
  const entryPath=legacyStandalonePath?legacyStandalonePath.split('?')[0]:window.location.pathname;
  const standaloneEntry=resolveStandaloneEntry(entryPath,import.meta.env.BASE_URL);
  React.useLayoutEffect(()=>{
    if(legacyStandalonePath)window.history.replaceState({},'',legacyStandalonePath);
  },[legacyStandalonePath]);
  // Publish on domain: the root of a tenant's own domain (abc.com) opens its app.
  // The server only answers for a verified app domain, so the platform address and
  // unknown hosts are untouched. The app then runs at abc.com/une/apps/<APP>/home,
  // the same published app as on the platform address; sign-in is checked there.
  React.useEffect(()=>{
    const host=window.location.hostname.toLowerCase();
    if(window.location.pathname!=='/'||host==='localhost'||host==='127.0.0.1'||host==='unesolutions.co.uk')return;
    let active=true;
    void fetch(`${apiBase}/auth/app-domain`,{credentials:'include'})
      .then(async response=>response.ok?await response.json() as {app?:string}:null)
      .then(found=>{
        if(active&&found?.app&&/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(found.app))
          window.location.replace('/une/apps/'+encodeURIComponent(found.app)+'/home');
      }).catch(()=>undefined);
    return ()=>{active=false;};
  },[]);
  // Published apps (/une/apps/<APP>) run in the page runtime Page Builder's Preview uses, full
  // screen, with the published pages (not the converted standalone build). Only a Go app
  // (/s/<app>) still opens in the app shell.
  const [fullWorkspace, setFullWorkspace] = useState(()=>{
    const appId=publishedAppIdFromPath(entryPath);
    return standaloneEntry!==null||!appId||!isGoAppId(appId);
  });
  const leaveAppShell = React.useCallback(()=>setFullWorkspace(true),[]);
  // App pages are their published standalone build: only the gate is downloaded here, in
  // parallel with the sign-in refresh. The page runtime is Preview's and Page Builder's.
  useEffect(()=>{if(fullWorkspace)return;void import('../AppShell/AppPageShell').catch(()=>undefined);},[]);
  const [authState, setAuthState] = useState<AuthState>('restoring');
  const [authError, setAuthError] = useState('');
  const [entryTiming, setEntryTiming] = useState<EntryTiming | null>(null);
  /** Shared till: 'lock' shows the saved people's PIN screen, 'email' the normal sign-in. */
  const [tillMode, setTillMode] = useState<'lock'|'email'>('lock');
  const sessionRestoreStarted = useRef(false);
  // Keep the Login form hidden until the refresh cookie has been checked.
  // Discard any in-flight refresh response after logout or another auth transition.
  const sessionGeneration = useRef(0);
  useEffect(() => {
    const expireSession = () => {
      sessionGeneration.current += 1;
      setAccessToken(undefined);
      setAuthState('anonymous');
    };
    window.addEventListener('metadrive:session-expired', expireSession);
    return () => window.removeEventListener('metadrive:session-expired', expireSession);
  }, []);

  const restoreSession = async () => {
    const generation = ++sessionGeneration.current;
    const stillCurrent = () => generation === sessionGeneration.current;
    const restoreStartedAt = performance.now();
    const retryableStatuses = new Set([408, 425, 429, 500, 502, 503, 504]);
    // Bound a hung refresh to one timeout window. Retrying an aborted request
    // automatically doubled the worst-case wait to ~20 seconds without evidence
    // that the second request could succeed; show the existing explicit Retry UI.
    // Fast transient network failures and retryable HTTP responses still get one retry.
    const retryDelaysMs = [1000];
    const bootPage = bootPageEndpoint();
    // A published app page opens in the app shell: its app's runtime metadata comes
    // with this refresh instead of the Setup landing bootstrap.
    const bootApp = publishedAppIdFromPath(window.location.pathname);
    const refreshQuery = new URLSearchParams();
    if (bootPage) refreshQuery.set('page', bootPage);
    if (bootApp) refreshQuery.set('app', bootApp);

    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 9000);
      try {
        const response = await withAuthRefreshLock(() =>
          fetch(`${apiBase}/auth/refresh${refreshQuery.toString() ? '?' + refreshQuery.toString() : ''}`, {
            method: 'POST',
            credentials: 'include',
            headers: guestSessionHeaders(),
            signal: controller.signal
          }), controller.signal
        );

        if (!stillCurrent()) return;
        if (response.status === 401) {
          setAccessToken(undefined);
          setAuthError('');
          setAuthState('anonymous');
          return;
        }

        if (response.ok) {
          const session = await response.json() as { access_token: string; landing?: LandingBootstrap; landingAppApi?: string; userId?: string; page?: unknown; appRuntime?: unknown };
          setAccessToken(session.access_token);
          rememberBootPage(session.page);
          rememberBootAppRuntime(session.appRuntime);
          setSessionUserId(session.userId);
          // The app shell never needs the Setup bootstrap; the full workspace asks for it itself.
          if (!session.landing && !bootApp) prefetchLandingBootstrap();
          setAuthError('');
          setEntryTiming({ kind: 'restore', startedAt: restoreStartedAt, authenticatedAt: performance.now(), landing: session.landing, landingAppApi: session.landingAppApi });
          setAuthState('authenticated');
          return;
        }

        if (!retryableStatuses.has(response.status) || attempt === retryDelaysMs.length) {
          throw new Error(`Session restore failed (${response.status})`);
        }
      } catch (error) {
        if (!stillCurrent()) return;
        const timedOut = error instanceof DOMException && error.name === 'AbortError';
        const retryableNetworkFailure = error instanceof TypeError;

        // A timeout is already the full request budget. Do not silently spend
        // another full timeout on an automatic retry; the screen exposes Retry.
        if (timedOut || !retryableNetworkFailure || attempt === retryDelaysMs.length) {
          setAuthError(timedOut
            ? 'The workspace API is not responding yet. Check the API connection and retry.'
            : error instanceof Error ? error.message : String(error));
          setAuthState('error');
          return;
        }
      } finally {
        window.clearTimeout(timeout);
      }

      await new Promise((resolve) => window.setTimeout(resolve, retryDelaysMs[attempt]));
      if (!stillCurrent()) return;
    }
  };

  useEffect(() => {
    if (sessionRestoreStarted.current) return;
    // SSO returns to the registered tenant root. Restore only this fixed consent
    // route; the server revalidates every client, redirect, scope and user grant.
    try{if(window.location.pathname==='/'&&!window.location.search){const raw=sessionStorage.getItem('md_oauth_return');if(raw){sessionStorage.removeItem('md_oauth_return');const saved=JSON.parse(raw);if(saved.expires>Date.now()&&typeof saved.query==='string'&&saved.query.startsWith('?')&&saved.query.length<8000)window.history.replaceState({},'','/oauth/authorize'+saved.query);}}}catch{/* Storage can be disabled. The client can restart authorization. */}
    sessionRestoreStarted.current = true;
    void restoreSession();
  }, []);

  // Do not render Setup Home while resolving the authenticated landing destination.
  // The preference arrives with login/refresh; no second /auth/me round trip.
  const route=parseAppRoute(window.location.pathname,window.location.search);
  const earlyPageName=route.kind==='setup'&&(route.workspace==='page-builder'||
    route.workspace==='object-manager'&&route.setting==='Lightning Record Pages')
    ?route.resourceApiName:undefined;
  // Only a link that names the layout is fetched early: with none, the page opens in its default
  // layout (Page settings > Default layout), which is not known yet, so nothing else is loaded.
  const earlyPageVariant=route.kind==='setup'&&
    ['Desktop','Tablet','Mobile','Custom'].includes(route.resourceId??'')
    ?route.resourceId!:'';
  useEffect(()=>{
    if(authState==='authenticated'&&earlyPageName&&earlyPageVariant)
      prefetchPageEditorDraft(earlyPageName,earlyPageVariant);
  },[authState,earlyPageName,earlyPageVariant]);
  const isMailboxAdminRoute=window.location.pathname==='/mail-admin'||window.location.pathname==='/mail-admin/';
  const entryIsHome=!isMailboxAdminRoute&&(window.location.pathname==='/login'
    ||(route.kind==='setup'&&route.workspace==='home'));
  const landingApp=entryTiming?.landingAppApi??entryTiming?.landing?.user?.landingAppApi??'Setup';
  const needsLandingRedirect=authState==='authenticated'&&!standaloneEntry&&entryIsHome
    &&(landingApp.toLowerCase()!=='setup'||window.location.pathname==='/login');
  useEffect(()=>{
    if(!needsLandingRedirect)return;
    const preferred=landingApp.toLowerCase();
    if(preferred==='setup'){
      if(window.location.pathname==='/login')window.location.replace(appRoutePath({kind:'setup',workspace:'home'}));
      return;
    }
    const standalone=standaloneEntryForAppId(landingApp);
    const destination=standalone?'/'+standalone.slug:appRoutePath({kind:'app-home',appId:landingApp});
    window.location.replace(destination);
  },[needsLandingRedirect,landingApp]);

  // On a paired screen Back does not leave the page a customer is looking at.
  useEffect(()=>authState==='authenticated'&&(onPairedScreenPage()||onGuestPage())?holdScreenPage():undefined,[authState]);
  // Only on pages of an app with the lock screen on (App Manager), or right after a lock in this tab:
  // Page Builder, Setup and other apps never show the PIN screen.
  const tillHere=tillLockApplies()&&!onPairedScreenPage()&&!onGuestPage();
  const showTillLock=authState==='anonymous'&&tillMode==='lock'&&tillHere&&tillPeople().length>0;
  /** Lock pressed while nobody is saved for PIN sign-in here: say why the email page shows. */
  const [lockedWithoutPin,setLockedWithoutPin]=useState(false);
  // Lock (LOCKSCREEN(), the Lock button) or the app's idle minutes: the person's session ends,
  // their open work is put aside, and the till shows the saved people's PIN screen.
  useEffect(()=>{
    if(authState!=='authenticated')return;
    let idle:number|undefined;
    const lock=()=>{
      const userId=activeTillUser();
      setLockedWithoutPin(tillPeople().length===0);
      setTillLocked(true);
      stashTillWork(userId);
      setActiveTillUser(null);
      void apiRequest('/auth/logout',{method:'POST'}).catch(()=>{}).finally(()=>setAccessToken(undefined));
      sessionGeneration.current += 1;
      setEntryTiming(null);setTillMode('lock');setAuthState('anonymous');
    };
    const restart=()=>{
      window.clearTimeout(idle);
      // A paired screen (customer display) is idle by nature: it never locks itself.
      // Idle lock only on pages of an app with the lock screen on; 0 minutes = never on idle.
      const here=appLockHere();
      if(here&&here.idleMinutes>0&&!onPairedScreenPage()&&!onGuestPage())idle=window.setTimeout(lock,here.idleMinutes*60*1000);
    };
    const events=['pointerdown','keydown','wheel','touchstart'] as const;
    events.forEach(name=>window.addEventListener(name,restart,{passive:true}));
    window.addEventListener(TILL_LOCK_EVENT,lock);
    restart();
    return ()=>{
      window.clearTimeout(idle);
      events.forEach(name=>window.removeEventListener(name,restart));
      window.removeEventListener(TILL_LOCK_EVENT,lock);
    };
  },[authState]);
  useEffect(()=>{
    // On a shared till the sign-in opens where the till is, so the person returns to the same page.
    if(showTillLock||tillHere&&tillMode==='email'&&tillPeople().length>0)return;
    // A paired screen whose sign-in ended signs in again with its screen key at /display.
    if(authState==='anonymous'&&onPairedScreenPage()){window.location.replace('/display');return;}
    // A guest page (a table's QR link) whose session ended opens its own link again, never /login.
    if(authState==='anonymous'&&onGuestPage()&&guestLinkPath()){window.location.replace(guestLinkPath());return;}
    if(authState==='anonymous'&&!standaloneEntry&&window.location.pathname!=='/login'&&window.location.pathname!=='/oauth/authorize'){
      if(window.location.pathname==='/mail-admin'||window.location.pathname==='/mail-admin/'){
        try{sessionStorage.setItem('md_auth_return_to','/mail-admin');}catch{/* The normal landing route remains available if storage is disabled. */}
      }
      window.location.replace('/login');
    }
  },[authState,standaloneEntry,showTillLock,tillHere,tillMode]);
  const loginSuccess = (timing: EntryTiming) => {
    sessionGeneration.current += 1;
    setTillLocked(false);
    try {
      if(sessionStorage.getItem('md_auth_return_to')==='/mail-admin'){
        sessionStorage.removeItem('md_auth_return_to');
        window.history.replaceState({},'','/mail-admin');
      }
    } catch { /* The assigned landing route remains available if storage is disabled. */ }
    setEntryTiming(timing);
    setAuthState('authenticated');
  };
  const cancelRestore = () => { sessionGeneration.current += 1; };
  if (authState === 'restoring') return <div className="auth-loading" role="status">Restoring session…</div>;
  if (showTillLock) return <TillLockScreen onUseEmail={()=>setTillMode('email')}
    onUnlocked={session=>loginSuccess({kind:'login',startedAt:performance.now(),authenticatedAt:performance.now(),landingAppApi:session.landingAppApi})}/>;
  // /oauth/authorize (Metadrive / connected-app sign-in) shows the login form here and returns to the consent.
  if (authState === 'anonymous' && !standaloneEntry && window.location.pathname!=='/login' && window.location.pathname!=='/oauth/authorize' && !(tillHere&&tillMode==='email'&&tillPeople().length>0)) return <div role="status">Opening login…</div>;
  if (authState === 'anonymous') return <Login branding={standaloneEntry??undefined} onStart={cancelRestore} onSuccess={loginSuccess}
    tillDefault={tillHere&&(tillPeople().length>0||lockedWithoutPin)} lockedWithoutPin={tillHere&&lockedWithoutPin} onBackToTill={tillHere&&tillPeople().length?()=>setTillMode('lock'):undefined} />;
  if (authState === 'error') return <Login branding={standaloneEntry??undefined} error={authError} onStart={cancelRestore} onSuccess={loginSuccess} onRetry={() => { setAuthError(''); setAuthState('anonymous'); void restoreSession(); }} />;
  if(window.location.pathname==='/oauth/authorize')return <React.Suspense fallback={<div role="status">Loading consent…</div>}><LazyOAuthConsent/></React.Suspense>;
  const onLogout=()=>{
    sessionGeneration.current += 1;
    setAccessToken(undefined);
    forgetLanding();
    // Logout links navigate to /login. Do not render a half-reset workspace
    // during that navigation, which can trip the global workspace boundary.
    if (window.location.pathname !== '/login') {
      window.location.replace('/login');
      return;
    }
    setEntryTiming(null);
    setAuthState('anonymous');
  };
  if(needsLandingRedirect)return <div className="auth-loading" role="status">Opening assigned application…</div>;
  if(isMailboxAdminRoute)return <MailboxAdminAccessGate onLogout={onLogout}/>;
  return <>
    {fullWorkspace?<SetupApp entryTiming={entryTiming} onLogout={onLogout} />
      :<React.Suspense fallback={<div className="auth-loading" role="status">Opening app…</div>}>
        <LazyAppPageShell onLeave={leaveAppShell}/>
      </React.Suspense>}
    {onPairedScreenPage()?<React.Suspense fallback={null}><ScreenCornerCode/></React.Suspense>:null}
  </>;
}

const uneSolutionsLogoUrl = `${import.meta.env.BASE_URL}une-solutions-logo.webp`;

const Login = createLoginView(uneSolutionsLogoUrl);

async function fetchFlowListPage(page: number, search: string, flowType = '') {
  return apiRequest<{
    flows: Array<Pick<FlowDefinitionMetadata, 'apiName' | 'label' | 'flowType' | 'status' | 'versionNumber' | 'activeVersion' | 'createdAt' | 'createdBy' | 'lastModifiedAt' | 'lastModifiedBy'>>;
    total: number; page: number; pageSize: number;
  }>(`/metadata/flows/list?page=${encodeURIComponent(String(page))}&search=${encodeURIComponent(search)}&flowType=${encodeURIComponent(flowType)}`);
}


// The full setup workspace is an on-demand route module, never part of the login bundle.
// Keep the Page Runtime out of Setup administration, including Tenant Management.
// Only published App Pages, Records and Page Builder need this optional bundle.
let pageRuntimeViewsPromise: ReturnType<typeof import('../../pages/PageRuntime/pageRuntimeViews').createPageRuntimeViews> | undefined;
async function loadPageRuntimeViews() {
  if (pageRuntimeViewsPromise) return pageRuntimeViewsPromise;
  const { createPageRuntimeViews } = await import('../../pages/PageRuntime/pageRuntimeViews');
  pageRuntimeViewsPromise = createPageRuntimeViews(apiRequest);
  return pageRuntimeViewsPromise;
}
// One lazy page runtime for the app shell and the Setup workspace (same chunk, same views).
const LazyLightningAppRuntime = React.lazy(async () => ({
  default: (await loadPageRuntimeViews()).LightningAppRuntime
}));
const LazyAppPageShell = React.lazy(() => import('../AppShell/AppPageShell'));
const LazySetupWorkspace = React.lazy(async () => {
  const [{ createSetupApp }, { ProfilePasswordMenu, ConnectionHealthIndicator }, { customTabStyles }] = await Promise.all([
    import('../SetupShell/setupAppShell'), import('../../authentication/AuthStatus/authStatusViews'), import('../SetupShell/customTabStyles')
  ]);
  const LightningAppRuntime = LazyLightningAppRuntime;
  const RecordWorkspace = React.lazy(async () => {
    const [{ createRecordWorkspaceViews }, runtime] = await Promise.all([
      import('../../records/RecordWorkspace/recordWorkspaceViews'), loadPageRuntimeViews()
    ]);
    return { default: createRecordWorkspaceViews(apiRequest, runtime.usePageLayoutDevice,
      ApiRequestError, getAccessToken, runtime.RuntimeReportChart, runtime.MetadataBoundPageComponent).RecordWorkspace };
  });
  const PageBuilder = React.lazy(async () => {
    const [createPageBuilder, { MetadataComponentProperties }, runtime] = await Promise.all([
      loadPageBuilderFactory(), import('../../builders/ComponentProperties/componentPropertiesView'), loadPageRuntimeViews()
    ]);
    return { default: createPageBuilder(MetadataComponentProperties, runtime.MetadataBoundPageComponent, runtime.LightningAppRuntime) };
  });
  return { default: createSetupApp({isAuthErrorMessage, loadAppCommunicationHistory, loadConnectorMarketplaceApps, executeConnectorAppLifecycleFlow, loadFlowScreenRecords, apiRequest, ApiRequestError, fetchFlowListPage, customTabStyles, uneSolutionsLogoUrl, ProfilePasswordMenu, ConnectionHealthIndicator, LightningAppRuntime, RecordWorkspace, ObjectManager, PageBuilder, Permissions, SetupHome, AutomationSettingsWorkspace, CompanySettings, TenantMfaSettings, TenantSecurityAudit, TenantUserLockSettings, AccountSessionSecurity, TenantEmailRecoverySettings}) };
});
function SetupApp(props: {onLogout: () => void; entryTiming: EntryTiming | null}) {
  return <React.Suspense fallback={<div className="auth-loading">Loading workspace…</div>}><LazySetupWorkspace {...props} /></React.Suspense>;
}

function PageHeading({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="page-heading">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="heading-actions">{actions}</div>}
    </div>
  );
}

// Builders and advanced settings are separate on-demand chunks, not login dependencies.
const SetupHome = React.lazy(async () => ({ default: (await import('../../settings/SetupHome/setupHomeView')).createSetupHome(PageHeading) }));
const ObjectManager = React.lazy(async () => ({ default: (await loadObjectManagerFactory())(apiRequest) }));
const Permissions = React.lazy(async () => ({ default: (await import('../../security/Permissions/permissionsView')).createPermissions(apiRequest, PageHeading) }));
const settingsViewModules = () => import('../../settings/SettingsWorkspace/settingsWorkspaceViews').then(module => module.createSettingsViews(apiRequest, PageHeading));
const AutomationSettingsWorkspace = React.lazy(async () => ({ default: (await settingsViewModules()).AutomationSettingsWorkspace }));
const TenantEmailRecoverySettings = React.lazy(async () => ({ default: (await settingsViewModules()).TenantEmailRecoverySettings }));
const TenantUserLockSettings = React.lazy(async () => ({ default: (await settingsViewModules()).TenantUserLockSettings }));
const AccountSessionSecurity = React.lazy(async () => ({ default: (await settingsViewModules()).AccountSessionSecurity }));
const TenantSecurityAudit = React.lazy(async () => ({ default: (await settingsViewModules()).TenantSecurityAudit }));
const TenantMfaSettings = React.lazy(async () => ({ default: (await settingsViewModules()).TenantMfaSettings }));
const CompanySettings = React.lazy(async () => ({ default: (await settingsViewModules()).CompanySettings }));

export default App;
