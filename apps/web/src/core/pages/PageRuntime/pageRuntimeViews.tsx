import ComponentPartFonts from '../../components/Properties/ComponentPartFonts';
import { componentFontStyle } from '../../components/Properties/fontChoices';
import {multiPageChildren} from './multiPageChildren';
import {nestedCanvasStyle} from '../TemplatePageRuntime/pageComponentLayout';
import {declarativeSource} from '../../../../../server/src/expression-engine/PageReferences.js';
import {readLocal,writeLocal} from '../PageCompiler/localCopy';
import {useScreenTabs} from './multiPageScreens';
import {useTabGate} from './keptTabs';
import {keepsReady,notePopups,popupsIn} from './readyScreens';
import {withParentTabs} from './multiPageParents';
import {adjustNumberRecord,type AdjustNumberBinding} from '../PageRuntime/adjustNumberRecord';
import {runtimeComponentLabel} from './smartComponentLabel';
import {notConvertedAction} from '../PageCompiler/notConverted';
import {nextAccessibleTabIndex} from '../PageRuntime/tabKeyboardNavigation';
import {usePageCollectionFormula,namedCollectionRows} from '../PageRuntime/usePageCollectionFormula';
import {isRowIndependentFormula} from '../../../component-libraries/shared/formulaKinds.js';
import {pageStateDependencies,applyPageSelection,implicitPageStateKeys,changedPageStateNames,
  pageStateChangeIsRelevant} from './pageStateDependencies';
import { useFormFactor } from '../../workspace/Responsive/useFormFactor';
import {resolveMetadataProperties} from '../../metadata/Definitions/metadataReferences';
import {useFlowStateChannel} from '../../automation/FlowScreen/useFlowStateChannel';
import { presentPageRecords, type ChannelGrant } from '../../records/RecordWorkspace/recordPresentationAdapters';
import TemplatePageRuntimeLayout from '../TemplatePageRuntime/TemplatePageRuntimeLayout';
import { loadFlowScreenRecordPage, loadFlowScreenRecords, getAccessToken, currentSessionUserId } from '../../authentication/Client/authClient';
import {uploadTenantImageFile} from '../../builders/ComponentProperties/TenantMediaPicker';
import {shouldInvalidatePageComponent,pageComponentReadObjectNames,applySavedRecordMutations,
  type PageMutationDetail,type LoadedRecordListScope} from './pageMutationScope';
import {requestPageMediaAsset} from './pageMediaAssetCoalescer';
import { pageLayoutForRecord, compactLayoutForRecord, matchesLookupFilterGroup, relatedLookupFilterOperators, type RecordData } from '../../records/RecordWorkspace/recordMetadataUtils';
import { formatRecordValue, parseCsvImport } from '../../records/RecordWorkspace/recordCsvUtils';
import { initialScreenValues, screenFieldIsVisible } from '../../automation/FlowScreen/flowScreenRuntimeUtils';
import {resolveFlowOutputBindings,resolveStructuredFlowInput} from '../../automation/FlowScreen/flowInputBindings';
import { objectSettings, parseAppRoute, appRoutePath, type AppRoute } from '../../workspace/Navigation/appRouting';
import { NavigationLoadTime, resolveCurrentAppNavigation } from '../../workspace/Navigation/appNavigationView';
import { isStandalonePagePresentation, pageCanvasPresentationStyle } from './pageRuntimePresentation';
import { insertFlowElementAtPath } from '../../builders/FlowBuilder/flowInsertElement.mjs';
import {resolveSetupNavigation} from '../../platform/Workspace/platformSetupNavigation';
import {readVerifiedMetadata,saveVerifiedMetadata,type MetadataPublicationResponse} from '../../metadata/Cache/verifiedMetadataCache';
import { queueOfflineRecord, listOfflineRecords, markOfflineRecord, removeOfflineRecord,
  synchronizeOfflineRecords, type OfflineQueueOwner, type OfflineRecordItem, type OfflineRecordWrite } from '../../metadata/Cache/offlineRecordQueue';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { startTransition, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bell,
  Building2,
  BriefcaseBusiness,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  ClipboardList,
  ClipboardPaste,
  Command,
  Copy,
  Database,
  Ellipsis,
  ExternalLink,
  Eye,
  EyeOff,
  Lock,
  Unlock,
  FileText,
  Filter,
  GripVertical,
  Grid2X2,
  ListFilter,
  Maximize2,
  Monitor,
  MoreHorizontal,
  Pencil,
  Plus,
  Puzzle,
  Smartphone,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Scissors,
  Settings2,
  SlidersHorizontal,
  Star,
  Undo2,
  Redo2,
  Trash2,
  Tablet,
  UsersRound,
  X,
  Workflow,
  Wifi,
  WifiOff,
  PanelLeft,
  PanelRight
} from 'lucide-react';
import RegisteredComponent,{preloadComponentRenderers} from '../../components/RegisteredComponent/RegisteredComponent';
const RevolutEmbeddedCheckout=React.lazy(()=>import('./RevolutEmbeddedCheckout'));
import { findRegisteredComponent } from '../../components/Registry/componentRegistryLookup';
import PageRouteDirectory from '../PageRouteDirectory/PageRouteDirectory';
import { isComponentVisible } from '../../components/Properties/componentVisibility';
import {behaviorValidation,behaviorAction,behaviorAppearance,behaviorInteractions,behaviorTabs,behaviorTabForChild,pageBehaviors} from './pageBehaviorRuntime';
import { canNestComponent, componentVisualStyle, directChildren, isLayoutType, isDescendantOf, layoutTypes } from '../TemplatePageRuntime/pageComponentLayout';
import { isCanvasLocked, wrapCanvasComponent, ungroupCanvasComponent } from '../../builders/PageBuilder/canvasInteractions';
import { filterPageComponentRecords, pageComponentRecordQuery, bindPageStateProperties, needsMetadataComponentRuntime, resolvePageStatePath, activePageRecordFilters,collectionRecordFilterFormula} from './pageComponentBindings';
import {scopedFieldAllows} from './fieldScopedRecordFilters';
import {resolveSmartToggleFieldBinding,updateSmartToggleField} from './smartToggleFieldBinding';
import {usePageComponentRelatedScope} from '../PageRuntime/usePageSessionRelatedQuery';
import {filterRelatedRecords} from './filterRelatedRecords.mjs';
import {resolveMentionProperties,referencedMentionPaths,resolveComponentMentionRows} from '../../../component-libraries/shared/primitives/SmartFieldInput/smartFieldMentions';
import { explicitMentionRecordId, useRelationshipMentionContext } from '../../records/RecordFormDialog/useRelationshipMentionContext';
import { childrenOf, canNest, componentLayoutProps, neverEdited, hasPageComponentAppearance, pageAppearanceTarget, pageAppearanceStyleKeys, isLayoutContainer, rawLayoutParentId, reparentComponent, resolvePageComponentStyle, type LayoutDevice } from '../TemplatePageRuntime/pageComponentLayout';
import {GlobalRecordSearch} from '../../../component-libraries/shared/primitives/GlobalRecordSearch/GlobalRecordSearch';
import '../TemplatePageRuntime/pageComponentAppearance.css';
import {RecordObjectPicker} from '../../../component-libraries/shared/primitives/RecordObjectPicker/RecordObjectPicker';
import {useDismissOnOutside} from '../../accessibility/Dismiss/useDismissOnOutside';
import { pageIsAvailableInApp } from './pageActionRouting';
import {executeOpenPageActionNode} from './OpenPageActionNode';
import ApprovalProcessManager from '../../automation/ApprovalProcessManager/ApprovalProcessManager';
import { standardPageComponents } from '../../components/Catalog/index';
import {StandardRecordList,StandardRichText,StandardFlowLauncher} from './StandardPageBlocks';
import {useViewportWidth} from '../../workspace/Responsive/useViewportWidth';
import ResponsivePageCanvas from './ResponsivePageCanvas';
import RuntimeComponentNotices from './RuntimeComponentNotices';
import { runtimeRightColumnStart, runtimeResponsiveComponentStyle, runtimeVerticalComponentStyle, runtimeMultiPageChildStyle } from './runtimeCanvasSizing';
const EmbeddedScreenFlow=React.lazy(()=>import('./EmbeddedScreenFlow'));
const InScreenFlowHost=React.lazy(()=>import('../../automation/InScreenFlowHost'));
const StandardApprovals=React.lazy(()=>import('./StandardApprovals'));
import { inspectPageDependencies } from './pageDependencies';
import { requestPageWithLayoutFallback } from './pageLayoutFallback';
import {CompiledPageProvider,MemoizedCompiledComponentNode,PageCodeFormulas} from '../PageCompiler/CompiledPageRuntime';
import {reportApiProps} from './pageReports';
import type {CompiledPage} from '../PageCompiler/compilePage';
import {issuedAppPageScript,type LoadedPageScript} from '../PageCompiler/serverPageScript';
import {preloadAppPageScript,primeAppPageScript,useAppPageScript} from '../PageCompiler/useAppPageScript';
import {appPackageComponentTypes,appPackagePage,hasAppPackage,loadAppPackage,subscribeAppPackage} from '../AppPackage/appPackage';
import {
  canvasDimensionsForOrientation,
  canvasBoundPosition,
  canvasOrientation,
  canvasScaleToFitWidth,
  canvasUnitsFromScreenDelta
} from './pageCanvas';
import {
  createComponentPreviewProps,
  getPageBuilderComponentCategories,
  pageBuilderPaletteCategories
} from '../../builders/PageBuilder/pageBuilderPalette';
import {
  defaultFlow,
  defaultLightningPage,
  defaultAccessControl,
  objectMetadata,
  setupShortcuts,
  workspaces,
  type ObjectMetadata,
  type FieldMetadata,
  type FieldSetMetadata,
  type PageLayoutMetadata,
  type PageLayoutCustomLinkMetadata,
  type CompactLayoutMetadata,
  type RecordTypeMetadata,
  type RelatedLookupFilterMetadata,
  type ObjectActionMetadata,
  type ObjectSettingsMetadata,
  type ProfileMetadata,
  type PageActivationAssignmentMetadata,
  type FlowDefinitionMetadata,
  type FlowExecutionLogMetadata,
  type FlowInterviewMetadata,
  type FlowElementMetadata,
  type FlowResourceMetadata,
  type FlowValidationMetadata,
  type PlatformEventMetadata,
  type LightningPageTemplate,
  type NamedCredentialMetadata,
  type EmailAlertMetadata,
  type CustomNotificationMetadata,
  type ApprovalRequestMetadata,
  type ApprovalProcessMetadata,
  type ApprovalProcessInput,
  type ConnectorProviderMetadata,
  type IntegrationConnectionMetadata,
  type LightningPageMetadata,
  type PageComponentMetadata,
  type LibraryComponentMetadata,
  type DashboardFilterMetadata,
  type DashboardMetadata,
  type DashboardFolderMetadata,
  type DashboardFolderInput,
  type DashboardTerritoryMetadata,
  type DashboardSubscription,
  type DashboardSubscriptionInput,
  type DashboardSnapshot,
  type ReportMetadata,
  type ReportBucketMetadata,
  type ReportFolderMetadata,
  type ReportFolderInput,
  type ReportRunMetadata,
  type ReportStandardFiltersMetadata,
  type ReportFilterMetadata,
  type ReportDateRange,
  type ReportDateGrouping,
  type ReportSummaryOperation,
  type ReportCrossFilterMetadata,
  type AccessControlMetadata,
  type CurrencySettingsMetadata,
  type LightningAppMetadata,
  type PermissionSetMetadata,
  type PermissionSetGroupMetadata,
  type PublicGroupMetadata,
  type QueueMetadata,
  type SharingRuleMetadata,
  type UserMetadata,
  type WorkspaceId
} from '../../metadata/Definitions/metadata';


