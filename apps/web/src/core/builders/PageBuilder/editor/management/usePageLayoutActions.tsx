import { publishQuiet } from './publishQuiet';
import * as React from 'react';
import { useEffect, useRef } from 'react';
import { isCanvasLocked, ungroupCanvasComponent } from '../../canvasInteractions';
import {
canvasGroupKey, groupCanvasSelection, ungroupCanvasSelection, moveCanvasLayer, shiftCanvasLayer,
} from '../../canvasLayerGroups';
import { childrenOf } from '../../../../pages/TemplatePageRuntime/pageComponentLayout';
import { type LightningPageMetadata, type PageLayoutVariant } from '../../../../metadata/Definitions/metadata';

import type { PageBuilderProps } from '../PageBuilderTypes';
import { primaryPageLayout } from '../../pageLayoutSummary';
import { appDraftFor, dropAppDraft, hasAppDrafts, keepAppDraft } from './appDraftStore';
import { hasCodeDrafts } from '../../codeEditor/codeDraftStore';
import { clearDraftBackup, readDraftBackup, restoreMessage, writeDraftBackup } from './draftBackup';
import {takePrefetchedPageEditorDraft} from '../../../../authentication/Client/authClient';
import type { usePageEditorState } from '../usePageEditorState';
import { applyOps, coEditorsStore, diffComponents, updateEditors, type CoEditOps, type CoEditor } from './pageCoEditing';
import type { usePageComponentProperties } from '../inspector/usePageComponentProperties';

