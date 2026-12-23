import { resolvePageComponentProperties } from '../resolveSavedProperties';
import { fillAppPageDefaults } from './fillAppPageDefaults';
import { startPublishQuiet, endPublishQuiet, publishErrorText } from './publishQuiet';
import { restoreAppVersion as restoreAppVersionRequest, type AppVersion } from './appVersions';
import { appRoutePath } from '../../../../workspace/Navigation/appRouting';
import {downloadPageExcel} from '../../pageInventoryExcel';
import { availableComponentSettings, resolveComponentSettings, validateComponentSettings } from '../../../../components/Properties/componentSettingDefinitions';
import { pagePropertyIssues } from '../../../../components/Properties/pagePropertyContract';
import { generateMetadataApiName, metadataNameConflictExcept, suggestMetadataApiName } from '../../../../metadata/Definitions/metadataApiNames';
import { reconcileNavigationOrder } from '../../../../workspace/Navigation/appNavigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { duplicatePageComponentId } from '../../componentIdentity';
import { fixDuplicateTabIds, renumberedTabsMessage } from '../../multiPageBuilder';
import { remapComponentInteractionTargets } from '../../pageComponentTree';
import { findRegisteredComponent } from '../../../../components/Registry/componentRegistryLookup';
import { type LightningPageMetadata, type PageLayoutVariant } from '../../../../metadata/Definitions/metadata';
import { designedPageLayouts, primaryPageLayout } from '../../pageLayoutSummary';
import { pageActivationAppCandidates, resolvePageActivationApp, pageAppsWithPopups } from '../../pageAppMembership';
import { checkPageFormulas } from '../../../../../../../server/src/page-compiler/code/checkPageFormulas.js';
import { downloadPageCode } from '../../../../pages/AppPackage/pageCodeDownload';
import { hasCodeDrafts, pendingCodeSave } from '../../codeEditor/codeDraftStore';
import { clearAppPageDelete, forgetAppDrafts, dropAppDraft, keepAppDraft, markAppPageDelete, otherAppDrafts, pendingAppPageDeletes } from './appDraftStore';
import { appBrokenLinks, appPageNames, describeLinkErrors, publishAppVersion, recordAppVersion, type AppLinkError } from './appVersions';
import { brokenPageLinks, pagesExcept } from '../../pageLinkCheck';
import { PAGE_LIST_TYPES } from '../../pageBuilderUx';

import type { PageBuilderProps } from '../PageBuilderTypes';
import type { usePageEditorState } from '../usePageEditorState';
import type { usePageLayoutActions } from './usePageLayoutActions';
import { upgradePageActions } from '../../codeEditor/codeEditorModel';

/** PublishGO report shown in a modal that stays open until Close/Escape: blocked,
 *  failed, or published-with-warnings. A clean publish is a toast instead,
 *  so it never sets this. Blocked/warnings are the full grouped lists. */
export type PublishGoResult={
  status:'blocked'|'failed'|'published';
  message:string;
  blocked:string[];
  warnings:string[];
};