// How many of its Object's rows a component needs, decided from its library
// definition (component.json "rows") and its authored properties, so any
// current or future component gets it without per-page work:
// - 'list'  : renders many records (grids, carts, tables, selectors...) or is
//             undeclared, which is the safe default.
// - 'first' : renders at most its first record and reads a row field.
// - 'none'  : renders at most its first record and reads no row field (e.g.
//             till totals built from SUMIFS). Loading 100 rows into each of 50
//             such boxes and redrawing them on every save cost ~0.5 s per tap.
// Their formulas refresh on writes through the page code (record sets and totals).
type RowNeed='none'|'first'|'list';
function componentRowNeed(rows:string|undefined,properties:Readonly<Record<string,unknown>>):RowNeed{
  if(rows!=='first')return 'list';
  if(properties.recordId||properties.collectionFormula||properties.recordPresenterApiName
    ||properties.filterFormula||properties.relatedFilterKey)return 'list';
  // Look inside nested settings too: an action formula (actionFlows.click.formula)
  // may use @recordId or a row field of the first record.
  const seen=new WeakSet<object>();
  const readsRow=(value:unknown,depth:number):boolean=>{
    if(depth>6||value===null||value===undefined)return false;
    if(typeof value==='string'){
      const text=value.trim();
      if(text.startsWith('='))return !isRowIndependentFormula(text);
      return /@[A-Za-z]|\{!/.test(text);
    }
    if(typeof value!=='object'||seen.has(value))return false;
    seen.add(value);
    return (Array.isArray(value)?value:Object.values(value)).some(child=>readsRow(child,depth+1));
  };
  for(const [key,value] of Object.entries(properties)){
    // Metadata the runtime merges in is not authored row usage.
    if(['objects','records','items','pageState'].includes(key))continue;
    if(readsRow(value,0))return 'first';
  }
  return 'none';
}
export function createPageRuntimeViews(apiRequest: <T>(path:string, init?:RequestInit) => Promise<T>) {
function MetadataBoundPageComponent({
  definition, component, objects, apps, pages, currentAppId, pageSessionKey, pageComponents, reports, availableFlows, formFactor, onNavigate, onLaunchFlow, disableActions = false, builderPreview = false, defaultObjectApiName = '', recordId = '', initialPageState, sessionIdOverride, children
}: {
  definition: LibraryComponentMetadata;
  component: PageComponentMetadata;
  objects: ObjectMetadata[];
  apps: LightningAppMetadata[];
  pages: LightningPageMetadata[];
  currentAppId: string;
  pageSessionKey: string;
  reports: ReportMetadata[];
  availableFlows: Array<Pick<FlowDefinitionMetadata, 'id' | 'apiName' | 'label' | 'flowType' | 'status'>>;
  formFactor: 'Desktop' | 'Tablet' | 'Phone';
  profileId?:string;
  onNavigate: (route: AppRoute) => void;
  onLaunchFlow: (flowApiName: string, inputs?: Record<string, unknown>, context?:{requestId?:string}) => void;
  disableActions?: boolean;
  /** Page Builder design canvas: lets the component show its builder-only aids
   * (area tags for click-to-style, data binding markers). Never set at runtime. */
  builderPreview?: boolean;
  defaultObjectApiName?: string;
  recordId?: string;
  initialPageState?:Record<string,unknown>;
  pageComponents?:readonly PageComponentMetadata[];
  sessionIdOverride?:string;
  children?: ReactNode;
}) {
  // Resolved once per metadata change, not on every redraw: downstream memos
  // (formula parsing, mention context, formula jobs) key on this identity.
  const properties = useMemo(()=>resolveMetadataProperties({...component.properties,
    objectApiName:component.properties.objectApiName||defaultObjectApiName},objects,availableFlows),
    [component.properties,defaultObjectApiName,objects,availableFlows]);
  const objectApiName = String(properties.objectApiName || defaultObjectApiName || '');
  const mentionRootObjectApiName = defaultObjectApiName || objectApiName;
  // An application-independent session can be referenced by configured Flows.
  const [sessionId, setSessionId] = useState(() => {
    if(sessionIdOverride)return sessionIdOverride;
    const key = 'metadrive-page-session:' + pageSessionKey;
    try {
      let value = window.sessionStorage.getItem(key);
      if (!value) {
        value = crypto.randomUUID();
        window.sessionStorage.setItem(key, value);
      }
      return value;
    } catch {
      return crypto.randomUUID();
    }
  });
  // Generic, page-scoped visual state for metadata-configured local actions.
  // Never grants data permissions or persists cross-tenant information.
  const [pageState, setVisiblePageState] = useState<Record<string, unknown>>(()=>initialPageState??{});
  // Every component keeps the full page state, but only redraws when a changed
  // key is one it can read. One unrelated state write used to redraw all
  // components on the page (about 2 s of browser work on a 56-component page).
  const fullPageState=useRef<Record<string,unknown>>(pageState);
  const setPageState=useCallback((next:Record<string,unknown>)=>{
    fullPageState.current=next;setVisiblePageState(next);
  },[]);
  const stateReadText=useMemo(()=>JSON.stringify(component.properties??{}),[component.properties]);
  const implicitStateKeys=useMemo(()=>new Set(implicitPageStateKeys(
    objects.find(item=>item.apiName===String(component.properties.objectApiName||defaultObjectApiName||''))?.fields??[])),
    [objects,component.properties.objectApiName,defaultObjectApiName]);
  const stateRelevance=useRef({stateReadText,implicitStateKeys});
  stateRelevance.current={stateReadText,implicitStateKeys};
  const applyPageStateChange=useCallback((change:Parameters<typeof applyPageSelection>[1],
    dependencies:Parameters<typeof applyPageSelection>[2])=>{
    const previous=fullPageState.current;
    const next=applyPageSelection(previous,change,dependencies);
    if(next===previous)return;
    fullPageState.current=next;
    const {stateReadText:text,implicitStateKeys:implicit}=stateRelevance.current;
    if(pageStateChangeIsRelevant(text,implicit,[change.key,...changedPageStateNames(previous,next)]))
      setVisiblePageState(next);
  },[]);
  const stateDependencies=useMemo(()=>pageStateDependencies(pageComponents??[component]),[pageComponents,component]);
  const pendingFlowOutputs=useRef(new Map<string,{flowApiName:string;mappings:Record<string,unknown>}>());
  // Reset page state only when the page session changes, never on a redraw.
  useEffect(() => {
    setPageState(initialPageState??{});
    if(sessionIdOverride)setSessionId(sessionIdOverride);
  },[pageSessionKey,sessionIdOverride]);
  useEffect(() => {
    const sync = (event: Event) => {
      const detail=(event as CustomEvent<{pageSessionKey:string;key:string;value:unknown}>).detail;
      if(detail?.pageSessionKey !== pageSessionKey || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(detail.key))return;
      applyPageStateChange({kind:'state',key:detail.key,value:detail.value},stateDependencies);
    };
    const select=(event:Event)=>{
      const detail=(event as CustomEvent<{pageSessionKey:string;name:string;value:Record<string,unknown>}>).detail;
      if(detail?.pageSessionKey!==pageSessionKey||
        !/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(detail.name))return;
      applyPageStateChange({kind:'collection',key:detail.name,value:detail.value},stateDependencies);
    };
    window.addEventListener('metadrive:page-local-state',sync);
    window.addEventListener('metadrive:page-collection-selected',select);
    return ()=>{window.removeEventListener('metadrive:page-local-state',sync);
      window.removeEventListener('metadrive:page-collection-selected',select)};
  },[pageSessionKey,sessionIdOverride,stateDependencies]);
  useEffect(()=>{
    const complete=(event:Event)=>{
      const detail=(event as CustomEvent<{requestId?:string;flowApiName?:string;outputs?:Record<string,unknown>}>).detail;
      if(typeof detail?.requestId!=='string'||typeof detail.flowApiName!=='string')return;
      const pending=pendingFlowOutputs.current.get(detail.requestId);
      if(!pending||pending.flowApiName!==detail.flowApiName)return;
      pendingFlowOutputs.current.delete(detail.requestId);
      try{
        const outputs=detail.outputs&&typeof detail.outputs==='object'&&!Array.isArray(detail.outputs)
          ?detail.outputs:{};
        for(const item of resolveFlowOutputBindings(outputs,pending.mappings))
          window.dispatchEvent(new CustomEvent('metadrive:page-local-state',{
            detail:{pageSessionKey,key:item.key,value:item.value}
          }));
        window.dispatchEvent(new CustomEvent('metadrive:page-flow-mutated',{
          detail:{pageSessionKey,sessionId}
        }));
      }catch(error){
        setActionError(error instanceof Error?error.message:'Unable to apply Flow outputs');
      }
    };
    const fail=(event:Event)=>{
      const detail=(event as CustomEvent<{requestId?:string}>).detail;
      if(typeof detail?.requestId==='string')pendingFlowOutputs.current.delete(detail.requestId);
    };
    window.addEventListener('metadrive:flow-completed',complete);
    window.addEventListener('metadrive:flow-failed',fail);
    window.addEventListener('metadrive:flow-paused',fail);
    return ()=>{
      window.removeEventListener('metadrive:flow-completed',complete);
      window.removeEventListener('metadrive:flow-failed',fail);
      window.removeEventListener('metadrive:flow-paused',fail);
      pendingFlowOutputs.current.clear();
    };
  },[pageSessionKey]);
  const stateChannel = useFlowStateChannel(properties, sessionId, apiRequest, disableActions === true);
  const [records, setRecords] = useState<Record<string, unknown>[]>([]);
  const [recordsForQueryKey, setRecordsForQueryKey] = useState('');
  const [recordTotal,setRecordTotal]=useState(0);
  const [recordOffset,setRecordOffset]=useState(0);
  const [contactRecords, setContactRecords] = useState<Record<string, unknown>[]>([]);
  const [dataError, setDataError] = useState('');
  const [dataErrorForQueryKey, setDataErrorForQueryKey] = useState('');
  const [actionError, setActionError] = useState('');
  const [dataLoading, setDataLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [channelAccess, setChannelAccess] = useState<{userId: string;viewAll: boolean;grants: ChannelGrant[];eligibleAssignees: {id: string;name: string;channelAccountId: string}[]}>({
    userId: '', viewAll: false, grants: [], eligibleAssignees: []
  });
  const initializedSessions = useRef<Set<string>>(new Set());
  // Only components that READ a changed Object reload. A write to CartLine must not reload the
  // Product catalogue or categories. Unknown writes and session changes still refresh everything.
  const readObjectApiNames=useMemo(()=>pageComponentReadObjectNames(objectApiName,properties,objects),
    [objectApiName,properties,objects]);
  const rowNeed=useMemo(()=>componentRowNeed(definition?.rows,properties),[definition?.rows,properties]);
  const readsRows=rowNeed!=='none';
  const recordPageSize=rowNeed==='first'?1:100;
  const readObjectKey=JSON.stringify(readObjectApiNames);
  const loadedListRef=useRef<{rows:Record<string,unknown>[];scope:LoadedRecordListScope}|null>(null);
  useEffect(() => {
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<PageMutationDetail>).detail;
      if (!shouldInvalidatePageComponent(detail,pageSessionKey,sessionId,readObjectApiNames)) return;
      if (detail.sessionId && detail.sessionId !== sessionId) {
        setSessionId(detail.sessionId);
        setPageState({});
        setRevision(value => value + 1);
        return;
      }
      // Till speed: put the saved row straight into a list already on screen
      // (cart lines) instead of re-querying it. Falls back to a refresh whenever
      // the outcome could differ from a fresh server read.
      if(!readsRows)return;
      const loaded=loadedListRef.current;
      const patched=loaded?applySavedRecordMutations(loaded.rows,objectApiName,detail,loaded.scope):null;
      if(patched){
        lastRecordsJson.current='';
        setRecords(patched.records);
        setRecordTotal(patched.total);
        return;
      }
      // A prediction this list cannot show exactly is skipped: the real save
      // follows within one round trip and refreshes it then.
      if(detail?.optimistic)return;
      setRevision(value => value + 1);
    };
    window.addEventListener('metadrive:page-flow-mutated', sync);
    return () => window.removeEventListener('metadrive:page-flow-mutated', sync);
  }, [pageSessionKey, sessionId, readObjectKey, readsRows]);
  const fields = objects.find((item) => item.apiName === objectApiName)?.fields ?? [];
  const selectedRecordFilters=activePageRecordFilters(properties);
 const collectionPredicate=collectionRecordFilterFormula(properties,objectApiName,fields);
 const combinedRecordFormula=collectionPredicate
  ?selectedRecordFilters.formula? 'AND('+String(selectedRecordFilters.formula)+','+collectionPredicate+')'
   :collectionPredicate:selectedRecordFilters.formula;
  const recordQuery=pageComponentRecordQuery(selectedRecordFilters.filters,fields,{pageState,recordId,sessionId},properties.filterLogic==='OR'?'OR':'AND',combinedRecordFormula);
  const relatedKey=String(properties.relatedFilterKey??'');
  const {relatedQuery,relatedField,parentId:selectedId}=usePageComponentRelatedScope(
    properties,component.type,fields,objects,pageState,sessionId,revision,
    loadFlowScreenRecordPage,relatedKey?pageState[relatedKey]:undefined,disableActions);
  const recordQueryKey=JSON.stringify([recordQuery,relatedQuery]);
  loadedListRef.current=recordsForQueryKey===recordQueryKey&&!dataLoading?{rows:records,scope:{
    total:recordTotal,offset:recordOffset,pageSize:recordPageSize,readObjectApiNames,
    relatedFilter:relatedQuery.filter,filters:recordQuery.filters,
    hasUnpredictableFilter:Boolean(recordQuery.blocked||relatedQuery.blocked||
      (recordQuery.filter&&!recordQuery.serverFilterable)||
      (recordQuery.filters?.length&&recordQuery.filterLogic&&!/^\(?1\)?$/.test(recordQuery.filterLogic))||
      properties.collectionFormula||properties.recordPresenterApiName||properties.liveRefreshEnabled)
  }}:null;
  useEffect(()=>setRecordOffset(0),[objectApiName,recordQueryKey]);
  const lastRecordRequestKey=useRef('');
  const lastRecordsJson=useRef('');
  useEffect(() => {
    let active = true;
    let requestId = 0;
    let pending = false;
    // A refresh of the SAME query (a write elsewhere bumped revision) keeps the
    // current rows on screen until the new page arrives: no blank flash, and
    // row formulas are not re-asked for rows that did not change.
    const requestKey=JSON.stringify([objectApiName,recordQueryKey,recordOffset]);
    if(lastRecordRequestKey.current!==requestKey){
      lastRecordRequestKey.current=requestKey;
      setRecords([]);
      lastRecordsJson.current='';
      setRecordsForQueryKey('');
      setRecordTotal(0);
    }
    setDataError('');
    setDataErrorForQueryKey('');
    if (!objectApiName || !readsRows || recordQuery.blocked || relatedQuery.blocked) {
      setRecords([]);lastRecordsJson.current='';
      setRecordsForQueryKey('');
      setRecordTotal(0);
      setDataLoading(false);
      return () => { active = false; };
    }
    const refresh = async () => {
      if (pending || !active) return;
      pending = true;
      const request = ++requestId;
      try {
        const page=await loadFlowScreenRecordPage(objectApiName,{
          limit:recordPageSize,offset:recordOffset,
          filter:relatedQuery.filter??(recordQuery.serverFilterable?recordQuery.filter:undefined),
          filters:recordQuery.filters,filterLogic:recordQuery.filterLogic
        });
        if (active && request === requestId) {
          // An identical reload keeps the same rows object: no redraw.
          const json=JSON.stringify(page.records);
          if(json!==lastRecordsJson.current){lastRecordsJson.current=json;setRecords(page.records);}
          setRecordTotal(page.total);
          setRecordsForQueryKey(recordQueryKey);
          setDataError('');
          setDataErrorForQueryKey('');
        }
      } catch (reason) {
        if (active && request === requestId) {
          setDataError(reason instanceof Error ? reason.message : 'Unable to load records');
          setDataErrorForQueryKey(recordQueryKey);
        }
      } finally {
        pending = false;
        if (active && request === requestId) setDataLoading(false);
      }
    };
    setDataLoading(true);
    void refresh();
    // The shared Object API remains the RBAC-enforced read source. Poll only
    // live conversation presenters, and only while the document is visible.
    const chatter = Boolean(properties.liveRefreshEnabled) && !disableActions;
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    if (chatter) {
      window.addEventListener('focus', onVisible);
      document.addEventListener('visibilitychange', onVisible);
    }
    const interval = chatter ? window.setInterval(onVisible, 5000) : undefined;
    return () => {
      active = false;
      ++requestId;
      if (interval !== undefined) window.clearInterval(interval);
      if (chatter) {
        window.removeEventListener('focus', onVisible);
        document.removeEventListener('visibilitychange', onVisible);
      }
    };
  }, [objectApiName, recordQueryKey, recordOffset, revision, properties.recordPresenterApiName, properties.liveRefreshEnabled, disableActions, readsRows]);
  useEffect(() => {
    setChannelAccess({userId:'',viewAll:false,grants:[],eligibleAssignees:[]});
    const accessPath=String(properties.channelAccessPath??'');
    if(!/^\/[A-Za-z0-9/_-]+$/.test(accessPath))return;
    let active = true;
    let requestNumber = 0;
    const loadAccess = () => {
      const request = ++requestNumber;
      void apiRequest<{userId:string;viewAll:boolean;grants:ChannelGrant[];eligibleAssignees:{id:string;name:string;channelAccountId:string}[]}>(accessPath)
        .then(value => {if (active && request === requestNumber) setChannelAccess(value);})
        .catch(() => {if (active && request === requestNumber) setChannelAccess({userId:'',viewAll:false,grants:[],eligibleAssignees:[]});});
    };
    loadAccess();
    // A channel assignment may be added while the inbox is open. Re-check on
    // return to this tab without polling or trusting client-supplied grants.
    const onFocus = () => loadAccess();
    const onVisibility = () => {if (document.visibilityState === 'visible') loadAccess();};
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    // Keep an already-open inbox in sync when an administrator assigns a
    // channel while the browser tab remains focused. The authenticated API
    // is the sole source of grants; polling never escalates permissions.
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') loadAccess();
    }, 20000);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [properties.channelAccessPath, properties.recordPresenterApiName, revision]);
  // Contacts are loaded through the same OneEngine record API and its RBAC checks.
  // The bound object is metadata-owned, never supplied by a browser caller.
  const contactsObjectApiName = typeof properties.contactsObjectApiName === 'string' ? properties.contactsObjectApiName : '';
  useEffect(() => {
    let active = true;
    setContactRecords([]);
    if (!contactsObjectApiName) return () => { active = false; };
    void loadFlowScreenRecords(contactsObjectApiName)
      .then(rows => { if (active) setContactRecords(rows); })
      .catch(() => { if (active) setContactRecords([]); });
    return () => { active = false; };
  }, [contactsObjectApiName, revision]);
  const contactChoices = contactRecords.map(row => ({
    id: String(row.Id ?? ''),
    name: String(row[String(properties.contactNameFieldApiName??'')]??''),
    phone: String(row[String(properties.contactPhoneFieldApiName??'')]??'')
  })).filter(contact => contact.id && contact.phone);
  // Data from the previous object/filter must not flash while the new query is pending.
  const currentQueryRecords = recordsForQueryKey === recordQueryKey ? records : [];
  const filteredRecords=recordQuery.filters?currentQueryRecords:filterPageComponentRecords(
    currentQueryRecords,selectedRecordFilters.filters,fields,{pageState,recordId,sessionId},properties.filterLogic==='OR'?'OR':'AND');
  const visibleRecords=relatedField?filterRelatedRecords(filteredRecords,selectedId,relatedField):filteredRecords;
  // Hydrate metadata-validated parent references on individual list rows.
  // Never turn a paged Grid/Table/Cart into a full-Object read.
  const namedSource=usePageCollectionFormula(properties.collectionFormula,properties,objects,
    objectApiName,visibleRecords,recordTotal,revision,pageState,sessionId,pageSessionKey,component.id);
  // A typed Collection replaces the component's queried rows. Hydrate lookup
  // references on that exact data source as well; otherwise CartLine rows from
  // a named collection render before Product.ImageUrl has been resolved.
  const dataCollection=properties.recordPresenterApiName?null:namedSource.collection;
  const dataCollectionRows=dataCollection?namedCollectionRows(dataCollection):null;
  const componentRows=dataCollectionRows??visibleRecords;
  const rowMentionRoot=objectApiName||dataCollection?.objectApiName||'';
  const rowMentionPaths=referencedMentionPaths(properties,objects,rowMentionRoot);
  const rowMentionKey=JSON.stringify([recordQueryKey,recordOffset,revision,rowMentionRoot,
    componentRows.map(row=>[row.Id,...rowMentionPaths.flatMap(path=>
     path.steps.map(step=>row[step.lookupField]))]),Object.entries(properties).filter(([,value])=>
     typeof value==='string'&&value.includes('@'))]);
  const [rowMentions,setRowMentions]=useState<{key:string;rows:Record<string,unknown>[]} |null>(null);
  useEffect(()=>{
   let active=true;
   setRowMentions(null);
   if(!rowMentionRoot||!componentRows.length||!rowMentionPaths.some(path=>path.steps.length))
    return()=>{active=false};
   const getRecord=async(target:string,id:string)=>{
    const result=await apiRequest<{record:Record<string,unknown>}>(
     '/records/'+encodeURIComponent(target)+'/'+encodeURIComponent(id));
    return result.record?.Id===id?result.record:undefined;
   };
   const getRecords=async(target:string,ids:readonly string[])=>
    (await loadFlowScreenRecordPage(target,{limit:100,filters:[{field:'Id',operator:'in',value:[...ids]}]})).records;
   void resolveComponentMentionRows(objects,rowMentionRoot,visibleRecords,dataCollectionRows,
    properties,getRecord,getRecords).then(rows=>{
     if(active)setRowMentions({key:rowMentionKey,rows});
    }).catch(()=>{if(active)setRowMentions(null)});
   return()=>{active=false};
  },[rowMentionKey,properties,objects,rowMentionRoot]);
  const displayRows=rowMentions?.key===rowMentionKey?rowMentions.rows:componentRows;
  const mentionContext = useRelationshipMentionContext(objects, mentionRootObjectApiName,
    recordId || explicitMentionRecordId(properties), properties, apiRequest, revision);
  const resolvedProperties = bindPageStateProperties(resolveMentionProperties(properties, mentionContext.records, mentionContext.fields, objects, mentionRootObjectApiName),pageState);
  // Mention resolution strips @Object.Field when no single record is loaded, which
  // turned SUM(@CartLine.Quantity) into SUM(). Keep any string property that still
  // references @Object.Field in its raw form so the formula engine receives it intact
  // (same guard as MetadataBoundPageComponent).
  const rowResolvedProperties = {...resolvedProperties,...Object.fromEntries(
    Object.entries(properties).filter(([,value])=>typeof value==='string'&&
      /@[A-Za-z][A-Za-z0-9_]*\.[A-Za-z]/.test(value)))};
  // Present the hydrated rows: raw rows would drop resolved lookup values (images).
  const presented = presentPageRecords(properties.recordPresenterApiName, properties.recordPresenterApiName?visibleRecords:displayRows, channelAccess, properties);
  // A record page already fetched its exact authorised record by ID. Use it
  // even when the record is beyond the first page of the Object list.
  const boundRecordId=recordId||explicitMentionRecordId(properties);
  const currentBoundRecord=mentionContext.records[objectApiName];
  const boundRows=boundRecordId&&currentBoundRecord?.Id===boundRecordId
    ?[currentBoundRecord]:visibleRecords;
  const toggleBinding=resolveSmartToggleFieldBinding(definition.apiName,properties,objectApiName,fields,
    boundRows,recordTotal,boundRecordId);
  const toggleCanWrite=Boolean(toggleBinding?.ready&&!disableActions&&
    behaviorAction(properties,'change',{formFactor})==='enabled');
  const changeBoundToggle=async(next:boolean)=>{
    if(!toggleBinding||!toggleCanWrite)throw new Error('Toggle field is not editable.');
    try{
      await updateSmartToggleField(apiRequest,objectApiName,toggleBinding,next);
      setActionError('');
      window.dispatchEvent(new CustomEvent('metadrive:page-flow-mutated',{
        detail:{pageSessionKey,sessionId,objectApiNames:[objectApiName]}
      }));
    }catch(error){setActionError(error instanceof Error?error.message:'Toggle update failed');throw error;}
  };
  const rawActions = properties.actionFlows;
  const actionFlows = rawActions && typeof rawActions === 'object' && !Array.isArray(rawActions)
    ? rawActions as Record<string, unknown> : {};
  const resolveInput = (raw: unknown, eventPayload: Record<string, unknown>): unknown => {
    const source=declarativeSource(raw);
    // Reusable, declarative input formatting. No arbitrary expressions or scripts.
    if (source && typeof source==='object' && !Array.isArray(source)) {
      const option=source as Record<string,unknown>;
      if(option.source==='ToNumber'||option.source==='ProjectRecords')
        return resolveStructuredFlowInput(option,candidate=>resolveInput(candidate,eventPayload));
      if(option.source==='FirstNonEmpty' && Array.isArray(option.values)
        && option.values.length>0 && option.values.length<=5){
        for(const candidate of option.values){
          const result=resolveInput(candidate,eventPayload);
          if(typeof result==='string' && result.trim())return result.trim();
        }
        return '';
      }
      if(option.source==='NormalizePhone'){
        const result=resolveInput(option.value,eventPayload);
        if(typeof result!=='string')return '';
        return result.replace(/[^0-9]/g,'');
      }
      return undefined;
    }
    if (source === '$session') return sessionId;
    if (typeof source === 'string' && source.startsWith('$state.')) {
      return resolvePageStatePath(pageState,source.slice(7));
    }
    if (source === '$event') return eventPayload;
    if (typeof source === 'string' && source.startsWith('$event.')) {
      return source.slice(7).split('.').reduce<unknown>((current, key) =>
        current && typeof current === 'object' && !['__proto__','prototype','constructor'].includes(key)
          ? (current as Record<string, unknown>)[key] : undefined, eventPayload);
    }
    if (typeof source === 'string' && source.startsWith('$record.')) {
      const fieldName = source.slice(8);
      return /^[A-Za-z][A-Za-z0-9_]*$/.test(fieldName) ? mentionContext.records[mentionRootObjectApiName]?.[fieldName] : undefined;
    }
    return source;
  };
  const onAction = async (action: { event: string; value?: unknown }) => {
    // Actions always see the latest page state, including keys this component
    // did not redraw for.
    const pageState=fullPageState.current;
    if (disableActions) throw new Error('Page Builder preview is read-only. Open the assigned app to test actions.');
    if(behaviorAction(properties,action.event,{formFactor})!=='enabled')
      throw new Error('This action is unavailable under the published Page rules.');
    const validationError=behaviorValidation(properties,action.event,{formFactor});
    if(validationError)throw new Error(validationError);
    window.dispatchEvent(new CustomEvent('metadrive:in-screen-action',{
      detail:{pageSessionKey,componentId:component.id,event:action.event,value:action.value}
    }));
    const hasInteraction=Array.isArray(pageBehaviors(properties)?.interactions)
      &&(pageBehaviors(properties)!.interactions as Array<{event?:unknown}>).some(item=>item?.event===action.event);
    if(hasInteraction)window.dispatchEvent(new CustomEvent('metadrive:page-component-interaction',{
      detail:{pageSessionKey,componentId:component.id,event:action.event,value:action.value}
    }));
    // Every authorised selection can update a named Collection without a Flow.
    const selectionPayload=action.value&&typeof action.value==='object'&&!Array.isArray(action.value)
      ?action.value as Record<string,unknown>:null;
    const selectedCollection=selectionPayload?.collectionName;
    if(action.event==='change'&&typeof selectedCollection==='string'
      &&/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(selectedCollection)){
      const record=selectionPayload?.record&&typeof selectionPayload.record==='object'&&!Array.isArray(selectionPayload.record)
        ?selectionPayload.record as Record<string,unknown>:{};
      window.dispatchEvent(new CustomEvent('metadrive:page-collection-selected',{detail:{
        pageSessionKey,name:selectedCollection,
        value:{Id:String(record.Id??selectionPayload?.value??''),Name:String(record.Name??''),
          Value:selectionPayload?.value??null,
          Field:typeof record.Field==='string'?record.Field:'',
          Criteria:typeof record.Criteria==='string'?record.Criteria:''}
      }}));
    }
    const config = actionFlows[action.event];
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      if(hasInteraction||selectedCollection)return {updated:true};
      throw new Error('No metadata event action is configured for "' + action.event + '".');
    }
    const binding = config as Record<string, unknown>;
    setActionError('');
    if(binding.actionType==='SetFilter'){
      const filterKey=String(binding.filterKey||'category');
      if(!/^[A-Za-z][A-Za-z0-9_]*$/.test(filterKey))throw new Error('Invalid filter key');
      const source=action.value&&typeof action.value==='object'&&!Array.isArray(action.value)
        ?action.value as Record<string,unknown>:{value:action.value};
      const value=String(source.value??source.label??'');
      window.dispatchEvent(new CustomEvent('metadrive:page-filter-selected',{detail:{
        pageSessionKey,filterKey,value,label:String(source.label??value),
        recordId:String(source.recordId??''),sourceObjectApiName:String(source.sourceObjectApiName??'')
      }}));return {selected:value};
    }
    if (binding.actionType === 'PageState') {
      const key=String(binding.stateKey??'');
      if(!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key))
        throw new Error('Page state action requires a valid metadata state key');
      const payload=action.value && typeof action.value==='object' && !Array.isArray(action.value)
        ? action.value as Record<string,unknown> : {value:action.value};
      const value=resolveInput(binding.value,payload);
      window.dispatchEvent(new CustomEvent('metadrive:page-local-state',{
        detail:{pageSessionKey,key,value}
      }));
      return {updated:true};
    }
    // Formula actions run only as page code; this path never evaluates formulas.
    if (binding.actionType === 'Formula') return notConvertedAction();
    if (binding.actionType === 'AdjustNumber') {
      const payload=action.value&&typeof action.value==='object'&&!Array.isArray(action.value)
        ?action.value as Record<string,unknown>:{value:action.value};
      const changes=await adjustNumberRecord(apiRequest,binding as unknown as AdjustNumberBinding,
        payload,pageState,objects,objectApiName);
      for(const change of changes)
        window.dispatchEvent(new CustomEvent('metadrive:page-local-state',{
          detail:{pageSessionKey,key:change.key,value:change.value}
        }));
      window.dispatchEvent(new CustomEvent('metadrive:page-flow-mutated',{
        detail:{pageSessionKey,sessionId,objectApiNames:[objectApiName]}
      }));
      return {updated:true};
    }
    if (binding.actionType === 'Navigate') {
      return executeOpenPageActionNode({binding,context:{
        objects,apps,pages,currentAppId,defaultObjectApiName:objectApiName
      },onNavigate});
    }
    const flowApiName = String(binding.flowApiName ?? '');
    const selected = availableFlows.find((flow) => flow.apiName === flowApiName);
    const flowType = selected?.flowType ?? binding.flowType;
    if (selected && selected.status !== 'Active') {
      throw new Error('Choose an active Flow for the "' + action.event + '" action in Page Builder.');
    }
    if (flowType !== 'Screen Flow' && flowType !== 'In-Screen Flow' && flowType !== 'Autolaunched Flow') {
      throw new Error('Configure an Autolaunched Flow for this standalone app action.');
    }
    const payload = action.value && typeof action.value === 'object' && !Array.isArray(action.value)
      ? action.value as Record<string, unknown> : { value: action.value };
    const inputs = Object.fromEntries(Object.entries(
      binding.inputs && typeof binding.inputs === 'object' && !Array.isArray(binding.inputs)
        ? binding.inputs as Record<string, unknown> : {}
    ).map(([key, source]) => [key, resolveInput(source, payload)]));
    // All validation is metadata-configured; the Flow and server remain authoritative.
    if(binding.inputRules && typeof binding.inputRules==='object' && !Array.isArray(binding.inputRules)){
      const rules=binding.inputRules as Record<string,unknown>;
      for(const [name,rule] of Object.entries(rules)){
        if(!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name))throw Error('Invalid input rule');
        const value=inputs[name];
        if(rule==='NonEmpty' && (typeof value!=='string'||!value.trim())){
          const message='Please provide '+name+'.';
          setActionError(message);throw Error(message);
        }
        if(rule==='E164' && (typeof value!=='string'||!/^[1-9][0-9]{6,14}$/.test(value))){
          const message='Enter a valid international phone number, including country code.';
          setActionError(message);throw Error(message);
        }
      }
    }
    if(binding.outputs!==undefined&&(!binding.outputs||typeof binding.outputs!=='object'||Array.isArray(binding.outputs)))
      throw new Error('Flow output mappings must be an object.');
    const outputMappings:Record<string,unknown>={};
    if(binding.outputs!==undefined)Object.assign(outputMappings,binding.outputs);
    resolveFlowOutputBindings({},outputMappings);
    setActionError('');
    if (['Screen Flow','In-Screen Flow'].includes(flowType)) {
      if (!selected) throw new Error('Screen Flow metadata is unavailable for this action.');
      const requestId=crypto.randomUUID();
      if(pendingFlowOutputs.current.size>=10)throw new Error('Too many pending Flow output mappings.');
      pendingFlowOutputs.current.set(requestId,{flowApiName,mappings:outputMappings});
      onLaunchFlow(flowApiName, inputs,{requestId});
      return { interviewStarted: true };
    }
    try {
      const response = await apiRequest<{ outputs?: Record<string, unknown>; interviewId?: string }>(
        '/flows/' + encodeURIComponent(flowApiName) + '/execute', {
          method: 'POST', body: JSON.stringify(inputs)
        });
      if (response.interviewId) throw new Error('This action was paused by a Flow Wait element.');
      const flowOutputs=response.outputs&&typeof response.outputs==='object'&&!Array.isArray(response.outputs)
        ?response.outputs:{};
      for(const item of resolveFlowOutputBindings(flowOutputs,outputMappings))
        window.dispatchEvent(new CustomEvent('metadrive:page-local-state',{
          detail:{pageSessionKey,key:item.key,value:item.value}
        }));
      let completedSessionId = sessionId;
      if (binding.resetSessionOnSuccess === true) {
        const key = 'metadrive-page-session:' + pageSessionKey;
        const newSession = crypto.randomUUID();
        try { window.sessionStorage.setItem(key, newSession); } catch { /* private session */ }
        completedSessionId = newSession;
        setSessionId(newSession);
      }
      if(binding.successState && typeof binding.successState==='object'
        && !Array.isArray(binding.successState)){
        for(const [key,value] of Object.entries(binding.successState as Record<string,unknown>)){
          if(!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) || !(
            value===null || ['string','number','boolean'].includes(typeof value)))continue;
          window.dispatchEvent(new CustomEvent('metadrive:page-local-state',{
            detail:{pageSessionKey,key,value}
          }));
        }
      }
      if (binding.mutatesData !== false) {
        setRevision((value) => value + 1);
        window.dispatchEvent(new CustomEvent('metadrive:page-flow-mutated', {
        detail: {pageSessionKey,sessionId: completedSessionId}
        }));
      }
      return {
        ...response,
        completed: typeof binding.successOutput === 'string'
          && response.outputs?.[binding.successOutput] === binding.successValue
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Flow action failed';
      setActionError(message);
      throw error;
    }
  };
  // Opt-in, generic Flow-output polling: never creates a second workflow engine or
  // queries unscoped business records. The normal Flow action path enforces RBAC.
  const liveFlowActionRef = useRef(onAction);
  liveFlowActionRef.current = onAction;
  useEffect(() => {
    if (disableActions || properties.liveFlowRefreshEnabled !== true) return;
    const raw = typeof properties.liveFlowRefreshEvents === 'string'
      ? properties.liveFlowRefreshEvents : 'refresh';
    const events = raw.split(',').map(key=>key.trim())
      .filter(key=>/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) && key!=='start'
        && Object.prototype.hasOwnProperty.call(actionFlows,key)).slice(0,3);
    if (!events.length) return;
    const configured=Number(properties.liveFlowRefreshIntervalMs);
    const interval=Number.isFinite(configured) ? Math.max(5000,Math.min(120000,configured)) : 15000;
    let active=true,working=false;
    const refresh=async()=>{
      if(!active || working || document.visibilityState!=='visible')return;
      working=true;
      try { for (const event of events) {
        if(!active || document.visibilityState!=='visible')break;
        await liveFlowActionRef.current({event,value:{}});
      }}catch(e){if(active)setActionError(e instanceof Error?e.message:'Unable to refresh this page');}
      finally{working=false;}
    };
    const timer=window.setInterval(()=>{void refresh();},interval);
    const onVisibility=()=>{if(document.visibilityState==='visible')void refresh();};
    document.addEventListener('visibilitychange',onVisibility);
    const onMutated=(event:Event)=>{
      const detail=(event as CustomEvent<{pageSessionKey?:string}>).detail;
      if(detail?.pageSessionKey===pageSessionKey)void refresh();
    };
    window.addEventListener('metadrive:page-flow-mutated',onMutated);
    return()=>{active=false;window.clearInterval(timer);
      document.removeEventListener('visibilitychange',onVisibility);
      window.removeEventListener('metadrive:page-flow-mutated',onMutated);};
  },[pageSessionKey,disableActions,properties.liveFlowRefreshEnabled,
    properties.liveFlowRefreshEvents,properties.liveFlowRefreshIntervalMs]);
  // Page Load (Code Editor (Page) > Load): each time this page opens.
  const pageLoaded = useRef(false);
  const openGate = useTabGate();
  const [openNow, setOpenNow] = useState(!openGate?.paused);
  // Built out of sight: Page Load and Start wait until the page opens.
  useEffect(() => openNow ? undefined : openGate?.subscribe(() => { if (!openGate.paused) setOpenNow(true); }), [openGate, openNow]);
  useEffect(() => {
    if (!openNow || disableActions || !actionFlows.pageLoad || pageLoaded.current) return;
    pageLoaded.current = true;
    void onAction({ event: 'pageLoad', value: {} }).catch(() => { pageLoaded.current = false; });
  }, [disableActions, openNow]);
  useEffect(() => {
    if (!openNow || disableActions || !actionFlows.start || initializedSessions.current.has(sessionId)) return;
    initializedSessions.current.add(sessionId);
    void onAction({ event: 'start', value: {} }).catch(() => {
      initializedSessions.current.delete(sessionId);
    });
  }, [sessionId, disableActions]);
  return <div style={definition.apiName==='smart_toggle'||(definition.apiName==='ui_image'&&Boolean(component.position))||(definition.apiName.startsWith('smart_')&&Boolean(component.position))
    ?{width:'100%',height:'100%',minHeight:0,minWidth:0}
    :properties.fillRegion===true?{height:'100%',minHeight:0,minWidth:0,display:'flex',flexDirection:'column'}:undefined}>
    <RuntimeComponentNotices actionError={actionError} clearActionError={()=>setActionError('')}
      placed={Boolean(component.position)}
      dataErrors={[dataError && dataErrorForQueryKey === recordQueryKey && dataError, namedSource.error]}/>
    <RegisteredComponent definition={definition} layoutTransparent
      // RegisteredComponent only trusts this host flag for builder mode; without it
      // builderPreview is reset to false and builder aids (area tags) never render.
      editorPreview={builderPreview===true&&disableActions} props={{
      ...rowResolvedProperties, ...componentLayoutProps(properties, formFactor),
      ...reportApiProps(definition.apiName,apiRequest,currentAppId),
      ...(definition.apiName.startsWith('smart_') && component.position
        ? {canvasFrameSized:true}:{}),
      label: runtimeComponentLabel(component, resolvedProperties.label),
      properties: rowResolvedProperties, objects, reports, flows: availableFlows, pageState, children,
      dataCollection,
      formulaCollectionSources:namedSource.formulaSources,namedCollections:namedSource.namedCollections,
      fieldAllowed:(key:string,row:Record<string,unknown>)=>scopedFieldAllows(
        properties.dataFieldFilters,key,row,fields,{pageState,recordId,sessionId}),
       pageSessionKey, componentId: component.id,
      device: formFactor, onNavigate, onLaunchFlow, onAction, actionError,
      disabled:behaviorAction(properties,'click',{formFactor})!=='enabled',
      // Shared, bounded, permission-scoped cache: the same image is fetched once, not once per
      // component per refresh.
      loadAsset: (id:string,width?:number) => requestPageMediaAsset<{contentType:string;contentBase64:string}>(
        apiRequest,id,getAccessToken()??'',width), viewRevision: revision,
      loadCompanySettings: () => apiRequest('/metadata/currencies'),
      uploadImage: (file:File) => uploadTenantImageFile(file),
      // Search is independent of the list's existing 100-row pagination.
      // Never widen unsupported/client-only filters into an unfiltered query.
      searchRecords: async (search:string) => {
        if(!objectApiName||recordQuery.blocked||relatedQuery.blocked||!recordQuery.serverFilterable)
          throw new Error('Search requires an Object with server-compatible filters');
        const page=await loadFlowScreenRecordPage(objectApiName,{
          limit:20,offset:0,search,searchPrefix:true,forceRefresh:true,
          filter:relatedQuery.filter??recordQuery.filter,
          filters:recordQuery.filters,filterLogic:recordQuery.filterLogic
        });
        return page.records;
      },
      onChange: (value: unknown) => {
        if (actionFlows.change || (Array.isArray(pageBehaviors(properties)?.interactions)
          &&(pageBehaviors(properties)!.interactions as Array<{event?:unknown}>).some(item=>item?.event==='change')))
          void onAction({ event: 'change', value }).catch(() => {});
      },
      // Background refresh of rows already shown is not a loading state (no spinner flash).
      loading: dataLoading && recordsForQueryKey !== recordQueryKey, sessionId, stateChannel,
      ...(builderPreview===true&&disableActions?{previewOnly:true,builderPreview:true}:{}),
      // Only bind scalar expressions when one authorised record is in scope.
      // Multi-row components resolve their per-row values inside their own renderer.
      ...(displayRows.length===1 ? {record:displayRows[0]} : {}),
      ...((objectApiName||dataCollectionRows) ? { records: displayRows } : {}),
      ...presented,
      // A typed collection is the Data Source; presenter defaults must not
      // replace the selected rows after lookup mentions have been hydrated.
      ...(!dataCollectionRows&&objectApiName ? {recordPagination:{
        limit:recordPageSize,offset:recordOffset,total:recordTotal,
        hasPrevious:recordOffset>0,hasNext:recordOffset+recordPageSize<recordTotal,
        available:recordQuery.serverFilterable
      }} : {}),
      ...(contactsObjectApiName ? {contactChoices} : {}),
      ...(toggleBinding?{toggleFieldBound:true,toggleFieldReady:toggleCanWrite,
        toggleFieldError:toggleBinding.error??'',
        value:toggleBinding.ready?toggleBinding.value:false,
        onBoundToggleChange:changeBoundToggle}:{})
    }} />
    {objectApiName&&rowNeed==='list'&&recordQuery.serverFilterable&&recordTotal>recordPageSize&&<nav
      className="records-pagination" aria-label={component.label+' record pages'}>
      <button type="button" className="btn" disabled={dataLoading||recordOffset===0}
        onClick={()=>setRecordOffset(offset=>Math.max(0,offset-recordPageSize))}>Previous</button>
      <span>{recordOffset+1}–{Math.min(recordOffset+recordPageSize,recordTotal)} of {recordTotal}</span>
      <button type="button" className="btn" disabled={dataLoading||recordOffset+recordPageSize>=recordTotal}
        onClick={()=>setRecordOffset(offset=>offset+recordPageSize)}>Next</button>
    </nav>}
    {objectApiName&&!recordQuery.serverFilterable&&recordTotal>recordPageSize&&<p role="status">
      Results are incomplete: this filter was applied only to the first 100 fetched records. Additional matches may exist; pagination is unavailable for this filter combination.
    </p>}
  </div>;
}

