import {reportPageError,reportedAs,installPageErrorReporter} from '../PageRuntime/pageErrorReporter';
import {loadFieldAccess,registerRequiredBox,missingRequired,writesRecord} from '../PageRuntime/fieldRules';
import RuntimeComponentNotices from '../PageRuntime/RuntimeComponentNotices';
import {startDevicePresence} from '../../authentication/TillDevice/devicePresence';
import {showMessageScreen} from '../PageRuntime/messageScreen';
import {isOfflineRefusal,showOfflineRefusal} from '../../security/offlineAccess';
import * as React from 'react';
import {useCallback,useContext,useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import RegisteredComponent from '../../components/RegisteredComponent/RegisteredComponent';
import {readDeviceLocation} from '../../../../../server/src/expression-engine/deviceLocation.js';
import {createTemplatePdf} from '../PageRuntime/createTemplatePdf';
import type {LibraryComponentMetadata,ObjectMetadata,PageComponentMetadata,LightningAppMetadata,LightningPageMetadata,FlowDefinitionMetadata} from '../../metadata/Definitions/metadata';
import {resolveMetadataProperties} from '../../metadata/Definitions/metadataReferences';
import {bindPageStateProperties,resolvePageStatePath} from '../PageRuntime/pageComponentBindings';
import {componentLayoutProps} from '../TemplatePageRuntime/pageComponentLayout';
import {behaviorAction,behaviorValidation,pageBehaviors} from '../PageRuntime/pageBehaviorRuntime';
import {notConvertedAction} from './notConverted';
import {carriedPageState,handOver,pageStartKey,type CarriedPageState} from './pageStartAction';
import {showScreenPairing,installPairedScreensBridge,autoOpenCustomerDisplay} from '../PageRuntime/displayPairingScreen';
import {ensureTenantBrand,refreshTenantBrand} from '../../branding/tenantBrandLoader';
import {lateValuesReady,whenTillChanges} from './lateSignInValues';
import {adjustNumberRecord,type AdjustNumberBinding} from '../PageRuntime/adjustNumberRecord';
import {executeOpenPageActionNode} from '../PageRuntime/OpenPageActionNode';
import {signInOpensInApp} from '../PageRuntime/pageActionRouting';
import {previewPrintTemplate,openScreen,closeFormulaScreen,closeSecondScreen} from '../PageRuntime/screenFormula';
import {SCREEN_MODES} from '../../../../../server/src/expression-engine/screenTarget.js';
import {lockTillScreen} from '../../authentication/TillDevice/tillDevice';
import {runSequenceFlow} from '../PageRuntime/formulaFlowSequence';
import {runtimeComponentLabel} from '../PageRuntime/smartComponentLabel';
import {gatedSubscribe,useTabGate} from '../PageRuntime/keptTabs';
import {CompiledRuntimeContext} from './compiledRuntimeContext';
import {heldPageMediaAsset,requestPageMediaAsset} from '../PageRuntime/pageMediaAssetCoalescer';
import {withDependentObjects,type PageMutationDetail} from '../PageRuntime/pageMutationScope';
import {firstShownAs,isOptimisticId,onSavedId,savedIdOf} from '../PageRuntime/optimisticIds';
import {scopedFieldAllows} from '../PageRuntime/fieldScopedRecordFilters';
import {loadFlowScreenRecordPage,loadFlowScreenRecords,getAccessToken,currentSessionUserId} from '../../authentication/Client/authClient';
import {fingerprint,readLocal,writeLocal} from './localCopy';
import {markPageOpen} from './pageTimings';
import {uploadTenantImageFile} from '../../builders/ComponentProperties/TenantMediaPicker';
import {presentPageRecords,type ChannelGrant} from '../../records/RecordWorkspace/recordPresentationAdapters';
import {resolveFlowOutputBindings,resolveStructuredFlowInput} from '../../automation/FlowScreen/flowInputBindings';
import {useFlowStateChannel} from '../../automation/FlowScreen/useFlowStateChannel';
import type {CompiledPage,CompiledComponent} from './compilePage';
import {createCompiledPageStore,createCompiledDataLayer,SOURCE_PAGE_SIZE,type CompiledPageStore,type CompiledDataLayer} from './compiledPageStore';
import {compiledSourceLoader,type GroupsAnswer,type GroupsRequest,type ListView} from './compiledSourceLoader';
import {showMirroredTabs} from '../PageRuntime/multiPageScreens';
import {listenPageMessages,mirroredPageApplier,sendPageValue,runOnPage,PAGE_RUN_EVENT,type PageValueMessage} from '../PageRuntime/pageRemote';
import {isLiveConnected,relayOwnTap,subscribeLiveChanges,type LiveTapChange} from './liveChanges';
import {startPermissionRefresh} from '../PageRuntime/permissionRefresh';
import {createLinkedRecords,createLinkedValues,followLinked,linkedReads,type LinkedNews,type LinkedRecords} from './linkedRecords';
import {connectPageLive,drawOwnTap,newTapLedger,waitingFor,type TapLedger} from './pageLiveWiring';
import {startMirrorLiveRefresh,timedReadDue,followMirroredSale,openedWithScreenSession,sellsBySession,mirrorSources,setFollowingSale} from './mirrorLiveRefresh';
import {loadDeviceTill,lostDeviceTill,subscribeDeviceTill,mirrorDeviceKey,openerMirrorKey,tillDeviceKey} from '../../authentication/TillDevice/deviceTill';
import {PURE_ACTION_FUNCTIONS} from '../../../../../server/src/page-compiler/runtimeHelpers.js';
import {isCompiledStateReference,declarativeSource,COMPONENT_VALUES} from '../../../../../server/src/expression-engine/PageReferences.js';
import type {LoadedPageScript} from './serverPageScript';
import type {Expression} from '../../../../../server/src/expression-engine/FormulaParser.js';
import {createPageCodeRuntime,requestAfter,saveBehindPopup,type PageCodeRuntime,type Effect} from './pageCodeRuntime';
import {pageStateDependencies} from '../PageRuntime/pageStateDependencies';
import {componentInstanceNames} from '../../../../../server/src/system-support/page-component-names';
import {componentStateFromEvent,readComponentState,componentStateName,setComponentProperty,uiPropertyProps,uiProperty,uiPropertyValue,UI_PROPERTIES,TEXT_UI_PROPERTIES,COMPONENT_PROPERTIES,type ComponentState,type UiProperty} from '../../../../../server/src/expression-engine/FormulaComponentState';
import {usePageCollectionFormula,namedCollectionRows} from '../PageRuntime/usePageCollectionFormula';
import {resolveMentionProperties,referencedMentionPaths,resolveCollectionMentionRows} from '../../../component-libraries/shared/primitives/SmartFieldInput/smartFieldMentions';
import {explicitMentionRecordId,useRelationshipMentionContext} from '../../records/RecordFormDialog/useRelationshipMentionContext';
import {resolveSmartToggleFieldBinding,updateSmartToggleField} from '../PageRuntime/smartToggleFieldBinding';
import {appRoutePathForWindow} from '../../workspace/Navigation/appRouting';
import {reportApiProps,reportReference,useReportCollection} from '../PageRuntime/pageReports';
// Page runtime errors (window errors, failed loads) go to the server's page error log.
installPageErrorReporter();

/**
 * Compiled page runtime: runs the page the compiler produced. One provider
 * per page owns the ONLY page store, the ONLY data loads and the page's few
 * window listeners. Components are drawers: they read the store and their
 * shared data source and redraw only when something they read changes.
 * Every data/state/action feature of a page runs here; there is no fallback
 * engine. Window events are still emitted so Flows, screens and the page
 * layout (interactions, overlays) keep working unchanged.
 */
type Request=<T>(path:string,init?:RequestInit)=>Promise<T>;
type Flows=Array<Pick<FlowDefinitionMetadata,'id'|'apiName'|'label'|'flowType'|'status'>>;
type Runtime={compiled:CompiledPage;byId:ReadonlyMap<string,CompiledComponent>;store:CompiledPageStore;
 /** The server-built page file this page runs from (null: the browser-compiled plan). */
 script:LoadedPageScript|null;
 data:CompiledDataLayer;request:Request;objects:ObjectMetadata[];pageSessionKey:string;recordId:string;
 /** The page as real code (v2), when the page file carries it. */
 code:PageCodeRuntime|null;
 /** Its Page Load is done: what it shows first is known (a locked till). */
 pageLoaded():void;
 /** This screen's own taps still waiting for their answers (drawn in order, never stepping back). */
 ownTaps:TapLedger;
 /** Records saved here or anywhere: rows that show a value of one of them read it again. */
 linked:LinkedRecords;
 searchRecords(sourceId:string,query:string):Promise<Record<string,unknown>[]>;
 /** A chart's totals per bar by the database, over all rows its list matches. */
 groups(sourceId:string,request:GroupsRequest):Promise<GroupsAnswer>;
 /** Remember what the user picked/typed/toggled in a component, under its page
  * name, so any formula, filter or action reads @ThisPage.Name.Selected.Id / Value / Text. */
 publishState(componentId:string,value:unknown,settled?:boolean):void;
 /** `@ThisPage.Name.Value = …`: set what that component holds and shows. Changed state names. */
 giveValue(name:string,value:unknown):string[];
 /** The component's value set by an action (shown instead of its own value until typed over). */
 givenValue(componentId:string):{value:unknown}|null;
 /** The Id this component has picked, as the page's formulas read it ('' = nothing). */
 pickedId(componentId:string):string;
 /** Caption / Disabled / Visible an action set on this component (by name). */
 setProperties(name:string,values:Record<string,unknown>):void;
 /** Caption / Disabled / Visible an action set on this component (by id): drawn over its own. */
 heldProperties(componentId:string):Partial<Record<UiProperty,string|boolean>>;
 /** A record as an open screen of this session holds it, for this component; undefined when none does. */
 heldRecord(componentId:string,object:string,id:string):Record<string,unknown>|undefined;
 /** What the component worked out itself (Disable when / Show when), for formulas that read it. */
 reportProperties(componentId:string,values:Record<string,unknown>):void;
 sessionId:()=>string;subscribeSession(listener:()=>void):()=>void;
 /** Flow "reset session on success": a fresh page session, state and data. */
 resetSession(next?:string):void;
 /** Tells Flows, screens and the page layout about compiled changes. */
 broadcastState(changes:ReadonlyArray<{key:string;value:unknown}>):void;
 broadcastSaved(detail:PageMutationDetail):void};
export const useCompiledPageRuntime=()=>useContext(CompiledRuntimeContext) as Runtime|null;
const compiledOrigin='compiled-runtime';
/** Records the rows on this page point at (the products of a grid of stock rows), as last read,
 * by Object and Id: a line just tapped shows its picture at once from here, then is read as ever. */
const pointedAt=new WeakMap<Runtime,Map<string,Map<string,Record<string,unknown>>>>();
const POINTED_AT_LIMIT=2000;
function keepPointedAt(runtime:Runtime,target:string,rows:readonly Record<string,unknown>[]):void{
 const all=pointedAt.get(runtime)??new Map<string,Map<string,Record<string,unknown>>>();
 pointedAt.set(runtime,all);
 const held=all.get(target)??new Map<string,Record<string,unknown>>();
 all.set(target,held);
 for(const row of rows){
  const id=String(row.Id??'');
  if(id)held.set(id,row);
 }
 for(const id of held.keys()){if(held.size<=POINTED_AT_LIMIT)break;held.delete(id);}
}
/** Saved since: the copy held here is not shown for a new row. */
function dropPointedAt(runtime:Runtime,news:LinkedNews):void{
 const all=pointedAt.get(runtime);
 if(!all)return;
 if(!news.changes){all.clear();return;}
 for(const target of [...all.keys()]){
  if(news.calculated.has(target.toLowerCase())){all.delete(target);continue;}
  for(const change of news.changes)if(change.object.toLowerCase()===target.toLowerCase()){
   if(!change.ids)all.delete(target);else for(const id of change.ids)all.get(target)?.delete(id);
  }
 }
}
/** Names and pictures of the rows a list showed, by component and row: a tab opened again draws
 * them in its first paint (they are read again behind it). */
const shownBefore=new WeakMap<Runtime,Map<string,Map<string,unknown>>>();
function mentionValuesOf(runtime:Runtime,componentId:string):Map<string,unknown>{
 const all=shownBefore.get(runtime)??new Map<string,Map<string,unknown>>();
 shownBefore.set(runtime,all);
 const mine=all.get(componentId)??new Map<string,unknown>();
 all.set(componentId,mine);
 return mine;
}
const lookupTarget=(objects:readonly ObjectMetadata[],object:string,name:string):string|undefined=>{
 const field=objects.find(item=>item.apiName===object)?.fields?.find(item=>item.apiName===name);
 return field?.relationship?.targetObject??field?.dataType?.match(/^Lookup\(([^)]+)\)$/i)?.[1];
};
const sessionStorageKey=(pageSessionKey:string)=>'metadrive-page-session:'+pageSessionKey;

