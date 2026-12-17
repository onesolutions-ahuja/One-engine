import type { WorkspaceId } from '../../metadata/Definitions/metadata';
import {renamedAppId,shortAppEntry} from './shortAppEntry';
export {renamedAppId};
import {standaloneEntryForAppId} from '../Standalone/standaloneEntries';


export const objectSettings = [
  'Details',
  'Schema Builder',
  'Global Value Sets',
  'Custom Labels',
  'Custom Metadata Types',
  'Custom Settings',
  'Fields & Relationships',
  'Validation Rules',
  'Business Automations',
  'Matching Rules',
  'Lightning Record Pages',
  'Buttons, Links, and Actions',
  'Compact Layouts',
  'Custom Tab',
  'Field Sets',
  'Object Limits',
  'Record Types',
  'Related Lookup Filters',
  'Search Layouts',
  'List View Button Layout'
];

const settingRouteNames: Record<string, string> = {
  'Schema Builder': 'SchemaBuilder',
  'Global Value Sets': 'GlobalValueSets',
  'Custom Labels': 'CustomLabels',
  'Custom Metadata Types': 'CustomMetadataTypes',
  'Custom Settings': 'CustomSettings',
  'Fields & Relationships': 'FieldsAndRelationships',
  'Validation Rules': 'ValidationRules',
  'Business Automations': 'BusinessAutomations',
  'Matching Rules': 'MatchingRules',
  'Page Layouts': 'PageLayouts',
  'Lightning Record Pages': 'LightningRecordPages',
  'Buttons, Links, and Actions': 'ButtonsLinksAndActions',
  'Compact Layouts': 'CompactLayouts',
  'Custom Tab': 'CustomTab',
  'Field Sets': 'FieldSets',
  'Object Limits': 'ObjectLimits',
  'Record Types': 'RecordTypes',
  'Related Lookup Filters': 'RelatedLookupFilters',
  'Search Layouts': 'SearchLayouts',
  'List View Button Layout': 'ListViewButtonLayout'
};

export const recordPageLayoutVariants = ['Mobile', 'Desktop', 'Tablet', 'Custom'] as const;

export function settingFromRoute(value: string): string {
  // Existing bookmarked Page Layouts links now open the unified Record Pages editor.
  if (value === 'PageLayouts' || value === 'Page Layouts') return 'Lightning Record Pages';
  return Object.entries(settingRouteNames).find(([, routeName]) => routeName === value)?.[0]
    ?? (objectSettings.includes(value) ? value : 'Details');
}

export function settingToRoute(value: string): string {
  if (value === 'Page Layouts') return 'LightningRecordPages';
  return settingRouteNames[value] ?? value.replace(/[^A-Za-z0-9]/g, '');
}
export type AppRoute =
  | { kind: 'setup'; workspace: WorkspaceId; objectApiName?: string; setting?: string; resourceApiName?: string; resourceId?: string; dashboardView?: boolean;
      /** Page Builder opened for a whole app (from App Manager): /page-builder/app/<appId>/<page>/<layout>. */
      appId?: string }
  | { kind: 'app-home'; appId: string }
  | { kind: 'app-page'; appId: string; pageApiName: string }
  | { kind: 'route-alias'; appId: string; slug: string }
  | { kind: 'record-list'; objectApiName: string; appId?: string; relatedCreation?: {sourceObjectApi: string; sourceRecordId: string; actionId: string}; globalCreation?: {actionId: string} }
  | { kind: 'record-detail'; objectApiName: string; recordId: string; appId?: string };