/** Scoped to the authenticated SetupApp instance, with bounded entries and TTL. */
type PageDefinitionCache = Map<string,{page:LightningPageMetadata;fetchedAt:number}>;
const PAGE_DEFINITION_CACHE_TTL_MS=30_000;
const PAGE_DEFINITION_CACHE_MAX=100;
function pageDefinitionCacheKey(appId:string,pageApiName:string|undefined,layout:string,viewportWidth:number):string{
  // Even Desktop requests can resolve to a width-targeted Custom page. The
  // profile is not part of the key: the server picks the page from the signed-in
  // user's own profile, so the profile arriving later must not fetch it again.
  // The cache itself belongs to one signed-in session.
  return JSON.stringify([appId,pageApiName??'__home__',layout,viewportWidth]);
}
function readPageDefinitionCache(cache:PageDefinitionCache,key:string):LightningPageMetadata|null{
  const hit=cache.get(key);
  return hit&&Date.now()-hit.fetchedAt<PAGE_DEFINITION_CACHE_TTL_MS?hit.page:null;
}
/** An expired entry is still shown while the page is checked again. */
function readStalePageDefinition(cache:PageDefinitionCache,key:string):LightningPageMetadata|null{
  return cache.get(key)?.page??null;
}
function appPageEndpoint(appId:string,pageApiName:string|undefined,inScreen:boolean,print:boolean,
  layout:string,viewportWidth:number):string{
  const app=encodeURIComponent(appId);
  return print && pageApiName
    ? `/apps/${app}/print-templates/${encodeURIComponent(pageApiName)}?formFactor=${layout}`
    : inScreen && pageApiName
    ? `/apps/${app}/in-screen-pages/${encodeURIComponent(pageApiName)}?formFactor=${layout}&viewportWidth=${viewportWidth}&script=1`
    : pageApiName
      ? `/apps/${app}/pages/${encodeURIComponent(pageApiName)}?formFactor=${layout}&viewportWidth=${viewportWidth}&script=1`
      : `/apps/${app}/home-page?formFactor=${layout}&viewportWidth=${viewportWidth}&script=1`;
}
/** Pages this page can open (navigation and the popups its formulas open with SCREEN),
 * fetched and converted in the background once it has loaded, with their components'
 * renderers, so opening them shows the next screen at once instead of a loading gap. */