export function usePageLayoutActions(
  props: PageBuilderProps,
  editorState: ReturnType<typeof usePageEditorState>,
  componentProperties: ReturnType<typeof usePageComponentProperties>,
) {
  const {
    page, editorMode, initialLayoutVariant, request, onChange, onNotify, onLayoutVariantChange,
    onSelectPage, onBackToPages, pages, objects, onTargetObjectChange, appModeId,
  } = props;
  const {
    setPaletteTab, builderAppApiName, setRecordAppId, loadedEditorVariantRef, setEditorLayoutLoaded, switchingLayout,
    undoStack, setSwitchingLayout, setSelectedId, setSelectionIds, setUndoStack, setRedoStack,
    setSelectionUndoStack, setSelectionRedoStack, setSavedFeedback, setShowLayoutHistory,
    setFitCanvas, savedPageApiName, setLayoutVersions, setSelectedHistoryVersion,
    setMigrationLayoutId, applyPage, selected, selectionIds, paletteResizeStart,
    componentPanelWidth, setComponentPanelWidth, setCustomPropertiesDraft, updateComponent,
    setCustomPropertiesError, layoutSummaries, fetchLayoutSummaries,
  } = editorState;
  const { selectedGroupMembers } = componentProperties;

  useEffect(() => {
    if (page.pageType !== 'Record Page') setPaletteTab('Components');
  }, [page.pageType]);
  useEffect(() => {
    if (builderAppApiName) setRecordAppId(builderAppApiName);
  }, [builderAppApiName]);
  const openedPageRef=useRef('');
  /** Editor metadata is separate from the published runtime snapshot. */
  useEffect(() => {
    if (!editorMode) return;
    let active=true;
    const load=async()=>{
      // With no link to a specific layout, open the page's default layout (Page settings > Default layout).
      let variant=initialLayoutVariant??page.layoutVariant??'Desktop';
      const firstOpen=openedPageRef.current!==page.apiName;
      // The summary also feeds Page settings > Default layout.
      const summary=layoutSummaries[page.apiName]??(firstOpen?(await fetchLayoutSummaries([page.apiName]))[0]:undefined);
      if(!active)return;
      openedPageRef.current=page.apiName;
      if(!initialLayoutVariant&&firstOpen)variant=primaryPageLayout(summary);
      // "Already loaded" belongs to this page: a layout loaded for another page never counts.
      const loadedKey=page.apiName+'/'+variant;
      if(loadedEditorVariantRef.current===loadedKey){setEditorLayoutLoaded(true);return;}
      try{
        const result=await takePrefetchedPageEditorDraft<{page:LightningPageMetadata}>(
          `/metadata/pages/${encodeURIComponent(page.apiName)}/layouts/${variant}/editor`,request);
        if(!active)return;
        loadedEditorVariantRef.current=loadedKey;
        // Editing the whole app: bring back this page's edits kept when another page was opened.
        const kept=appModeId?appDraftFor(appModeId,page.apiName,variant):undefined;
        savedBaseRef.current=kept?.saved??result.page;
        if(kept){onChange(kept.page);setUndoStack(kept.undo?.length?kept.undo:[kept.saved]);setRedoStack([]);}
        else{
          // Edits left unsaved by a crash, a reload or a closed tab (kept in this browser): offer them back.
          const backup=readDraftBackup(page.apiName,variant,appModeId);
          if(backup&&JSON.stringify(backup.page.components)!==JSON.stringify(result.page.components)
            &&window.confirm(restoreMessage(backup,result.page.draftRevision))){
            onChange({...backup.page,draftRevision:result.page.draftRevision});
            setUndoStack([result.page]);setRedoStack([]);
            onNotify('Unsaved edits restored. Save to keep them.');
          }else{
            if(backup)clearDraftBackup(page.apiName,variant,appModeId);
            onChange(result.page);
          }
        }
        setEditorLayoutLoaded(true);
      }catch(error){if(active){setEditorLayoutLoaded(true);onNotify(error instanceof Error?error.message:'Unable to load page draft');}}
    };
    void load();
    return ()=>{active=false;};
  },[editorMode,page.apiName,initialLayoutVariant]);
  // The page as last saved (or loaded): "unsaved" means different from this, not "has undo steps".
  const savedBaseRef=useRef<LightningPageMetadata|null>(null);
  if(!undoStack.length)savedBaseRef.current=page;
  /** True when the page differs from what was saved (undoing every edit by hand counts as no edits). */
  const hasRealEdits=()=>undoStack.length>0&&(!savedBaseRef.current
    ||JSON.stringify(savedBaseRef.current.components)!==JSON.stringify(page.components));
  // Keep a copy of unsaved edits in this browser (1.5 s after the last change): a crash, a deploy
  // reload or a closed tab no longer loses them. Save (no edits left) removes the copy.
  useEffect(()=>{
    if(!editorMode)return;
    const variant=page.layoutVariant??'Desktop';
    if(!undoStack.length){clearDraftBackup(page.apiName,variant,appModeId);return;}
    const timer=window.setTimeout(()=>writeDraftBackup(page,savedBaseRef.current?.draftRevision,appModeId),1500);
    return ()=>window.clearTimeout(timer);
  },[editorMode,page,undoStack.length,appModeId]);
  // Co-design: another person saved this layout. With no edits here it loads at once;
  // with edits here they are kept, and Save asks before replacing the newer revision.
  const dirtyRef=useRef(false);
  dirtyRef.current=undoStack.length>0;
  const shownRevision=useRef<number|undefined>(undefined);
  shownRevision.current=typeof page.draftRevision==='number'?page.draftRevision:undefined;
  useEffect(()=>{
   if(!editorMode)return;
   const variant=page.layoutVariant??'Desktop';
   let stopped=false;
   let stop:()=>void=()=>undefined;
   void import('../../../../pages/PageCompiler/liveChanges').then(live=>{
    if(stopped)return;
    stop=live.subscribeLiveChanges(event=>{
     if(event.kind!=='page'||event.page.page!==page.apiName||event.page.variant!==variant)return;
     const draft=event.page.draft;
     const newer=()=>typeof draft==='number'&&(shownRevision.current===undefined||draft>shownRevision.current);
     if(!newer())return;
     // Our own Save announces itself too: give its answer a moment to arrive first.
     setTimeout(()=>{if(!stopped&&newer())react();},1500);
    });
    function react(){
     // Publish saves the app's pages itself: those saves are not "someone else".
     if(publishQuiet()){if(!dirtyRef.current)void request<{page:LightningPageMetadata}>(`/metadata/pages/${encodeURIComponent(page.apiName)}/layouts/${variant}/editor`)
      .then(result=>{if(!stopped&&!dirtyRef.current)onChange(result.page);}).catch(()=>undefined);return;}
     if(dirtyRef.current){onNotify('Someone else saved this page. Your edits are kept; Save will ask before replacing their version.');return;}
     void request<{page:LightningPageMetadata}>(`/metadata/pages/${encodeURIComponent(page.apiName)}/layouts/${variant}/editor`)
      .then(result=>{if(!stopped&&!dirtyRef.current){onChange(result.page);onNotify('Updated: someone else saved this page');}})
      .catch(()=>undefined);
    }
   });
   return ()=>{stopped=true;stop();};
  },[editorMode,page.apiName,page.layoutVariant]); // eslint-disable-line react-hooks/exhaustive-deps
  // Co-editing: edits made here go to other designers of this page and layout as they
  // happen, and theirs arrive here (applied without touching this designer's undo list).
  const coClient=useRef(typeof crypto!=='undefined'&&'randomUUID' in crypto?crypto.randomUUID():String(Math.random()).slice(2,14)+'-editor');
  const coSent=useRef(new Map<string,string>());
  const coPage=useRef(page);coPage.current=page;
  const coSelection=useRef<string[]>([]);coSelection.current=editorState.selectionIds;
  // Presence is kept in coEditorsStore only (never Page Builder state): a 10 s heartbeat
  // or another designer's ping used to redraw the whole builder and canvas.
  const setCoEditors=(change:(current:CoEditor[])=>CoEditor[])=>coEditorsStore.update(change);
  useEffect(()=>()=>coEditorsStore.set([]),[]);
  const coVariant=page.layoutVariant??'Desktop';
  useEffect(()=>{
   // A freshly loaded layout is the shared starting point: nothing to send for it.
   coSent.current=diffComponents(new Map(),page.components).next;
  },[page.apiName,coVariant,page.draftRevision]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{
   if(!editorMode)return;
   let stopped=false,stop:()=>void=()=>undefined;
   const send=(ops:CoEditOps)=>void request('/page-edits',{method:'POST',body:JSON.stringify({page:coPage.current.apiName,
    variant:coVariant,clientId:coClient.current,ops,selection:coSelection.current})}).catch(()=>undefined);
   void import('../../../../pages/PageCompiler/liveChanges').then(live=>{
    if(stopped)return;
    stop=live.subscribeLiveChanges(event=>{
     if(event.kind!=='page-edit')return;
     const edit=event.edit;
     if(edit.page!==coPage.current.apiName||edit.variant!==coVariant||edit.clientId===coClient.current)return;
     setCoEditors(current=>updateEditors(current,{clientId:edit.clientId,name:edit.name||'Another designer',selection:edit.selection,seenAt:Date.now()}));
     if(!edit.ops.upsert.length&&!edit.ops.remove.length)return;
     const components=applyOps(coPage.current.components,edit.ops as CoEditOps);
     // Remember their edits as already shared, so they are not sent back.
     coSent.current=diffComponents(new Map(),components).next;
     onChange({...coPage.current,components});
    });
   });
   // Presence: who is here and what they have selected, every 10 s.
   const heartbeat=setInterval(()=>{if(!document.hidden)send({upsert:[],remove:[]});setCoEditors(current=>updateEditors(current,null));},10_000);
   send({upsert:[],remove:[]});
   return ()=>{stopped=true;stop();clearInterval(heartbeat);};
  },[editorMode,page.apiName,coVariant]); // eslint-disable-line react-hooks/exhaustive-deps
  // Local edits: sent ~100 ms after they settle.
  useEffect(()=>{
   if(!editorMode)return;
   const timer=setTimeout(()=>{
    const {ops,next}=diffComponents(coSent.current,page.components);
    if(!ops.upsert.length&&!ops.remove.length)return;
    coSent.current=next;
    void request('/page-edits',{method:'POST',body:JSON.stringify({page:page.apiName,variant:coVariant,
     clientId:coClient.current,ops,selection:coSelection.current})}).catch(()=>undefined);
   },100);
   return ()=>clearTimeout(timer);
  },[editorMode,page.components]); // eslint-disable-line react-hooks/exhaustive-deps
  const switchLayoutVariant=async(variant:'Mobile'|'Desktop'|'Tablet'|'Custom'):Promise<boolean>=>{
    if((page.layoutVariant??'Desktop')===variant)return true;
    if(switchingLayout)return false;
    if(appModeId){if(hasRealEdits())keepAppDraft(appModeId,page,savedBaseRef.current??undoStack[0],undoStack);else dropAppDraft(appModeId,page.apiName,page.layoutVariant??'Desktop');}
    else if(undoStack.length&&!window.confirm('Discard unsaved edits on this layout? Save before switching.'))return false;
    setSwitchingLayout(true);
    try {
      const {page:saved}=await request<{page:LightningPageMetadata}>(
        `/metadata/pages/${encodeURIComponent(page.apiName)}/layouts/${variant}/editor`);
      const kept=appModeId?appDraftFor(appModeId,page.apiName,variant):undefined;
      const layout=kept?.page??saved;
      loadedEditorVariantRef.current=page.apiName+'/'+variant;
      onChange(layout);
      onLayoutVariantChange?.(variant);
      setSelectedId(layout.components[0]?.id??'');
      setSelectionIds(layout.components[0]?[layout.components[0].id]:[]);
      setUndoStack(kept?[saved]:[]);setRedoStack([]);setSelectionUndoStack([]);setSelectionRedoStack([]);
      setSavedFeedback(false);setShowLayoutHistory(false);setFitCanvas(true);
      return true;
    }catch(error){onNotify(error instanceof Error?error.message:'Unable to change layout');return false;}
    finally{setSwitchingLayout(false);}
  };
  /** Open selected device drafts from Page Details with the guarded shared editor. */
  const openPageDesignLayout=async(apiName:string,variant:PageLayoutVariant):Promise<boolean>=>{
    if(editorMode&&page.apiName===apiName)return switchLayoutVariant(variant);
    if(!keepEditsBeforeSwitch())return false;
    try{
      const {page:layout}=await request<{page:LightningPageMetadata}>(
        `/metadata/pages/${encodeURIComponent(apiName)}/layouts/${variant}/editor`);
      savedPageApiName.current=apiName;
      onSelectPage(apiName);
      onChange(layout);
      onLayoutVariantChange?.(variant,apiName);
      return true;
    }catch(error){
      onNotify(error instanceof Error?error.message:'Unable to open the chosen page layout');
      return false;
    }
  };
  const loadLayoutHistory=async()=>{
    try{
      const result=await request<{versions:Array<{version:number;createdAt:string;published:boolean;draft:boolean}>}>(
        `/metadata/pages/${encodeURIComponent(page.apiName)}/layouts/${page.layoutVariant??'Desktop'}/history`);
      setLayoutVersions(result.versions);setShowLayoutHistory(true);setSelectedHistoryVersion(result.versions.find(item=>!item.draft)?.version??null);
    }catch(error){onNotify(error instanceof Error?error.message:'Unable to load layout history');}
  };
  const restoreLayoutVersion=async(version:number)=>{
    if(!window.confirm('Restore this version to your draft? The live layout stays unchanged until you publish.'))return;
    try{
      const {page:restored}=await request<{page:LightningPageMetadata}>(
        `/metadata/pages/${encodeURIComponent(page.apiName)}/layouts/${page.layoutVariant??'Desktop'}/restore`,{
          method:'POST',body:JSON.stringify({version})
        });
      onChange(restored);setUndoStack([]);setRedoStack([]);setSelectionUndoStack([]);
      setSelectionRedoStack([]);setSavedFeedback(true);
      await loadLayoutHistory();
    }catch(error){onNotify(error instanceof Error?error.message:'Unable to restore page layout');}
  };
  const confirmDiscardPageChanges = () =>
    !editorMode || !hasRealEdits() ||
    window.confirm('Discard unsaved Page Builder edits?');
  /** Before opening another page or layout. Editing the whole app keeps this page's edits (saved with
   *  the app); a single page still asks before its edits are discarded. */
  const keepEditsBeforeSwitch = () => {
    if (!appModeId || !editorMode) return confirmDiscardPageChanges();
    if (hasRealEdits()) keepAppDraft(appModeId, page, savedBaseRef.current ?? undoStack[0], undoStack);
    else dropAppDraft(appModeId, page.apiName, page.layoutVariant ?? 'Desktop');
    return true;
  };
  /** Leaving Page Builder: in app mode, edits kept on other pages count too. */
  const unsavedWork = () => hasRealEdits() || Boolean(appModeId && hasAppDrafts(appModeId)) || hasCodeDrafts();
  const confirmLeaveBuilder = () =>
    !editorMode || !unsavedWork() ||
    window.confirm('Discard unsaved Page Builder edits?');
  useEffect(()=>{
    if(!editorMode)return;
    const preventClose=(event:BeforeUnloadEvent)=>{
      // Asked at the moment of leaving: design edits, other app pages' edits or unsaved code.
      if(!undoStack.length&&!(appModeId&&hasAppDrafts(appModeId))&&!hasCodeDrafts())return;
      event.preventDefault();
      event.returnValue='';
    };
    window.addEventListener('beforeunload',preventClose);
    // A new version after a deploy must not reload this tab by itself while edits are open.
    if(undoStack.length||(appModeId&&hasAppDrafts(appModeId))||hasCodeDrafts())document.body.dataset.unsavedEdits='1';
    return ()=>{window.removeEventListener('beforeunload',preventClose);delete document.body.dataset.unsavedEdits;};
  },[editorMode,undoStack.length,appModeId]);
  const safeBackToPages=()=>{if(confirmLeaveBuilder())onBackToPages();};
  const selectSavedPage = (apiName: string) => {
    if(!keepEditsBeforeSwitch())return;
    savedPageApiName.current = apiName;
    onSelectPage(apiName);
  };
  const changeTargetObject = (apiName: string) => {
    if(!confirmDiscardPageChanges())return;
    const existingPage = pages.find((item) => item.pageType === 'Record Page' && item.targetObject === apiName);
    const nextApiName = existingPage?.apiName ?? `${apiName.replace(/__c$/, '')}_Record_Page`;
    const nextObject = objects.find((item) => item.apiName === apiName);
    savedPageApiName.current = nextApiName;
    setMigrationLayoutId(nextObject?.pageLayoutAssignments?.[0]?.pageLayoutId ?? nextObject?.pageLayouts?.[0]?.id ?? '');
    onTargetObjectChange(apiName);
  };
  const moveLayer = (id: string, offset: -1 | 1) => {
    applyPage({...page,components:shiftCanvasLayer(page.components,id,offset)});
  };
  const placeSelectedLayer = (edge: 'front'|'back') => {
    if (selected && !isCanvasLocked(selected))
      applyPage({...page,components:moveCanvasLayer(page.components,selected.id,edge)});
  };
  const wrapSelectedInContainer = () => {
    if (page.layoutMode !== 'free-canvas' || selectionIds.length < 2) return;
    const next = groupCanvasSelection(page.components,selectionIds,'group-' + crypto.randomUUID());
    if (next.every((item,index) => item === page.components[index])) {
      onNotify('Select two or more unlocked components in the same parent to group.');
      return;
    }
    applyPage({...page,components:next});
  };
  const ungroupSelected = () => {
    if (!selected || isCanvasLocked(selected)) return;
    if (canvasGroupKey(selected)) {
      if(selectedGroupMembers.some(isCanvasLocked))return;
      applyPage({...page,components:ungroupCanvasSelection(page.components,selected.id)});
      setSelectionIds([selected.id]);
      return;
    }
    if (selected.type !== 'Container') return;
    const children = childrenOf(page.components,selected.id);
    if (!children.length || children.some(isCanvasLocked)) return;
    applyPage({...page,components:ungroupCanvasComponent(page.components,selected.id)});
    setSelectedId(children[0].id);
  };
  const startComponentPanelResize = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    paletteResizeStart.current = { pointerId: event.pointerId, pointerX: event.clientX, width: componentPanelWidth };
  };
  const moveComponentPanelResize = (event: React.PointerEvent<HTMLButtonElement>) => {
    const start = paletteResizeStart.current;
    if (!start || start.pointerId !== event.pointerId) return;
    setComponentPanelWidth(Math.min(528, Math.max(264, start.width + event.clientX - start.pointerX)));
  };
  const endComponentPanelResize = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (paletteResizeStart.current?.pointerId === event.pointerId) paletteResizeStart.current = null;
  };
  const updateCustomProperties = (value: string) => {
    setCustomPropertiesDraft(value);
    try {
      const parsed: unknown = JSON.parse(value);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Properties must be a JSON object.');
      }
      if (selected) updateComponent(selected.id, { properties: parsed as Record<string, unknown> });
      setCustomPropertiesError('');
    } catch (failure) {
      setCustomPropertiesError(failure instanceof Error ? failure.message : 'Enter valid JSON properties.');
    }
  };

  return {
    switchLayoutVariant, openPageDesignLayout, loadLayoutHistory, restoreLayoutVersion, safeBackToPages,
    selectSavedPage, confirmLeaveBuilder, moveLayer, placeSelectedLayer, wrapSelectedInContainer, ungroupSelected,
  };
}