export function parseAppRoute(pathname: string, search = ''): AppRoute {
  // Under the node test runner there is no Vite env; the app is served at root there.
  const basePath = (import.meta.env?.BASE_URL ?? '').replace(/\/$/, '');
  if (basePath && pathname.startsWith(basePath + '/')) pathname = pathname.slice(basePath.length);
  const pathSegments = pathname.split('/').filter(Boolean);
  const segments = pathSegments[0] === 'une' ? pathSegments.slice(1) : [];
  const appId = renamedAppId(new URLSearchParams(search).get('appId') || 'Records');
  // Single-segment tenant application routes are resolved through shared metadata.
  // The authenticated app runtime still enforces tenant licence, installation and RBAC.
  const shortEntry=shortAppEntry(pathname);
  if(shortEntry){
   // A canonical address (/quidtill) names no page in its path, so a window that must
   // reopen on one page after a refresh (SCREEN second/new, a paired display, a guest
   // tablet) carries it as ?page=. Normal in-app navigation stays just /quidtill.
   const page=new URLSearchParams(search).get('page');
   return page&&/^[A-Za-z][A-Za-z0-9_]*$/.test(page)
    ?{kind:'app-page',appId:shortEntry,pageApiName:page}
    :{kind:'app-home',appId:shortEntry};
  }
  // A Go app lives at /s/<app>, lower case: a full page load to that address opens
  // it in the app shell (a frame at this address, like any published app), never in
  // the Setup workspace. The frame's source is the build's hash address; the outer
  // address stays /s/<app> and never gains a hash.
  if (pathSegments[0] === 's' && pathSegments[1] && pathSegments.length === 2) {
    const appId = decodeURIComponent(pathSegments[1]).toUpperCase();
    if (/^[A-Z][A-Z0-9_]*_GO$/.test(appId) && pathSegments[1] === appId.toLowerCase()) {
      const page = new URLSearchParams(search).get('page');
      return page && /^[A-Za-z][A-Za-z0-9_]*$/.test(page)
        ? { kind: 'app-page', appId, pageApiName: page }
        : { kind: 'app-home', appId };
    }
  }
  try {
    if (segments.length === 3 && segments[0] === 'apps' && segments[2] === 'home') {
      return { kind: 'app-home', appId: renamedAppId(decodeURIComponent(segments[1])) };
    }
    if (segments.length === 4 && segments[0] === 'apps' && segments[2] === 'routes') {
      return { kind: 'route-alias', appId: renamedAppId(decodeURIComponent(segments[1])), slug: decodeURIComponent(segments[3]) };
    }
    if (segments.length === 4 && segments[0] === 'apps' && segments[2] === 'pages') {
      return { kind: 'app-page', appId: renamedAppId(decodeURIComponent(segments[1])), pageApiName: decodeURIComponent(segments[3]) };
    }
    if (segments[0] === 'setup') {
      const workspace = decodeURIComponent(segments[1] ?? 'home') as WorkspaceId | 'connector-settings';
      const validWorkspaces: WorkspaceId[] = ['home', 'object-manager', 'data-loader', 'page-builder', 'flow-builder', 'flow-interviews', 'scheduled-actions', 'scheduled-flows', 'flow-logs', 'automation-settings', 'app-manager', 'app-exchange', 'named-credentials', 'company-settings', 'tenant-management', 'rbac'];
      if (workspace === 'connector-settings') return { kind: 'setup', workspace: 'named-credentials' };
      if (!validWorkspaces.includes(workspace)) return { kind: 'setup', workspace: 'home' };
      if (workspace === 'object-manager') {
        return {
          kind: 'setup',
          workspace,
          ...(segments[2] ? { objectApiName: decodeURIComponent(segments[2]) } : {}),
          ...(segments[3] ? { setting: settingFromRoute(decodeURIComponent(segments[3])) } : {}),
          ...(segments[4] ? { resourceApiName: decodeURIComponent(segments[4]) } : {}),
          ...(segments[3] && settingFromRoute(decodeURIComponent(segments[3])) === 'Lightning Record Pages'
            && segments[4] && segments[5]
            && recordPageLayoutVariants.some(variant => variant === decodeURIComponent(segments[5]))
            ? { resourceId: decodeURIComponent(segments[5]) } : {})
        };
      }
      if (workspace === 'page-builder' && segments[2] === 'app' && segments[3]) {
        return {
          kind: 'setup', workspace, appId: renamedAppId(decodeURIComponent(segments[3])),
          ...(segments[4] ? { resourceApiName: decodeURIComponent(segments[4]) } : {}),
          ...(segments[4] && segments[5] ? { resourceId: decodeURIComponent(segments[5]) } : {})
        };
      }
      if (segments[2]) {
        return {
          kind: 'setup',
          workspace,
          resourceApiName: decodeURIComponent(segments[2]),
          ...(segments[3] ? { resourceId: decodeURIComponent(segments[3]) } : {})
        };
      }
      return { kind: 'setup', workspace };
    }
    if (segments.length === 3 && segments[0] === 'o' && segments[2] === 'list') {
      const params=new URLSearchParams(search);
      const sourceObjectApi=params.get('sourceObjectApi'),sourceRecordId=params.get('sourceRecordId'),
        actionId=params.get('quickActionId');
      const relatedCreation=sourceObjectApi&&sourceRecordId&&actionId
        &&/^[A-Za-z][A-Za-z0-9_]*$/.test(sourceObjectApi)
        &&/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(sourceRecordId)
        &&/^[A-Za-z][A-Za-z0-9_-]*$/.test(actionId)
        ?{sourceObjectApi,sourceRecordId,actionId}:undefined;
      const globalActionId=params.get('globalActionId');
      const globalCreation=globalActionId&&/^[A-Za-z][A-Za-z0-9_-]*$/.test(globalActionId)
        ?{actionId:globalActionId}:undefined;
      return { kind:'record-list',objectApiName:decodeURIComponent(segments[1]),appId,
        ...(relatedCreation?{relatedCreation}:{}),...(globalCreation?{globalCreation}:{}) };
    }
    if (segments.length === 4 && segments[0] === 'r' && segments[3] === 'view') {
      return {
        kind: 'record-detail',
        objectApiName: decodeURIComponent(segments[1]),
        recordId: decodeURIComponent(segments[2]),
        appId
      };
    }
  } catch {
    return { kind: 'setup', workspace: 'home' };
  }
  return { kind: 'setup', workspace: 'home' };
}