const prefetchedPages=new WeakMap<PageDefinitionCache,Set<string>>();
function preloadPageRenderers(page:LightningPageMetadata,libraryComponents:readonly LibraryComponentMetadata[]):void{
  const types=[...new Set(page.components.map(item=>item.type).filter(type=>type.startsWith('Custom:')))];
  preloadComponentRenderers(types.map(type=>findRegisteredComponent(libraryComponents,type.slice('Custom:'.length),'page'))
    .filter((item):item is LibraryComponentMetadata=>Boolean(item)));
}
function prefetchLinkedPages(page:LightningPageMetadata,pages:readonly LightningPageMetadata[],appId:string,
  layout:string,viewportWidth:number,cache:PageDefinitionCache,navigationPageApiNames:readonly string[],
  libraryComponents:readonly LibraryComponentMetadata[],
  /** Already on this device (the app package holds it): nothing to fetch. */
  onDevice:(pageApiName:string,inScreen:boolean)=>boolean=()=>false,
  /** A published app (a till) keeps its first load light: whole pages load when they are opened. */
  popupsOnly=false):void{
  let text='';
  try{text=JSON.stringify(page.components);}catch{return;}
  const done=prefetchedPages.get(cache)??new Set<string>();
  prefetchedPages.set(cache,done);
  const word=(name:string)=>new RegExp('(^|[^A-Za-z0-9_])'+name+'([^A-Za-z0-9_]|$)').test(text);
  // Popups this page's own formulas open (e.g. Pay opens the payment popup) come first:
  // they are opened most often and are expected to appear at once. Other popups of the
  // app still load only when first opened, so they never compete with this page.
  const popups=pages.filter(item=>item.apiName!==page.apiName&&item.pageType==='In-Screen Page'&&word(item.apiName));
  const targets=[...popups,...popupsOnly?[]:pages.filter(item=>item.apiName!==page.apiName
    &&(item.pageType==='App Page'||item.pageType==='Home Page')
    &&(navigationPageApiNames.includes(item.apiName)||word(item.apiName)))]
    .filter(item=>!onDevice(item.apiName,item.pageType==='In-Screen Page')).slice(0,30);
  const queue=targets.map(item=>{
    const inScreen=item.pageType==='In-Screen Page';
    const key=pageDefinitionCacheKey(appId,inScreen?'window:'+item.apiName:item.apiName,layout,viewportWidth);
    return {item,inScreen,key};
  }).filter(entry=>{
    const ready=readPageDefinitionCache(cache,entry.key);
    if(ready&&entry.inScreen)preloadPageRenderers(ready,libraryComponents);
    return !done.has(entry.key)&&!ready;
  });
  // One at a time: this page's own reads and the user's taps always come first.
  let running=0;
  const next=()=>{
    while(running<1&&queue.length){
      const {item,inScreen,key}=queue.shift()!;
      done.add(key);running++;
      void apiRequest<{page:LightningPageMetadata|null;script?:unknown}>(
        appPageEndpoint(appId,item.apiName,inScreen,false,layout,viewportWidth)).then(payload=>{
        if(!payload.page)return;
        if(!readPageDefinitionCache(cache,key))writePageDefinitionCache(cache,key,payload.page);
        const stored=cache.get(key)?.page??payload.page;
        if(stored===payload.page)primeAppPageScript(stored,issuedAppPageScript(payload.script));
        preloadAppPageScript(apiRequest,appId,stored);
        if(inScreen)preloadPageRenderers(stored,libraryComponents);
      }).catch(()=>{done.delete(key);}).finally(()=>{running--;next();});
    }
  };
  next();
}
/** A tab's parts are worked out when the tab is drawn, not with every draw of its page. */
function DrawnWhenShown({draw}:{draw:()=>ReactNode}){return <>{draw()}</>;}
const sameValues=(a:Record<string,unknown>,b:Record<string,unknown>)=>{
  const names=Object.keys(a);
  return names.length===Object.keys(b).length&&names.every(name=>Object.is(a[name],b[name]));
};
/** A short wait shows nothing; only a wait that is noticeable says "Loading". */
function DelayedPageLoading(){
  const [visible,setVisible]=useState(false);
  useEffect(()=>{const timer=window.setTimeout(()=>setVisible(true),600);return()=>window.clearTimeout(timer);},[]);
  return <div className="records-page" aria-busy="true">{visible&&<div className="records-loading">Loading Lightning page…</div>}</div>;
}
/** Same definition as before: keep the old object so nothing on screen reloads. */
function samePageDefinition(a:LightningPageMetadata|null,b:LightningPageMetadata|null):boolean{
  if(!a||!b)return false;
  if(a===b)return true;
  try{return JSON.stringify(a)===JSON.stringify(b);}catch{return false;}
}
function writePageDefinitionCache(cache:PageDefinitionCache,key:string,page:LightningPageMetadata|null):void{
  if(!page)return;
  cache.delete(key);
  if(cache.size>=PAGE_DEFINITION_CACHE_MAX)cache.delete(cache.keys().next().value!);
  cache.set(key,{page,fetchedAt:Date.now()});
}
function usePageLayoutDevice(): LayoutDevice {
  // Share the shell's phone/portrait/landscape breakpoints. Avoid the old
  // 640/1024 off-by-one boundaries when loading published Tablet variants.
  return useFormFactor();
}

