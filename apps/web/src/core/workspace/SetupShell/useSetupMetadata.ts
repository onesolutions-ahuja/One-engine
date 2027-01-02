// @ts-nocheck
// Tenant-scoped bootstrap: core metadata first, optional admin metadata afterwards.
import { useEffect, useRef, useState } from 'react';
import { rememberAppLocks } from '../../authentication/TillDevice/tillDevice';
import { rememberReadyApps } from '../../pages/PageRuntime/readyScreens';
import { cachedLanding, currentSessionUserId, rememberLanding, setSessionUserId, takeLandingPrefetch } from '../../authentication/Client/authClient';
import { cachedAppRuntimeMetadata, readAppRuntimeMetadata, rememberAppRuntimeMetadata } from '../AppShell/appRuntimeMetadata';
import { takeBootAppRuntime } from '../AppShell/bootAppRuntime';
import { resolveSqlComponentLibrary, prefetchSqlComponentIndex } from '../../components/Registry/bundledRegistryClient';
import { setAuthenticatedFormulaBindingContext } from '../../components/RegisteredComponent/fieldExpressionRuntime';
import { saveVerifiedMetadata, type MetadataPublicationResponse } from '../../metadata/Cache/verifiedMetadataCache';
import { keepUnchanged, reconcileCurrentAppId, reconcileSelectedObject, reconcileSelectedPage } from './metadataSelection';
import type { ObjectMetadata, LightningPageMetadata, LightningAppMetadata, FlowDefinitionMetadata, PlatformEventMetadata, EmailAlertMetadata, ApprovalProcessMetadata, ConnectorProviderMetadata, IntegrationConnectionMetadata, LibraryComponentMetadata, DashboardFolderMetadata, DashboardTerritoryMetadata, ReportFolderMetadata, ReportMetadata, AccessControlMetadata } from '../../metadata/Definitions/metadata';

export function shouldLoadFlowDefinitions(isAdmin: boolean, workspace: string, recordPageEditor=false): boolean {
  return isAdmin && (workspace === 'flow-builder' || workspace === 'page-builder'
    || workspace === 'scheduled-flows' || (workspace === 'object-manager' && recordPageEditor));
}

/** The app whose published page this route runs (the Records app lists records: it needs the full workspace). */
export function runningAppId(route: { kind: string; appId?: string }): string | undefined {
  return (route.kind === 'app-page' || route.kind === 'app-home') && route.appId && route.appId !== 'Records'
    ? route.appId : undefined;
}
const browserStorage = () => { try { return window.localStorage; } catch { return undefined; } };