/** A Go app ("<APP>_GO", quidtill -> QUIDTILL_GO) lives at one address, /s/<app>,
 *  lower case. It never changes: a Go app is opened by a full page load to /s/<app>,
 *  never through the workspace's /une/apps/<APP>/home address. The app shell opens
 *  it in a frame at /s/<app>; the frame's source is the build's hash address, but
 *  the outer address stays /s/<app> and never gains a hash. */
export const isGoAppId = (appId: string): boolean => /_GO$/i.test(appId);
export const goAppPath = (appId: string): string => '/s/' + encodeURIComponent(appId.toLowerCase());

export function appRoutePath(route: AppRoute): string {
  const path = appRoutePathWithoutBase(route);
  const basePath = (import.meta.env?.BASE_URL ?? '').replace(/\/$/, '');
  return basePath + path;
}

export function appRoutePathWithoutBase(route: AppRoute): string {
  if (route.kind === 'setup') {
    const segments = ['/une/setup', encodeURIComponent(route.workspace)];
    if (route.workspace === 'object-manager') {
      if (route.objectApiName) segments.push(encodeURIComponent(route.objectApiName));
      if (route.setting) segments.push(encodeURIComponent(settingToRoute(route.setting)));
      if ((route.setting === 'Lightning Record Pages' || route.setting === 'Fields & Relationships') && route.resourceApiName) {
        segments.push(encodeURIComponent(route.resourceApiName));
        if (route.resourceId && recordPageLayoutVariants.some(variant => variant === route.resourceId))
          segments.push(encodeURIComponent(route.resourceId));
      }
    } else if (route.workspace === 'page-builder' && route.appId) {
      segments.push('app', encodeURIComponent(renamedAppId(route.appId)));
      if (route.resourceApiName) segments.push(encodeURIComponent(route.resourceApiName));
      if (route.resourceApiName && route.resourceId) segments.push(encodeURIComponent(route.resourceId));
    } else if (route.resourceApiName) {
      segments.push(encodeURIComponent(route.resourceApiName));
      if (route.resourceId) segments.push(encodeURIComponent(route.resourceId));
    }
    return segments.join('/');
  }
  if (route.kind === 'app-home') {
    if (renamedAppId(route.appId)==='quidtill') return '/quidtill';
    if (isGoAppId(route.appId)) return goAppPath(route.appId);
    const standalone=standaloneEntryForAppId(route.appId);
    return standalone?`/${standalone.slug}`:`/une/apps/${encodeURIComponent(route.appId)}/home`;
  }
  if (route.kind === 'app-page') {
    // Just /quidtill: the page name never goes in the address.
    if (renamedAppId(route.appId)==='quidtill') return '/quidtill';
    if (isGoAppId(route.appId)) return `${goAppPath(route.appId)}?page=${encodeURIComponent(route.pageApiName)}`;
    const standalone=standaloneEntryForAppId(route.appId);
    return standalone?`/${standalone.slug}?page=${encodeURIComponent(route.pageApiName)}`:
      `/une/apps/${encodeURIComponent(route.appId)}/pages/${encodeURIComponent(route.pageApiName)}`;
  }
  if (route.kind === 'route-alias') return `/une/apps/${encodeURIComponent(renamedAppId(route.appId))}/routes/${encodeURIComponent(route.slug)}`;
  if (route.kind === 'record-list') {
    const query = new URLSearchParams({ filterName: `All${route.objectApiName}s` });
    if (route.appId) query.set('appId', renamedAppId(route.appId));
    if (route.globalCreation) query.set('globalActionId',route.globalCreation.actionId);
    if (route.relatedCreation) {
      query.set('sourceObjectApi',route.relatedCreation.sourceObjectApi);
      query.set('sourceRecordId',route.relatedCreation.sourceRecordId);
      query.set('quickActionId',route.relatedCreation.actionId);
    }
    return `/une/o/${encodeURIComponent(route.objectApiName)}/list?${query.toString()}`;
  }
  if (route.kind === 'record-detail') {
    const path = `/une/r/${encodeURIComponent(route.objectApiName)}/${encodeURIComponent(route.recordId)}/view`;
    return route.appId ? `${path}?${new URLSearchParams({ appId: renamedAppId(route.appId) }).toString()}` : path;
  }
  return '/une/setup/home';
}