// A host redraw (page-state or layout change) must not redraw every component:
// each one redraws only when its own inputs or its own state change.
const MemoizedMetadataBoundPageComponent=React.memo(MetadataBoundPageComponent);
/** Page values the page frame itself reads (payment record, basket overlay). */
const layoutStateKeys=new Set(['recordId','basketOpen']);
function LightningAppRuntime({
  appId,
  pageApiName,
  objects,
  apps,
  pages,
  reports,
  libraryComponents,
  availableFlows,
  formFactor,
  profileId,
  pageDefinitionCache,
  onNavigate,
  onLaunchFlow,
  onStandaloneModeChange,
  inScreenPage=false,
  inScreenContext,
  instanceKey,
  printPreview,
  previewPage,
  previewLayoutDevice,
  compiledPage:compiledPageProp,
  compiledScript:compiledScriptProp,
  person,
  ahead=false,
  waiting=false,
  openTab,
  onBuilt
}: {
  appId: string;
  pageApiName?: string;
  objects: ObjectMetadata[];
  apps: LightningAppMetadata[];
  pages: LightningPageMetadata[];
  reports: ReportMetadata[];
  libraryComponents: LibraryComponentMetadata[];
  availableFlows: Array<Pick<FlowDefinitionMetadata, 'id' | 'apiName' | 'label' | 'flowType' | 'status' | 'startConfig' | 'resources'>>;
  formFactor: 'Desktop' | 'Tablet' | 'Phone';
  profileId?: string;
  pageDefinitionCache: PageDefinitionCache;
  onNavigate: (route: AppRoute) => void;
  onLaunchFlow: (flowApiName: string, inputs?: Record<string, unknown>, context?:{requestId?:string}) => void;
  onStandaloneModeChange: (enabled: boolean) => void;
  inScreenPage?: boolean;
  inScreenContext?: {sessionId?:string;values?:Record<string,unknown>};
  /** SCREEN(...,popup) instance: CLOSESCREEN() inside the popup closes this one. */
  instanceKey?: string;
  /** PRINT(template, record): load the Print Template and report when it is shown. */
  printPreview?: {ready?:()=>void;failed?:(reason:Error)=>void};
  /** Unpublished draft for the Page Builder. Uses this runtime without fetching/caching a published page. */
  previewPage?: LightningPageMetadata;
  /** Match the device selected in the builder instead of the admin window width. */
  previewLayoutDevice?: 'Desktop' | 'Tablet' | 'Phone';
  /** Compiled plan of this page: its components run on the compiled runtime
   * (one store, shared data loads). Omitted: the previous runtime runs. */
  compiledPage?: CompiledPage;
  /** The server-built page file (Preview of a saved page): its plan and actions run. */
  compiledScript?: LoadedPageScript | null;
  /** Who the page is open for (KeptAppPages). */
  person?: string;
  /** Built before it is opened, out of sight (readyScreens.ts), in slices a tap interrupts. */
  ahead?: boolean;
  /** Ahead, and it reads nothing until it opens (a popup: its sale is not known yet). */
  waiting?: boolean;
  /** Ahead: the tab it waits on ('MultiPage:n'). */
  openTab?: string;
  onBuilt?: () => void;
}) {
  const detectedLayoutDevice = usePageLayoutDevice();
  const layoutDevice = previewLayoutDevice ?? detectedLayoutDevice;
  const liveViewportWidth=useViewportWidth();
  const liveLayout = typeof window !== 'undefined'
    && new URLSearchParams(window.location.search).get('pageLayout') === 'Custom'
      ? 'Custom' : layoutDevice === 'Tablet' ? 'Tablet' : formFactor === 'Phone' ? 'Mobile' : 'Desktop';
  // An open popup keeps the layout it opened with: zooming or resizing only
  // scales it (FormulaScreenDialog), it never reloads or switches layout.
  const openedWith=useRef<{width:number;layout:typeof liveLayout}>({width:liveViewportWidth,layout:liveLayout});
  const viewportWidth=inScreenPage?openedWith.current.width:liveViewportWidth;
  const requestedLayout=inScreenPage?openedWith.current.layout:liveLayout;
  const cacheKey=pageDefinitionCacheKey(appId,inScreenPage?'window:'+pageApiName:pageApiName,requestedLayout,viewportWidth);
  const routeKey=cacheKey;
  // The same page at another width (zoom in/out, resize) or once the user's
  // profile has loaded: keep it on screen while the server checks whether a
  // different page applies; only a changed page replaces it.
  const pageIdentity=JSON.stringify([appId,inScreenPage?'window:'+pageApiName:pageApiName??'__home__',requestedLayout]);
  const [pageLoad,setPageLoad]=useState<{
    routeKey:string;
    identity:string;
    appId:string;
    page:LightningPageMetadata|null;
    error:string;
    loading:boolean;
  }>({routeKey:'',identity:'',appId:'',page:null,error:'',loading:true});
  const [publishedTick,setPublishedTick]=useState(0);
  // The app's published code, kept on this device: its screens open from that one file.
  const [packageTick,setPackageTick]=useState(0);
  const runPublishedCode=apps.find(item=>item.apiName===appId)?.runPublishedCode===true;
  const pageLoadRef=useRef(pageLoad);
  pageLoadRef.current=pageLoad;
  const routePending=pageLoad.routeKey!==routeKey;
  const shownBefore=pageLoad.identity===pageIdentity?pageLoad.page:null;
  const cached=routePending?readPageDefinitionCache(pageDefinitionCache,cacheKey)
    ??readStalePageDefinition(pageDefinitionCache,cacheKey)??shownBefore:null;
  // Never run components from the previous route while navigating. Cached
  // definitions render immediately; uncached routes show the loading state.
  // Published code: this page comes from the app package, so it is never fetched.
  // The device picks the screen the page route would answer (layout, window width, popup).
  const packaged=useMemo(()=>!previewPage&&!printPreview&&runPublishedCode
    ?appPackagePage(appId,pageApiName,{layout:requestedLayout,inScreen:Boolean(inScreenPage),viewportWidth}):null,
    [previewPage,printPreview,runPublishedCode,appId,pageApiName,requestedLayout,inScreenPage,viewportWidth,packageTick]);
  const packagedRef=useRef(packaged);
  packagedRef.current=packaged;
  // Republished: the package was replaced, so this screen shows the new design at once.
  useEffect(()=>runPublishedCode?subscribeAppPackage(()=>setPackageTick(tick=>tick+1)):undefined,[runPublishedCode]);
  const page=previewPage??packaged?.page??(routePending?cached:pageLoad.page);
  // A popup page runs under its own SCREEN instance key, so CLOSESCREEN() and
  // page-state events reach that popup instead of another copy of the page.
  const runtimeSessionKey=page?(inScreenPage&&instanceKey?instanceKey:appId+':'+page.apiName):'';
  // Published pages run their server-converted file (classic engine if that fails).
  const appScript=useAppPageScript(apiRequest,appId,previewPage||packaged?null:page,
    !previewPage&&!compiledPageProp&&!packaged);
  const compiledScript=compiledScriptProp??packaged?.script??(appScript.status==='ready'?appScript.script:null);
  const compiledPage=compiledPageProp??packaged?.script.plan??(appScript.status==='ready'?appScript.script.plan:undefined);
  const compiledById=useMemo(()=>new Map((compiledPage?.components??[]).map(item=>[item.id,item])),[compiledPage]);
  const error=previewPage?'':routePending?'':pageLoad.error;
  const libraryPending=!libraryComponents.length&&Boolean(page?.components.some(item=>item.type.startsWith('Custom:')));
  const [libraryWaitExpired,setLibraryWaitExpired]=useState(false);
  useEffect(()=>{
    if(!libraryPending)return;
    // A tenant whose library request failed still sees its page (with the
    // missing-component notice) instead of waiting forever.
    const timer=window.setTimeout(()=>setLibraryWaitExpired(true),10000);
    return()=>window.clearTimeout(timer);
  },[libraryPending]);
  const loading=previewPage?false:packaged?false:routePending?!cached:pageLoad.loading;
  const [activeTabs, setActiveTabs] = useState<Record<string,string>>({});
  const [layoutState,setLayoutState]=useState<Record<string,unknown>>(inScreenPage?inScreenContext?.values??{}:{});
  const allLayoutState=useRef<Record<string,unknown>>(layoutState);
  // A popup built ahead gets its record as it opens: drawn once, with it.
  const openedFor=inScreenPage?inScreenContext?.values?.recordId:undefined;
  const [drawnFor,setDrawnFor]=useState(openedFor);
  if(drawnFor!==openedFor){setDrawnFor(openedFor);setLayoutState(inScreenContext?.values??{});}
  const overriddenComponents=useRef(new WeakMap<PageComponentMetadata,{overrides:unknown;component:PageComponentMetadata}>());
  const [interactionOverrides,setInteractionOverrides]=useState<Record<string,Record<string,unknown>>>({});
  useEffect(()=>setInteractionOverrides({}),[appId,page?.apiName]);
  useEffect(()=>{
    if(!page)return;
    const session=runtimeSessionKey;
    const targets=page.components.map(item=>{
      const definition=item.type.startsWith('Custom:')
        ?findRegisteredComponent(libraryComponents,item.type.slice('Custom:'.length),'page'):undefined;
      return {id:item.id,propertyDefinitions:definition?.propertyDefinitions,
        componentVersion:definition?.version};
    });
    const onInteraction=(event:Event)=>{
      const detail=(event as CustomEvent<{pageSessionKey:string;componentId:string;event:string;value:unknown}>).detail;
      if(detail?.pageSessionKey!==session||typeof detail.componentId!=='string'||typeof detail.event!=='string')return;
      const source=page.components.find(item=>item.id===detail.componentId);
      if(!source)return;
      const updates=behaviorInteractions(source.properties,detail.event,detail.value,allLayoutState.current,targets,
        requestedLayout,source.type.startsWith('Custom:')
          ?findRegisteredComponent(libraryComponents,source.type.slice('Custom:'.length),'page')?.eventDefinitions:undefined);
      if(!updates.length)return;
      setInteractionOverrides(previous=>{
        const next={...previous};
        for(const item of updates)next[item.targetComponentId]={...(next[item.targetComponentId]??{}),[item.targetProperty]:item.value};
        return next;
      });
    };
    window.addEventListener('metadrive:page-component-interaction',onInteraction);
    return()=>window.removeEventListener('metadrive:page-component-interaction',onInteraction);
  },[page,appId,runtimeSessionKey,libraryComponents,requestedLayout]);
  // Every page value is kept here, but the page itself redraws only for values
  // it shows: layout keys and keys named by plain (non-runtime) components.
  // Bound/compiled components read their own store, so a keypad tap no longer
  // redraws every component on the page.
  const plainStateText=useMemo(()=>page?JSON.stringify(page.components
    .filter(item=>!needsMetadataComponentRuntime(item.properties)).map(item=>item.properties)):'',[page]);
  const plainStateTextRef=useRef(plainStateText);
  plainStateTextRef.current=plainStateText;
  useEffect(()=>{
    const initial=inScreenPage?inScreenContext?.values??{}:{};
    allLayoutState.current=initial;
    // The same values: nothing to draw again.
    setLayoutState(now=>sameValues(now,initial)?now:initial);
    const listener=(event:Event)=>{
      const detail=(event as CustomEvent<{pageSessionKey:string;key:string;value:unknown}>).detail;
      if(!runtimeSessionKey||detail?.pageSessionKey!==runtimeSessionKey)return;
      if(!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(detail.key))return;
      if(Object.is(allLayoutState.current[detail.key],detail.value))return;
      allLayoutState.current={...allLayoutState.current,[detail.key]:detail.value};
      if(layoutStateKeys.has(detail.key)||new RegExp('\\b'+detail.key+'\\b').test(plainStateTextRef.current))
        setLayoutState(allLayoutState.current);
    };
    window.addEventListener('metadrive:page-local-state',listener);
    return()=>window.removeEventListener('metadrive:page-local-state',listener);
  },[runtimeSessionKey,openedFor]);
  useEffect(()=>{
    // Published code: load the app's one file (once per hash) and its renderers ahead of time.
    if(!runPublishedCode||previewPage||printPreview)return;
    let live=true;
    // Already drawn from the package: a check that finds the same package redraws nothing
    // (a new package redraws through subscribeAppPackage).
    const drawnFromPackage=Boolean(packagedRef.current);
    void loadAppPackage(apiRequest,appId).then(loaded=>{
      if(!live||!loaded||drawnFromPackage)return;
      preloadComponentRenderers(appPackageComponentTypes(appId)
        .filter(type=>type.startsWith('Custom:'))
        .map(type=>findRegisteredComponent(libraryComponents,type.slice('Custom:'.length),'page'))
        .filter((item):item is LibraryComponentMetadata=>Boolean(item)));
      setPackageTick(tick=>tick+1);
    });
    return()=>{live=false;};
  },[runPublishedCode,previewPage,printPreview,apiRequest,appId,libraryComponents]);
  useEffect(() => {
    // Draft previews never fetch the published revision or pollute the tenant-scoped page cache.
    if(previewPage)return;
    // Published code: this page is already on the device, so nothing is fetched for it.
    if(packaged)return;
    let active = true;
    const cachedPage=readPageDefinitionCache(pageDefinitionCache,cacheKey);
    if(cachedPage){
      setPageLoad({routeKey,identity:pageIdentity,appId,page:cachedPage,error:'',loading:false});
      return ()=>{active=false;};
    }
    // Expired or other-width copy stays on screen; only a changed page replaces it.
    let showing=readStalePageDefinition(pageDefinitionCache,cacheKey)
      ??(pageLoadRef.current.identity===pageIdentity?pageLoadRef.current.page:null);
    setPageLoad({routeKey,identity:pageIdentity,appId,page:showing,error:'',loading:!showing});
    const endpoint=appPageEndpoint(appId,pageApiName,Boolean(inScreenPage),Boolean(printPreview),requestedLayout,viewportWidth);
    // Local copy: the page (and its converted file ticket) this user opened last time
    // draws at once, even after a restart; the server's answer replaces it if changed.
    const localKey='page|'+cacheKey;
    if(!showing&&!printPreview)void readLocal<{page:LightningPageMetadata;script?:unknown}>(currentSessionUserId(),localKey).then(saved=>{
      if(!active||!saved?.page||pageLoadRef.current.page)return;
      showing=saved.page;
      primeAppPageScript(saved.page,issuedAppPageScript(saved.script));
      setPageLoad({routeKey,identity:pageIdentity,appId,page:saved.page,error:'',loading:false});
    }).catch(()=>undefined);
    // A layout this page does not have (a narrow window asks for Mobile) falls back at once.
    const request=(layout:string)=>apiRequest<{ page: LightningPageMetadata | null; script?: unknown }>(layout===requestedLayout?endpoint
      :appPageEndpoint(appId,pageApiName,Boolean(inScreenPage),Boolean(printPreview),layout,viewportWidth));
    void (printPreview?request(requestedLayout):requestPageWithLayoutFallback(request,requestedLayout)).then((payload) => {
      if(payload.page&&!printPreview)writeLocal(currentSessionUserId(),localKey,{page:payload.page,script:payload.script});
      if(active){
        const next=samePageDefinition(showing,payload.page)?showing:payload.page;
        // The converted page file came with the page: no second round trip.
        if(next&&next!==showing)primeAppPageScript(next,issuedAppPageScript(payload.script));
        writePageDefinitionCache(pageDefinitionCache,cacheKey,next);
        setPageLoad({routeKey,identity:pageIdentity,appId,page:next,error:'',loading:false});
      }
    }).catch((failure: unknown) => {
      if(active)setPageLoad(showing?{routeKey,identity:pageIdentity,appId,page:showing,error:'',loading:false}:{
        routeKey,identity:pageIdentity,appId,page:null,
        error:failure instanceof Error?failure.message:'Unable to load Lightning page',
        loading:false
      });
    });
    return ()=>{active=false;};
  },[routeKey,pageIdentity,appId,pageApiName,inScreenPage,requestedLayout,viewportWidth,pageDefinitionCache,cacheKey,previewPage,publishedTick,packaged]);
  // A new version of this page was published: the open page switches to it (its page
  // state is carried over), without the user reopening it.
  useEffect(()=>{
    if(previewPage||!pageApiName)return;
    let stop:()=>void=()=>undefined;let stopped=false;
    void import('../PageCompiler/liveChanges').then(live=>{
      if(stopped)return;
      let lastPublished:number|null=null;
      stop=live.subscribeLiveChanges(event=>{
        if(event.kind!=='page'||event.page.page!==pageApiName||event.page.published===null)return;
        if(lastPublished===event.page.published)return;
        lastPublished=event.page.published;
        pageDefinitionCache.delete(cacheKey);
        setPublishedTick(tick=>tick+1);
      });
    });
    return ()=>{stopped=true;stop();};
  },[pageApiName,previewPage,cacheKey,pageDefinitionCache]);
  useEffect(() => {
    setActiveTabs({});
  }, [page?.apiName]);
  // MultiPage tabs asked for by SCREEN(page, MultiPage, n) or ?tab=MultiPage:n.
  // A nested MultiPage's tab also opens the tab of each MultiPage it sits in (withParentTabs).
  const askedTabs=useScreenTabs(page?.apiName,openTab);
  const screenTabs=useMemo(()=>withParentTabs(page?.components??[],askedTabs),[page?.components,askedTabs]);
  // Once this page runs, get the pages it can open ready in the background.
  const pageReady=Boolean(page)&&appScript.status!=='loading';
  useEffect(()=>{
    if(!page||!pageReady||previewPage||printPreview||compiledPageProp)return;
    let live=true;
    const navigation=apps.find(item=>item.apiName===appId)?.navigationPageApiNames??[];
    // Published code: a screen in the app package is already here. The package can hold only
    // some of the app's screens (the others open the normal way), and those are fetched ahead too.
    const onDevice=(name:string,inScreen:boolean)=>runPublishedCode
      &&Boolean(appPackagePage(appId,name,{layout:requestedLayout,inScreen,viewportWidth}));
    const run=async()=>{
      if(runPublishedCode&&!hasAppPackage(appId))await loadAppPackage(apiRequest,appId);
      if(live)prefetchLinkedPages(page,pages,appId,requestedLayout,viewportWidth,pageDefinitionCache,navigation,libraryComponents,onDevice,runPublishedCode);
    };
    const idle=(globalThis as {requestIdleCallback?:(run:()=>void,options?:{timeout:number})=>number}).requestIdleCallback;
    // After this page's own components and data (preloading ~14 popup pages at 0.8 s
    // competed with them); only the popups it opens itself and its linked pages load.
    const timer=window.setTimeout(()=>idle?idle(()=>void run(),{timeout:2000}):void run(),1500);
    return()=>{live=false;window.clearTimeout(timer);};
  },[page,pageReady,pages,apps,appId,requestedLayout,viewportWidth,pageDefinitionCache,previewPage,printPreview,compiledPageProp,libraryComponents,runPublishedCode]);
  // Kept ready (Publish GO): its popups are built ahead too, and this page when all it needs is here.
  useEffect(()=>{
    if(!page||!pageReady||previewPage||printPreview||!keepsReady(appId))return;
    try{notePopups(popupsIn(JSON.stringify(page.components)));}catch{/* no popups */}
  },[page,pageReady,previewPage,printPreview,appId]);
  const [buildNow,setBuildNow]=useState(false);
  const canBuild=pageReady&&!libraryPending;
  useEffect(()=>{if(ahead&&canBuild)startTransition(()=>setBuildNow(true));},[ahead,canBuild]);
  // Follows another device (a customer display): it belongs on that screen, never on this one.
  const followsDevice=useMemo(()=>ahead&&Boolean(page)&&JSON.stringify(page!.components).includes('@ThisPage.Device.MirrorKey'),[ahead,page]);
  const builtRef=useRef(onBuilt);
  builtRef.current=onBuilt;
  const isBuilt=ahead&&(buildNow||followsDevice||Boolean(error));
  useEffect(()=>{if(isBuilt)builtRef.current?.();},[isBuilt]);
  // PRINT() waits until the template is on screen (or reports why it is not).
  useEffect(()=>{
    if(!printPreview||loading)return;
    if(page)printPreview.ready?.();
    else if(error)printPreview.failed?.(Error(error));
  },[printPreview,loading,page,error]);
  useEffect(() => {
    onStandaloneModeChange(isStandalonePagePresentation(page));
    return () => onStandaloneModeChange(false);
  }, [page?.layoutMode, onStandaloneModeChange]);
  if(ahead&&(!buildNow||followsDevice))return null;
  if(error&&!page)return <div className="records-page"><div className="records-message" role="alert">{error}</div></div>;
  if(loading&&!page)return <DelayedPageLoading/>;
  if(page&&appScript.status==='loading')return <DelayedPageLoading/>;
  // The component library loads with the workspace metadata. Until it has
  // arrived, a page with library components waits instead of flashing
  // "Component is no longer registered" for every component.
  if(page&&libraryPending&&!libraryWaitExpired)return <DelayedPageLoading/>;
  if (!page) return <main className="records-page"><section className="records-empty records-home-unassigned" aria-labelledby="records-home-empty-heading"><h1 id="records-home-empty-heading">Home page is not configured</h1><p>This app has no active Home Page assigned for your current profile and device.</p><p>Ask an administrator to activate and assign a Home Page in the Lightning App Builder. Existing app pages and records remain available from navigation.</p></section></main>;
  const isStandaloneRuntime = isStandalonePagePresentation(page);
  const regions: Array<'header' | 'main' | 'sidebar'> = ['header', 'main', 'sidebar'];
  const appVisibilityContext = { formFactor,profileId } as const;
  const isAppComponentVisible = (component: PageComponentMetadata) =>
    isComponentVisible(component, appVisibilityContext, false);
  // Same object for a component until its own overrides change. A fresh copy on
  // every host render (each page-state change) redrew all components and made
  // each one reset its page state (losing e.g. activeCartId between taps).
  const withInteractionOverrides=(original:PageComponentMetadata):PageComponentMetadata=>{
    const overrides=interactionOverrides[original.id];
    if(!overrides)return original;
    const cached=overriddenComponents.current.get(original);
    if(cached&&cached.overrides===overrides)return cached.component;
    const component={...original,properties:{...original.properties,...overrides}};
    overriddenComponents.current.set(original,{overrides,component});
    return component;
  };
  const emitInteraction=(component:PageComponentMetadata,event:string,value:unknown)=>{
    window.dispatchEvent(new CustomEvent('metadrive:page-component-interaction',{
      detail:{pageSessionKey:runtimeSessionKey,componentId:component.id,event,value}
    }));
  };
  const renderComponent = (original: PageComponentMetadata): React.ReactNode => {
    const component=withInteractionOverrides(original);
    if (!isAppComponentVisible(component)) return null;
    if(behaviorAction(component.properties,'click',appVisibilityContext)==='hidden')return null;
    if (isLayoutType(component.type)) return <div key={component.id} className="page-nested-layout" style={{...resolvePageComponentStyle(component.properties, component.type, layoutDevice),...behaviorAppearance(component.properties,appVisibilityContext)}}>{childrenOf(page.components, component.id).map((child) => renderComponent(child))}</div>;
    if (component.type.startsWith('Custom:')) {
      const definition = findRegisteredComponent(libraryComponents, component.type.slice('Custom:'.length), 'page');
      const nestedKids = isLayoutContainer(component)
        ? childrenOf(page.components, component.id).filter(isAppComponentVisible) : [];
      const nestedChildren = isLayoutContainer(component)
        ? multiPageChildren(component, nestedKids, nestedKids.map((child) => page.layoutMode !== 'free-canvas' ? renderComponent(child)
            : component.type==='Custom:smart_multipage' ? <DrawnWhenShown key={child.id} draw={()=>renderCanvasComponent(child, true)}/> : renderCanvasComponent(child, true)), page.components, undefined, undefined, screenTabs,
            item => compiledPage?.apiName===page.apiName && (!needsMetadataComponentRuntime(item.properties)||compiledById.get(item.id)?.mode==='compiled'),inScreenPage)
        : undefined;
      if (!definition) return <div className="records-message" role="status" key={component.id}>
        Component is no longer registered: {component.label}
      </div>;
      const compiledComponent=compiledPage?.apiName===page.apiName?compiledById.get(component.id):undefined;
      const content = needsMetadataComponentRuntime(component.properties)&&compiledComponent?.mode==='compiled'
        ? <MemoizedCompiledComponentNode definition={definition} component={component}
            objectApiName={compiledComponent.objectApiName} formFactor={formFactor} apps={apps} pages={pages}
            currentAppId={appId} availableFlows={availableFlows} reports={reports}
            onNavigate={onNavigate as never} onLaunchFlow={onLaunchFlow} children={nestedChildren}/>
        : needsMetadataComponentRuntime(component.properties)
        ? <MemoizedMetadataBoundPageComponent definition={definition} component={component} defaultObjectApiName={page.targetObject}
            objects={objects} apps={apps} pages={pages} currentAppId={appId} pageSessionKey={runtimeSessionKey} pageComponents={page.components} reports={reports} availableFlows={availableFlows} formFactor={formFactor}
            initialPageState={inScreenPage?inScreenContext?.values:undefined}
            sessionIdOverride={inScreenPage?inScreenContext?.sessionId:undefined}
            children={nestedChildren}
            onNavigate={onNavigate} onLaunchFlow={onLaunchFlow} />
        : <PageCodeFormulas key={component.id} componentId={component.id}>{(formulaCode,given)=><RegisteredComponent definition={definition} layoutTransparent props={{
            ...component.properties, pageState:layoutState,
            ...(formulaCode?{__formulaCode:formulaCode}:{}),
            ...componentLayoutProps(component.properties, layoutDevice),
            // A report builder with only its look set has no data source, so it is drawn here.
            ...reportApiProps(definition.apiName,apiRequest,appId),
            ...(definition.apiName.startsWith('smart_') && component.position
              ? {canvasFrameSized:true}:{}),
            disabled:behaviorAction(component.properties,'click',appVisibilityContext)!=='enabled',
            onAction:(action:{event:string;value?:unknown})=>{
              if(behaviorAction(component.properties,action.event,appVisibilityContext)!=='enabled')return;
              emitInteraction(component,action.event,action.value);
            },
            onChange:(value:unknown)=>{
              if(behaviorAction(component.properties,'change',appVisibilityContext)==='enabled')
                emitInteraction(component,'change',value);
            },
            label: runtimeComponentLabel(component, component.properties.label),
            properties: component.properties,
            pageSessionKey: runtimeSessionKey, componentId: component.id,
            device: layoutDevice, children: nestedChildren,
            // Uploaded pictures (asset:<id>) on components with no data source,
            // e.g. a display's promo image: same tenant media loader as data components.
            loadAsset: (id:string,width?:number) => requestPageMediaAsset<{contentType:string;contentBase64:string}>(
              apiRequest,id,getAccessToken()??'',width),
            ...given
          }} />}</PageCodeFormulas>;
      const rendered = nestedChildren?.length && definition.trustedBundled !== true
        ? <div className="metadata-nested-host" data-nested-host={component.id}>{content}{nestedChildren}</div>
        : content;
      return page.layoutMode === 'free-canvas' ? rendered
        : <div key={component.id} data-page-appearance={pageAppearanceTarget(component.type)} data-page-style={pageAppearanceStyleKeys(resolvePageComponentStyle(component.properties, component.type, layoutDevice))} style={{...resolvePageComponentStyle(component.properties, component.type, layoutDevice),
          ...behaviorAppearance(component.properties,appVisibilityContext),
          ...(component.properties?.fillRegion===true ? {height:'100%',minHeight:0}: {})}}>{rendered}</div>;
    }
    if(component.type==='Revolut Checkout')return <React.Suspense key={component.id}
      fallback={<p role="status">Loading Revolut Checkout…</p>}>
      <RevolutEmbeddedCheckout recordId={typeof layoutState.recordId==='string'?layoutState.recordId:''}/>
    </React.Suspense>;
    if(component.type==='Items to Approve')
      return <React.Suspense key={component.id} fallback={<p role="status">Loading approvals…</p>}>
        <StandardApprovals request={apiRequest} appId={appId} onNavigate={onNavigate}/>
      </React.Suspense>;
    if(component.type==='Rich Text')
      return <StandardRichText key={component.id} text={String(component.properties.content??'')}/>;
    if(component.type==='List View'){
      const source=objects.find(item=>item.apiName===component.properties.listObjectApiName);
      const columns=Array.isArray(component.properties.columns)
        ?component.properties.columns.filter((name):name is string=>typeof name==='string'):[];
      return <StandardRecordList key={component.id} object={source} request={apiRequest}
        appId={appId} onNavigate={onNavigate} columns={columns}
        pageSize={typeof component.properties.pageSize==='number'?component.properties.pageSize:25} savedViewId={typeof component.properties.savedViewId==='string'?component.properties.savedViewId:undefined}/>;
    }
    if(component.type==='Screen Flow')
      return component.properties.embed===false
        ?<StandardFlowLauncher key={component.id} label={component.label}
            flowApiName={String(component.properties.flowApiName??'')}
            flows={availableFlows} onLaunchFlow={onLaunchFlow}/>
        :<React.Suspense fallback={<p role="status">Loading Flow…</p>} key={component.id}>
            <EmbeddedScreenFlow label={component.label}
              flowApiName={String(component.properties.flowApiName??'')}
              flows={availableFlows} request={apiRequest}
              libraryComponents={libraryComponents}
              onFinished={()=>window.dispatchEvent(new CustomEvent('metadrive:page-flow-mutated',{
                detail:{pageSessionKey:runtimeSessionKey}}))}/>
          </React.Suspense>;
    // Replaced by Smart Report Builder: an old page that still has one shows nothing there.
    if (component.type === 'Dashboard' || component.type === 'Report Chart') return null;
    if (component.type === 'Tabs') {
      const configuredTabs=Array.isArray(component.properties.tabs)
        ? component.properties.tabs.filter((tab): tab is string => typeof tab === 'string')
        : [];
      const tabs = behaviorTabs(component.properties,configuredTabs,appVisibilityContext);
      if(!tabs.length)return null;
      const selected = tabs.includes(activeTabs[component.id]) ? activeTabs[component.id] : tabs[0];
      const nested=childrenOf(page.components,component.id);
      const selectedChildren=nested.filter(child=>
        behaviorTabForChild(child.properties.tabLabel,configuredTabs,tabs)===selected);
      // Legacy pages put a sibling with the same label under each tab.
      const legacy = nested.length===0 ? page.components.find((item) =>
        item.id !== component.id && isAppComponentVisible(item)
        && item.label.toLocaleLowerCase() === selected?.toLocaleLowerCase()) : null;
      return <section className="record-fields-card surface" key={component.id}>
        <div className="record-tabs" role="tablist" aria-label={component.label}>
          {tabs.map(tab=><button type="button" role="tab" key={tab} aria-selected={selected===tab}
            className={selected===tab?'active':''} tabIndex={selected===tab?0:-1}
            onKeyDown={event=>{
              const next=nextAccessibleTabIndex(event.key,tabs.indexOf(tab),tabs.length);
              if(next===null)return;
              event.preventDefault();
              setActiveTabs(current=>({...current,[component.id]:tabs[next]}));
              const buttons=event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
              buttons?.[next]?.focus();
            }}
            onClick={()=>setActiveTabs(current=>({...current,[component.id]:tab}))}>{tab}</button>)}
        </div>
        <div className="record-runtime-tab-panel" role="tabpanel">
          {selectedChildren.length?selectedChildren.map(renderComponent)
            :legacy?renderComponent(legacy)
              :<div className="records-empty">{selected?'No blocks assigned to this tab.':'Configure tabs in page settings.'}</div>}
        </div>
      </section>;
    }
    if (component.type === 'Accordion') {
      const nested=childrenOf(page.components,component.id);
      return <details className="record-fields-card surface app-page-accordion" key={component.id} open>
        <summary>{component.label}</summary>
        {nested.length?nested.map(renderComponent)
          :<p>{typeof component.properties.content === 'string'&&component.properties.content
            ?component.properties.content:'No blocks configured for this accordion.'}</p>}
      </details>;
    }
    return <div className="records-message" role="status" key={component.id}>{component.label} is not supported on app pages.</div>;
  };
  const runtimeRightColumn = page.layoutMode === 'free-canvas' ? runtimeRightColumnStart(page) : null;
  const renderCanvasComponent = (component: PageComponentMetadata, nested = false) => {
    if (!isAppComponentVisible(component)) return null;
    return <div key={component.id} className={nested ? 'free-canvas-runtime-component nested-page-runtime' : 'free-canvas-runtime-component'}
      data-layout-component-id={component.id} data-font-scope={component.id}
      data-smart-frame={component.type.startsWith('Custom:smart_') ? 'true' : undefined}
      data-page-appearance={isLayoutType(component.type) ? 'layout' : pageAppearanceTarget(component.type)}
      data-page-style={pageAppearanceStyleKeys(resolvePageComponentStyle(component.properties, component.type, layoutDevice))}
      style={{
        ...(nested
          ? nestedCanvasStyle(page.components, component)
          : {
              left: component.position?.x ?? 0,
              top: component.position?.y ?? 0,
              width: component.position?.width ?? 320,
              height: component.position?.height ?? 180
            }),
        // Grow large left-hand surfaces and anchor right-side panels on wider
        // monitors; do not enlarge text, icons, buttons or saved component sizes.
        // Each component states its own growth (0 unless the runtime widened it), so a
        // component inside a widened one never inherits its parent's extra room.
        ...({ '--md-grow-x': '0px', '--md-grow-y': '0px' } as React.CSSProperties),
        ...(!nested && !isStandaloneRuntime
          ? {...runtimeResponsiveComponentStyle(page, component, runtimeRightColumn),
             ...runtimeVerticalComponentStyle(page, component)} : {}),
        ...(nested && !isStandaloneRuntime && page.layoutMode === 'free-canvas'
          ? runtimeMultiPageChildStyle(page, component, rawLayoutParentId) : {}),
        ...(isLayoutType(component.type) ? {} : resolvePageComponentStyle(component.properties, component.type, layoutDevice)),
        ...behaviorAppearance(component.properties,appVisibilityContext),
        // Design > Font: the component's text parts inherit it (parts may have their own).
        ...componentFontStyle(component.properties),
        ...(isStandaloneRuntime && component.properties?.standalonePresentation === true && !nested
          ? { left: 0, top: 0, width: '100%', height: '100%' } : {})
      } as React.CSSProperties}>
      <ComponentPartFonts scope={component.id} properties={component.properties}/>
      {renderComponent(component)}
    </div>;
  };
  const inScreenHost=!inScreenPage&&availableFlows.some(flow=>flow.flowType==='In-Screen Flow'&&flow.status==='Active')
    ?<React.Suspense fallback={null}><InScreenFlowHost flows={availableFlows}
      appApiName={appId} pageApiName={page.apiName} onLaunchFlow={onLaunchFlow}
      pageRecordId={typeof layoutState.recordId==='string'?layoutState.recordId:undefined}/></React.Suspense>:null;
  const withCompiledRuntime=(content:React.ReactElement)=>compiledPage?.apiName===page.apiName
    ?<CompiledPageProvider compiled={compiledPage} script={compiledScript??null} components={page.components} objects={objects} request={apiRequest}
      pageSessionKey={runtimeSessionKey} initialState={inScreenPage?inScreenContext?.values:undefined}
      sessionIdOverride={inScreenPage?inScreenContext?.sessionId:undefined} person={person} waiting={waiting}>{content}</CompiledPageProvider>
    :content;
  if(!previewPage)neverEdited(page.components);
  if(page.layoutMode==='free-canvas')return withCompiledRuntime(<><ResponsivePageCanvas page={page}>
    {childrenOf(page.components,null).map(component=>renderCanvasComponent(component))}
  </ResponsivePageCanvas>{inScreenHost}</>);
  const renderRegion = (region: 'header' | 'main' | 'sidebar') =>
    childrenOf(page.components, null).filter((component) => isAppComponentVisible(component) && (component.region ?? 'main') === region).map(component => {
      const content = renderComponent(component);
      return content && !component.type.startsWith('Custom:') && !isLayoutType(component.type)
        && (hasPageComponentAppearance(component.properties)||Object.keys(behaviorAppearance(component.properties,appVisibilityContext)).length>0)
        ? <div key={component.id} data-page-appearance={pageAppearanceTarget(component.type)} data-page-style={pageAppearanceStyleKeys(resolvePageComponentStyle(component.properties, component.type, layoutDevice))} style={{...resolvePageComponentStyle(component.properties, component.type, layoutDevice),...behaviorAppearance(component.properties,appVisibilityContext)}}>{content}</div>
        : content;
    });
  return withCompiledRuntime(<><TemplatePageRuntimeLayout apiName={page.apiName} label={page.label}
    pageType={page.pageType} template={page.template} canvasFillColor={page.canvasFillColor}
    fullscreen={isStandaloneRuntime && page.layoutMode === 'template'} phone={formFactor === 'Phone'} layoutVariant={page.components.find(component => component.properties?.standalonePresentation === true)?.properties?.presentationLayout as string | undefined}
    overlayOpen={layoutState.basketOpen===true}
    header={renderRegion('header')} main={renderRegion('main')} sidebar={renderRegion('sidebar')} />{inScreenHost}</>);
}


return { MetadataBoundPageComponent, usePageLayoutDevice, LightningAppRuntime };
}