export function useSetupMetadata(ctx: any) {
  const { setSetupPermissions, setSessionPermissionsLoaded, advancedMetadataLoaded, apiRequest, approvalProcesses, apps, currentAppId, dashboards, emailAlerts, entryTiming, flowSnapshots, flows, isAuthErrorMessage, object, objects, page, pages, platformEvents, reports, route, saveVerifiedMetadata, setAccessControl, setAccessControlError, setAccessControlLoaded, setAdvancedMetadataLoaded, setApprovalProcesses, setApps, setCanCreateDashboards, setCanManageApprovalProcesses, setCanManageApps, setCanReadMetadata, setCanReadSecurity, setCanManageDashboardTerritories, setCanManageDashboards, setCanManageFlows, setCanManageLibrary, setCanManagePlatformLicences, setCanManagePlatformTenants, setCanManageReportFolders, setCanManageUserIdentities, setCanRunFlows, setCanScheduleDashboards, setConnectorProviders, setCurrentAppId, setCurrentFieldAccess, setCurrentProfileId, setCurrentRecordTypeAccess, setDashboardFolders, setDashboardRunningUserIds, setDashboardTerritories, setDashboardUserId, setDashboards, setEmailAlerts, setFlow, setFlows, setFlowDefinitionsLoaded, setFlowDefinitionsError, setReportsLoaded, setReportsError, setDashboardsLoaded, setDashboardsError, setIntegrationConnections, setLibraryComponents, setMetadataLoadError, setMetadataLoaded, setObject, setObjects, setPage, setPages, setPlatformEvents, setReportFolders, setReports, setSelectedFlowId, setToast, toast, workspace } = ctx;
  // Optional business metadata is resolved only for the active screen or page dependencies.
  // Tenant installation, entitlement and OneEngine access are always checked by the APIs.
  // Load tenant permissions as soon as a screen needs them, without waiting for
  // the large editor bootstrap. No demo identities/policies are shown meanwhile.
  // The load stages below outlive the render that started them (the bootstrap effect
  // runs once). Read the live route from here, never from the mount-time closure.
  const latest = useRef({ route });
  latest.current = { route };
  const permissionRequestStarted = useRef(false);
  useEffect(() => {
    const needsPermissionSnapshot = route.kind === 'setup' &&
      ['rbac', 'object-manager', 'data-loader', 'page-builder', 'flow-builder']
        .includes(workspace);
    if (!needsPermissionSnapshot || permissionRequestStarted.current) return;
    permissionRequestStarted.current = true;
    void apiRequest<AccessControlMetadata>('/metadata/permissions')
      .then(snapshot => {
        setAccessControl(snapshot);
        setAccessControlError('');
        setAccessControlLoaded(true);
      })
      .catch(error => {
        permissionRequestStarted.current = false;
        setAccessControlError(error instanceof Error ? error.message : String(error));
        setAccessControlLoaded(false);
      });
  }, [route.kind, workspace]);
  const analyticsLoads = useRef(new Set<string>());
  useEffect(() => {
    // Direct analytics/automation lists fetch immediately, rather than waiting
    // for the unrelated editor/component-library bootstrap to finish.
    const directDataRoute=route.kind === 'setup' &&
      ['scheduled-flows'].includes(workspace);
    if (!advancedMetadataLoaded && !directDataRoute) return;
    const currentPage = pages.filter((page) =>
      (route.kind === 'app-page' && page.apiName === route.pageApiName)
      || (route.kind === 'app-home' && page.pageType === 'Home Page' &&
        (page.activationAssignments ?? []).some((item) => item.appId === route.appId))
      || ((route.kind === 'record-list' || route.kind === 'record-detail') &&
        page.pageType === 'Record Page' && page.targetObject === route.objectApiName));
    // A running app has page summaries: they name the report components instead of carrying them.
    const components = currentPage.flatMap((page) => [...page.components ?? [],
      ...(page.reportComponents ?? []).map((type) => ({ type }))]);
    const adminDependencies = route.kind === 'setup' &&
      ['page-builder', 'object-manager'].includes(workspace);
    const dashboardNeeded = adminDependencies || components.some((component) => component.type === 'Dashboard');
    const reportNeeded = dashboardNeeded || adminDependencies || components.some((component) => component.type === 'Report Chart');
    // Administration is a separate workspace, not a dependency of a Till-only tenant.
    const isAdmin = route.kind === 'setup';
    const needsFlowDefinitions = shouldLoadFlowDefinitions(isAdmin, workspace,
      route.kind === 'setup' && workspace === 'object-manager' && Boolean(route.resourceApiName));
    const needsFlowAdministration = isAdmin && workspace === 'flow-builder';
    const needsApprovalAdministration = isAdmin && (workspace === 'approval-processes' || needsFlowAdministration);
    const needsConnectorAdministration = isAdmin && (needsFlowAdministration);
    const optionalGroups = [
      {
        key: 'flow-definitions', enabled: needsFlowDefinitions,
        run: () => apiRequest<{flows: FlowDefinitionMetadata[]}>('/metadata/flows')
          .then((payload) => {
            const definitions = payload.flows ?? [];
            flowSnapshots.current = new Map(definitions.map(item => [item.apiName, JSON.stringify(item)]));
            setFlows(definitions);
            if (definitions.length) {
              setFlow(definitions[0]);
              setSelectedFlowId(definitions[0].elements[0]?.id ?? 1);
            }
            setFlowDefinitionsError('');
            setFlowDefinitionsLoaded(true);
          })
      },
      {
        key: 'flow-admin', enabled: needsFlowAdministration,
        run: () => Promise.all([apiRequest('/metadata/platform-events'), apiRequest('/metadata/email-alerts')])
          .then(([events, alerts]) => { setPlatformEvents(events.platformEvents ?? []); setEmailAlerts(alerts.emailAlerts ?? []); })
      },
      {
        key: 'approvals-admin', enabled: needsApprovalAdministration,
        run: () => apiRequest('/metadata/approval-processes')
          .then((payload) => setApprovalProcesses(payload.approvalProcesses ?? []))
      },
      {
        key: 'connectors-admin', enabled: needsConnectorAdministration,
        run: () => Promise.all([apiRequest('/connector-providers'), apiRequest('/integration-connections')])
          .then(([providers, connections]) => { setConnectorProviders(providers.providers ?? []); setIntegrationConnections(connections.connections ?? []); })
      }
    ];
    for (const group of optionalGroups) {
      if (!group.enabled || analyticsLoads.current.has(group.key)) continue;
      analyticsLoads.current.add(group.key);
      void group.run().catch((error:unknown) => {
        analyticsLoads.current.delete(group.key);
        if(group.key==='flow-definitions')setFlowDefinitionsError(error instanceof Error?error.message:String(error));
      });
    }
    if (reportNeeded && !analyticsLoads.current.has('reports')) {
      analyticsLoads.current.add('reports');
      void Promise.all([
        apiRequest('/metadata/reports'),
        apiRequest('/metadata/report-folders')
      ]).then(([reportsPayload, foldersPayload]) => {
        setReports(reportsPayload.reports ?? []);
        setReportFolders(foldersPayload.folders ?? []);
        setCanManageReportFolders(Boolean(foldersPayload.canManageAll));
        setReportsError('');setReportsLoaded(true);
      }).catch((error:unknown) => {
        analyticsLoads.current.delete('reports');
        setReportsError(error instanceof Error?error.message:String(error));
      });
    }
    if (dashboardNeeded && !analyticsLoads.current.has('dashboards')) {
      analyticsLoads.current.add('dashboards');
      void Promise.all([
        apiRequest('/metadata/dashboards'),
        apiRequest('/metadata/dashboard-folders'),
        apiRequest('/metadata/dashboard-territories')
      ]).then(([payload, foldersPayload, territoryPayload]) => {
        setDashboards(payload.dashboards ?? []);
        setDashboardUserId(payload.userId ?? '');
        setDashboardRunningUserIds(payload.runningUserIds ?? []);
        setCanCreateDashboards(Boolean(payload.canCreate));
        setCanManageDashboards(Boolean(payload.canManageAll));
        setCanScheduleDashboards(Boolean(payload.canSchedule));
        setDashboardFolders(foldersPayload.folders ?? []);
        setDashboardTerritories(territoryPayload.territories ?? []);
        setCanManageDashboardTerritories(Boolean(territoryPayload.canManage));
        setDashboardsError('');setDashboardsLoaded(true);
      }).catch((error:unknown) => {
        analyticsLoads.current.delete('dashboards');
        setDashboardsError(error instanceof Error?error.message:String(error));
      });
    }
  }, [advancedMetadataLoaded, route, workspace, pages]);

  // A running app needs only its own light metadata (it comes with the sign-in refresh), not the
  // full workspace: that one (~1 MB, every page with all its components) is asked for only when
  // the user leaves the app for Setup or the record lists.
  const [appOnly, setAppOnly] = useState(() => !entryTiming?.landing && Boolean(runningAppId(route)));
  const bootRuntime = useRef(undefined);
  if (appOnly && !runningAppId(route)) {
    // Set while rendering, so nothing outside the app ever draws (or edits) a page summary:
    // summaries have no components. Screens show their loading state until the full load is in.
    setMetadataLoaded(false);
    setAdvancedMetadataLoaded(false);
    setPages([]);
    setAppOnly(false);
  }
  useEffect(() => {
    if (!appOnly) return;
    let active = true;
    const appId = runningAppId(route);
    if (!appId) return;
    // Unchanged parts keep the same object: the page runtime is built again (all its data read
    // again, the screen redrawn) whenever `objects` is a different array.
    const apply = (data) => {
      setAuthenticatedFormulaBindingContext(data.user);
      setObjects(current => keepUnchanged(current, data.objects));
      setPages(current => keepUnchanged(current, data.pages));
      setApps(current => keepUnchanged(current, data.apps));
      setCurrentAppId(current => reconcileCurrentAppId(current, data.apps));
      const can = (...names: string[]) => names.some(name => data.user.permissions.includes(name));
      setSetupPermissions(current => keepUnchanged(current, data.user.permissions));
      setCurrentProfileId(data.user.profileId);
      setCurrentFieldAccess(current => keepUnchanged(current, data.user.fieldAccess));
      setCurrentRecordTypeAccess(current => keepUnchanged(current, data.user.recordTypeAccess));
      setCanManageUserIdentities(can('security:manage'));
      setCanManageApprovalProcesses(can('security:manage', 'metadata:write'));
      setCanManagePlatformTenants(can('platform:tenants:manage'));
      setCanManagePlatformLicences(can('licence:manage'));
      setCanRunFlows(can('flows:run'));
      setCanManageFlows(can('flows:manage', 'metadata:write'));
      setCanManageApps(can('metadata:write'));
      setCanReadMetadata(can('metadata:read', 'metadata:write'));
      setCanReadSecurity(can('security:read', 'security:manage'));
      setSessionPermissionsLoaded(true);
      setMetadataLoaded(true);
    };
    prefetchSqlComponentIndex();
    const library = apiRequest<{ components: LibraryComponentMetadata[]; registered?: { apiName: string; rendererKey: string }[]; canManage?: boolean }>('/component-library')
      .then(async answer => ({ canManage: Boolean(answer.canManage),
        components: [...answer.components, ...await resolveSqlComponentLibrary(answer.registered ?? [])] }));
    library.then(answer => {
      if (!active) return;
      setLibraryComponents(answer.components);
      setCanManageLibrary(answer.canManage);
    }).catch((error: unknown) => {
      if (active && !isAuthErrorMessage(error instanceof Error ? error.message : String(error)))
        setToast(`Components could not load: ${error instanceof Error ? error.message : String(error)}`);
    });
    void (async () => {
      try {
        bootRuntime.current ??= takeBootAppRuntime(appId);
        const boot = bootRuntime.current;
        // No answer with the sign-in (a PIN unlock, a form sign-in): this browser's last copy for
        // the same user draws at once, then the server's answer replaces what changed.
        const saved = boot ? undefined : cachedAppRuntimeMetadata(browserStorage(), currentSessionUserId(), appId);
        if (boot ?? saved) apply(boot ?? saved);
        const fresh = boot ?? readAppRuntimeMetadata(
          await apiRequest<unknown>('/apps/' + encodeURIComponent(appId) + '/runtime-metadata'), appId);
        if (!active) return;
        if (!fresh) throw new Error('The app metadata is not complete');
        if (fresh.user.id) setSessionUserId(fresh.user.id);
        rememberAppRuntimeMetadata(browserStorage(), fresh.user.id, fresh);
        if (!boot) apply(fresh);
        setAdvancedMetadataLoaded(true);
      } catch {
        // The full workspace load reports what is wrong (no access, signed out, offline).
        if (active) setAppOnly(false);
      }
    })();
    return () => { active = false; };
  }, [appOnly]);

  useEffect(() => {
    if (appOnly) return;
    const loadMetadata = async () => {
      const failures: string[] = [];
      const pending = new Map<string, Promise<unknown>>();
      // Reuse the four essential requests when optional data loads later.
      // This avoids fetching the same objects/pages/apps twice.
      const recover = <T,>(path: string, fallback: T): Promise<T> => {
        const existing = pending.get(path);
        if (existing) return existing as Promise<T>;
        const request = (async () => {
          try { return await apiRequest<T>(path); }
          catch (error) {
            // Never convert an unavailable identity endpoint into an empty set of
            // permissions. That incorrectly looks like an RBAC denial in Setup.
            if (path === '/auth/me' || isAuthErrorMessage(error instanceof Error ? error.message : String(error))) throw error;
            failures.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
            return fallback;
          }
        })();
        pending.set(path, request);
        return request;
      };
      // Start the component library at the same time as the bootstrap. It does not depend on
      // it, and it used to wait for it (an extra 0.6 s). recover() reuses this same request later.
      // App pages need it too (their Smart components): start it now, not after the 0.7 s pause.
      const libraryRequest = recover<{ components: LibraryComponentMetadata[]; registered: {apiName:string;rendererKey:string}[]; canManage: boolean }>('/component-library', { components: [], registered: [], canManage: false });
      libraryRequest.catch(() => undefined);
      // The bundled component index is a static file: fetch it in parallel, not after the library.
      prefetchSqlComponentIndex();
      // Login can carry the bootstrap directly. Session restoration deliberately
      // returns its token promptly, then obtains the same RBAC-checked snapshot
      // through one authenticated request instead of four independent reads.
      type Landing = NonNullable<NonNullable<typeof entryTiming>['landing']>;
      const freshLanding: Promise<Landing | undefined> = entryTiming?.landing
        ? Promise.resolve(entryTiming.landing)
        : (takeLandingPrefetch<Landing>() ?? apiRequest<{ landing?: Landing }>('/metadata/landing-bootstrap')
            .then(response => response.landing)).catch(() => undefined);
      void freshLanding.then(fresh => { if (fresh) rememberLanding(fresh); });
      // App pages draw at once from this browser's last bootstrap (same user only) and take
      // the fresh one in the background. Setup screens always wait for the fresh answer.
      const saved = !entryTiming?.landing && route.kind !== 'setup' ? cachedLanding<Landing>() : undefined;
      // One slow answer must not hold every Setup screen at "Checking Setup permissions": after
      // 6 seconds its parts are asked for on their own (/auth/me is small and fast).
      let landing = saved ?? await Promise.race([freshLanding,
        new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 6000))]);
      if (saved) {
        // The full load below applies the fresh objects/pages/apps/session when they arrive.
        const fromFresh = <T,>(path: string, pick: (value: Landing) => T, fallback: T): Promise<T> =>
          freshLanding.then(fresh => {
            if (fresh) return pick(fresh);
            pending.delete(path);
            return recover(path, fallback);
          });
        pending.set('/metadata/objects', fromFresh('/metadata/objects', value => ({ objects: value.objects }), { objects: [] }));
        pending.set('/metadata/pages', fromFresh('/metadata/pages', value => ({ pages: value.pages }), { pages: [] }));
        pending.set('/metadata/apps', fromFresh('/metadata/apps', value => ({ apps: value.apps }), { apps: [] }));
        pending.set('/auth/me', fromFresh('/auth/me', value => ({ user: value.user }), { user: landing.user }));
      } else if (landing) {
        pending.set('/metadata/objects', Promise.resolve({ objects: landing.objects }));
        pending.set('/metadata/pages', Promise.resolve({ pages: landing.pages }));
        pending.set('/metadata/apps', Promise.resolve({ apps: landing.apps }));
        pending.set('/auth/me', Promise.resolve({ user: landing.user }));
      }
      try {
        // Entry routes need only core tenant metadata. Their initial render must
        // not wait for the Flow Builder, report builders, connectors and dashboards.
        const fastEntryRoute = route.kind !== 'setup' || route.workspace === 'home';
        if (fastEntryRoute) {
          // The tenant-scoped RBAC bootstrap came from login or the single
          // authenticated bootstrap endpoint: avoid four separate HTTP round trips.
          const [firstObjects, firstPages, firstApps, firstSession] = landing
            ? [
                { objects: landing.objects },
                { pages: landing.pages },
                { apps: landing.apps },
                { user: landing.user }
              ] as const
            : await Promise.all([
            recover<{ objects: ObjectMetadata[] }>('/metadata/objects', { objects: [] }),
            recover<{ pages: LightningPageMetadata[] }>('/metadata/pages', { pages: [] }),
            recover<{ apps: LightningAppMetadata[] }>('/metadata/apps', { apps: [] }),
            recover<{ user: { profileId: string; permissions: string[]; fieldAccess: Record<string, {read:boolean;edit:boolean}>; recordTypeAccess: Record<string, boolean> } }>('/auth/me',
              { user: { profileId:'',permissions:[],fieldAccess:{},recordTypeAccess:{} } })
          ]);
          const displayObjects = firstObjects.objects;
          const displayPages = firstPages.pages;
          const displayApps = firstApps.apps;
          setAuthenticatedFormulaBindingContext(firstSession.user);
          setObjects(displayObjects);
          if(displayObjects.length)setObject(current=>reconcileSelectedObject(current,displayObjects));
          setPages(displayPages);
          setApps(displayApps);rememberAppLocks(displayApps);rememberReadyApps(displayApps,displayPages);
          setCurrentAppId(current=>reconcileCurrentAppId(current,displayApps));
          setSetupPermissions(firstSession.user.permissions);
          setCurrentProfileId(firstSession.user.profileId);
          setCurrentFieldAccess(firstSession.user.fieldAccess);
          setCurrentRecordTypeAccess(firstSession.user.recordTypeAccess);
          setCanManageUserIdentities(firstSession.user.permissions.includes('security:manage'));
          setCanManageApprovalProcesses(firstSession.user.permissions.includes('security:manage')
            || firstSession.user.permissions.includes('metadata:write'));
          setCanManagePlatformTenants(firstSession.user.permissions.includes('platform:tenants:manage'));
          setCanRunFlows(firstSession.user.permissions.includes('flows:run'));
          setCanManageFlows(firstSession.user.permissions.includes('flows:manage')
            || firstSession.user.permissions.includes('metadata:write'));
          setCanManageApps(firstSession.user.permissions.includes('metadata:write')); setCanReadMetadata(firstSession.user.permissions.includes('metadata:read')||firstSession.user.permissions.includes('metadata:write')); setCanReadSecurity(firstSession.user.permissions.includes('security:read')||firstSession.user.permissions.includes('security:manage'));
          setSessionPermissionsLoaded(true);
          setMetadataLoaded(true);
          // App pages draw Smart components: hand them the library as soon as it arrives.
          if (route.kind !== 'setup') {
            try {
              const library = await libraryRequest;
              setLibraryComponents([...library.components, ...await resolveSqlComponentLibrary(library.registered ?? [])]);
            } catch { /* the full load below reports it */ }
          }
          // Give the landing screen a chance to paint before loading editor-only
          // data in the background. On direct builder URLs the full load begins
          // immediately, preserving the previous deep-link behaviour.
          await new Promise<void>((resolve) => window.setTimeout(resolve, 700));
        }
        // Authorise direct Setup tabs as soon as /auth/me responds rather than
        // waiting for unrelated component-library, page and app metadata.
        const sessionRequest = recover<{ user: { id?: string; tenantId?: string; profileId: string; permissions: string[]; fieldAccess: Record<string, { read: boolean; edit: boolean }>; recordTypeAccess: Record<string, boolean> } }>('/auth/me', { user: { profileId: '', permissions: [], fieldAccess: {}, recordTypeAccess: {} } });
        void sessionRequest.then(({user}) => {
          setAuthenticatedFormulaBindingContext(user);
          setSetupPermissions(user.permissions);
          setCurrentProfileId(user.profileId);
          setCanManageUserIdentities(user.permissions.includes('security:manage'));
          setCanReadSecurity(user.permissions.includes('security:read') || user.permissions.includes('security:manage'));
          setCanReadMetadata(user.permissions.includes('metadata:read') || user.permissions.includes('metadata:write'));
          setCanManageApps(user.permissions.includes('metadata:write'));
          // The same /auth/me response the later bootstrap block applies. Setup surfaces
          // decide access from these flags, so they must all be in place before the
          // "resolved" marker flips; otherwise a granted user briefly sees a denial.
          setCanManagePlatformTenants(user.permissions.includes('platform:tenants:manage'));
          setCanManagePlatformLicences(user.permissions.includes('licence:manage'));
          setCanRunFlows(user.permissions.includes('flows:run'));
          setCanManageFlows(user.permissions.includes('flows:manage') || user.permissions.includes('metadata:write'));
          setCanManageApprovalProcesses(user.permissions.includes('security:manage') || user.permissions.includes('metadata:write'));
          setCurrentFieldAccess(user.fieldAccess);
          setCurrentRecordTypeAccess(user.recordTypeAccess);
          setSessionPermissionsLoaded(true);
        }).catch(() => {}); // The awaited bootstrap handles session-expiry errors.
        const [objectPayload, flowPayload, platformEventPayload, pagePayload, appPayload, emailAlertPayload, approvalProcessPayload, providerPayload, integrationPayload, libraryPayload, dashboardPayload, folderPayload, territoryPayload, reportFolderPayload, reportPayload, sessionPayload] = await Promise.all([
          recover<{ objects: ObjectMetadata[] }>('/metadata/objects', { objects: [] }),
          Promise.resolve({ flows: [] as FlowDefinitionMetadata[] }), // Flow definitions belong to the Builder, not login.
          Promise.resolve({ platformEvents: [] as PlatformEventMetadata[] }),
          recover<{ pages: LightningPageMetadata[] }>('/metadata/pages', { pages: [] }),
          recover<{ apps: LightningAppMetadata[] }>('/metadata/apps', { apps: [] }),
          Promise.resolve({ emailAlerts: [] as EmailAlertMetadata[] }),
          Promise.resolve({ approvalProcesses: [] as ApprovalProcessMetadata[] }),
          Promise.resolve({ providers: [] as ConnectorProviderMetadata[] }),
          Promise.resolve({ connections: [] as IntegrationConnectionMetadata[] }),
          recover<{ components: LibraryComponentMetadata[]; registered: {apiName:string;rendererKey:string}[]; canManage: boolean }>('/component-library', { components: [], registered: [], canManage: false }),
          Promise.resolve({ dashboards: [], userId: '', runningUserIds: [], canCreate: false, canManageAll: false, canSchedule: false }),
          Promise.resolve({ folders: [] as DashboardFolderMetadata[] }),
          Promise.resolve({ territories: [] as DashboardTerritoryMetadata[], canManage: false }),
          Promise.resolve({ folders: [] as ReportFolderMetadata[], canManageAll: false }),
          Promise.resolve({ reports: [] as ReportMetadata[] }),
          sessionRequest
        ]);
        // Resolve the component library before pages land, so a page never
        // renders against an empty library ("Component is no longer registered").
        const resolvedLibrary=[...libraryPayload.components, ...await resolveSqlComponentLibrary(libraryPayload.registered ?? [])];
        // Same metadata as the first stage: the same array, so an open page is not built again.
        setObjects(current => keepUnchanged(current, objectPayload.objects));
        if(objectPayload.objects.length)setObject(current=>reconcileSelectedObject(current,objectPayload.objects));
        setPlatformEvents(platformEventPayload.platformEvents);
        setPages(current => keepUnchanged(current, pagePayload.pages));
        if (pagePayload.pages.length) {
          const liveRoute = latest.current.route;
          const requestedPage = liveRoute.kind === 'setup' && liveRoute.workspace === 'page-builder'
            ? liveRoute.resourceApiName : undefined;
          setPage(current => reconcileSelectedPage(current, pagePayload.pages, requestedPage));
        }
        setApps(current => keepUnchanged(current, appPayload.apps));rememberAppLocks(appPayload.apps);
        setCurrentAppId(current => reconcileCurrentAppId(current, appPayload.apps));
        // Named Credentials are owned by the dedicated authorised Setup loader.
        // Never overwrite its live result with this bootstrap's empty placeholder.
        setEmailAlerts(emailAlertPayload.emailAlerts);
        setApprovalProcesses(approvalProcessPayload.approvalProcesses);
        setConnectorProviders(providerPayload.providers);
        setIntegrationConnections(integrationPayload.connections);
        setLibraryComponents(current => keepUnchanged(current, resolvedLibrary));
        setCanManageLibrary(libraryPayload.canManage);
        setDashboards(dashboardPayload.dashboards);
        setDashboardFolders(folderPayload.folders);
        setDashboardTerritories(territoryPayload.territories);
        setCanManageDashboardTerritories(territoryPayload.canManage);
        setReportFolders(reportFolderPayload.folders);
        setCanManageReportFolders(reportFolderPayload.canManageAll);
        setDashboardUserId(dashboardPayload.userId);
        setDashboardRunningUserIds(dashboardPayload.runningUserIds);
        setAuthenticatedFormulaBindingContext(sessionPayload.user);
        setSetupPermissions(sessionPayload.user.permissions);
          setCurrentProfileId(sessionPayload.user.profileId);
        setCanManageUserIdentities(sessionPayload.user.permissions.includes('security:manage'));
        setCanManageApprovalProcesses(sessionPayload.user.permissions.includes('security:manage')
          || sessionPayload.user.permissions.includes('metadata:write'));
        setCanManagePlatformLicences(sessionPayload.user.permissions.includes('licence:manage'));
        setCanManagePlatformTenants(sessionPayload.user.permissions.includes('platform:tenants:manage'));
        setCanRunFlows(sessionPayload.user.permissions.includes('flows:run'));
        setCanManageFlows(sessionPayload.user.permissions.includes('flows:manage')
          || sessionPayload.user.permissions.includes('metadata:write'));
        setCanManageApps(sessionPayload.user.permissions.includes('metadata:write'));
        // Direct Builder/Admin URLs also require live read grants. Do not rely on
        // the fast-entry bootstrap, which only runs for ordinary landing routes.
        setCanReadMetadata(sessionPayload.user.permissions.includes('metadata:read') || sessionPayload.user.permissions.includes('metadata:write'));
        setCanReadSecurity(sessionPayload.user.permissions.includes('security:read') || sessionPayload.user.permissions.includes('security:manage'));
        setCurrentFieldAccess(sessionPayload.user.fieldAccess);
        setCurrentRecordTypeAccess(sessionPayload.user.recordTypeAccess);
        setCanCreateDashboards(dashboardPayload.canCreate);
        setCanManageDashboards(dashboardPayload.canManageAll);
        setCanScheduleDashboards(dashboardPayload.canSchedule);
        setReports(reportPayload.reports);
        const tenantId=sessionPayload.user.tenantId;
        const userId=sessionPayload.user.id;
        if(window.isSecureContext&&globalThis.indexedDB&&globalThis.crypto?.subtle
          &&typeof tenantId==='string'&&typeof userId==='string'
          &&sessionPayload.user.permissions.includes('metadata:read')){
          // The offline copy is large and not needed to show the first screen: fetch
          // it once the page has loaded and the browser is idle, so it never competes
          // with the page's own data requests.
          const fetchOffline=()=>void apiRequest<MetadataPublicationResponse>('/metadata/offline-publication')
            .then(publication=>saveVerifiedMetadata(
              {tenantId,userId},publication.content,publication.publication))
            .catch((cause:unknown)=>setToast('Offline metadata publication unavailable: '
              +(cause instanceof Error?cause.message:String(cause))));
          const idle=(globalThis as {requestIdleCallback?:(run:()=>void,options?:{timeout:number})=>number}).requestIdleCallback;
          window.setTimeout(()=>idle?idle(fetchOffline,{timeout:10_000}):fetchOffline(),15_000);
        }
        if (failures.length) setToast(`Some metadata could not load: ${failures.join('; ')}`);
      } catch (error) {
        // 401 / session expiry just returns to Login via metadrive:session-expired —
        // don't spam a "Metadata API unavailable" toast for a normal logged-out state.
        const message = error instanceof Error ? error.message : String(error);
        if (!isAuthErrorMessage(message)) {
          setMetadataLoadError(message);
          setToast(`Metadata API unavailable: ${message}`);
        }
      } finally {
        // Resolved even on failure so a failed identity call ends in the explicit
        // access message (fail closed) instead of an endless "checking" state.
        setSessionPermissionsLoaded(true);
        setMetadataLoaded(true);
        setAdvancedMetadataLoaded(true);
      }
    };
    void loadMetadata();
  }, [appOnly]);
}