export function usePageManagement(
  props: PageBuilderProps,
  editorState: ReturnType<typeof usePageEditorState>,
  layoutActions: ReturnType<typeof usePageLayoutActions>,
) {
  const {
    page, onNotify, libraryComponents, pages, apps, preparedAppId, onSave, onPublish, onSaveApp,
    onAppLinked, onBackToPages, request, onDeletePage, recordPageContext, editorMode, objects,
    onPrepareApp, appModeId, flows,
  } = props;
  const {
    ribbonCatalog, savedPageApiName, builderAppApiName, setSaving, setSavedFeedback, setUndoStack,
    setSelectionUndoStack, setSelectionRedoStack, setRedoStack, saving, undoStack,
    setShowLayoutHistory, setSelectedId, setPageSettingsOpen, setPreviewMode,
    setArchivingPageApiName, setPendingArchivePageApiName, pageListTypeTab, pageListAppTab,
    pageListDeviceTab, pageListObject, pageListSearch, pageListSort, pageListSortDescending,
    pageListPage, fetchLayoutSummaries, layoutSummaries, applyPage, setLayoutCopySource,
    inventoryDownloading, inventoryExportVariant, setInventoryDownloading, setNewPageAppId,
    setNewPageTargetObject, setNewPageLayoutMode, setNewPageType, setNewPageDeviceChoice,
    setNewPageDevices, setNewPageCanvasWidth, setNewPageCanvasHeight, setCreatePageOpen,
    newPageLabel, newPageType, newPageTargetObject, newPageDevices, newRecordMode,
    newPageLayoutMode, newPageTemplate, newPageDeviceChoice, newPageCanvasWidth,
    newPageCanvasHeight, newPageAppId, setBuilderAppApiName, setNewPageLabel,
  } = editorState;
  const { selectSavedPage, openPageDesignLayout } = layoutActions;

  /** Editing the whole app: write the edits kept on the app's other pages (and publish their drafts). */
  const saveOtherAppPages = async (publish: boolean) => {
    if (!appModeId) return;
    const open = { apiName: page.apiName, variant: page.layoutVariant ?? 'Desktop' };
    const deleting = pendingAppPageDeletes(appModeId);
    const kept = otherAppDrafts(appModeId, open).filter(({ page: draft }) => !deleting.has(draft.apiName));
    const failed: string[] = [];
    // Pages deleted with the page bar × are deleted for good only now, on Save.
    for (const apiName of [...deleting]) {
      try {
        await props.onDeletePagePermanently?.(apiName);
        clearAppPageDelete(appModeId, apiName);
        for (const variant of ['Desktop', 'Tablet', 'Mobile', 'Custom'] as const) dropAppDraft(appModeId, apiName, variant);
      } catch (error) { failed.push(apiName + ' (not deleted: ' + (error instanceof Error ? error.message : 'error') + ')'); }
    }
    // Every kept page at once (one after another made Save slow with many pages: audit F10).
    await Promise.all(kept.map(async ({ page: stored }) => {
      // Pages saved before tab ids were checked can hold two tabs with one id: renumber the later one.
      const tabIds = fixDuplicateTabIds(stored.components);
      if (tabIds.renumbered.length) onNotify(stored.label + ': ' + renumberedTabsMessage(tabIds.renumbered));
      const renumbered = tabIds.renumbered.length ? tabIds.components : stored.components;
      // Save the effective value of every property, defaults included, as Save does for the open page.
      const draft = { ...stored, components: resolvePageComponentProperties(renumbered, stored.layoutVariant ?? 'Desktop', libraryComponents, ribbonCatalog) };
      const variant = draft.layoutVariant ?? 'Desktop';
      const duplicateId = duplicatePageComponentId(draft.components);
      if (duplicateId) { failed.push(draft.label + ': ' + duplicateId); return; }
      const saved = await onSave(draft, draft.apiName);
      if (!saved) { failed.push(draft.label); return; }
      if (publish && saved.draftRevision !== saved.publishedRevision
        && !await onPublish(draft.apiName, variant, saved.draftRevision || undefined)) { failed.push(draft.label); return; }
      dropAppDraft(appModeId, draft.apiName, variant);
    }));
    if (failed.length) onNotify('Not saved: ' + failed.join('; '));
    else if (kept.length) onNotify((publish ? 'Published ' : 'Saved ') + (kept.length + 1) + ' pages of the app');
  };
  const savePage = async (status?: 'Active' | 'Draft', candidate: LightningPageMetadata = page,
    returnToList = false, listActivation = false) => {
    // Pages saved before tab ids were checked can hold two tabs with one id: renumber the later one.
    const tabIds=fixDuplicateTabIds(candidate.components);
    if(tabIds.renumbered.length){candidate={...candidate,components:tabIds.components};onNotify(renumberedTabsMessage(tabIds.renumbered));}
    const duplicateId=duplicatePageComponentId(candidate.components);
    if(duplicateId){onNotify(duplicateId);return;}
    // One-time upgrade: actions with no code yet are saved as code (FLOW(…), SCREEN(…), FORMULA(…)).
    candidate=upgradePageActions(candidate,{flows,homePageOf:app=>apps.find(item=>item.apiName===app)?.homePageApiName});
    const propertyIssues=candidate.components.flatMap(c=>{
      const definition=c.type.startsWith('Custom:')?findRegisteredComponent(libraryComponents,c.type.slice(7),'page'):undefined;
      const definitions=availableComponentSettings(definition?.propertyDefinitions??[],candidate.layoutVariant??'Desktop',definition?.version);
      return [...pagePropertyIssues(c.type,c.properties),...validateComponentSettings(definitions.filter(d=>d.schemaVersion===1),resolveComponentSettings(definitions,c.properties??{}))]
        .map(issue=>c.label+': '+issue.path+' '+issue.message);
    });
    if(propertyIssues.length){onNotify(propertyIssues.join('; '));return;}
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(candidate.apiName)) {
      onNotify('API Name must start with a letter and contain only letters, numbers, and underscores');
      return;
    }
    // When activating a list row, its persisted identity is that row, not the open editor page.
    const previousApiName = listActivation ? candidate.apiName : savedPageApiName.current;
    if (metadataNameConflictExcept(candidate.apiName, pages.map(item => item.apiName), previousApiName)) {
      onNotify('A Lightning page with this API name already exists');
      return;
    }
    if (status === 'Active' && candidate.pageType === 'Record Page' && !candidate.activationAssignments?.length) {
      onNotify('Add at least one activation assignment before activating this record page');
      return;
    }
    if (status === 'Active' && candidate.pageType === 'Home Page' && !candidate.activationAssignments?.length) {
      onNotify('Assign this Home Page to an app or app and profile before activating it');
      return;
    }
    if (status === 'Active' && candidate.pageType === 'App Page' && apps.length === 0) {
      onNotify('Create a Lightning app before activating an App Page');
      return;
    }
    // Save the effective value of every property, defaults included, so the stored page is complete.
    candidate={...candidate,components:resolvePageComponentProperties(candidate.components,candidate.layoutVariant??'Desktop',libraryComponents,ribbonCatalog)};
    const nextPage = status ? { ...candidate, status } : candidate;
    // List activation uses this row's persisted membership, never a different open page.
    const preferredAppId = listActivation
      ? (pageListAppTab !== 'all' && pageListAppTab !== 'other' ? pageListAppTab : '')
      : (builderAppApiName || preparedAppId);
    const targetAppId = status === 'Active' && nextPage.pageType === 'App Page'
      ? resolvePageActivationApp(apps, nextPage, preferredAppId, !listActivation) : null;
    if (status === 'Active' && nextPage.pageType === 'App Page') {
      if (!targetAppId) {
        const associations = pageActivationAppCandidates(apps, nextPage);
        onNotify(associations.length > 1
          ? 'This page belongs to multiple applications. Choose an application tab before activating it.'
          : 'Assign this App Page to an installed application in Edit Page before activating it.');
        return;
      }
      if (!(nextPage.activationAssignments ?? []).some(item => item.appId === targetAppId)) {
        nextPage.activationAssignments = [...(nextPage.activationAssignments ?? []), {
          id: crypto.randomUUID(), scope: 'App Default', appId: targetAppId,
          profileId: null, recordTypeId: null, formFactors: [...nextPage.devices]
        }];
      }
    }
    // Formula errors (unknown function, bad field, does not convert) never go live: a live
    // page (or one being activated, or an app page) is not saved until they are fixed.
    // Converting every formula takes a while on a big page: Save writes first and checks after,
    // so the work is stored at once (audit F10). Activating checks before, as it goes live.
    const checkFormulas=()=>{
      const issues=checkPageFormulas(nextPage as never,objects as never);
      const formulaLabel=(id:string)=>{
        const item=nextPage.components.find(entry=>entry.id===id);
        const name=item?.properties?.navigatorName;
        return typeof name==='string'&&name?name:item?.label||id||'Page';
      };
      const text=issues.length?issues.length+' formula error'+(issues.length===1?'':'s')+' to fix before it can go live: '
        +issues.slice(0,3).map(entry=>formulaLabel(entry.componentId)+' › '+entry.where+': '+entry.error).join('; ')
        +(issues.length>3?' …':''):'';
      return {issues,text};
    };
    const early=status==='Active'?checkFormulas():null;
    const formulaIssues=early?.issues??[];
    // Save always keeps the work (errors are marked red on the canvas); only Publish refuses them.
    setSaving(true);
    try {
      const saved = await onSave(nextPage, previousApiName);
      if (saved) {
        // A page may be saved with errors; it cannot be published (go live) until they are fixed.
        if(early?.text)onNotify('Saved, not live. '+early.text);
        else if(!early)window.setTimeout(()=>{const late=checkFormulas();if(late.text)onNotify('Saved, not live. '+late.text);},0);
        // Only activation (or Publish) makes a page live; Save never does.
        if (status === 'Active' && !formulaIssues.length && saved.draftRevision !== saved.publishedRevision) {
          const published=await onPublish(nextPage.apiName,nextPage.layoutVariant??'Desktop',saved.draftRevision||undefined);
          if(!published)return;
        }
        if (status === 'Active' && nextPage.pageType === 'App Page') {
          const destinationApp = apps.find(item => item.apiName === targetAppId);
          if (destinationApp && !destinationApp.navigationPageApiNames.includes(nextPage.apiName)) {
            const navigationPageApiNames = [...destinationApp.navigationPageApiNames, nextPage.apiName];
            try {
              await onSaveApp({
                ...destinationApp, navigationPageApiNames,
                navigationOrder: reconcileNavigationOrder(
                  destinationApp.navigationItems, navigationPageApiNames, destinationApp.navigationOrder
                )
              }, true);
              onAppLinked(nextPage.apiName);
            } catch (error) {
              onNotify(error instanceof Error ? error.message : 'Page activated, but app navigation could not be updated');
            }
          } else if (destinationApp) onAppLinked(nextPage.apiName);
        }
        // Saving a different list row must not change the editor's persisted page identity.
        if (!listActivation) {
          if (appModeId) dropAppDraft(appModeId, nextPage.apiName, nextPage.layoutVariant ?? 'Desktop');
          savedPageApiName.current = nextPage.apiName;
          setSavedFeedback(true);
          setUndoStack([]);
          setSelectionUndoStack([]);
          setSelectionRedoStack([]);
          setRedoStack([]);
          if (returnToList) onBackToPages();
        }
        return saved;
      }
    } finally {
      setSaving(false);
    }
  };
  /** Activate a list row from its latest authored device draft, not the list's Desktop summary. */
  const activateListedPage=async(item:LightningPageMetadata)=>{
    if(saving)return;
    setSaving(true);
    try{
      const summary=layoutSummaries[item.apiName]??(await fetchLayoutSummaries([item.apiName]))
        .find(row=>row.apiName===item.apiName);
      const variant=primaryPageLayout(summary);
      const {page:current}=await request<{page:LightningPageMetadata}>(
        `/metadata/pages/${encodeURIComponent(item.apiName)}/layouts/${variant}/editor`);
      if(current.status==='Active'){
        onNotify('This page is already active. Refresh the list to see its current status.');
        return;
      }
      await savePage('Active',current,false,true);
    }catch(error){
      onNotify(error instanceof Error?error.message:'Unable to load the page layout for activation');
    }finally{setSaving(false);}
  };
  /** The whole app as it is now: its pages and the broken links on any of them. Pages deleted with
   *  the page bar × count as gone: links to them are broken (Save keeps the work, Publish is blocked). */
  const checkApp=async(appId:string,current:LightningPageMetadata,deleted:ReadonlySet<string>)=>{
    const known=pagesExcept(pages,deleted);
    const kept=otherAppDrafts(appId,{apiName:current.apiName,variant:current.layoutVariant??'Desktop'})
      .filter(item=>!deleted.has(item.page.apiName));
    const edited=new Map<string,LightningPageMetadata['components']>([[current.apiName,current.components]]);
    for(const {page:draft} of kept)if((draft.layoutVariant??'Desktop')==='Desktop'||!edited.has(draft.apiName))
      edited.set(draft.apiName,draft.components);
    const names=appPageNames(appId,apps,known,[current.apiName,...kept.map(item=>item.page.apiName)])
      .filter(name=>!deleted.has(name));
    // Check each page in the layout it opens in (quidtill pages use Custom; their Desktop may be an old copy).
    const summaries=new Map((await fetchLayoutSummaries(names).catch(()=>[])).map(row=>[row.apiName,row]));
    return {names,errors:await appBrokenLinks(request,names,known,edited,
      name=>primaryPageLayout(summaries.get(name)??layoutSummaries[name]))};
  };
  /** Save = a new version of the app (the last 10 are kept, see App Manager > Versions). */
  const recordVersion=async(appId:string,current:LightningPageMetadata,deleted:ReadonlySet<string>=new Set())=>{
    const checked=await checkApp(appId,current,deleted);
    const names=checked.names;
    const errors=checked.errors;
    // The version also keeps the app's menu order and start page (Restore puts them back).
    const app=apps.find(item=>item.apiName===appId);
    const menu=(app?.navigationPageApiNames??[]).filter(name=>!deleted.has(name));
    const home=app?.homePageApiName&&!deleted.has(app.homePageApiName)?app.homePageApiName:(menu[0]??'');
    const recorded=await recordAppVersion(request,appId,names,errors,menu,home);
    return {...recorded,errors};
  };
  /** True when the open layout has a component that is missing a default value. */
  const openPageNeedsDefaults=()=>resolvePageComponentProperties(page.components,page.layoutVariant??'Desktop',libraryComponents,ribbonCatalog)
    .some((item,index)=>item!==page.components[index]);
  const linkWarning=(errors:readonly AppLinkError[])=>errors.length
    ?errors.length+' broken link'+(errors.length===1?'':'s')+' (red on the canvas) — fix before publishing: '+describeLinkErrors(errors):'';
  /** Every page and every layout of the app (open or not, edited or not; for a single page, all its
   *  layouts) is stored with the final value of every property, before the version is recorded or
   *  made live. The open layout and edits kept in this browser are saved their own way. */
  const resolveStoredPages=async(saved:LightningPageMetadata,deleting:ReadonlySet<string>)=>{
    const names=appModeId
      ?appPageNames(appModeId,apps,pagesExcept(pages,deleting),[saved.apiName]).filter(name=>!deleting.has(name))
      :[saved.apiName];
    const open={apiName:saved.apiName,variant:saved.layoutVariant??'Desktop'};
    const skip=new Set([open.apiName+'/'+open.variant,...(appModeId?otherAppDrafts(appModeId,open)
      .map(({page:draft})=>draft.apiName+'/'+(draft.layoutVariant??'Desktop')):[])]);
    const summaries=new Map((await fetchLayoutSummaries(names)).map(row=>[row.apiName,row]));
    const filled=await fillAppPageDefaults(request,names,summaries,libraryComponents,ribbonCatalog,skip);
    // The open layout is built on its page's Desktop: if Desktop was just saved, show the open
    // layout as the server has it now, so the next Save is not refused ("Desktop parent changed").
    if(open.variant!=='Desktop'&&filled.saved.includes(open.apiName+' (Desktop)')){
      const reloaded=await request<{page:LightningPageMetadata}>(
        `/metadata/pages/${encodeURIComponent(open.apiName)}/layouts/${open.variant}/editor`).catch(()=>null);
      if(reloaded?.page&&reloaded.page.apiName===page.apiName)props.onChange(reloaded.page);
    }
    return filled;
  };
  /** Save button. Editing the whole app saves every changed page of the app together. */
  const saveCurrent=async()=>{
    const deleting=new Set(pendingAppPageDeletes(appModeId));
    // One Save: typed code (Code mode) is saved with the design; that save writes the whole page.
    const codeSave=pendingCodeSave();
    const fromCode=codeSave?await codeSave():undefined;
    if(codeSave&&!fromCode)return false;
    const saved=fromCode&&typeof fromCode==='object'?fromCode as LightningPageMetadata:await savePage();
    if(saved&&!appModeId){
      // A single page: its other layouts are written with their final values too.
      const filled=await resolveStoredPages(saved,deleting).catch(error=>({saved:[],failed:[error instanceof Error?error.message:'error']}));
      if(filled.failed.length)onNotify('Saved, but final values were not written for: '+filled.failed.join('; '));
    }
    if(saved&&appModeId){
      await saveOtherAppPages(false);
      const filled=await resolveStoredPages(saved,deleting).catch(error=>({saved:[],failed:[error instanceof Error?error.message:'error']}));
      if(filled.failed.length)onNotify('Saved, but final values were not written for: '+filled.failed.join('; '));
      try{
        const {version,errors}=await recordVersion(appModeId,saved,deleting);
        onNotify('Saved app version '+version+(errors.length?'. '+linkWarning(errors):''));
      }catch(error){onNotify('Saved. Version not recorded: '+(error instanceof Error?error.message:'unknown error'));}
    }
    return saved;
  };
  /** Publish: the open page, saved first. Typed code (Code mode) is saved as the Save
   *  button does. Nothing (null) stops the publish, so old code never goes live in its place. */
  const saveOpenPage=async():Promise<LightningPageMetadata|null>=>{
    const codeSave=pendingCodeSave();
    const fromCode=codeSave?await codeSave():undefined;
    if(codeSave&&!fromCode){onNotify('Not published. The typed code could not be saved: see the Code Editor.');return null;}
    if(appModeId&&hasCodeDrafts(appModeId)){
      onNotify('Not published. Another page of this app has unsaved code: open its Code and press Save.');return null;
    }
    if(fromCode&&typeof fromCode==='object')return fromCode as LightningPageMetadata;
    return undoStack.length||!page.draftRevision||openPageNeedsDefaults()?await savePage()??null:page;
  };
  /** Publish button. The builder is frozen (spinner) until Publish has finished, then one clear
   *  message says what happened: published, or not published and why. */
  const [publishing,setPublishing]=useState(false);
  const publishingRef=useRef(false);
  const publishCurrentLayout=async()=>{
    if(saving||publishingRef.current)return;
    publishingRef.current=true;
    setPublishing(true);
    startPublishQuiet();
    let message='';
    try{message=await publishSteps();}
    catch(error){message='Not published. '+publishErrorText(error);}
    finally{
      setSaving(false);
      publishingRef.current=false;
      setPublishing(false);
      endPublishQuiet();
    }
    if(message)onNotify(message);
  };
  /** PublishGO button (app mode only): save and record the app version, then convert and
   *  publish THAT version as the GO app. The normal live app is not touched. Only the app
   *  api name and recorded version are sent: the server resolves tenant, schema and roles
   *  from SQL itself. Same freeze as Publish; the result is a toast only when clean —
   *  blocked / failed / published-with-warnings open the report modal instead
   *  (PageManagerDialogs), which stays open until Close. */
  const [publishGoResult,setPublishGoResult]=useState<PublishGoResult|null>(null);
  const publishGoCurrent=async()=>{
    if(saving||publishingRef.current)return;
    if(!appModeId){onNotify('PublishGO is only for an app.');return;}
    publishingRef.current=true;
    setPublishing(true);
    startPublishQuiet();
    let message='';
    try{message=await publishGoSteps();}
    catch(error){
      setPublishGoResult({status:'failed',blocked:[],warnings:[],
        message:'Not published. '+publishErrorText(error)});
    }
    finally{
      setSaving(false);
      publishingRef.current=false;
      setPublishing(false);
      endPublishQuiet();
    }
    if(message)onNotify(message);
  };
  /** Blocked reasons from a publish-go reply, whether it came back or was thrown as a 422
   *  (the request helper throws on non-2xx, keeping the body on responseBody). */
  const publishGoBlocked=(value:unknown):string[]=>{
    const blocked=(value as {blocked?:unknown}|null)?.blocked;
    if(!Array.isArray(blocked))return [];
    return blocked.map(item=>typeof item==='string'?item:
      item&&typeof item==='object'&&'message' in item
        ?String((item as {message:unknown}).message):String(item)).filter(Boolean);
  };
  const publishGoWarnings=(value:unknown):string[]=>{
    const warnings=(value as {warnings?:unknown}|null)?.warnings;
    return Array.isArray(warnings)?warnings.map(String).filter(Boolean):[];
  };
  /** Open the report modal (full grouped lists, never truncated: one
   *  PublishGO click must reveal every blocker). Returns '' = no toast. */
  const showPublishGoResult=(result:PublishGoResult):string=>{
    setPublishGoResult(result);
    return '';
  };
  /** One 'PublishGO failed:' prefix, however the server worded its error. */
  const publishGoErrorText=(error:unknown)=>{
    const text=error instanceof Error&&error.message?error.message:'unknown error';
    return text.replace(/^(publish ?go failed:\s*)+/i,'');
  };
  /** The GO app is built after the reply (some minutes). Says when it can be opened, or why
   *  it could not be built: the previous GO version then stays. */
  const tellWhenGoIsReady=async(appId:string,version:number)=>{
    for(let tries=0;tries<80;tries+=1){
      await new Promise(resolve=>setTimeout(resolve,15000));
      const last=await request<{version?:number;report?:{build?:{status?:string;error?:string}}}>(
        '/metadata/apps/'+encodeURIComponent(appId)+'/publish-go/report').catch(()=>null);
      if(last?.version&&last.version!==version)return; // a newer publish speaks for itself
      const build=last?.report?.build;
      if(build?.status==='built'){onNotify('GO version '+version+' is ready to open.');return;}
      if(build?.status==='build-failed'){
        setPublishGoResult({status:'failed',blocked:[],warnings:[],
          message:'GO version '+version+' could not be built, the previous GO version stays: '+(build.error??'unknown error')});
        return;
      }
    }
  };
  /** PublishGO steps: record the version, then convert and publish it as the GO app.
   *  The normal live app is never touched: only the Publish button changes it. Returns a
   *  toast message only for a clean publish (or a step that already notified). */
  const publishGoSteps=async():Promise<string>=>{
    if(!appModeId)return 'PublishGO is only for an app.';
    const prepared=await prepareAppVersion(true);
    if(!prepared.version)
      return prepared.message?showPublishGoResult({status:'failed',blocked:[],
        warnings:[],message:prepared.message}):'';
    const notLive='Saved version '+prepared.version+'. ';
    let result:{status?:string;version?:number|string;blocked?:unknown;warnings?:unknown;build?:unknown};
    try{
      result=await request(
        '/metadata/apps/'+encodeURIComponent(appModeId)+'/publish-go',
        {method:'POST',body:JSON.stringify({version:prepared.version})});
    }catch(error){
      const body=(error as {responseBody?:unknown})?.responseBody;
      const blocked=publishGoBlocked(body);
      const warnings=publishGoWarnings(body);
      if(blocked.length||(body as {status?:unknown}|null)?.status==='blocked')
        return showPublishGoResult({status:'blocked',blocked,warnings,
          message:notLive+'PublishGO blocked ('+blocked.length+').'});
      return showPublishGoResult({status:'failed',blocked:[],warnings,
        message:notLive+'PublishGO failed: '+publishGoErrorText(error)});
    }
    const blocked=publishGoBlocked(result);
    const warnings=[...(prepared.linkErrors??[]),...publishGoWarnings(result)];
    if(result?.status==='blocked'||blocked.length)
      return showPublishGoResult({status:'blocked',blocked,warnings,
        message:notLive+'PublishGO blocked ('+blocked.length+').'});
    if(result?.status!=='published')
      return showPublishGoResult({status:'failed',blocked:[],warnings,
        message:notLive+'PublishGO failed: unexpected server reply.'});
    const goVersion=result?.version??prepared.version;
    const building=(result.build as {status?:string}|undefined)?.status==='queued';
    const message='PublishGO published version '+goVersion+'.'+(building?' The GO app opens it in a few minutes; a message says when.':'');
    if(building)void tellWhenGoIsReady(appModeId,Number(goVersion));
    // Published with warnings: modal, not a toast that vanishes unread.
    if(warnings.length)
      return showPublishGoResult({status:'published',blocked:[],warnings,message});
    return message;
  };
  /** Save every changed page and record the app version, without making it live.
   *  A broken link stops Publish; PublishGO (go=true) carries on and names it as a warning. */
  const prepareAppVersion=async(go=false):Promise<{message:string;version?:number;linkErrors?:string[];
   saved?:LightningPageMetadata;open?:{apiName:string;variant:string} }>=>{
    if(!appModeId)return {message:''};
    const deleting=new Set(pendingAppPageDeletes(appModeId));
    const saved=await saveOpenPage();
    if(!saved)return {message:''};
    await saveOtherAppPages(false);
    setSaving(true);
    const open={apiName:saved.apiName,variant:saved.layoutVariant??'Desktop'};
    const filled=await resolveStoredPages(saved,deleting);
    if(filled.failed.length)return {message:'Not published. These pages could not be saved: '+filled.failed.join('; ')};
    const {version,errors}=await recordVersion(appModeId,saved,deleting);
    if(errors.length&&!go)return {message:'Not published. '+linkWarning(errors)};
    return {message:'',version,saved,open,linkErrors:errors.map(item=>'Broken link: '+describeLinkErrors([item]))};
  };
  /** Make a recorded version live and refresh the open page from the server. */
  const makeVersionLive=async(version:number,saved:LightningPageMetadata,
   open:{apiName:string;variant:string}):Promise<{message:string;version:number;buildError?:string}>=>{
    const published=await publishAppVersion(request,appModeId!,version);
    // The open page is now live: show it as the server has it.
    const fresh=await request<{page:LightningPageMetadata}>(
      `/metadata/pages/${encodeURIComponent(saved.apiName)}/layouts/${open.variant}/editor`).catch(()=>null);
    if(fresh?.page&&fresh.page.apiName===page.apiName)props.onChange(fresh.page);
    // Live, but the app link has nothing to open: say why instead of a green toast.
    const buildError=published.standalone?.error??'';
    if(buildError)return {message:'Published version '+version+', but the app could not be built: '+buildError,version,buildError};
    setSavedFeedback(true);setShowLayoutHistory(false);
    return {message:'Published version '+version+'.',version};
  };
  /** Publish the whole app: record the version, then make it live. */
  const publishAppSteps=async():Promise<{message:string;version?:number}>=>{
    const prepared=await prepareAppVersion();
    if(!prepared.version||!prepared.saved||!prepared.open)return {message:prepared.message};
    return makeVersionLive(prepared.version,prepared.saved,prepared.open);
  };
  /** The Publish steps. Returns the message to show ('' when a step already showed its own). */
  const publishSteps=async():Promise<string>=>{
    if(appModeId)return (await publishAppSteps()).message;
    const pageErrors=brokenPageLinks(page.components,pages);
    if(pageErrors.length)
      return 'Not published. '+linkWarning(pageErrors.map(item=>({page:page.label,component:item.component,message:item.message})));
    const saved=await saveOpenPage();
    if(!saved)return '';
    setSaving(true);
    // Every layout of this page is stored with all its final values before it goes live.
    const filled=await resolveStoredPages(saved,new Set());
    if(filled.failed.length)return 'Not published. These layouts could not be saved: '+filled.failed.join('; ');
    // onPublish shows its own message (published, or why not).
    const published=await onPublish(saved.apiName,saved.layoutVariant??'Desktop',saved.draftRevision||undefined);
    if(published){setSavedFeedback(true);setShowLayoutHistory(false);}
    return '';
  };
  const clonePage = async () => {
    const baseApiName = `${page.apiName}_Copy`;
    let apiName = baseApiName;
    let suffix = 2;
    while (pages.some((item) => item.apiName.toLowerCase() === apiName.toLowerCase())) {
      apiName = `${baseApiName}_${suffix}`;
      suffix += 1;
    }
    const clonedIds = new Map<string,string>(page.components.map(component => [component.id, `${component.type.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${crypto.randomUUID()}`] as const));
    const cloned: LightningPageMetadata = {
      ...structuredClone(page),
      revision: undefined,
      apiName,
      label: `${page.label} Copy`,
      updatedAt: undefined,
      status: 'Draft',
      activationAssignments: [],
      components: page.components.map((component) => {
        const properties={...component.properties,
          ...(typeof component.properties?.layoutParentId === 'string'
            ? { layoutParentId: clonedIds.get(component.properties.layoutParentId) ?? component.properties.layoutParentId }
            : {})};
        return {...component,id:clonedIds.get(component.id)!,
          parentId:component.parentId?clonedIds.get(component.parentId)??component.parentId:component.parentId,
          properties};
      })
    };
    cloned.components=remapComponentInteractionTargets(cloned.components,clonedIds);
    setSaving(true);
    try {
      const saved = await onSave(cloned, apiName, 'Lightning page cloned as a new draft');
      if (saved) {
        savedPageApiName.current = apiName;
        // A page clone includes every independently authored form factor, not
        // only the variant currently open. Keep the clone unpublished.
        const sourcePageName=page.apiName;
        const variants=['Mobile','Desktop','Tablet','Custom'] as const;
        try {
          for(const variant of variants){
            if(variant===(page.layoutVariant??'Desktop'))continue;
            const loaded=await request<{page:LightningPageMetadata}>(
              `/metadata/pages/${encodeURIComponent(sourcePageName)}/layouts/${variant}/editor`);
            const source=loaded.page;
            const ids=new Map(source.components.map(item=>[item.id,
              item.type.toLowerCase().replace(/[^a-z0-9]+/g,'-')+'-'+crypto.randomUUID()]));
            const components=source.components.map(item=>({
              ...structuredClone(item),
              id:ids.get(item.id)!,
              parentId:item.parentId?(ids.get(item.parentId)??item.parentId):undefined,
              properties:{...structuredClone(item.properties),
                ...(typeof item.properties.layoutParentId==='string'
                  ?{layoutParentId:ids.get(item.properties.layoutParentId)??item.properties.layoutParentId}:{})}
            }));
            await request(`/metadata/pages/${encodeURIComponent(apiName)}/layouts/${variant}/draft`,{
              method:'PUT',
              body:JSON.stringify({...source,apiName,label:cloned.label,status:'Draft',
                activationAssignments:[],components,draftRevision:1,publishedRevision:0})
            });
          }
        }catch(error){
          onNotify('Page cloned, but another device layout could not be copied: '+
            (error instanceof Error?error.message:String(error)));
          return;
        }
        savedPageApiName.current = apiName;
        setSelectedId(cloned.components[0]?.id ?? '');
        setPageSettingsOpen(cloned.components.length === 0);
        setPreviewMode(false);
        setUndoStack([]);
        setSelectionUndoStack([]);
        setSelectionRedoStack([]);
        setRedoStack([]);
      }
    } finally {
      setSaving(false);
    }
  };
  const pageDeviceLabel = (item: LightningPageMetadata) => item.canvasWidth <= 600 || (item.devices.length === 1 && item.devices[0] === 'Phone') ? 'Phone' : item.canvasWidth < 1400 ? 'Tablet' : 'Desktop';
  const archiveSavedPage = async (candidate: LightningPageMetadata) => {
    setArchivingPageApiName(candidate.apiName);
    try {
      await onDeletePage(candidate.apiName);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Unable to archive page';
      onNotify(reason.includes('App-owned Page') || reason.includes('App Home Page')
        ? reason + '. Manage the app or reassign its Home Page first.'
        : reason);
    } finally {
      setArchivingPageApiName('');
      setPendingArchivePageApiName('');
    }
  };
  // Rebuild the app tabs from tenant app metadata on every render. No app names are hardcoded.
  // A page's apps: the ones that own, assign or navigate to it; an In-Screen page (popup)
  // also belongs to every app whose pages open it with SCREEN(page, ...).
  const pageAppIdMap = useMemo(()=>pageAppsWithPopups(apps,pages),[apps,pages]);
  const pageAppIds = (item: LightningPageMetadata): string[] => pageAppIdMap.get(item.apiName) ?? pageActivationAppCandidates(apps,item);
  const pageAppTabs = useMemo(() => [...apps].sort((a,b) => a.label.localeCompare(b.label)), [apps]);
  const pageTabType = (item: LightningPageMetadata) => item.pageType;
  // The page list only changes with the pages or the list filters: not on every click in the canvas.
  const visiblePages = useMemo(() => pages.filter(item => (recordPageContext
    ? item.pageType === 'Record Page' && item.targetObject === recordPageContext
    : (PAGE_LIST_TYPES as readonly string[]).includes(item.pageType)) && (recordPageContext || pageListAppTab === 'all' || (pageListAppTab === 'other'
      ? pageAppIds(item).length === 0 : pageAppIds(item).includes(pageListAppTab)))
    && (recordPageContext || pageListTypeTab === 'all' || pageTabType(item) === pageListTypeTab)
    && (pageListDeviceTab === 'all' || (pageListDeviceTab === 'Mobile'
      ? item.layoutVariant === 'Mobile' || item.devices.includes('Phone')
      : pageListDeviceTab === 'Desktop'
        ? item.layoutVariant === 'Desktop' || item.devices.includes('Desktop')
        : item.layoutVariant === pageListDeviceTab))
    && (!pageListObject || item.targetObject === pageListObject) && `${item.label} ${item.apiName}`.toLowerCase().includes(pageListSearch.trim().toLowerCase())).sort((a,b) => {
      const result=pageListSort==='updatedAt'?(Date.parse(a.updatedAt??'')||0)-(Date.parse(b.updatedAt??'')||0):
        pageListSort==='status'?a.status.localeCompare(b.status):
        pageListSort==='apiName'?a.apiName.localeCompare(b.apiName):a.label.localeCompare(b.label);
      return pageListSortDescending?-result:result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [pages, apps, pageAppIdMap, recordPageContext, pageListAppTab, pageListTypeTab, pageListDeviceTab, pageListObject, pageListSearch, pageListSort, pageListSortDescending]);
  const showRelatedObjectColumn=visiblePages.some(item=>Boolean(item.targetObject));
  const pageListPageCount=Math.max(1,Math.ceil(visiblePages.length/50));
  const safePageListPage=Math.min(pageListPage,pageListPageCount);
  const paginatedPages=visiblePages.slice((safePageListPage-1)*50,safePageListPage*50);
  const paginatedPageNames=paginatedPages.map(item=>item.apiName).join(',');
  useEffect(()=>{
    if(editorMode||!paginatedPageNames)return;
    void fetchLayoutSummaries(paginatedPageNames.split(','));
  },[editorMode,paginatedPageNames,fetchLayoutSummaries]);
  // The open page: refresh after every switch or save so counts stay current.
  useEffect(()=>{
    if(!editorMode||!page.apiName)return;
    void fetchLayoutSummaries([page.apiName]);
  },[editorMode,page.apiName,page.layoutVariant,page.draftRevision,fetchLayoutSummaries]);
  /** Design opens the layout the page was designed in; Desktop-only pages are unchanged. */
  const openPageDesign=async(apiName:string)=>{
    const summary=layoutSummaries[apiName]??(await fetchLayoutSummaries([apiName]))
      .find(item=>item.apiName===apiName);
    const variant=primaryPageLayout(summary);
    if(variant==='Desktop'){selectSavedPage(apiName);return;}
    await openPageDesignLayout(apiName,variant);
  };
  const layoutBadges=(item:LightningPageMetadata)=>designedPageLayouts(layoutSummaries[item.apiName])
    .filter(layout=>layout.variant!=='Desktop'||designedPageLayouts(layoutSummaries[item.apiName]).length>1)
    .map(layout=><span key={layout.variant} className="page-layout-badge"
      title={layout.variant+' layout: '+layout.components+' components'}>{layout.variant} · {layout.components}</span>);
  /** Replace this layout's components with another layout's, as one undoable unsaved edit. */
  const copyLayoutFrom=async(source:PageLayoutVariant)=>{
    const current=page.layoutVariant??'Desktop';
    if(!source||source===current)return;
    try{
      const {page:from}=await request<{page:LightningPageMetadata}>(
        `/metadata/pages/${encodeURIComponent(page.apiName)}/layouts/${source}/editor`);
      if(!from.components.length){onNotify(source+' layout has no components to copy.');return;}
      if(page.components.length&&!window.confirm('Replace the '+page.components.length+' components on '+current+
        ' with the '+from.components.length+' from '+source+'? Nothing is saved until you Save; Undo reverts it.'))return;
      applyPage({...page,components:structuredClone(from.components)});
      setLayoutCopySource('');
      onNotify('Copied '+from.components.length+' components from '+source+'. Review positions for this canvas, then Save.');
    }catch(error){onNotify(error instanceof Error?error.message:'Unable to copy the layout');}
  };
  const downloadPageInventory = async (item:LightningPageMetadata) => {
    if(inventoryDownloading)return;
    const variant=inventoryExportVariant==='Auto'
      ?primaryPageLayout(layoutSummaries[item.apiName]):inventoryExportVariant;
    setInventoryDownloading(item.apiName);
    try{
      const {csv}=await request<{csv:string}>(
        '/metadata/pages/'+encodeURIComponent(item.apiName)+'/inventory?variant='+variant);
      await downloadPageExcel(request,csv,item.apiName+'_'+variant+'_page');
    }catch(error){onNotify(error instanceof Error?error.message:'Unable to download page inventory');}
    finally{setInventoryDownloading('');}
  };
  /** One CSV with every property of the pages listed now (Application, Page type, Layout,
   * Object and Search filters), same columns as a single page's download.
   * Edit any value (colours, labels, formulas) and send it back with Upload CSV. */
  const downloadAllPageFormulas = async () => {
    const listed=visiblePages;
    if(inventoryDownloading||!listed.length)return;
    setInventoryDownloading('*');
    try{
      const summaries=new Map((await fetchLayoutSummaries(listed.map(item=>item.apiName)))
        .map(row=>[row.apiName,row]));
      const parts:string[]=[];
      const failed:string[]=[];
      for(const item of listed){
        const variant=inventoryExportVariant==='Auto'
          ?primaryPageLayout(summaries.get(item.apiName)??layoutSummaries[item.apiName]):inventoryExportVariant;
        try{
          const {csv}=await request<{csv:string}>('/metadata/pages/'+encodeURIComponent(item.apiName)
            +'/inventory?variant='+variant);
          // The header is one line: keep it from the first page only.
          const rows=csv.replace(/\r?\n$/,'');
          const cut=rows.search(/\r?\n/);
          if(cut<0){if(!parts.length)parts.push(rows);continue;}
          parts.push(parts.length?rows.slice(cut).replace(/^\r?\n/,''):rows);
        }catch{failed.push(item.label||item.apiName);}
      }
      const csv=parts.filter(Boolean).join('\r\n')+'\r\n';
      // File name says what was listed, e.g. smart_till_in_screen_pages.
      const appName=pageListAppTab==='all'?'all':pageListAppTab==='other'?'other'
        :apps.find(app=>app.apiName===pageListAppTab)?.label??pageListAppTab;
      const typeName=pageListTypeTab==='all'?'':pageListTypeTab.replace(/ Page$/,'');
      const fileName=[appName,typeName,'pages'].filter(Boolean).join('_')
        .toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');
      await downloadPageExcel(request,csv,fileName||'all_pages');
      if(failed.length)onNotify('Not included (could not be read): '+failed.slice(0,10).join(', '));
    }catch(error){onNotify(error instanceof Error?error.message:'Unable to download the pages');}
    finally{setInventoryDownloading('');}
  };
  /** Download the page's code files (publish to code: .tsx, .css, .formulas.ts, .actions.ts,
   * .data.ts, manifest.json, newest version) as one .zip, from the layout the inventory uses. */
  const downloadCompiledPageScript = async (item:LightningPageMetadata) => {
    if(inventoryDownloading)return;
    const variant=inventoryExportVariant==='Auto'
      ?primaryPageLayout(layoutSummaries[item.apiName]):inventoryExportVariant;
    setInventoryDownloading(item.apiName);
    try{
      // The code the app runs from (what publishing wrote, or a developer's edit).
      await downloadPageCode(request,item.apiName,variant);
    }catch(error){onNotify(error instanceof Error?error.message:'Unable to download the page script');}
    finally{setInventoryDownloading('');}
  };
  const openCreatePage = () => { setNewPageAppId(pageListAppTab!=='all'&&pageListAppTab!=='other'?pageListAppTab:''); setNewPageTargetObject(recordPageContext || ''); setNewPageLayoutMode('free-canvas'); setNewPageType(recordPageContext ? 'Record Page' : 'Print Template'); setNewPageDeviceChoice('Desktop'); setNewPageDevices(['Desktop']); setNewPageCanvasWidth(recordPageContext ? 1440 : 794); setNewPageCanvasHeight(recordPageContext ? 900 : 1123); setCreatePageOpen(true); };
  const createPage = async () => {
    if (saving) return;
    const label = newPageLabel.trim();
    if (!label) return;
    if (newPageType === 'Record Page' && !recordPageContext) {
      onNotify('Record Pages can only be created from Object Manager.');
      return;
    }
    if (newPageType === 'Record Page' && !objects.some(item => item.apiName === newPageTargetObject)) {
      onNotify('Record Pages need an existing data object; Home and App Pages do not.');
      return;
    }
    if (newPageTargetObject && !objects.some(item => item.apiName === newPageTargetObject)) {
      onNotify('Choose a valid data object or leave it unbound.');
      return;
    }
    if (!newPageDevices.length) {
      onNotify('Choose at least one supported device');
      return;
    }
    const baseApiName = generateMetadataApiName(label) || 'New_Page';
    const apiName = suggestMetadataApiName(baseApiName,[page.apiName,...pages.map(item=>item.apiName)]);
    if (!apiName) {onNotify('Enter a valid page name');return;}
    if (apiName !== baseApiName) onNotify(`Duplicate API Name; created as ${apiName}`);
    const nextPage: LightningPageMetadata = {
      apiName, label, targetObject: newPageTargetObject,
      pageType: newPageType,
      ...(newPageType === 'Record Page' ? { recordMode: newRecordMode } : {}),
      layoutMode: newPageLayoutMode, template: newPageTemplate,
      layoutVariant: newPageDeviceChoice === 'Phone' ? 'Mobile' : newPageDeviceChoice,
      canvasWidth: newPageCanvasWidth,
      canvasHeight: newPageCanvasHeight,
       canvasFillColor:'#ffffff',
       status: 'Draft', devices: [...newPageDevices], components: [],
      // App Pages belong to app navigation; only Record/Home pages use activation assignments.
      activationAssignments: newPageAppId
        ? [{
          id: crypto.randomUUID(), scope: 'App Default', appId: newPageAppId,
          profileId: null, recordTypeId: null, formFactors: [...newPageDevices]
        }] : []
    };
    setSaving(true);
    try {
      // Persist first: the route resolver must never replace a new unsaved page
      // with the previously selected page on its next metadata refresh.
      const saved = await onSave(nextPage, apiName, 'Lightning page draft created');
      if (!saved) return;
      if(saved.apiName!==apiName) onNotify('Page API name already reserved; created as '+saved.apiName);
      if (newPageAppId&&newPageType!=='In-Screen Page'&&newPageType!=='Print Template') onPrepareApp(saved.apiName,newPageAppId);
      savedPageApiName.current = saved.apiName;
      if (newPageAppId) setBuilderAppApiName(newPageAppId);
      setSelectedId('');
      setPageSettingsOpen(true);
      setCreatePageOpen(false);
      setNewPageLabel('');
      setUndoStack([]);
      setSelectionUndoStack([]);
      setSelectionRedoStack([]);
      setRedoStack([]);
      setPreviewMode(false);
    } finally {
      setSaving(false);
    }
  };

  /** App versions > Restore: the app goes back to that version in the builder (deleted pages come
   * back, menu and start page as they were). Nothing goes live. The builder then reopens fresh. */
  const restoreAppVersionHere = async (version: AppVersion): Promise<boolean> => {
    if (!appModeId) return false;
    const app = apps.find(item => item.apiName === appModeId);
    if (!app) return false;
    const result = await restoreAppVersionRequest(request, appModeId, version.version);
    const listing = await request<{ pages: LightningPageMetadata[] }>('/metadata/pages').catch(() => ({ pages }));
    let menu = result.menu;
    if (!menu.length) {
      // Older versions did not keep the menu: keep today's menu and add back its App pages.
      const kept = app.navigationPageApiNames ?? [];
      menu = [...kept, ...result.popups.filter(name => !kept.includes(name)
        && listing.pages.find(item => item.apiName === name)?.pageType === 'App Page')];
    }
    const home = menu.includes(result.home) ? result.home : (menu[0] ?? '');
    await props.onSaveApp({ ...app, navigationPageApiNames: menu, homePageApiName: home,
      navigationOrder: reconcileNavigationOrder(app.navigationItems ?? [], menu, app.navigationOrder ?? []) }, true);
    forgetAppDrafts(appModeId);
    setUndoStack([]); setRedoStack([]);
    onNotify('Restored version ' + version.version + (result.missing.length
      ? '. Not found (deleted before versions kept pages): ' + result.missing.join(', ') : '') + '. Save to keep it, Publish to make it live.');
    // Reopen the builder on the start page so every page shows the restored draft.
    window.setTimeout(() => window.location.assign(appRoutePath({ kind: 'setup', workspace: 'page-builder',
      appId: appModeId, resourceApiName: home || page.apiName })), 400);
    return true;
  };
  /** Bottom bar "+": add a screen to the app being edited as an App page or a Popup (In-Screen page). */
  /** Red X on the page bar. Warns first: the page is deleted for good, not archived. */
  const deletePagePermanently = async (apiName: string, nextApiName?: string) => {
    if (saving || !props.onDeletePagePermanently) return;
    const label = [page, ...pages].find(item => item.apiName === apiName)?.label ?? apiName;
    // Editing the whole app: the page is only marked; Save deletes it for good. Until then it can be
    // restored from the page bar, and leaving without saving keeps it.
    if (appModeId) {
      if (!nextApiName) { onNotify('An app needs at least one page'); return; }
      if (!window.confirm('Delete "' + label + '"?\n\nIt is deleted for good when you press Save: the page, its layouts and its history. Until then you can restore it from the page bar.')) return;
      // Its unsaved edits are kept with it, so Restore brings them back too.
      markAppPageDelete(appModeId, apiName);
      selectSavedPage(nextApiName);
      onNotify('"' + label + '" will be deleted when you Save. Restore it from the page bar to keep it.');
      return;
    }
    if (!window.confirm('Delete "' + label + '" permanently?\n\nThe page, its layouts and its history are deleted and cannot be recovered. It is not archived.')) return;
    setSaving(true);
    try {
      await props.onDeletePagePermanently(apiName);
      if (appModeId) dropAppDraft(appModeId, apiName, page.layoutVariant ?? 'Desktop');
      setUndoStack([]); setRedoStack([]);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Unable to delete the page');
    } finally { setSaving(false); }
  };
  /** Bottom bar +: a new App page or Popup with the name typed in the dialog. Its API name is made
   *  from that name (taken → _2, _3…) and never changes afterwards. */
  const addAppPage = async (type: 'App Page' | 'In-Screen Page', name: string) => {
    if (saving || !builderAppApiName) return;
    // Editing the whole app keeps this page's edits; a single page still asks first.
    if (appModeId) { if (undoStack.length) keepAppDraft(appModeId, page, undoStack[0], undoStack); }
    else if (editorMode && undoStack.length && !window.confirm('Discard unsaved Page Builder edits?')) return;
    const label = name.trim();
    if (!label) { onNotify('Give the new screen a name'); return; }
    const apiName = suggestMetadataApiName(generateMetadataApiName(label), [page.apiName, ...pages.map(item => item.apiName)]);
    if (!apiName) { onNotify('Use a name that starts with a letter'); return; }
    const devices = page.devices?.length ? [...page.devices] : ['Desktop' as const];
    const nextPage: LightningPageMetadata = {
      apiName, label, targetObject: '', pageType: type, layoutMode: 'free-canvas', template: page.template,
      layoutVariant: page.layoutVariant, canvasWidth: page.canvasWidth, canvasHeight: page.canvasHeight,
      canvasFillColor: '#ffffff', status: 'Draft', devices, components: [],
      activationAssignments: [{ id: crypto.randomUUID(), scope: 'App Default', appId: builderAppApiName,
        profileId: null, recordTypeId: null, formFactors: [...devices] }]
    };
    setSaving(true);
    try {
      const saved = await onSave(nextPage, apiName, 'Lightning page draft created');
      if (!saved) return;
      if (type === 'App Page') onPrepareApp(saved.apiName, builderAppApiName);
      savedPageApiName.current = saved.apiName;
      setBuilderAppApiName(builderAppApiName);
      setSelectedId('');
      setUndoStack([]); setSelectionUndoStack([]); setSelectionRedoStack([]); setRedoStack([]);
      setPreviewMode(false);
    } finally { setSaving(false); }
  };

  return {
    savePage, saveCurrent, publishing, activateListedPage, deletePagePermanently, restoreAppVersionHere, pageAppIds, publishCurrentLayout, publishGoCurrent, publishGoResult, setPublishGoResult, pageDeviceLabel, archiveSavedPage, pageAppTabs, visiblePages,
    showRelatedObjectColumn, pageListPageCount, safePageListPage, paginatedPages, openPageDesign,
    layoutBadges, copyLayoutFrom, downloadPageInventory, downloadAllPageFormulas, downloadCompiledPageScript, openCreatePage, createPage, addAppPage,
  };
}