/** The address a NEW window (or a reload) opens a route at, so it lands on the same
 *  page again. In-app navigation uses appRoutePath (just /quidtill, no page name);
 *  a fresh window has no in-app state, so a canonical address must carry ?page= or
 *  it reopens on the app's start page. Other addresses already name their page. */
export function appRoutePathForWindow(route: AppRoute): string {
  const path = appRoutePath(route);
  if (route.kind !== 'app-page') return path;
  const url = new URL(path, 'https://placeholder.invalid');
  if (url.searchParams.get('page') === route.pageApiName
    || url.pathname.endsWith('/pages/' + encodeURIComponent(route.pageApiName))) return path;
  url.searchParams.set('page', route.pageApiName);
  return url.pathname + url.search;
}

/** A second screen opened by SCREEN(Page,"second") carries ?mirror= (the till it follows) and
 * ?screenSession= (the till's page session). The page reads them after the address is tidied,
 * so tidying must keep them or the customer display opens blank. */
export function keepScreenParams(path:string,search:string):string{
 const from=new URLSearchParams(search);
 const kept=new URLSearchParams();
 // ?page= on a canonical address (/quidtill?page=…): the page this window opened on
 // (SCREEN second/new, paired display, guest). Tidying it away would send a refresh
 // to the app's start page. Only on a single-segment app address, never in Setup.
 const page=from.get('page');
 const segments=path.split('?')[0].split('/').filter(Boolean);
 if(page&&/^[A-Za-z][A-Za-z0-9_]*$/.test(page)&&segments[0]!=='une'
  &&shortAppEntry('/'+(segments.at(-1)??'')))kept.set('page',page);
 for(const name of ['mirror','screenSession']){
   const value=from.get(name);
   if(value&&/^[A-Za-z0-9_-]{16,128}$/.test(value))kept.set(name,value);
 }
 // ?tab=MultiPage:n: the MultiPage tab this window opens on (SCREEN(page, second, MultiPage, n)).
 const tabs=from.getAll('tab').filter(value=>/^[A-Za-z][A-Za-z0-9_]{0,99}:\d{1,4}$/.test(value));
 if(!kept.size&&!tabs.length)return path;
 const url=new URL(path,'https://placeholder.invalid');
 kept.forEach((value,name)=>url.searchParams.set(name,value));
 for(const tab of tabs)url.searchParams.append('tab',tab);
 return url.pathname+url.search;
}