function pageSessionId(pageSessionKey:string,override?:string):string{
 if(override)return override;
 // A second-monitor screen (SCREEN(Page,"second")) shares the opener's session.
 try{
  const shared=new URLSearchParams(window.location.search).get('screenSession');
  if(shared&&/^[0-9a-f-]{36}$/i.test(shared))return shared;
 }catch{/* no location */}
 try{
  let value=window.sessionStorage.getItem(sessionStorageKey(pageSessionKey));
  if(!value){value=crypto.randomUUID();window.sessionStorage.setItem(sessionStorageKey(pageSessionKey),value);}
  return value;
 }catch{return crypto.randomUUID();}
}

export function CompiledPageProvider({compiled:browserPlan,script=null,components,objects,request:sendRequest,pageSessionKey,initialState,sessionIdOverride,recordId='',person='',waiting=false,children}:{
 compiled:CompiledPage;script?:LoadedPageScript|null;components:readonly PageComponentMetadata[];objects:ObjectMetadata[];request:Request;pageSessionKey:string;
 initialState?:Record<string,unknown>;sessionIdOverride?:string;recordId?:string;
 /** Who the page is open for: somebody else starts it anew, with none of the rows of before. */
 person?:string;
 /** A popup built before it is asked for: it reads nothing until it opens. */
 waiting?:boolean;children:ReactNode;
}){
 // A server-built file carries its own plan: the page runs exactly that.
 const compiled=script?.plan??browserPlan;
 // The runtime is built again when the page code arrives or metadata reloads:
 // the same page session keeps its state (e.g. what the start action set).
 const carried=useRef<CarriedPageState|null>(null);
 const pageGate=useTabGate();
 // A page with popup boxes of its own whose Page Load opens one (Till locked) shows nothing until that
 // is done: the staff list was on screen half a second and then the lock came over it.
 const opensBox=useMemo(()=>components.some(item=>item.properties?.layerPopup===true)
  &&components.some(item=>/\.Visible\s*=/i.test(JSON.stringify((item.properties?.actionFlows as Record<string,unknown>|undefined)?.pageLoad??''))),[components]);
 const [opening,setOpening]=useState(()=>opensBox&&!waiting&&!pageGate?.paused);
 const openingRef=useRef<HTMLStyleElement|null>(null);
 // A page kept ready runs its Page Load again each time it opens: the same then, before the first draw.
 useEffect(()=>opensBox&&!waiting?pageGate?.subscribe(()=>{
  if(pageGate.paused)return;
  openingRef.current?.setAttribute('data-page-opening','');
  setOpening(true);
 }):undefined,[opensBox,waiting,pageGate]);
 useEffect(()=>{
  if(opening){const timer=window.setTimeout(()=>setOpening(false),OPENING_MS);return ()=>window.clearTimeout(timer);}
  // Popups of later taps move; what was there as the page opened does not.
  const timer=window.setTimeout(()=>openingRef.current?.removeAttribute('data-page-opening'),300);
  return ()=>window.clearTimeout(timer);
 },[opening]);
 const runtime=useMemo<Runtime>(()=>{
  let sessionId=pageSessionId(pageSessionKey,sessionIdOverride);
  // Opened over a tap that is still saving (Pay): on screen at once, read once that save is done.
  let opening=saveBehindPopup();
  // Rows kept from last time are from before that save (the total with an item less).
  const keptRows:typeof readLocal=(owner,key)=>opening?Promise.resolve(undefined):readLocal(owner,key);
  const request=requestAfter(opening,sendRequest);
  void opening?.then(()=>{opening=null;});
  markPageOpen(compiled.apiName);
  const sessionListeners=new Set<()=>void>();
  // Which selections clear which (Category → Product): computed once for the page.
  const store=createCompiledPageStore(compiled,
   carriedPageState(carried.current,pageSessionKey+'\n'+sessionId+'\n'+person,
    typeof initialState?.recordId==='string'?{...initialState,recordId:savedIdOf(initialState.recordId)}:initialState),pageStateDependencies(components));
  carried.current={session:()=>pageSessionKey+'\n'+sessionId+'\n'+person,state:store.get};
  const known=(source:Parameters<typeof lateValuesReady>[0])=>lateValuesReady(source,{till:()=>loadDeviceTill(sendRequest),company:ensureTenantBrand});
  /** Rows an open screen of this session holds, for these parts of the page: with every number and
   * yes/no they say anywhere (texts, formulas, actions) - one left out would show a wrong amount. A
   * text or a link may come with the read behind this. */
  const rowsHeldFor=(ids:readonly string[],object:string,pairs:Array<[string,unknown]>)=>{
   if(!code)return null;
   const said=new Set(compiled.components.filter(item=>ids.includes(item.id)).flatMap(item=>item.searchText.toLowerCase().split(/[^a-z0-9_]+/)));
   const later=new Set((objects.find(item=>item.apiName===object)?.fields??[])
    .filter(field=>/^(?:text|long ?text|textarea|url|link|string)/i.test(field.dataType)).map(field=>field.apiName));
   return code.heldRows(object,pairs,field=>said.has(field.toLowerCase())&&!later.has(field));
  };
  const sourceLoader=compiledSourceLoader(objects,()=>({sessionId,recordId}),loadFlowScreenRecordPage,
   // Chart groups need the page's server build (published app or Preview); without it: none.
   async(object,body)=>{
    if(!endpoint||!script)throw Error('Server groups are not available on this page');
    const answer=await request<{ok?:boolean;groups?:GroupsAnswer['groups'];cut?:boolean}>(endpoint+'/page-code/groups',{method:'POST',
     body:JSON.stringify({...(script.app?{buildId:script.app.buildId}:{previewId:script.previewId}),object,...body})});
    if(!answer?.ok||!Array.isArray(answer.groups))throw Error('Server groups are not available');
    return {groups:answer.groups,cut:answer.cut===true};
   },source=>{
    return opening?opening.then(()=>known(source)):known(source);
   },(source,pairs)=>known(source)?null:rowsHeldFor(source.components,source.objectApiName,pairs));
  // Local copy: last rows drawn at once on open (per user; session and followed till in the key).
  const own:{runtime:Runtime|null}={runtime:null};
  const localContext=()=>[sessionId,mirrorDeviceKey(),tillDeviceKey()];
  const data=createCompiledDataLayer(compiled,sourceLoader,store.get,objects,
   {owner:currentSessionUserId,context:localContext,read:keptRows,write:writeLocal,fingerprint},
   {value:(object,row,field)=>{
     const at=field.indexOf('.');
     if(at<0)return row[field];
     const lookup=row[field.slice(0,at)],target=lookupTarget(objects,object,field.slice(0,at)),rest=field.slice(at+1);
     if(!target||rest.includes('.')||typeof lookup!=='string'||!own.runtime)return undefined;
     const record=pointedAt.get(own.runtime)?.get(target)?.get(lookup);
     // A record held without a value in this field: blank, not unknown.
     return record?record[rest]??null:undefined;
    },
    read:async(object,rows,fields)=>{
     for(const name of new Set(fields.filter(field=>field.includes('.')).map(field=>field.split('.')[0]))){
      const target=lookupTarget(objects,object,name);
      if(!target||!own.runtime)continue;
      const have=pointedAt.get(own.runtime)?.get(target);
      const ids=[...new Set(rows.map(row=>row[name]).filter((id):id is string=>typeof id==='string'&&!have?.has(id)))];
      for(let start=0;start<ids.length;start+=100)keepPointedAt(own.runtime,target,
       (await loadFlowScreenRecordPage(target,{limit:100,filters:[{field:'Id',operator:'in',value:ids.slice(start,start+100)}]})).records as Record<string,unknown>[]);
     }
    }});
  // Published app pages and Builder Preview run their generated code.
  const endpoint=script?.app?'/apps/'+encodeURIComponent(script.app.appId)
   :script?.previewId?'/pages/'+encodeURIComponent(compiled.apiName):'';
  const code=script?.code&&endpoint?createPageCodeRuntime(script.code,{request,endpoint,
   build:script.app?{buildId:script.app.buildId}:{previewId:script.previewId},
   sessionId:()=>sessionId,state:store.get,page:compiled.apiName,recordId:()=>recordId,company:ensureTenantBrand,live:isLiveConnected,
   readRows:async(object,criteria)=>{
    const found=await loadFlowScreenRecordPage(object,{limit:100,forceRefresh:true,
     filters:criteria.map(([field,value])=>Array.isArray(value)?{field,operator:'in' as const,value:value.map(String)}
      :{field,operator:'eq' as const,value:String(value)})});
    return found.total>found.records.length?null:found.records as Record<string,unknown>[];
   },
   fieldsOf:object=>objects.find(item=>item.apiName===object)?.fields.map(field=>field.apiName),
   lookupTarget:(object,field)=>lookupTarget(objects,object,field),
   local:{key:()=>currentSessionUserId()?'sets|'+compiled.apiName+'|'+fingerprint([script!.code!.recordSets.map((set:{key:string})=>set.key),localContext()]):null,
    read:key=>keptRows(currentSessionUserId(),key),write:(key,value)=>writeLocal(currentSessionUserId(),key,value)},
   // Rows of an Object the page shows now (a product grid): held rows follow them.
   // `CartLine.Product`: the products those rows point at.
   shownRows:rows=>{
    const [object,field='Id']=rows.split('.');
    return [...new Set(compiled.dataSources.filter(source=>source.objectApiName===object)
     .flatMap(source=>data.get(source.id).records.map(row=>String(row[field]??''))).filter(Boolean))];
   }}):null;
  code?.listRows(object=>compiled.dataSources.filter(source=>source.objectApiName===object).flatMap(source=>data.get(source.id).records));
  data.prime();
  const stateNames=new Map([...componentInstanceNames(components)].map(([id,name])=>[id,componentStateName(name)]));
  const typing=new Map<string,number>();
  const publish=(name:string,value:ComponentState)=>{
   const changed=store.select('collection',name,value);
   if(changed.length)void data.stateChanged(changed);
  };
  const idsByName=new Map([...stateNames].filter(([,name])=>name).map(([id,name])=>[String(name).toLowerCase(),id]));
  const givenKey=(name:string)=>COMPONENT_VALUES+'.'+name.toLowerCase();
  const built:Runtime={
   publishState(componentId:string,value:unknown,settled=false){
    const name=stateNames.get(componentId);
    const next=name?componentStateFromEvent(value):null;
    if(!name||!next)return;
    // Typed or picked by the user: a value given by an action no longer overrides it.
    if(store.get()[givenKey(name)]!==undefined){store.set(givenKey(name),undefined);store.redraw([componentId]);}
    window.clearTimeout(typing.get(componentId));
    // The value is held at once (a button tapped right after typing reads it);
    // typed text (Search Box) reloads lists after a short pause, once, not per key.
    // A Search Box already waited for the last key (`settled`): lists reload now, not 250 ms later.
    if(typeof value==='string'){
     const changed=store.select('collection',name,next);
     // Rows this page has already: shown with each key; the server is asked after the pause.
     if(changed.length&&!settled)data.showHeld(changed);
     if(changed.length&&settled)void data.stateChanged(changed);
     else if(changed.length)typing.set(componentId,window.setTimeout(()=>void data.stateChanged(changed),250));
    }
    else publish(name,next);
   },
   giveValue(name:string,value:unknown){
    const id=idsByName.get(name.toLowerCase());
    const plain=value===null||value===undefined?'':value;
    const next=componentStateFromEvent(plain);
    // No component of that name: a page variable (@ThisPage.Picked.Value = …), no
    // hidden component needed. Formulas read it the same way; nothing is drawn.
    if(!id){
     if(!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(name))throw Error('Invalid page value name '+name);
     return next?store.select('collection',name,next):[];
    }
    const stateName=stateNames.get(id);
    // The component is on the page but has no value (e.g. a button or a picture).
    if(!stateName)throw Error(name+' cannot hold a value');
    store.set(givenKey(stateName),{value:plain});
    const changed=next?store.select('collection',stateName,next):[];
    store.redraw([id]);
    return changed;
   },
   givenValue(componentId:string){
    const name=stateNames.get(componentId);
    const held=name?store.get()[givenKey(name)]:undefined;
    return held&&typeof held==='object'?held as {value:unknown}:null;
   },
   pickedId(componentId:string){
    const name=stateNames.get(componentId);
    return name?String(readComponentState(store.get().collectionSelections,name,'Id')??''):'';
   },
   setProperties(name:string,values:Record<string,unknown>){
    const id=idsByName.get(name.toLowerCase());
    const stateName=id?stateNames.get(id):null;
    if(!id)throw Error('There is no component named '+name+' on this page');
    if(!stateName)throw Error(name+' cannot hold a value');
    store.setProperties(stateName,id,'set',values);
   },
   heldProperties(componentId:string){
    const name=stateNames.get(componentId);
    if(!name)return {};
    const result:Partial<Record<UiProperty,string|boolean>>={};
    for(const prop of UI_PROPERTIES){
     const value=setComponentProperty(store.get(),name,prop);
     if(value===undefined)continue;
     result[prop]=TEXT_UI_PROPERTIES.has(prop)?String(value??''):value===true;
    }
    return result;
   },
   reportProperties(componentId:string,values:Record<string,unknown>){
    const name=stateNames.get(componentId);
    if(name)store.setProperties(name,undefined,'auto',values);
   },compiled,script,code,byId:new Map(compiled.components.map(item=>[item.id,item])),store,data,request,objects,
   searchRecords:async(sourceId:string,query:string)=>{
    const source=compiled.dataSources.find(item=>item.id===sourceId);
    if(!source)throw Error('Search Box has no configured Object data source');
    return sourceLoader.search(source,store.get(),query);
   },
   groups:async(sourceId:string,request:GroupsRequest)=>{
    const source=data.source(sourceId);
    if(!source)throw Error('This chart has no Object data source');
    return sourceLoader.groups(source,store.get(),request);
   },
   pageSessionKey,recordId,pageLoaded:()=>setOpening(false),ownTaps:newTapLedger(),linked:createLinkedRecords(objects,pageSessionKey),
   heldRecord:(componentId:string,object:string,id:string)=>rowsHeldFor([componentId],object,[['Id',id]])?.[0],
   sessionId:()=>sessionId,
   subscribeSession(listener){sessionListeners.add(listener);return ()=>{sessionListeners.delete(listener);};},
   resetSession(next){
    sessionId=next??crypto.randomUUID();
    try{window.sessionStorage.setItem(sessionStorageKey(pageSessionKey),sessionId);}catch{/* private window */}
    store.reset({});
    sessionListeners.forEach(listener=>listener());
    void data.start({shownFirst:true});
    void code?.loadSets().catch(reportedAs('Record sets did not load'));
   },
   broadcastState(changes){
    for(const change of changes)window.dispatchEvent(new CustomEvent('metadrive:page-local-state',{
     detail:{pageSessionKey,key:change.key,value:change.value,origin:compiledOrigin}}));
   },
   broadcastSaved(detail){
    window.dispatchEvent(new CustomEvent('metadrive:page-flow-mutated',{
     detail:{...detail,pageSessionKey,sessionId,origin:compiledOrigin}}));
   }};
  own.runtime=built;
  return built;
 // One runtime per compiled page version; metadata edits recompile.
 },[compiled,script,components,objects,sendRequest,pageSessionKey,sessionIdOverride,recordId,person]);
 const shownBefore=useRef<{runtime:Runtime;of:string}|null>(null);
 useLayoutEffect(()=>{
  const of=pageSessionKey+'\n'+person,before=shownBefore.current;
  if(before&&before.of===of)handOver(before.runtime,runtime);
  shownBefore.current={runtime,of};
 },[runtime,pageSessionKey,person]);
 useEffect(()=>{
  if(waiting)return;
  // Lists on screen first; those on hidden tabs when opened, or quietly afterwards.
  void runtime.data.start({shownFirst:true});
  // While the app is open in this tab, the server knows this device's open sale is live.
  startDevicePresence();
  // Which Till this device is: the app asks on its own pages (Page Builder), not the engine.
  // Smart Paired Screens components on this page list and pair screens through Core.
  installPairedScreensBridge(runtime.request);
  // @ThisTenant.Company.Logo / Name: compiled pages load the brand themselves.
  void ensureTenantBrand();
  // Company settings saved (here, on another till or in Setup): @ThisTenant.Company reads the new values.
  const stopBrand=subscribeLiveChanges(event=>{
   if(event.kind==='change'&&event.change.object==='Company')void refreshTenantBrand();
   // This device's Till was picked on another device: this page opens again without it (its own
   // Page Load then asks which till this is). Nobody is signed out.
   if(event.kind==='change'&&event.change.object==='NamedDevice'&&runtime.code?.asksTill)
    void lostDeviceTill(runtime.request).then(lost=>{if(lost)window.location.reload();},()=>undefined);
  });
  // Permissions: reloaded at once when roles change (live notice), and checked every 5 minutes.
  const stopPermissionRefresh=startPermissionRefresh();
  // This device became another Till while the page is open: its products at once, not at the next timed refresh.
  const stopTill=whenTillChanges(runtime.compiled.dataSources,id=>{
   if(!runtime.data.cold(id))void runtime.data.reload(id,true).catch(reportedAs('List reload failed'));});
  // Rows for instant taps and totals: one request with the first data.
  void runtime.code?.loadSets().catch(error=>console.warn('[PageCode] record sets:',error instanceof Error?error.message:error));
  // Held rows for the rows the page shows (option groups of the products on screen)
  // follow those rows: a new category or search reads them again.
  const unsubscribeShown=[...new Set((runtime.code?.shownObjects??[]).map(rows=>rows.split('.')[0]))].flatMap(object=>runtime.compiled.dataSources
   .filter(source=>source.objectApiName===object)
   .map(source=>runtime.data.subscribe(source.id,()=>runtime.code?.shownChanged(),true)));
  // A state value the held rows depend on ($state.x in their criteria) reloads them.
  // Packing the app shortens names, so $ can be any name here.
  const setStateKeys=new Set((runtime.code?.code.recordSets??[]).flatMap(set=>
   [...String(set.criteria).matchAll(/[\w$]\.state\(["'`]([A-Za-z0-9_]+)["'`]\)/g)].map(match=>match[1].toLowerCase())));
  const unsubscribeState=setStateKeys.size?runtime.store.subscribeKeys([...setStateKeys],()=>{
   void runtime.code?.loadSets().catch(reportedAs('Record sets did not load'));
  }):undefined;
  // Flows and screens speak window events: fold them into the one store.
  const onState=(event:Event)=>{
   const detail=(event as CustomEvent<{pageSessionKey?:string;key?:string;value?:unknown;origin?:string}>).detail;
   if(detail?.origin===compiledOrigin||detail?.pageSessionKey!==runtime.pageSessionKey)return;
   if(typeof detail.key!=='string'||!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(detail.key))return;
   const changed=runtime.store.select('state',detail.key,detail.value);
   if(changed.length)void runtime.data.stateChanged(changed);
  };
  // A plain component (no formulas of its own, e.g. a Numpad or Text box) changed: its
  // value is @ThisPage.<Name>.Value for every formula on the page, like a compiled one.
  const onInteraction=(event:Event)=>{
   const detail=(event as CustomEvent<{pageSessionKey?:string;componentId?:string;event?:string;value?:unknown}>).detail;
   if(detail?.pageSessionKey!==runtime.pageSessionKey||typeof detail.componentId!=='string')return;
   if(detail.event!=='change'&&detail.event!=='select')return;
   runtime.publishState(detail.componentId,detail.value);
  };
  window.addEventListener('metadrive:page-component-interaction',onInteraction);
  const onSaved=(event:Event)=>{
   const detail=(event as CustomEvent<PageMutationDetail&{origin?:string}>).detail;
   if(detail?.origin===compiledOrigin||detail?.pageSessionKey!==runtime.pageSessionKey)return;
   // A Flow that started a new page session moves the whole page to it.
   if(detail.sessionId&&detail.sessionId!==runtime.sessionId()){runtime.resetSession(detail.sessionId);return;}
   void runtime.data.saved(detail);
   // Another page part (a popup, a Flow) saved: the held rows and totals over what it saved
   // are read again (all of them when it does not say what it saved).
   const written=detail.objectApiNames?.length?withDependentObjects(detail.objectApiNames,runtime.objects):undefined;
   void (written?runtime.code?.liveChanged(written):runtime.code?.loadSets())?.catch(reportedAs('Record sets did not load'));
  };
  const onSelected=(event:Event)=>{
   const detail=(event as CustomEvent<{pageSessionKey?:string;name?:string;value?:unknown}>).detail;
   if(detail?.pageSessionKey!==runtime.pageSessionKey||typeof detail.name!=='string'
     ||!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(detail.name))return;
   const changed=runtime.store.select('collection',detail.name,detail.value);
   if(changed.length)void runtime.data.stateChanged(changed);
  };
  window.addEventListener('metadrive:page-local-state',onState);
  window.addEventListener('metadrive:page-flow-mutated',onSaved);
  window.addEventListener('metadrive:page-collection-selected',onSelected);
  // Opened for a sale that was not saved yet: its Id is known now.
  const savedAs=(from:string,to:string)=>{
   if(from===to||runtime.store.get().recordId!==from)return;
   runtime.code?.rowSavedAs(from,to);
   const changed=runtime.store.select('state','recordId',to);
   runtime.broadcastState([{key:'recordId',value:to}]);
   if(changed.length)void runtime.data.stateChanged(changed);
   void runtime.code?.loadSets().catch(reportedAs('Record sets did not load'));
  };
  const stopSavedIds=onSavedId(savedAs);
  // Saved between the tap and this moment.
  const openedFor=String(runtime.store.get().recordId??'');
  savedAs(openedFor,savedIdOf(openedFor));
  // A selling page (a session-scoped cart) tells the server which sale this device is on,
  // so its paired screens show that sale only (held and old sales drop off).
  const sells=sellsBySession(runtime.compiled.dataSources,Boolean(runtime.code?.readsMirror));
  // A clock on the page (NOW() in a text) goes on by itself, at each new minute.
  const clocks=runtime.compiled.components.filter(item=>/\bnow\s*\(/i.test(item.searchText)).map(item=>item.id);
  let clock:number|undefined;
  const nextMinute=()=>{clock=window.setTimeout(()=>{if(!pageGate?.paused)runtime.code?.tick(clocks);nextMinute();},60_000-Date.now()%60_000+50);};
  if(clocks.length&&runtime.code)nextMinute();
  // A page built before it is opened sells nothing yet.
  const reportSale=()=>{if(sells&&!pageGate?.paused)void runtime.request('/screens/session',{method:'POST',
   body:JSON.stringify({deviceKey:tillDeviceKey(),sessionId:runtime.sessionId()})}).catch(reportedAs('Page session report failed'));};
  reportSale();
  const unsubscribeSale=runtime.subscribeSession(reportSale);
  const showDisplay=()=>{if(sells&&!pageGate?.paused)autoOpenCustomerDisplay(runtime.sessionId());};
  const stopPageGate=pageGate?.subscribe(()=>{if(!pageGate.paused){reportSale();showDisplay();}});
  // "Customer display on second screen" On for this device: the till opens it as it loads.
  showDisplay();
  // Another page drives this one (@Pages.ThisPage.Component.Value = …, @Pages.ThisPage.SubName):
  // from this window, the till that opened it, or (paired screens) the device it follows.
  const takeValue=(message:PageValueMessage)=>{
   if(pageGate?.paused)return; // kept out of sight: not open
   try{
    if(/^(?:value|text)$/i.test(message.property)){
     const changed=runtime.giveValue(message.component,message.value);
     if(changed.length)void runtime.data.stateChanged(changed);
     return;
    }
    const prop=uiProperty(message.property);
    if(!prop)throw Error('Unknown component property '+message.property);
    runtime.setProperties(message.component,{[prop]:uiPropertyValue(prop,message.value)});
   }catch(error){reportPageError('Value from another page not shown',error);}
  };
  // The page's Public Sub runs on the component that keeps the page code (its action "sub_<Name>").
  const takeRun=(sub:string)=>{if(!pageGate?.paused)window.dispatchEvent(new CustomEvent(PAGE_RUN_EVENT+':'+runtime.pageSessionKey,{detail:{sub}}));};
  const stopPageMessages=listenPageMessages(runtime.compiled.apiName,takeValue,takeRun);
  const applyMirrored=mirroredPageApplier(runtime.compiled.apiName,takeValue,takeRun);
  // A customer display follows the Till's sale live: nobody taps the display itself.
  const stopMirror=startMirrorLiveRefresh(runtime.compiled.dataSources,Boolean(runtime.code?.readsMirror),{
   reload:(id,fresh)=>runtime.data.reload(id,fresh),
   // The display shows the sale the till is on now: it takes the till's page session.
   followSale:()=>followMirroredSale({mirrorKey:mirrorDeviceKey(),request:runtime.request,
    sessionId:runtime.sessionId,resetSession:runtime.resetSession,openedWithSession:openedWithScreenSession(),
    // SCREEN(this page, MultiPage, n) on the till: this screen opens that tab.
    onTabs:tabs=>showMirroredTabs(runtime.compiled.apiName,tabs),
    // @Pages.<this page>.… run on the till: values and Subs for this screen.
    onPages:(values,runs)=>applyMirrored(values,runs)}),
   loadSets:runtime.code?()=>runtime.code!.loadSets():undefined,
   refreshTotals:runtime.code?()=>runtime.code!.refreshTotals():undefined,
   subscribeDevice:subscribeDeviceTill,
   isLive:isLiveConnected,
   subscribeLive:listener=>subscribeLiveChanges(event=>{
    if(event.kind==='resync')listener('resync');
    else if(event.kind==='screen'&&event.device===mirrorDeviceKey())listener('screen');
   }),
   tapsWaiting:()=>waitingFor(runtime.ownTaps).ids.size>0,
   paired:Boolean(openerMirrorKey())});
  // Live changes: records saved anywhere (another till, a display's till, a Flow, another
  // user) show here at once. Only the lists and totals over those Objects are read again.
  // A display (it reads @ThisPage.Device.MirrorKey) moves to the followed device's sale as
  // soon as that device taps on it, without waiting for the screen notice.
  const followsDevice=Boolean(runtime.code?.readsMirror)||mirrorSources(runtime.compiled.dataSources).length>0;
  const stopLive=connectPageLive({apiName:runtime.compiled.apiName,pageSessionKey:runtime.pageSessionKey,
   dataSources:runtime.compiled.dataSources,data:runtime.data,code:runtime.code,
   follow:followsDevice?(device,session)=>{
    if(device!==mirrorDeviceKey())return false;
    setFollowingSale(true);
    if(session===runtime.sessionId())return false;
    runtime.resetSession(session);
    return true;
   }:undefined},undefined,undefined,runtime.ownTaps,pageGate);
  const stopHeld=runtime.linked.watch(news=>dropPointedAt(runtime,news)),stopLinked=runtime.linked.start();
  return ()=>{
   runtime.data.stop();runtime.code?.stop();window.clearTimeout(clock);
   stopHeld();stopLinked();
   stopLive();
   stopBrand();stopPermissionRefresh();stopTill();
   unsubscribeShown.forEach(stop=>stop());
   stopMirror();stopPageMessages();unsubscribeSale();stopPageGate?.();
   unsubscribeState?.();stopSavedIds();
   window.removeEventListener('metadrive:page-local-state',onState);
   window.removeEventListener('metadrive:page-component-interaction',onInteraction);
   window.removeEventListener('metadrive:page-flow-mutated',onSaved);
   window.removeEventListener('metadrive:page-collection-selected',onSelected);
  };
 },[runtime,pageGate,waiting]);
 // Beside the page, not around it: the page fits itself to the box it is in.
 return <CompiledRuntimeContext.Provider value={runtime}>
  {opensBox&&<style ref={openingRef} data-page-opening="">{opening?'[data-page-opening]~*{visibility:hidden!important}':''}</style>}
  {children}</CompiledRuntimeContext.Provider>;
}

/** A page is never kept back longer than this (a slow line). */
const OPENING_MS=3000;
/** Redraw when (and only when) this component's own readers fire. */
function useComponentState(runtime:Runtime,id:string){
 const gate=useTabGate();
 const subscribe=useCallback((listener:()=>void)=>gatedSubscribe(gate,heard=>runtime.store.subscribeComponent(id,heard),listener),[runtime,id,gate]);
 return useSyncExternalStore(subscribe,runtime.store.get,runtime.store.get);
}
/** A list that does not scroll loads batches by itself up to this many rows. */
const AUTO_LOAD_ROWS=2000;
const emptySource={records:[] as Record<string,unknown>[],total:0,loading:false,error:'',hasMore:false,loadingMore:false,predictable:false,version:0};
function useSourceSnapshot(runtime:Runtime,sourceId:string|undefined){
 const gate=useTabGate();
 const subscribe=useCallback((listener:()=>void)=>sourceId?gatedSubscribe(gate,heard=>runtime.data.subscribe(sourceId,heard),listener,true):()=>{},[runtime,sourceId,gate]);
 return useSyncExternalStore(subscribe,
  ()=>sourceId?runtime.data.get(sourceId):emptySource,
  ()=>sourceId?runtime.data.get(sourceId):emptySource);
}
const eventPayload=(value:unknown):Record<string,unknown>=>
 value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{value};
const identifier=/^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** Declarative action inputs ($state, $event, $session, $record, structured). Never scripts. */
function resolveInput(raw:unknown,payload:Record<string,unknown>,state:Readonly<Record<string,unknown>>,
 sessionId:string,record:Readonly<Record<string,unknown>>|undefined):unknown{
 const source=declarativeSource(raw);
 const again=(candidate:unknown)=>resolveInput(candidate,payload,state,sessionId,record);
 if(source&&typeof source==='object'&&!Array.isArray(source)){
  const option=source as Record<string,unknown>;
  if(option.source==='ToNumber'||option.source==='ProjectRecords')return resolveStructuredFlowInput(option,again);
  if(option.source==='FirstNonEmpty'&&Array.isArray(option.values)&&option.values.length>0&&option.values.length<=5){
   for(const candidate of option.values){
    const result=again(candidate);
    if(typeof result==='string'&&result.trim())return result.trim();
   }
   return '';
  }
  if(option.source==='NormalizePhone'){
   const result=again(option.value);
   return typeof result==='string'?result.replace(/[^0-9]/g,''):'';
  }
  return undefined;
 }
 if(source==='$session')return sessionId;
 if(typeof source==='string'&&source.startsWith('$state.'))return resolvePageStatePath(state,source.slice(7));
 if(source==='$event')return payload;
 if(typeof source==='string'&&source.startsWith('$event.'))
  return source.slice(7).split('.').reduce<unknown>((current,key)=>
   current&&typeof current==='object'&&!['__proto__','prototype','constructor'].includes(key)
    ?(current as Record<string,unknown>)[key]:undefined,payload);
 if(typeof source==='string'&&source.startsWith('$record.')){
  const field=source.slice(8);
  return /^[A-Za-z][A-Za-z0-9_]*$/.test(field)?record?.[field]:undefined;
 }
 return source;
}

type ChannelAccess={userId:string;viewAll:boolean;grants:ChannelGrant[];eligibleAssignees:{id:string;name:string;channelAccountId:string}[]};
const noChannelAccess:ChannelAccess={userId:'',viewAll:false,grants:[],eligibleAssignees:[]};
/** Channel grants for record presenters: authenticated API only, refreshed on focus. */
function useChannelAccess(request:Request,path:unknown,version:number):ChannelAccess{
 const [access,setAccess]=useState<ChannelAccess>(noChannelAccess);
 useEffect(()=>{
  setAccess(noChannelAccess);
  const accessPath=String(path??'');
  if(!/^\/[A-Za-z0-9/_-]+$/.test(accessPath))return;
  let active=true,request_=0;
  const load=()=>{
   const id=++request_;
   void request<ChannelAccess>(accessPath).then(value=>{if(active&&id===request_)setAccess(value);})
    .catch(error=>{reportPageError('Channel access check failed',error);if(active&&id===request_)setAccess(noChannelAccess);});
  };
  load();
  const onVisible=()=>{if(document.visibilityState==='visible')load();};
  window.addEventListener('focus',load);document.addEventListener('visibilitychange',onVisible);
  const timer=window.setInterval(onVisible,20000);
  return ()=>{active=false;window.clearInterval(timer);
   window.removeEventListener('focus',load);document.removeEventListener('visibilitychange',onVisible);};
 },[request,path,version]);
 return access;
}
/** Contact choices: one authorised read of the configured contacts Object. */
function useContactChoices(properties:Readonly<Record<string,unknown>>,version:number){
 const object=typeof properties.contactsObjectApiName==='string'?properties.contactsObjectApiName:'';
 const [rows,setRows]=useState<Record<string,unknown>[]>([]);
 useEffect(()=>{
  let active=true;
  setRows([]);
  if(!object)return ()=>{active=false;};
  void loadFlowScreenRecords(object).then(value=>{if(active)setRows(value);}).catch(error=>{reportPageError('Flow screen rows did not load',error);if(active)setRows([]);});
  return ()=>{active=false;};
 },[object,version]);
 if(!object)return null;
 return rows.map(row=>({id:String(row.Id??''),name:String(row[String(properties.contactNameFieldApiName??'')]??''),
  phone:String(row[String(properties.contactPhoneFieldApiName??'')]??'')})).filter(contact=>contact.id&&contact.phone);
}

export function CompiledComponentNode({definition,component,objectApiName,formFactor,apps,pages,currentAppId,
 availableFlows,reports,onNavigate,onLaunchFlow,children}:{
 definition:LibraryComponentMetadata;component:PageComponentMetadata;objectApiName:string;
 formFactor:'Desktop'|'Tablet'|'Phone';apps:LightningAppMetadata[];pages:LightningPageMetadata[];currentAppId:string;
 availableFlows:Flows;reports?:unknown[];
 onNavigate:(route:never)=>void;onLaunchFlow:(flowApiName:string,inputs?:Record<string,unknown>,context?:{requestId?:string})=>void;
 children?:ReactNode;
}){
 const runtime=useCompiledPageRuntime()!;
 const compiled=runtime.byId.get(component.id)!;
 const state=useComponentState(runtime,component.id);
 const given=runtime.givenValue(component.id);
 // `@ThisPage.Name.Caption / .Disabled / .Visible = …` set by an action.
 const heldProps=runtime.heldProperties(component.id);
 // A card grid keeps its marked card and the page's own value the same (SmartRuntime.jsx).
 const pagePick=useMemo(()=>({id:()=>runtime.givenValue(component.id)?'given':runtime.pickedId(component.id),
  publish:(value:unknown)=>runtime.publishState(component.id,value),
  subscribe:(listener:()=>void)=>runtime.store.subscribeAll(listener)}),[runtime,component.id]);
 const reportProperties=useCallback((values:Record<string,unknown>)=>runtime.reportProperties(component.id,values),[runtime,component.id]);
 const source=useSourceSnapshot(runtime,compiled.dataSourceId);
 const gate=useTabGate();
 const subscribeSession=useCallback((listener:()=>void)=>gatedSubscribe(gate,runtime.subscribeSession,listener),[runtime,gate]);
 const sessionId=useSyncExternalStore(subscribeSession,runtime.sessionId,runtime.sessionId);
 const [actionError,setActionError]=useState('');
 // Page code: this component's formulas as plain functions; redraw when held rows change.
 const subscribeCode=useCallback((listener:()=>void)=>runtime.code?gatedSubscribe(gate,runtime.code.subscribe,listener):()=>{},[runtime.code,gate]);
 const codeVersion=useSyncExternalStore(subscribeCode,
  ()=>runtime.code?.versionFor(component.id)??0,()=>runtime.code?.versionFor(component.id)??0);
 const formulaCode=useMemo(()=>{
  const code=runtime.code;
  if(!code)return null;
  // A formula text not in the page file (given at run time) is converted by the same converter.
  return {functions:code.formulasFor(component.id),version:codeVersion,
   compile:(text:unknown)=>code.compile(text,objectApiName,component.id),
   compileNode:(node:Expression)=>code.compileNode(node,objectApiName,component.id)};
 },[runtime.code,component.id,codeVersion,objectApiName]);
 const properties=useMemo(()=>resolveMetadataProperties({...component.properties,objectApiName},runtime.objects,availableFlows),
  [component.properties,objectApiName,runtime.objects,availableFlows]);
 const actionFlows=(properties.actionFlows&&typeof properties.actionFlows==='object'&&!Array.isArray(properties.actionFlows)
  ?properties.actionFlows:{}) as Record<string,unknown>;
 const fields=runtime.objects.find(item=>item.apiName===objectApiName)?.fields??[];
 // Resolve metadata-validated parent lookups for each Card/Table row, not only
 // for a single record page. Every read still goes through tenant/RBAC API.
 // Related values (e.g. a cart line's Product image) are read again only when the rows or
 // the records they point to change, not on every save of the rows themselves (a quantity
 // change keeps the same Product). While a read is running the previous values stay on
 // screen, so images and names do not blink.
 const mentionLookups=useMemo(()=>[...new Set(referencedMentionPaths(properties,runtime.objects,objectApiName)
  .map(path=>path.steps[0]?.lookupField).filter((field):field is string=>Boolean(field)))],
  [properties,runtime.objects,objectApiName]);
 // Worked out once per change of rows or properties (not on every render).
 const rowMentionKey=useMemo(()=>JSON.stringify([objectApiName,source.records.map(row=>[row.Id,...mentionLookups.map(field=>row[field]??null)]),
  Object.entries(properties).filter(([,value])=>typeof value==='string'&&value.includes('@'))]),
  [objectApiName,source.records,mentionLookups,properties]);
 const [rowMentions,setRowMentions]=useState<{key:string;rows:Record<string,unknown>[]} |null>(null);
 const lastMentionValues=useRef<Map<string,unknown>>(null!);
 lastMentionValues.current??=mentionValuesOf(runtime,component.id);
 const [tappedShown,setTappedShown]=useState(0);
 // Read when the rows change, and again when a record they point at is saved (linkedRecords.ts).
 const linkedValues=useMemo(()=>createLinkedValues({objects:runtime.objects,gate,values:lastMentionValues.current,limit:POINTED_AT_LIMIT,
  getRecord:async(target,id)=>{
   const result=await runtime.request<{record:Record<string,unknown>}>(
    '/records/'+encodeURIComponent(target)+'/'+encodeURIComponent(id));
   return result.record?.Id===id?result.record:undefined;
  },
  getRecords:async(target,ids,fresh)=>{
   const rows=(await loadFlowScreenRecordPage(target,{limit:100,filters:[{field:'Id',operator:'in',value:[...ids]}],...(fresh?{forceRefresh:true}:{})})).records;
   keepPointedAt(runtime,target,rows as Record<string,unknown>[]);
   return rows;
  },
  recent:runtime.linked.recent,draw:setRowMentions,
  failed:error=>{reportPageError('Row mentions did not load',error);setRowMentions(null);}}),[runtime,gate]);
 useEffect(()=>linkedValues.start(runtime.linked.watch),[runtime,linkedValues]);
 useEffect(()=>{
  let active=true;
  if(!objectApiName||!source.records.length||
    !referencedMentionPaths(properties,runtime.objects,objectApiName).some(path=>path.steps.length))
   return()=>{active=false};
  // Rows new on screen (a line just tapped, a tab opened again, another category) whose records
  // this page already holds: names and pictures show with them, not after the read below.
  const unknown=source.records.filter(row=>!lastMentionValues.current.has(String(row.Id)));
  if(unknown.length){
   const missing=new Set<string>();
   const held=async(target:string,ids:readonly string[])=>{
    const shown=runtime.compiled.dataSources.filter(item=>item.objectApiName===target)
     .flatMap(item=>runtime.data.get(item.id).records).filter(row=>ids.includes(String(row.Id)));
    const have=new Set(shown.map(row=>String(row.Id))),pointed=pointedAt.get(runtime)?.get(target);
    const found=[...shown,...ids.filter(id=>!have.has(id)).map(id=>pointed?.get(id)).filter((row):row is Record<string,unknown>=>Boolean(row))];
    for(const id of ids)if(!found.some(row=>String(row.Id)===id))missing.add(id);
    return found;
   };
   void resolveCollectionMentionRows(runtime.objects,objectApiName,unknown,properties,
    async(target,id)=>(await held(target,[id]))[0],held).then(rows=>{
     if(!active)return;
     let any=false;
     for(const row of rows){
      const id=String(row.Id);
      // The read below answered first, or a record this row points at is not held here.
      if(lastMentionValues.current.has(id)||!isOptimisticId(row.Id)&&mentionLookups.some(field=>missing.has(String((row as Record<string,unknown>)[field]??''))))continue;
      lastMentionValues.current.set(id,(row as {__mentionValues?:unknown}).__mentionValues);any=true;
     }
     if(any)setTappedShown(count=>count+1);
    }).catch(()=>undefined);
  }
  const leave=linkedValues.show({key:rowMentionKey,root:objectApiName,rows:source.records,properties});
  return()=>{active=false;leave();};
  // source.records is read through the key: rows changing only their own fields reuse the values.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[rowMentionKey,runtime,properties,objectApiName,linkedValues]);
 const displayRows=useMemo(()=>{
  const known=lastMentionValues.current;
  // Related values by row Id (one Map, not a search of every row for every row).
  const fresh=rowMentions?.key===rowMentionKey
   ?new Map(rowMentions.rows.map(item=>[item.Id,(item as {__mentionValues?:unknown}).__mentionValues])):null;
  // Fresh row fields + the related values already read for that row.
  return source.records.map(row=>{
   const id=String(row.Id??'');
   // A line just saved is the provisional line it replaces: same place, same related values.
   const before=firstShownAs(id);
   const values=fresh?fresh.get(row.Id):known.get(id)??(before?known.get(before):undefined);
   return values===undefined&&!before?row:{...row,...(values===undefined?{}:{__mentionValues:values}),...(before?{__rowKey:before}:{})};
  });
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[source.records,rowMentions,rowMentionKey,tappedShown]);
 // @Object.Field mentions: same authorised loader; it reads only when a record id is bound.
 const mentionRoot=runtime.compiled.targetObject||objectApiName;
 const boundRecordId=runtime.recordId||explicitMentionRecordId(properties);
 const [linkedVersion,setLinkedVersion]=useState(0);
 const mentionContext=useRelationshipMentionContext(runtime.objects,mentionRoot,boundRecordId,
  properties,runtime.request,source.version+linkedVersion,(object,id)=>runtime.heldRecord(component.id,object,id));
 // The record itself or one it points at was saved: read again behind what is shown.
 const boundReads=useMemo(()=>boundRecordId?linkedReads(referencedMentionPaths(properties,runtime.objects,mentionRoot),mentionRoot):new Map<string,boolean>(),
  [boundRecordId,properties,runtime.objects,mentionRoot]);
 const boundNow=useRef({reads:boundReads,records:mentionContext.records,id:boundRecordId});
 boundNow.current={reads:boundReads,records:mentionContext.records,id:boundRecordId};
 useEffect(()=>followLinked({gate,reads:()=>boundNow.current.reads,
  pointsAt:id=>{
   const {records,id:own}=boundNow.current,shown=Object.values(records);
   // Not read yet: it may be any.
   return id===own||!shown.length||shown.some(record=>record?.Id===id);
  },
  read:()=>{setLinkedVersion(count=>count+1);return Promise.resolve(true);}}).start(runtime.linked.watch),[runtime,gate]);
 const resolved=useMemo(()=>{
  const bound=bindPageStateProperties(resolveMentionProperties(properties,mentionContext.records,mentionContext.fields,
   runtime.objects,mentionRoot),state);
  // Row-level @Object.Field formulas stay as written: list renderers resolve them per row.
  const withRows={...bound,...Object.fromEntries(Object.entries(properties).filter(([,value])=>
   typeof value==='string'&&/@[A-Za-z][A-Za-z0-9_]*\.[A-Za-z]/.test(value)))};
  // Page-level display formulas (page state, session, plain functions) run from the
  // converted page file. Row, Object, collection and database formulas stay with the
  // component, which resolves them per record with the same formula library.
  const script=runtime.script;
  if(!script)return withRows;
  const textKinds=['TEXT','LONG_TEXT','TEXTAREA','STRING'];
  const fromFile:Record<string,unknown>={};
  for(const formula of compiled.formulas){
   const run=script.formulas[component.id+':'+formula.property];
   if(!run||formula.error||formula.property.includes('.')||withRows[formula.property]!==formula.source)continue;
   if(!definition.propertyDefinitions?.some(item=>item.propertyKey===formula.property&&textKinds.includes(item.kind)))continue;
   if(!formula.references.every(isCompiledStateReference))continue;
   if(!formula.functions.every(name=>PURE_ACTION_FUNCTIONS.has(name)))continue;
   try{fromFile[formula.property]=run({record:{},state,sessionId:runtime.sessionId()});}
   catch{/* The component shows the formula's own error. */}
  }
  return Object.keys(fromFile).length?{...withRows,...fromFile}:withRows;
 },[properties,mentionContext,runtime.objects,mentionRoot,state,runtime.script,compiled,definition]);
 // Components receive formula text with page state already filled in; the converted
 // function for that property answers the filled-in text too (it reads state itself).
 const boundFormulaCode=useMemo(()=>{
  if(!formulaCode)return null;
  const functions=new Map(formulaCode.functions);
  for(const [property,run] of runtime.code?.formulasByProperty(component.id)??[]){
   const value=(resolved as Record<string,unknown>)[property];
   if(typeof value==='string'&&value.trim()&&!functions.has(value.trim()))functions.set(value.trim(),run);
  }
  return {functions,version:formulaCode.version,compile:formulaCode.compile,compileNode:formulaCode.compileNode};
 },[formulaCode,resolved,runtime.code,component.id]);
 // =@Reports.<app>.<Name>: the report's rows (the server works them out for this person).
 const reportFormula=reportReference(properties.collectionFormula,currentAppId)?properties.collectionFormula:'';
 const reportSource=useReportCollection(reportFormula,currentAppId,reportFormula?runtime.request:null,source.version);
 // COLLECTION()/TABLE(): users author collections; the shared rows feed them.
 const namedSource=usePageCollectionFormula(reportFormula?'':properties.collectionFormula,properties,runtime.objects,objectApiName,
  source.records,source.total,source.version,state,sessionId,runtime.pageSessionKey,component.id);
 const dataCollection=properties.recordPresenterApiName?null:reportSource?reportSource.collection:namedSource.collection;
 const dataCollectionRows=dataCollection?namedCollectionRows(dataCollection):null;
 // Record presenters (inboxes) and contact choices.
 const channelAccess=useChannelAccess(runtime.request,properties.channelAccessPath,source.version);
 // Present the rows that already carry their related values (a cart line's
 // Product image); raw source rows here would wipe those values off every row.
 const presented=presentPageRecords(properties.recordPresenterApiName,displayRows as never,channelAccess,properties);
 const contactChoices=useContactChoices(properties,source.version);
 const stateChannel=useFlowStateChannel(properties,sessionId,runtime.request,false);
 // Two-way toggle bound to one Boolean field of one authorised record.
 const boundRow=boundRecordId&&mentionContext.records[objectApiName]?.Id===boundRecordId
  ?[mentionContext.records[objectApiName]]:source.records;
 const toggleBinding=resolveSmartToggleFieldBinding(definition.apiName,properties,objectApiName,fields,
  boundRow,boundRow===source.records?source.total:1,boundRecordId);
 const toggleCanWrite=Boolean(toggleBinding?.ready&&behaviorAction(properties,'change',{formFactor})==='enabled');
 // Screen Flow outputs arrive by event when the interview completes.
 const pendingFlows=useRef(new Map<string,{flowApiName:string;mappings:Record<string,unknown>}>());
 // Same selection rule as every other state write: dependants of a changed key are cleared.
 const applyState=(all:ReadonlyArray<{key:string;value:unknown}>)=>{
  // `@ThisPage.CashBox.Value = …`: each named component holds (and shows) its new value.
  const given=all.find(change=>change.key===COMPONENT_VALUES)?.value;
  // `@ThisPage.Button2.Caption = …` / `.Disabled` / `.Visible`: only that button (and its readers) redraw.
  const properties=all.find(change=>change.key===COMPONENT_PROPERTIES)?.value;
  if(properties&&typeof properties==='object'&&!Array.isArray(properties))
   for(const [name,entry] of Object.entries(properties as Record<string,{set?:Record<string,unknown>}>))
    if(entry?.set&&typeof entry.set==='object')runtime.setProperties(name,entry.set);
  const changes=all.filter(change=>change.key!==COMPONENT_VALUES&&change.key!==COMPONENT_PROPERTIES);
  const valueChanges=given&&typeof given==='object'&&!Array.isArray(given)
   ?Object.entries(given as Record<string,unknown>).flatMap(([name,value])=>runtime.giveValue(name,value)):[];
  const changed=[...new Set([...valueChanges,
   ...changes.flatMap(change=>identifier.test(change.key)?runtime.store.select('state',change.key,change.value):[])])];
  runtime.broadcastState(changes);
  if(changed.length)void runtime.data.stateChanged(changed);
 };
 const saved=(detail:PageMutationDetail)=>{void runtime.data.saved(detail);runtime.broadcastSaved(detail);};
 useEffect(()=>{
  const complete=(event:Event)=>{
   const detail=(event as CustomEvent<{requestId?:string;flowApiName?:string;outputs?:Record<string,unknown>}>).detail;
   const pending=typeof detail?.requestId==='string'?pendingFlows.current.get(detail.requestId):undefined;
   if(!pending||pending.flowApiName!==detail.flowApiName)return;
   pendingFlows.current.delete(detail.requestId!);
   try{
    const outputs=detail.outputs&&typeof detail.outputs==='object'&&!Array.isArray(detail.outputs)?detail.outputs:{};
    applyState(resolveFlowOutputBindings(outputs,pending.mappings));
    saved({});
   }catch(error){setActionError(error instanceof Error?error.message:'Unable to apply Flow outputs');}
  };
  const fail=(event:Event)=>{
   const detail=(event as CustomEvent<{requestId?:string}>).detail;
   if(typeof detail?.requestId==='string')pendingFlows.current.delete(detail.requestId);
  };
  window.addEventListener('metadrive:flow-completed',complete);
  window.addEventListener('metadrive:flow-failed',fail);
  window.addEventListener('metadrive:flow-paused',fail);
  return ()=>{
   window.removeEventListener('metadrive:flow-completed',complete);
   window.removeEventListener('metadrive:flow-failed',fail);
   window.removeEventListener('metadrive:flow-paused',fail);
   pendingFlows.current.clear();
  };
 },[runtime]);
 const onAction=async(action:{event:string;value?:unknown})=>{
  const session=runtime.sessionId();
  if(behaviorAction(properties,action.event,{formFactor})!=='enabled')
   throw Error('This action is unavailable under the published Page rules.');
  const validation=behaviorValidation(properties,action.event,{formFactor});
  if(validation)throw Error(validation);
  // Tabs, Navigation, Toggle, Search Box, Lookup, grids… publish their value
  // first, so an action and any reader of @ThisPage.Name.Selected.* see the new pick.
  if(['change','select','click','longPress'].includes(action.event))
   runtime.publishState(component.id,action.value,component.type==='Custom:smart_search');
  window.dispatchEvent(new CustomEvent('metadrive:in-screen-action',{
   detail:{pageSessionKey:runtime.pageSessionKey,componentId:component.id,event:action.event,value:action.value}}));
  // Page interactions (show/hide/set another component) are applied by the page layout.
  const interactions=pageBehaviors(properties)?.interactions;
  const hasInteraction=Array.isArray(interactions)&&(interactions as Array<{event?:unknown}>).some(item=>item?.event===action.event);
  if(hasInteraction)window.dispatchEvent(new CustomEvent('metadrive:page-component-interaction',{
   detail:{pageSessionKey:runtime.pageSessionKey,componentId:component.id,event:action.event,value:action.value}}));
  // Selecting a collection item publishes it for every reader (no Flow needed).
  const selection=action.value&&typeof action.value==='object'&&!Array.isArray(action.value)?action.value as Record<string,unknown>:null;
  const collectionName=selection?.collectionName;
  const selectsCollection=action.event==='change'&&typeof collectionName==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(collectionName);
  if(selectsCollection){
   const record=selection?.record&&typeof selection.record==='object'&&!Array.isArray(selection.record)
    ?selection.record as Record<string,unknown>:{};
   window.dispatchEvent(new CustomEvent('metadrive:page-collection-selected',{detail:{
    pageSessionKey:runtime.pageSessionKey,name:collectionName,
    value:{Id:String(record.Id??selection?.value??''),Name:String(record.Name??''),Value:selection?.value??null,
     Field:typeof record.Field==='string'?record.Field:'',Criteria:typeof record.Criteria==='string'?record.Criteria:''}}}));
  }
  const raw=actionFlows[action.event];
  const binding=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw as Record<string,unknown>:null;
  if(!binding){
   if(hasInteraction||selectsCollection||definition.apiName==='smart_spacemap')return {updated:true};
   throw Error('No metadata event action is configured for "'+action.event+'".');
  }
  const payload=eventPayload(action.value);
  const record=source.records.length===1?source.records[0]:mentionContext.records[mentionRoot];
  const input=(value:unknown,event:Record<string,unknown>=payload)=>resolveInput(value,event,runtime.store.get(),session,record);
  const navigationContext={objects:runtime.objects,apps,pages,currentAppId,defaultObjectApiName:objectApiName};
  const selectFilter=(filterKey:string,value:string,label:string)=>{
   if(!/^[A-Za-z][A-Za-z0-9_]*$/.test(filterKey))throw Error('Invalid filter key');
   window.dispatchEvent(new CustomEvent('metadrive:page-filter-selected',{detail:{
    pageSessionKey:runtime.pageSessionKey,filterKey,value,label,
    recordId:String(payload.recordId??''),sourceObjectApiName:String(payload.sourceObjectApiName??'')}}));
   return {selected:value};
  };
  const navigateTo=(kind:string,name:unknown)=>{
   if(typeof name!=='string'||!/^[A-Za-z][A-Za-z0-9_]*(?:\/[A-Za-z][A-Za-z0-9_]*)?$/.test(name))
    throw Error('Formula navigation requires a declared destination name.');
   const [first,second]=name.split('/');
   const next=kind==='page'
    ?{actionType:'Navigate',navigationTargetType:'App Page',navigationAppId:first,navigationPageApiName:second??''}
    :kind==='home'?{actionType:'Navigate',navigationTargetType:'App Home',navigationAppId:first}
    :{actionType:'Navigate',navigationTargetType:'Record List',navigationAppId:'Records',navigationObjectApiName:first};
   return executeOpenPageActionNode({binding:next,context:navigationContext,onNavigate:onNavigate as never});
  };
  // Formula saves run only as page code; a formula without it was not converted.
  const runSave=async(_settings:Record<string,unknown>,_event:Record<string,unknown>,
   _compiledAction?:{pageApiName:string;variant:string;revision:number;key:string}):Promise<unknown>=>notConvertedAction();
  const runBinding=async(settings:Record<string,unknown>,event:Record<string,unknown>=payload):Promise<unknown>=>{
   const pageState=runtime.store.get();
   if(settings.actionType==='SetFilter'){
    const key=String(settings.filterKey||'category');
    const value=String(event.value??event.label??'');
    return selectFilter(key,value,String(event.label??value));
   }
   if(settings.actionType==='PageState'){
    const key=String(settings.stateKey??'');
    if(!identifier.test(key))throw Error('Page state action requires a valid metadata state key');
    applyState([{key,value:input(settings.value,event)}]);
    return {updated:true};
   }
   if(settings.actionType==='Navigate')
    return executeOpenPageActionNode({binding:settings,context:navigationContext,onNavigate:onNavigate as never});
   if(settings.actionType==='AdjustNumber'){
    const changes=await adjustNumberRecord(runtime.request,settings as unknown as AdjustNumberBinding,event,pageState,runtime.objects,objectApiName);
    applyState(changes);
    saved({objectApiNames:[objectApiName]});
    return {updated:true};
   }
   // Formula actions run as page code (see onAction); there is no other engine.
   if(settings.actionType==='Formula')return notConvertedAction();
   // Flow actions: Screen Flows open their screen; Autolaunched Flows run on the server.
   const flowApiName=String(settings.flowApiName??'');
   const selected=availableFlows.find(flow=>flow.apiName===flowApiName);
   const flowType=selected?.flowType??settings.flowType;
   if(selected&&selected.status!=='Active')throw Error('Choose an active Flow for the "'+action.event+'" action in Page Builder.');
   if(flowType!=='Screen Flow'&&flowType!=='In-Screen Flow'&&flowType!=='Autolaunched Flow')
    throw Error('Configure an Autolaunched Flow for this standalone app action.');
   const inputs=Object.fromEntries(Object.entries(settings.inputs&&typeof settings.inputs==='object'&&!Array.isArray(settings.inputs)
    ?settings.inputs as Record<string,unknown>:{}).map(([key,value])=>[key,input(value,event)]));
   if(settings.inputRules&&typeof settings.inputRules==='object'&&!Array.isArray(settings.inputRules))
    for(const [name,rule] of Object.entries(settings.inputRules as Record<string,unknown>)){
     if(!identifier.test(name))throw Error('Invalid input rule');
     const value=inputs[name];
     if(rule==='NonEmpty'&&(typeof value!=='string'||!value.trim()))throw Error('Please provide '+name+'.');
     if(rule==='E164'&&(typeof value!=='string'||!/^[1-9][0-9]{6,14}$/.test(value)))
      throw Error('Enter a valid international phone number, including country code.');
    }
   if(settings.outputs!==undefined&&(!settings.outputs||typeof settings.outputs!=='object'||Array.isArray(settings.outputs)))
    throw Error('Flow output mappings must be an object.');
   const mappings:Record<string,unknown>={...(settings.outputs as Record<string,unknown>|undefined)};
   resolveFlowOutputBindings({},mappings);
   if(flowType==='Screen Flow'||flowType==='In-Screen Flow'){
    if(!selected)throw Error('Screen Flow metadata is unavailable for this action.');
    if(pendingFlows.current.size>=10)throw Error('Too many pending Flow output mappings.');
    const requestId=crypto.randomUUID();
    pendingFlows.current.set(requestId,{flowApiName,mappings});
    onLaunchFlow(flowApiName,inputs,{requestId});
    return {interviewStarted:true};
   }
   const response=await runtime.request<{outputs?:Record<string,unknown>;interviewId?:string}>(
    '/flows/'+encodeURIComponent(flowApiName)+'/execute',{method:'POST',body:JSON.stringify(inputs)});
   if(response.interviewId)throw Error('This action was paused by a Flow Wait element.');
   const outputs=response.outputs&&typeof response.outputs==='object'&&!Array.isArray(response.outputs)?response.outputs:{};
   applyState(resolveFlowOutputBindings(outputs,mappings));
   if(settings.successState&&typeof settings.successState==='object'&&!Array.isArray(settings.successState))
    applyState(Object.entries(settings.successState as Record<string,unknown>)
     .filter(([key,value])=>identifier.test(key)&&(value===null||['string','number','boolean'].includes(typeof value)))
     .map(([key,value])=>({key,value})));
   if(settings.resetSessionOnSuccess===true)runtime.resetSession();
   else if(settings.mutatesData!==false)saved({});
   return {...response,completed:typeof settings.successOutput==='string'
    &&response.outputs?.[settings.successOutput]===settings.successValue};
  };
  // The server-built page file's compiled action, when the page runs from it (fix 2 + 4).
  const script=runtime.script;
  const compiledAction=script?.actions[component.id+':'+action.event];
  const compiledContext={
   sessionId:session,
   setState:(key:string,value:unknown)=>{
    if(!identifier.test(key))throw Error('Page state action requires a valid metadata state key');
    applyState([{key,value}]);
   },
   pick:(event:unknown,path:readonly string[])=>path.reduce<unknown>((current,key)=>
    current&&typeof current==='object'&&!['__proto__','prototype','constructor'].includes(key)
     ?(current as Record<string,unknown>)[key]:undefined,event),
   statePath:(path:string)=>resolvePageStatePath(runtime.store.get(),path),
   recordField:(field:string)=>/^[A-Za-z][A-Za-z0-9_]*$/.test(field)?record?.[field]:undefined,
   input:(value:unknown,event:Record<string,unknown>)=>input(value,event),
   formulaScope:(event:Record<string,unknown>)=>({record:{state:runtime.store.get(),event,session:{id:session}},
    state:runtime.store.get(),sessionId:session}),
   platformValue:async()=>notConvertedAction(),
   save:(key:string,plan:{formula:string},event:Record<string,unknown>)=>runSave(
    {...binding,actionType:'Formula',formula:plan.formula},event,
    script?{pageApiName:runtime.compiled.apiName,variant:script.variant,revision:script.revision,key,
     ...(script.previewId?{previewId:script.previewId}:{}),...(script.app?{app:script.app}:{})}:undefined),
   runFormula:(settings:Record<string,unknown>,event:Record<string,unknown>)=>runBinding(settings,event),
   navigate:(settings:Record<string,unknown>)=>runBinding(settings),
   navigateTo:async(kind:string,target:unknown)=>navigateTo(kind,target),
   selectFilter:async(key:string,value:unknown)=>selectFilter(key,String(value??''),String(value??'')),
   adjustNumber:(settings:Record<string,unknown>,event:Record<string,unknown>)=>runBinding(settings,event),
   runFlow:(settings:Record<string,unknown>,event:Record<string,unknown>)=>runBinding(settings,event)
  };
  setActionError('');
  // Page code (v2): the action's own function. The screen changes first; one request saves.
  const codeKey=component.id+':'+action.event;
  // Required boxes on this screen (Object Manager or the box's own Required) must be
  // filled before an action that saves a record runs.
  if(binding.actionType==='Formula'&&writesRecord(binding.formula)){
   const missing=missingRequired(runtime.pageSessionKey);
   if(missing.length){
    const message='Fill in: '+missing.join(', ');
    setActionError(message);
    throw Error(message);
   }
  }
  if(runtime.code?.hasAction(codeKey)&&binding.actionType==='Formula'){
   const runEffects=async(effects:Effect[])=>{
    for(const effect of effects){
     const [first,second,third,fourth,fifth,sixth]=effect.args.map(value=>value===null||value===undefined?'':String(value));
     // SCREEN effect: page, mode, record, MultiPage, tab, seconds (the record goes in separately below).
     // The converted SCREEN step gives page, mode, record, MultiPage, tab and seconds as values:
     // the screen opens straight from them (no SCREEN text is read on the device).
     if(effect.name==='SCREEN'){
      const mode=second.toLowerCase();
      const tab=fourth?Number(fifth||0):undefined;
      const seconds=fourth&&sixth?Number(sixth):undefined;
      await openScreen({page:first,mode:SCREEN_MODES.includes(mode as never)?mode:'current',modeGiven:Boolean(mode),
       ...(fourth?{multiPage:fourth,tab:Number.isInteger(tab)?tab:0}:{}),
       ...(seconds!==undefined&&Number.isInteger(seconds)?{seconds}:{})},navigationContext,
       onNavigate as never,runtime.pageSessionKey,session,third||String(payload.recordId??runtime.store.get().recordId??record?.Id??''));
     }
     else if(effect.name==='CLOSESCREEN'&&first==='second')closeSecondScreen();
     else if(effect.name==='CLOSESCREEN')await closeFormulaScreen(runtime.pageSessionKey);
     else if(effect.name==='LOCKSCREEN')await lockTillScreen();
     // SIGNIN(UserId, PinOrPassword, [Page]): sign-in on this device. With a Page to
     // open (not this one) it opens in-app by page identity, for a Staff Member PIN
     // and a full sign-in alike: no reload, no "Restoring session…".
     else if(effect.name==='SIGNIN'){
      // The reload fallback must name the page (/quidtill?page=<page>): bare
      // /quidtill is every page's path, so assigning it reopens the start/login
      // page and the PIN prompt loops.
      const next=third&&currentAppId?appRoutePathForWindow({kind:'app-page',appId:currentAppId,pageApiName:third}):undefined;
      // Page-based, not path-based (signInOpensInApp).
      const inApp=Boolean(next&&signInOpensInApp(third,runtime.compiled.apiName));
      const result=await (await import('../../authentication/TillDevice/staffSignIn')).staffSignIn(first,second,next,inApp);
      if(result==='staff'||result==='user'){
       try{closeFormulaScreen(runtime.pageSessionKey);}catch{/* not inside a popup */}
       try{await navigateTo('page',currentAppId+'/'+third);}
       catch{ if(next)window.location.assign(next); else throw Error('Select an active App Page assigned to the destination application.'); }
      }
     }
     // PAIRDISPLAY(Page): pair a /display screen to show Page of this app.
     else if(effect.name==='PAIRDISPLAY')await showScreenPairing(runtime.request,currentAppId,first);
     // PAIRGUEST(App, RecordId): pair a tablet as that record's guest (shows App's guest page).
     else if(effect.name==='PAIRGUEST')await showScreenPairing(runtime.request,first,'',{recordId:second});
     // Printing code loads only when something is printed.
     // A failed print says so in a popup (the sale itself is already saved).
     else if(effect.name==='PRINT')await (await import('../PageRuntime/printTemplate')).printTemplate(first,runtime.request as never,
      ()=>previewPrintTemplate(first,second,runtime.pageSessionKey,session,currentAppId),effect.args[2])
      .catch((error:unknown)=>{throw Error('Printing failed: '+(error instanceof Error?error.message:String(error)));});
     else if(effect.name==='FLOW')await runSequenceFlow(first,availableFlows,runtime.request,onLaunchFlow);
     // DEVICE(device, command, text): the Named Device given (its Id or name).
     else if(effect.name==='DEVICE')await (await import('../../../../../server/src/expression-engine/ActionDevices.js'))
      .runDeviceCommand(runtime.request as never,effect.args[0],effect.args[1],effect.args[2]??'')
      .catch((error:unknown)=>{throw Error('Device failed: '+(error instanceof Error?error.message:String(error)));});
     else if(effect.name==='NAVIGATE')await navigateTo(first,effect.args[1]);
     // A Page Builder navigation (dock, menu) written as code: $.ui("OPEN", {navigation…}).
     else if(effect.name==='OPEN'&&effect.args[0]&&typeof effect.args[0]==='object')
      await executeOpenPageActionNode({binding:{...effect.args[0] as Record<string,unknown>,actionType:'Navigate'},
       context:navigationContext,onNavigate:onNavigate as never});
     else if(effect.name==='FILTER')await selectFilter(first,second,second);
     // @Pages.Page.Component.Value = x / @Pages.Page.SubName: where that page shows (pageRemote).
     else if(effect.name==='PAGEVALUE')await sendPageValue({page:first,component:second,property:third,value:effect.args[3]},runtime.request);
     else if(effect.name==='RUNONPAGE')await runOnPage({page:first,sub:second},runtime.request);
     else if(effect.name==='CONFIRM'||effect.name==='INFO'){
      // CONFIRMSCREEN / INFOSCREEN: ask, then run the answer's own action (key__yes / key__no).
      const [message,yesKey,noKey,yesLabel,noLabel,style,size]=effect.args.map(value=>value===null||value===undefined?'':String(value));
      const yes=await showMessageScreen({kind:effect.name==='CONFIRM'?'confirm':'info',message,yesLabel,noLabel,style,size});
      const next=yes?yesKey:noKey;
      if(next&&runtime.code?.hasAction(next))await runtime.code.run(next,payload,objectApiName,codeIo);
     }
    }
   };
   // Device steps the server asks for: GPS position, or a PDF drawn from a Print Template.
   const device=async(step:{name:string;args:unknown[]})=>{
    if(step.name==='LOCATION')return readDeviceLocation();
    if(step.name==='CREATEPDF'){
     const [template,id]=step.args.map(value=>value===null||value===undefined?'':String(value));
     if(!template||!id)throw Error('CREATEPDF needs a Print Template and a record Id');
     return createTemplatePdf(template,id,runtime.request as never,
      ()=>previewPrintTemplate(template,id,runtime.pageSessionKey,session,currentAppId));
    }
    throw Error(step.name+' is not a device step');
   };
   // The other pages open in this window (the sale under this popup) draw the tap with this one.
   let foretold:readonly LiveTapChange[]=[];
   const relay=(update:{changes:readonly LiveTapChange[];optimistic?:string;replaces?:string;failed?:boolean})=>{
    const batch=update.optimistic??update.replaces;
    if(!batch)return;
    if(update.optimistic){foretold=update.changes;if(foretold.length)relayOwnTap('preview',{batch,ok:true,changes:[...foretold]},runtime.ownTaps);return;}
    if(!foretold.length)return;
    // Something foretold was not saved (the server took another way): those pages read again.
    const done=new Set(update.changes.map(change=>savedIdOf(String(change.record.Id))));
    const kept=!update.failed&&foretold.every(change=>change.operation==='create'||done.has(savedIdOf(String(change.record.Id))));
    relayOwnTap('settled',{batch,ok:kept,changes:kept?[...update.changes]:[]},runtime.ownTaps);
   };
   const codeIo:Parameters<NonNullable<typeof runtime.code>['run']>[3]={
     show:update=>{
      const stateChanges=Object.entries(update.state).map(([key,value])=>({key,value}));
      if(stateChanges.length)applyState(stateChanges);
      // Foretold: the page knows what it opens with, no need to wait for the server.
      if(action.event==='pageLoad')runtime.pageLoaded();
      // Failed: every list reads SQL again, so the predicted change disappears.
      if(update.failed){
       if(update.replaces){runtime.ownTaps.waiting.delete(update.replaces);runtime.ownTaps.answered.add(update.replaces);}
       relay(update);
       saved({});return;
      }
      // Lists are told about their own Object only. Totals and lookups over other
      // Objects (SUMIFS over the cart) come from the page code's held rows.
      const listObjects=new Set(runtime.compiled.dataSources.map(item=>item.objectApiName));
      // Same rules as a tap relayed from another screen: in order, never stepping back.
      void drawOwnTap({apiName:runtime.compiled.apiName,pageSessionKey:runtime.pageSessionKey,
       dataSources:runtime.compiled.dataSources,data:runtime.data},
       update,runtime.ownTaps,listObjects);
      relay(update);
      if(!update.optimistic){
       const savedIds:Record<string,string[]>={};
       for(const change of update.changes)(savedIds[change.objectApiName]??=[]).push(String(change.record.Id));
       runtime.broadcastSaved({objectApiNames:Object.keys(savedIds),savedIds});
      }
      // A page set this device up as a Till (a Named Device edit): @ThisPage.Till reads it now.
      if(!update.optimistic&&update.changes.some(change=>change.objectApiName==='NamedDevice'))
       void loadDeviceTill(runtime.request,true);
     },
     effects:runEffects,
     device
    };
   try{
    await runtime.code.run(codeKey,payload,objectApiName,codeIo);
    return {updated:true};
   }catch(error){
    // Not allowed without internet: the person gets a popup, not a page error.
    if(isOfflineRefusal(error)){await showOfflineRefusal(error);return {updated:false};}
    setActionError(error instanceof Error?error.message:'Action failed');
    throw error;
   }
  }
  try{
   return compiledAction?await compiledAction(compiledContext,payload):await runBinding(binding);
  }catch(error){
   if(isOfflineRefusal(error)){await showOfflineRefusal(error);return {updated:false};}
   setActionError(error instanceof Error?error.message:'Action failed');
   throw error;
  }
 };
 const actionRef=useRef(onAction);
 actionRef.current=onAction;
 const started=useRef('');
 // A Formula start runs as page code: it waits until that code has loaded.
 const startKey=pageStartKey(sessionId,actionFlows.start,Boolean(runtime.code||runtime.script));
 useEffect(()=>{
  if(!startKey||started.current===startKey||gate?.paused)return;
  started.current=startKey;
  void actionRef.current({event:'start',value:{}}).catch((error:unknown)=>{reportPageError('Start action failed',error);});
 // The page's start action runs once per page session.
 },[startKey]);
 // Page Load (the Code Editor's (Page) > Load): runs each time this page opens, after page code has loaded.
 const loaded=useRef(false);
 const loadReady=Boolean(actionFlows.pageLoad&&pageStartKey(sessionId,actionFlows.pageLoad,Boolean(runtime.code||runtime.script)));
 useEffect(()=>{
  if(!loadReady||loaded.current||gate?.paused)return;
  loaded.current=true;
  void actionRef.current({event:'pageLoad',value:{}}).catch((error:unknown)=>{reportPageError('Page Load failed',error);})
   .then(()=>runtime.pageLoaded());
 },[loadReady]);
 // A tab opened again starts and loads as it did when it was built (its counts and totals are of now).
 const opened=useRef(()=>{});
 opened.current=()=>{
  // Built out of sight and never seen: this is its first opening.
  if(startKey)started.current=startKey;
  if(loadReady)loaded.current=true;
  if(startKey)void actionRef.current({event:'start',value:{}}).catch((error:unknown)=>{reportPageError('Start action failed',error);});
  if(loadReady)void actionRef.current({event:'pageLoad',value:{}}).catch((error:unknown)=>{reportPageError('Page Load failed',error);})
   .then(()=>runtime.pageLoaded());
 };
 useEffect(()=>gate?.subscribe(()=>{if(!gate.paused)opened.current();}),[gate]);
 // @Pages.<this page>.SubName from another page or the followed till: the page's Public Sub
 // (kept as action "sub_<Name>" on this component, the one that holds the page code) runs here.
 useEffect(()=>{
  const subs=Object.keys(actionFlows).filter(key=>/^sub_[A-Za-z]/.test(key));
  if(!subs.length)return;
  const onRun=(event:Event)=>{
   const wanted=String((event as CustomEvent<{sub?:unknown}>).detail?.sub??'').toLowerCase();
   const key=subs.find(item=>item.slice(4).toLowerCase()===wanted);
   if(key)void actionRef.current({event:key,value:{}}).catch((error:unknown)=>{reportPageError('Sub '+key.slice(4)+' failed',error);});
  };
  const name=PAGE_RUN_EVENT+':'+runtime.pageSessionKey;
  window.addEventListener(name,onRun);
  return ()=>window.removeEventListener(name,onRun);
 },[actionFlows,runtime.pageSessionKey]);
 // Live refresh: re-read this component's rows while the page is visible.
 useEffect(()=>{
  if(properties.liveRefreshEnabled!==true||!compiled.dataSourceId)return;
  const id=compiled.dataSourceId;
  // Fresh reads: another device's changes must not wait out the 30 s read cache.
  let last=Date.now();
  const refresh=()=>{if(document.visibilityState==='visible'&&!gate?.paused){last=Date.now();void runtime.data.reload(id,true);}};
  window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);
  // Every 5 s only while the live stream is down; with it, saved rows are drawn as they are saved.
  const timer=window.setInterval(()=>{if(timedReadDue(last,isLiveConnected()))refresh();},5000);
  return ()=>{window.clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
 },[properties.liveRefreshEnabled,compiled.dataSourceId,runtime,gate]);
 // Live Flow refresh: run the configured refresh events on an interval and after saves.
 useEffect(()=>{
  if(properties.liveFlowRefreshEnabled!==true)return;
  const raw=typeof properties.liveFlowRefreshEvents==='string'?properties.liveFlowRefreshEvents:'refresh';
  const events=raw.split(',').map(key=>key.trim())
   .filter(key=>identifier.test(key)&&key!=='start'&&Object.prototype.hasOwnProperty.call(actionFlows,key)).slice(0,3);
  if(!events.length)return;
  const configured=Number(properties.liveFlowRefreshIntervalMs);
  const interval=Number.isFinite(configured)?Math.max(5000,Math.min(120000,configured)):15000;
  let active=true,working=false;
  const refresh=async()=>{
   if(!active||working||gate?.paused||document.visibilityState!=='visible')return;
   working=true;
   try{for(const event of events){if(!active)break;await actionRef.current({event,value:{}});}}
   catch(error){if(active)setActionError(error instanceof Error?error.message:'Unable to refresh this page');}
   finally{working=false;}
  };
  const timer=window.setInterval(()=>{void refresh();},interval);
  const onVisible=()=>{if(document.visibilityState==='visible')void refresh();};
  document.addEventListener('visibilitychange',onVisible);
  return ()=>{active=false;window.clearInterval(timer);document.removeEventListener('visibilitychange',onVisible);};
 },[properties.liveFlowRefreshEnabled,properties.liveFlowRefreshEvents,properties.liveFlowRefreshIntervalMs,gate]);
 const records=dataCollectionRows??displayRows;
 const loading=source.loading&&source.version===0||namedSource.loading;
 // Scroll near the end of any list inside this component → load the next 50.
 const onScrollCapture=(event:React.UIEvent<HTMLElement>)=>{
  if(!compiled.dataSourceId||!source.hasMore||source.loadingMore||dataCollectionRows)return;
  const target=event.target as HTMLElement;
  if(target.scrollHeight-target.scrollTop-target.clientHeight<240)void runtime.data.loadMore(compiled.dataSourceId);
 };
 // Rows that do not fill the box never scroll, so scrolling alone never loaded row 51+
 // (a big screen, small cards, or a chart/calendar that does not scroll). Load the next
 // batch while nothing inside overflows, up to AUTO_LOAD_ROWS rows; past that the list says it is cut.
 const wrapper=useRef<HTMLDivElement|null>(null);
 useEffect(()=>{
  if(!compiled.dataSourceId||!source.hasMore||source.loadingMore||source.loading||dataCollectionRows)return;
  if(source.records.length>=AUTO_LOAD_ROWS)return;
  const box=wrapper.current;
  if(!box)return;
  const frame=requestAnimationFrame(()=>{
   const scrollers=[box,...Array.from(box.querySelectorAll<HTMLElement>('*')).slice(0,600)].filter(el=>{
    const style=getComputedStyle(el);
    return /auto|scroll/.test(style.overflowY+style.overflowX);
   });
   const full=scrollers.some(el=>el.scrollHeight>el.clientHeight+240||el.scrollWidth>el.clientWidth+240);
   if(!full)void runtime.data.loadMore(compiled.dataSourceId!);
  });
  return ()=>cancelAnimationFrame(frame);
 },[compiled.dataSourceId,source.hasMore,source.loadingMore,source.loading,source.records.length,dataCollectionRows]);
 const changeBoundToggle=async(next:boolean)=>{
  if(!toggleBinding||!toggleCanWrite)throw Error('Toggle field is not editable.');
  try{
   await updateSmartToggleField(runtime.request,objectApiName,toggleBinding,next);
   setActionError('');
   saved({objectApiNames:[objectApiName]});
  }catch(error){setActionError(error instanceof Error?error.message:'Toggle update failed');throw error;}
 };
 return <div style={definition.apiName==='smart_toggle'||(definition.apiName.startsWith('smart_')&&Boolean(component.position))||(definition.apiName==='ui_image'&&Boolean(component.position))
   ?{width:'100%',height:'100%',minHeight:0,minWidth:0}
   :properties.fillRegion===true?{height:'100%',minHeight:0,minWidth:0,display:'flex',flexDirection:'column'}:undefined}
   data-compiled-component={component.id} onScrollCapture={onScrollCapture} ref={wrapper}>
  <RuntimeComponentNotices actionError={actionError} clearActionError={()=>setActionError('')}
   placed={Boolean(component.position)} dataErrors={[source.error,namedSource.error,reportSource?.error??'']}/>
  <RegisteredComponent definition={definition} layoutTransparent props={{
   ...resolved,...componentLayoutProps(properties,formFactor),
   ...(definition.apiName.startsWith('smart_')&&component.position?{canvasFrameSized:true}:{}),
   label:runtimeComponentLabel(component,resolved.label),
   properties:resolved,objects:reportSource?.object?[...runtime.objects,reportSource.object]:runtime.objects,
   reports:reports??[],flows:availableFlows,pageState:state,children,
   ...(boundFormulaCode?{__formulaCode:boundFormulaCode}:{}),
   dataCollection,formulaCollectionSources:namedSource.formulaSources,namedCollections:namedSource.namedCollections,
   fieldAllowed:(key:string,row:Record<string,unknown>)=>scopedFieldAllows(properties.dataFieldFilters,key,row,fields,
    {pageState:state,recordId:runtime.recordId,sessionId}),
   pageSessionKey:runtime.pageSessionKey,componentId:component.id,device:formFactor,onNavigate,onLaunchFlow,onAction,actionError,
   disabled:heldProps.Disabled??behaviorAction(properties,'click',{formFactor})!=='enabled',
   ...(heldProps.Disabled!==undefined?{disabledFormula:''}:{}),
   ...(heldProps.Visible!==undefined?{visibleFormula:heldProps.Visible}:{}),
   onFormulaState:reportProperties,
   loadAsset:Object.assign((id:string,width?:number)=>requestPageMediaAsset<{contentType:string;contentBase64:string}>(runtime.request,id,getAccessToken()??'',width),
    {held:(id:string)=>heldPageMediaAsset(runtime.request,id,getAccessToken()??'')}),
   viewRevision:source.version,
   ...(definition.apiName==='smart_spacemap'?{writeMapRecord:async(method:'POST'|'PUT'|'DELETE',id:string|undefined,values?:Record<string,unknown>)=>{
    if(!objectApiName||method!=='POST'&&!id)throw Error('Select an object and record');
    await runtime.request('/records/'+encodeURIComponent(objectApiName)+(id?'/'+encodeURIComponent(id):''),
     {method,...(values?{body:JSON.stringify(values)}:{})});
    saved({objectApiNames:[objectApiName]});
   }}:{}),
   // Smart Report Builder: this app's reports (read, run, export; build when allowed).
   ...reportApiProps(definition.apiName,runtime.request,currentAppId),
   loadCompanySettings:()=>runtime.request('/metadata/currencies'),
   uploadImage:(file:File)=>uploadTenantImageFile(file),
   fieldAccess:(objectApi:string)=>loadFieldAccess(runtime.request as never,objectApi),
   registerRequired:(box:Parameters<typeof registerRequiredBox>[2])=>registerRequiredBox(runtime.pageSessionKey,component.id,
    {...box,visible:()=>!gate?.paused&&box.visible()}),
   editingRecord:Boolean(runtime.recordId||runtime.store.get().recordId),
   // Lists run on the server: chart totals per bar, a table's header sort, a calendar's range.
   ...(compiled.dataSourceId&&!dataCollectionRows?{loadGroups:(request:GroupsRequest)=>runtime.groups(compiled.dataSourceId!,request),
    setListView:(view:ListView)=>runtime.data.setView(compiled.dataSourceId!,view)}:{}),
   searchRecords:(query:string)=>compiled.dataSourceId
    ?runtime.searchRecords(compiled.dataSourceId,query)
    :Promise.reject(new Error('Search Box requires an Object data source')),
   onChange:(value:unknown)=>{
    runtime.publishState(component.id,value);
    const interactions=pageBehaviors(properties)?.interactions;
    if(actionFlows.change||(Array.isArray(interactions)&&(interactions as Array<{event?:unknown}>).some(item=>item?.event==='change')))
     void onAction({event:'change',value}).catch(reportedAs('Change action failed'));
   },
   loading,sessionId,stateChannel,
   ...(records.length===1?{record:records[0]}:{}),
   ...(objectApiName?{records:displayRows}:{}),
   ...presented,
   ...(dataCollectionRows?{records:dataCollectionRows}:{}),
   ...(objectApiName&&!dataCollectionRows?{recordPagination:{limit:SOURCE_PAGE_SIZE,offset:0,total:source.total,
    hasPrevious:false,hasNext:false,available:false,loadedRows:source.records.length,hasMore:source.hasMore,
    loadingMore:source.loadingMore,loadMore:()=>compiled.dataSourceId&&runtime.data.loadMore(compiled.dataSourceId)}}:{}),
   ...(contactChoices?{contactChoices}:{}),
   ...(toggleBinding?{toggleFieldBound:true,toggleFieldReady:toggleCanWrite,toggleFieldError:toggleBinding.error??'',
    value:toggleBinding.ready?toggleBinding.value:false,onBoundToggleChange:changeBoundToggle}:{}),
   // `@ThisPage.Name.Value = …`: shown until the user types or picks again.
   // A list drawn from records (Tabs, Selector, Card Grid…) keeps its row caption
   // (textSource): the given value is its selection, not text to show.
   ...(given?{...(objectApiName||dataCollectionRows?{}:{textSource:''}),defaultValue:'',givenValue:given,
    value:given.value===null||given.value===undefined?'':String(given.value)}:{}),
   pagePick,
   ...(heldProps.Caption!==undefined?{label:heldProps.Caption}:{}),
   // `@ThisPage.Name.BackgroundColor / TextColor / BorderColor / IconColor / Icon = …`.
   ...uiPropertyProps(heldProps,definition.apiName)
  }}/>
  {source.loadingMore&&<div className="records-loading" role="status">Loading more…</div>}
 </div>;
}
export const MemoizedCompiledComponentNode=React.memo(CompiledComponentNode);

/** Display-only components (labels, headers, logos) are drawn without the data node, but
 * their formulas still run as the page's converted code, never on the previous engine. */
export function PageCodeFormulas({componentId,children}:{componentId:string;
 children:(formulaCode:{functions:Map<string,(row:Record<string,unknown>)=>unknown>;version:number;
  compile:(text:unknown)=>((row:Record<string,unknown>)=>unknown)|null;
  compileNode:(node:Expression)=>(row:Record<string,unknown>)=>unknown}|null,
  given:Record<string,unknown>)=>ReactNode}){
 const runtime=useCompiledPageRuntime();
 const code=runtime?.code??null;
 // A value given by an action (`@ThisPage.Total.Value = …`) is shown instead of the label's own.
 const gate=useTabGate();
 const subscribeValue=useCallback((listener:()=>void)=>runtime?gatedSubscribe(gate,heard=>runtime.store.subscribeComponent(componentId,heard),listener):()=>{},[runtime,componentId,gate]);
 useSyncExternalStore(subscribeValue,
  ()=>runtime?.store.get(),()=>runtime?.store.get());
 const held=runtime?.givenValue(componentId);
 const props=runtime?.heldProperties(componentId)??{};
 const onFormulaState=useCallback((values:Record<string,unknown>)=>runtime?.reportProperties(componentId,values),[runtime,componentId]);
 const given:Record<string,unknown>={
  ...(held?{textSource:'',defaultValue:'',givenValue:held,value:held.value===null||held.value===undefined?'':String(held.value)}:{}),
  ...(props.Caption!==undefined?{label:props.Caption}:{}),
  ...(props.Disabled!==undefined?{disabled:props.Disabled,disabledFormula:''}:{}),
  ...(props.Visible!==undefined?{visibleFormula:props.Visible}:{}),
  ...uiPropertyProps(props,runtime?.byId.get(componentId)?.libraryApiName??''),
  ...(runtime?{onFormulaState}:{})};
 const subscribeCode=useCallback((listener:()=>void)=>code?gatedSubscribe(gate,code.subscribe,listener):()=>{},[code,gate]);
 const version=useSyncExternalStore(subscribeCode,
  ()=>code?.versionFor(componentId)??0,()=>code?.versionFor(componentId)??0);
 const rowObject=runtime?.byId.get(componentId)?.objectApiName??'';
 const formulaCode=useMemo(()=>code?{functions:code.formulasFor(componentId),version,
  compile:(text:unknown)=>code.compile(text,rowObject,componentId),
  compileNode:(node:Expression)=>code.compileNode(node,rowObject,componentId)}:null,[code,componentId,version,rowObject]);
 return <>{children(formulaCode,given)}</>;
}

/** Builder canvas slot: in Preview the compiled node runs; while editing the
 * design canvas keeps its read-only design rendering. */
export function CompiledPreviewSlot({componentId,enabled,compiled,fallback}:{
 componentId:string;enabled:boolean;compiled:(runtime:Runtime)=>ReactNode;fallback:ReactNode;
}){
 const runtime=useCompiledPageRuntime();
 return <>{enabled&&runtime&&runtime.byId.get(componentId)?.mode==='compiled'?compiled(runtime):fallback}</>;
}
