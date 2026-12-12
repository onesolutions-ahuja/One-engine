import { renamePageComponent } from '../componentRename';
import { componentInstanceNames } from '../../../../../../server/src/system-support/page-component-names';
import { placeNewCanvasComponent, visibleCanvasBounds } from '../canvasInsertPlacement';
import { componentNameStem, nextComponentInstanceName } from '../../../../../../server/src/system-support/page-component-names';
import { libraryComponentLabel } from '../../../components/Registry/componentLibraryDiscovery';
import { legacyLayoutToRecordComponents } from '../../../records/RecordWorkspace/recordPageLayoutMigration';
import { useEffect, useRef } from 'react';
import { isBuilderApi, builderDefaults } from '../builderPropertyInventory';
import { isLayoutType } from '../../../pages/TemplatePageRuntime/pageComponentLayout';
import { isCanvasLocked, alignCanvasComponents, distributeCanvasComponents } from '../canvasInteractions';
import { reachableMoveArea, translateCanvasSelection } from '../canvasSelectionInteractions';
import { copyComponentTree, copyComponentSelection, cloneComponentTree, assignTabOnReparent, removePageComponentSelection, withDescendants } from '../pageComponentTree';
import { isLayoutContainer, rawLayoutParentId } from '../../../pages/TemplatePageRuntime/pageComponentLayout';
import { canvasAreaOf } from './canvas/canvasArea';
import { MULTIPAGE_TYPE, isMultiPageTab, multiPageInsertParent, selectAllInArea, nextTabId, nextTabName, keepTabIds, renameMultiPageTab, stampAllTabIds, stampTabIds } from '../multiPageBuilder';
import { findRegisteredComponent } from '../../../components/Registry/componentRegistryLookup';
import { addRecentPageBlock } from '../pageBuilderUx';
import { newLayerPopup, nextLayerPopupName } from '../layerPopups';
import {
type PageLayoutCustomLinkMetadata, type PageActivationAssignmentMetadata, type PageComponentMetadata,
} from '../../../metadata/Definitions/metadata';

import type { PageBuilderProps } from './PageBuilderTypes';
import type { usePageEditorState } from './usePageEditorState';
import type { usePageComponentProperties } from './inspector/usePageComponentProperties';
import type { usePageLayoutActions } from './management/usePageLayoutActions';
import type { RecordListSetting } from './PageBuilderTypes';

export function usePageComponentActions(
  props: PageBuilderProps,
  editorState: ReturnType<typeof usePageEditorState>,
  componentProperties: ReturnType<typeof usePageComponentProperties>,
  layoutActions: ReturnType<typeof usePageLayoutActions>,
) {
  const { page, libraryComponents, onNotify, request, onChange, editorMode } = props;
  const {
    pagePreviewAreaRef, availableComponents, ribbonCatalog, defaultRelatedLists,
    pendingInsertedRef, applyPage, openBuilderTabs, setRecentComponents, setSelectedId,
    setPageSettingsOpen, setActivePanel, setInspectorTab, componentNeedsData, setRibbonTab, fields,
    updateComponent, stringList, setDynamicFormsUpgradeOpen, selectionIds, selected,
    setSelectionIds, setSelectedRegion, setComponentMenuId, recordScope, targetObject,
    recordFormFactors, recordAppId, recordProfileId, recordTypeId, homeFormFactors, homeAppId,
    homeScope, homeProfileId, setComponentClipboard, componentClipboard, undoStack, setRedoStack,
    setUndoStack, setSelectionRedoStack, selectedId, setSelectionUndoStack, selectionUndoStack,
    redoStack, selectionRedoStack, previewMode, setGroupEditId, componentMenuId,
  } = editorState;
  const { dynamicFormsEnabled, selectedMigrationLayout, assignedMigrationLayout } = componentProperties;
  const { moveLayer, ungroupSelected, wrapSelectedInContainer } = layoutActions;

  const hasOverlappingPageAssignment = (assignment: PageActivationAssignmentMetadata) =>
    (page.activationAssignments ?? []).some((existing) =>
      existing.scope === assignment.scope
      && existing.appId === assignment.appId
      && existing.profileId === assignment.profileId
      && existing.recordTypeId === assignment.recordTypeId
      && existing.formFactors.some((factor) => assignment.formFactors.includes(factor)));
  // A palette insertion must be discoverable even when the first vacancy is below the viewport.
  const pendingInsertedComponentRef = useRef<string | null>(null);
  useEffect(() => {
    const pendingId = pendingInsertedComponentRef.current;
    if (!pendingId || !page.components.some(item => item.id === pendingId)) return;
    const frame = window.requestAnimationFrame(() => {
      const node = Array.from(pagePreviewAreaRef.current?.querySelectorAll<HTMLElement>('[data-component-id]') ?? [])
        .find(item => item.dataset.componentId === pendingId);
      if (!node) return;
      node.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'instant'});
      pendingInsertedComponentRef.current = null;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [page.components]);

  const componentNameHighWaterRef=useRef<Record<string,number>>({});
  const addComponent = async (type: string, position = page.components.length, region: 'header' | 'main' | 'sidebar' = 'main', canvasPosition?: PageComponentMetadata['position'], requestedParentId: string | null = null,
    options: {label?: string; asNewTab?: boolean} = {}) => {
    // Inserting into a MultiPage goes into its open tab; only "Add tab" makes a new tab.
    let parentId = multiPageInsertParent(page.components, requestedParentId, openBuilderTabs, options.asNewTab);
    const customApiName = type.startsWith('Custom:') ? type.slice('Custom:'.length) : '';
    const custom = findRegisteredComponent(libraryComponents, customApiName, 'page');
    const dynamicFormComponent = type === 'Field Section' && page.pageType === 'Record Page';
    if (!availableComponents.includes(type) && !custom && !dynamicFormComponent && !isLayoutType(type)) {
      onNotify(`Enable the matching object feature before adding the ${type} component`);
      return;
    }
    const stem=componentNameStem(type);
    // SQL immutable versions retain deleted numbers. The draft revision guard
    // prevents concurrent editors from silently overwriting another saved name.
    let historical=0;
    try{
      const response=await request<{last:number}>(
        `/metadata/pages/${encodeURIComponent(page.apiName)}/component-name-history?stem=${encodeURIComponent(stem)}`);
      historical=Number.isSafeInteger(response.last)?response.last:0;
    }catch(error){
      onNotify(error instanceof Error?error.message:'Unable to allocate a component name');
      return;
    }
    const allocated=nextComponentInstanceName(page.components,type,
      Math.max(historical,componentNameHighWaterRef.current[stem]??0));
    const parsed=Number(allocated.slice(stem.length));
    componentNameHighWaterRef.current[stem]=Math.max(parsed,componentNameHighWaterRef.current[stem]??0);
    const id = `${type.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${crypto.randomUUID()}`;
    const components = [...page.components];
    // A MultiPage's direct children are its tabs. A new MultiPage gets its first tab at once, and a
    // component put into a MultiPage that has no tab yet goes into a new first tab — otherwise the
    // component itself became a "tab": stretched over the whole MultiPage, not movable or resizable.
    const containerDefinition = findRegisteredComponent(libraryComponents, 'smart_container', 'page');
    const addFirstTab = async (multiPageId: string, size: {width: number; height: number}) => {
      if (!containerDefinition) return null;
      const tabStem = componentNameStem('Custom:smart_container');
      let tabHistory = 0;
      try {
        const response = await request<{last:number}>(`/metadata/pages/${encodeURIComponent(page.apiName)}/component-name-history?stem=${encodeURIComponent(tabStem)}`);
        tabHistory = Number.isSafeInteger(response.last) ? response.last : 0;
      } catch { /* names stay unique within the page anyway */ }
      const tabName = nextComponentInstanceName(components, 'Custom:smart_container',
        Math.max(tabHistory, componentNameHighWaterRef.current[tabStem] ?? 0));
      componentNameHighWaterRef.current[tabStem] = Math.max(Number(tabName.slice(tabStem.length)) || 0, componentNameHighWaterRef.current[tabStem] ?? 0);
      const tabIdValue = nextTabId(components, multiPageId);
      const tab: PageComponentMetadata = {
        id: `custom-smart-container-${crypto.randomUUID()}`, type: 'Custom:smart_container',
        label: nextTabName(components, multiPageId), visible: true, region,
        properties: {
          navigatorName: tabName, libraryComponentId: 'smart_container',
          ...(isBuilderApi('smart_container', ribbonCatalog?.components ?? []) ? builderDefaults('smart_container', ribbonCatalog?.properties ?? []) : {}),
          layoutContainer: true, layoutParentId: multiPageId, pageIndex: tabIdValue,
          backgroundColor: 'transparent', radius: 0, shadow: 'none'
        },
        ...(page.layoutMode === 'free-canvas' ? {position: {x: 0, y: 0, width: size.width, height: size.height}} : {})
      };
      components.push(tab);
      const host = components.findIndex(item => item.id === multiPageId);
      if (host >= 0) components[host] = {...components[host], properties: {...components[host].properties, multiPageNextTab: tabIdValue + 1}};
      return tab.id;
    };
    if (parentId && !options.asNewTab && components.find(item => item.id === parentId)?.type === MULTIPAGE_TYPE) {
      const host = components.find(item => item.id === parentId)!;
      const tabId = await addFirstTab(parentId, {width: host.position?.width ?? 320, height: host.position?.height ?? 180});
      if (tabId) parentId = tabId;
    }
    // Inside a container, place in the container's own area (its coordinates), never
    // at page coordinates where the new component would sit outside its frame.
    const area = canvasAreaOf(components, parentId, page, pagePreviewAreaRef.current);
    const defaultWidth = Math.min(area.width, custom?.resize?.defaultWidth ?? 320);
    const defaultHeight = Math.min(area.height, custom?.resize?.defaultHeight ?? 180);
    // An inserted component is an independent sibling, not an invisible child
    // of the previous one. Find free space among its siblings instead of stacking
    // every component on top of its neighbours.
    const usedBounds = page.components.filter(item=>item.position && rawLayoutParentId(item)===parentId)
      .map(item=>item.position!);
    const viewport=pagePreviewAreaRef.current;
    const stage=viewport?.querySelector<HTMLElement>('.free-canvas-stage');
    const visible=!parentId&&viewport&&stage?visibleCanvasBounds(stage.getBoundingClientRect(),
      viewport.getBoundingClientRect(),page.canvasWidth,page.canvasHeight):undefined;
    const origin=canvasPosition??placeNewCanvasComponent({
      canvasWidth:area.width,canvasHeight:area.height,
      width:defaultWidth,height:defaultHeight,used:usedBounds,visible
    });
    const freeCanvasPosition = page.layoutMode === 'free-canvas'
      ? {x:Math.max(0,Math.min(Math.round(origin.x),area.width-defaultWidth)),
         y:Math.max(0,Math.min(Math.round(origin.y),area.height-defaultHeight)),
         width:defaultWidth,height:defaultHeight}
      : undefined;
    // On a free canvas the list order is the stacking order: a new component
    // always lands on top of its siblings so it can be seen, selected and moved.
    const insertAt = page.layoutMode === 'free-canvas' ? components.length
      : Math.max(0, Math.min(position, components.length));
    components.splice(insertAt, 0, {
      id, type, label: options.label ?? (custom ? libraryComponentLabel(custom) : type),
      properties: custom
        ? { navigatorName:allocated,libraryComponentId: custom.apiName,
            ...(isBuilderApi(custom.apiName,ribbonCatalog?.components??[]) ?builderDefaults(custom.apiName,ribbonCatalog?.properties??[]):{}),
            ...Object.fromEntries((custom.propertyDefinitions??[]).filter(def=>Array.isArray(def.defaultValue)
              || (def.propertyKey==='layoutContainer'&&def.defaultValue===true))
              .map(def=>[def.propertyKey,Array.isArray(def.defaultValue)?[...def.defaultValue]:def.defaultValue])),
            ...(parentId ? { layoutParentId: parentId } : {}) }
        : type === 'Report Chart'
          ? { navigatorName:allocated,reportApiName: '' }
          : type === 'Dashboard'
            ? { navigatorName:allocated,dashboardApiName: '' }
          : type === 'Related List Quick Links'
            ? { relatedLists: defaultRelatedLists }
          : type === 'Rich Text'
            ? { content: '' }
          : type === 'List View'
            ? { listObjectApiName: page.targetObject, savedViewId: '', columns: [], pageSize: 25 }
          : type === 'Screen Flow'
            ? { flowApiName: '', inputRecordIdAs: '', embed: true }
          : type === 'Path'
            ? { stageFieldApiName: '' }
          : type === 'Related List'
            ? { relatedLists: defaultRelatedLists }
            : type === 'Field Section'
              ? { fieldApiNames: [], columns: 2 }
            : {},
      visible: true, parentId: parentId ?? undefined, region,
      ...(freeCanvasPosition ? { position: freeCanvasPosition } : {})
    });
    // Author a visible, editable border only for new components.
    const inserted = components.find(item => item.id === id)!;
    inserted.properties={...inserted.properties,navigatorName:allocated};
    // A new MultiPage tab gets its own id (like an Excel sheet id), never reused after a delete.
    if(options.asNewTab&&parentId){
      const stamped=stampTabIds(components,parentId);
      stamped.forEach((item,index)=>{components[index]=item;});
      const tabId=nextTabId(components,parentId);
      inserted.properties={...inserted.properties,pageIndex:tabId};
      const host=components.findIndex(item=>item.id===parentId);
      if(host>=0)components[host]={...components[host],properties:{...components[host].properties,multiPageNextTab:tabId+1}};
    }
    const authored = inserted.properties.visualStyle && typeof inserted.properties.visualStyle === 'object'
      && !Array.isArray(inserted.properties.visualStyle)
      ? inserted.properties.visualStyle as Record<string,unknown> : {};
    inserted.properties = isLayoutType(type)
      ? {...inserted.properties,visualStyle:{...authored,borderWidth:1,borderColor:'#000000'}}
      : {...inserted.properties,borderWidth:1,borderColor:'#000000'};
    // A new MultiPage starts with its first tab, so what is put into it next goes onto that tab.
    if (type === MULTIPAGE_TYPE) await addFirstTab(id, inserted.position ?? {width: 320, height: 180});
    pendingInsertedRef.current=page.layoutMode==='free-canvas'?id:null;
    applyPage({ ...page, components: assignTabOnReparent(
      components,id,parentId,parentId ? openBuilderTabs[parentId] : undefined) });
    setRecentComponents(current => addRecentPageBlock(current, type));
    pendingInsertedComponentRef.current = id;
    setSelectedId(id);
    setPageSettingsOpen(false);
    setActivePanel('properties');
    setInspectorTab(componentNeedsData(type)?'Data & Actions':'Design');
    setRibbonTab('Component Design 2');
    onNotify(options.asNewTab ? `Tab "${options.label ?? 'Page'}" added and opened`
      : `${custom?libraryComponentLabel(custom):type} added and selected`);
  };
  const addField = (fieldApiName: string) => {
    if (dynamicFormsEnabled) {
      const field = fields.find((item) => item.apiName === fieldApiName);
      if (!field) return;
      const id = `record-field-${crypto.randomUUID()}`;
      const component: PageComponentMetadata = {
        id,
        type: 'Record Field',
        label: field.label,
        properties: { fieldApiName },
        visible: true,
        region: 'main'
      };
      applyPage({ ...page, components: [...page.components, component] });
      setSelectedId(id);
      setPageSettingsOpen(false);
      return;
    }
    const detail = page.components.find((component) => component.type === 'Record Detail');
    if (!detail) {
      const id = `record-detail-${crypto.randomUUID()}`;
      applyPage({ ...page, components: [...page.components, { id, type: 'Record Detail', label: 'Record Detail', properties: { fields: [fieldApiName] }, visible: true }] });
      setSelectedId(id);
      return;
    }
    const currentFields = Array.isArray(detail.properties.fields) ? detail.properties.fields.filter((value): value is string => typeof value === 'string') : [];
    const nextFields = currentFields.includes(fieldApiName) ? currentFields.filter((value) => value !== fieldApiName) : [...currentFields, fieldApiName];
    updateComponent(detail.id, { properties: { ...detail.properties, fields: nextFields } });
    setSelectedId(detail.id);
  };
  const addFieldToSection = (sectionId: string, fieldApiName: string) => {
    const section = page.components.find((component) => component.id === sectionId && component.type === 'Field Section');
    if (!section) {
      addField(fieldApiName);
      return;
    }
    const fieldApiNames = stringList(section.properties.fieldApiNames, []);
    if (fieldApiNames.includes(fieldApiName)) return;
    updateComponent(sectionId, { properties: { ...section.properties, fieldApiNames: [...fieldApiNames, fieldApiName] } });
    setSelectedId(sectionId);
    setPageSettingsOpen(false);
  };
  const moveSectionField = (sectionId: string, fieldIndex: number, offset: -1 | 1) => {
    const section = page.components.find((component) => component.id === sectionId && component.type === 'Field Section');
    if (!section) return;
    const fieldApiNames = stringList(section.properties.fieldApiNames, []);
    const nextIndex = fieldIndex + offset;
    if (nextIndex < 0 || nextIndex >= fieldApiNames.length) return;
    [fieldApiNames[fieldIndex], fieldApiNames[nextIndex]] = [fieldApiNames[nextIndex]!, fieldApiNames[fieldIndex]!];
    updateComponent(sectionId, { properties: { ...section.properties, fieldApiNames } });
  };
  const importLegacyRecordLayout = () => {
    if (!selectedMigrationLayout || page.pageType !== 'Record Page') return;
    if ((dynamicFormsEnabled || page.components.some(c=>c.type==='Record Actions'))
      && !window.confirm('Replace this device layout’s field sections, record actions and related lists with the selected legacy layout? Only this unpublished draft will change.')) return;
    applyPage({...page,components:legacyLayoutToRecordComponents(
      selectedMigrationLayout,page.components,page.layoutVariant??'Desktop')});
    setDynamicFormsUpgradeOpen(false);
    setPageSettingsOpen(true);
    onNotify('Legacy layout imported into this device draft. Review it, then Save and Publish.');
  };
  const upgradeRecordDetail = (_recordDetail: PageComponentMetadata) => importLegacyRecordLayout();
  const updateRecordPageControls = (next:Record<string,unknown>) => {
    const existing=page.components.find(component=>component.type==='Record Actions');
    if (existing) updateComponent(existing.id,{properties:{...existing.properties,...next}});
    else applyPage({...page,components:[...page.components,{
      id:'record-actions-'+crypto.randomUUID(),type:'Record Actions',label:'Record Actions',
      region:'header',visible:true,properties:{
        actions:[...(assignedMigrationLayout?.actions??['New','Edit','Delete'])],
        customLinks:[...(assignedMigrationLayout?.customLinks??[])],
        relatedListSettings:{...(assignedMigrationLayout?.relatedListSettings??{})},...next}
    }]});
  };
  const recordPageControls=page.components.find(component=>component.type==='Record Actions');
  const recordPageActionIds=Array.isArray(recordPageControls?.properties.actions)
    ?recordPageControls.properties.actions.filter((name):name is string=>typeof name==='string')
    :assignedMigrationLayout?.actions??['New','Edit','Delete'];
  const rawActionOverrides=recordPageControls?.properties.actionOverrides;
  const recordPageActionOverrides:Partial<Record<'Edit'|'Clone'|'Delete',string>>={};
  if(rawActionOverrides&&typeof rawActionOverrides==='object'&&!Array.isArray(rawActionOverrides)){
    for(const name of ['Edit','Clone','Delete'] as const){
      const id=(rawActionOverrides as Record<string,unknown>)[name];
      if(typeof id==='string')recordPageActionOverrides[name]=id;
    }
  }
  const rawActionVisibility=recordPageControls?.properties.actionVisibility;
  const recordPageActionVisibility:Record<string,{fieldApiName:string;equalsValue:string;operator?:'Equals'|'NotEquals'|'Contains'|'IsBlank'|'IsNotBlank'}>={}
  if(rawActionVisibility&&typeof rawActionVisibility==='object'&&!Array.isArray(rawActionVisibility))
    for(const [actionId,value] of Object.entries(rawActionVisibility)){
      if(!value||typeof value!=='object'||Array.isArray(value))continue;
      const item=value as Record<string,unknown>;
      if(typeof item.fieldApiName==='string'&&typeof item.equalsValue==='string'
        &&(item.operator===undefined||['Equals','NotEquals','Contains','IsBlank','IsNotBlank'].includes(String(item.operator))))
        recordPageActionVisibility[actionId]={fieldApiName:item.fieldApiName,equalsValue:item.equalsValue,
          ...(item.operator!==undefined?{operator:item.operator as 'Equals'|'NotEquals'|'Contains'|'IsBlank'|'IsNotBlank'}:{})};
    }
  const recordPageLinks=Array.isArray(recordPageControls?.properties.customLinks)
    ?recordPageControls.properties.customLinks.filter((item):item is PageLayoutCustomLinkMetadata=>
      Boolean(item&&typeof item==='object'&&typeof item.id==='string'&&typeof item.url==='string'
        &&typeof item.label==='string'&&typeof item.openInNewWindow==='boolean'))
    :assignedMigrationLayout?.customLinks??[];
  const rawRecordListSettings=recordPageControls?.properties.relatedListSettings;
  const recordPageRelatedSettings:Record<string,RecordListSetting>=
    rawRecordListSettings&&typeof rawRecordListSettings==='object'&&!Array.isArray(rawRecordListSettings)
      ?rawRecordListSettings as Record<string,RecordListSetting>
      :assignedMigrationLayout?.relatedListSettings??{};
  const updateRecordPageRelatedList=(name:string,settings:RecordListSetting)=>{
    updateRecordPageControls({relatedListSettings:{
      ...recordPageRelatedSettings,[name]:{...(recordPageRelatedSettings[name]??{}),...settings}
    }});
  };
  const deleteTargetIds = selectionIds.length > 1 ? selectionIds : selected ? [selected.id] : [];
  const deleteTargets = page.components.filter(component => deleteTargetIds.includes(component.id));
  const deleteBlockedByLock = deleteTargets.some(isCanvasLocked);
  const removeSelected = () => {
    if (!deleteTargets.length) {
      onNotify('Select a component to remove');
      return;
    }
    // MultiPage tabs are added, renamed and deleted only from the MultiPage bar under the canvas.
    if (deleteTargets.some(item => isMultiPageTab(page.components, item.id))) {
      onNotify('Tabs are deleted from Page structure on the left (the bin on the tab). Nothing was removed.');
      return;
    }
    // Deleting a container, tab or MultiPage deletes what is inside it too (left behind, a tab's
    // contents became new tabs and hidden leftovers). One Undo brings everything back.
    const result = removePageComponentSelection(page.components, withDescendants(page.components, deleteTargetIds));
    if (result.locked.length) {
      onNotify('Unlock all '+result.locked.length+' locked selected component(s) before deleting. Nothing was removed.');
      return;
    }
    if (!result.removed) return;
    const plural = result.removed > 1;
    // No blocking "Are you sure?" box: this only changes the unsaved draft and one
    // Undo (Ctrl+Z) brings the whole selection back.
    // The tabs left keep their SCREEN numbers (tab ids), not their new positions.
    const remaining = keepTabIds(page.components, result.components);
    applyPage({ ...page, components: remaining });
    // Stay where you were: select the nearest container left (keeps the same MultiPage tab open).
    const left = new Set(remaining.map(item => item.id));
    const byId = new Map(page.components.map(item => [item.id, item]));
    let stay = deleteTargets[0] ? rawLayoutParentId(deleteTargets[0]) : null;
    while (stay && !left.has(stay)) stay = byId.get(stay) ? rawLayoutParentId(byId.get(stay)!) : null;
    setSelectionIds(stay ? [stay] : []);
    setSelectedId(stay ?? '');
    setSelectedRegion(null);
    setComponentMenuId('');
    onNotify((plural ? result.removed+' components' : 'Component "'+deleteTargets[0].label+'"')+
      ' deleted. Undo (Ctrl+Z) brings it back; Save keeps the change.');
  };
  /** MultiPage "+": a new tab is a new Smart Container page, opened and selected. */
  const addMultiPageTab = (multiPageId: string) => {
    const multiPage = page.components.find(item => item.id === multiPageId && item.type === MULTIPAGE_TYPE);
    if (!multiPage) return;
    if (isCanvasLocked(multiPage)) { onNotify('Unlock the MultiPage before adding a tab'); return; }
    if (!findRegisteredComponent(libraryComponents, 'smart_container', 'page')) {
      onNotify('Smart Container is not available, so a tab cannot be added'); return;
    }
    void addComponent('Custom:smart_container', page.components.length, multiPage.region ?? 'main', undefined,
      multiPageId, {label: nextTabName(page.components, multiPageId), asNewTab: true});
  };
  /** Tree "+ Add popup": a Popup1, Popup2... box in the middle of the tab, opened for design. */
  const addLayerPopup = (tabId: string) => {
    const tab = page.components.find(item => item.id === tabId && isMultiPageTab(page.components, item.id));
    if (!tab) return;
    if (isCanvasLocked(tab)) { onNotify('Unlock the tab before adding a popup'); return; }
    if (!findRegisteredComponent(libraryComponents, 'smart_container', 'page')) {
      onNotify('Smart Container is not available, so a popup cannot be added'); return;
    }
    const name = nextLayerPopupName(page.components, componentInstanceNames(page.components).values());
    const defaults = isBuilderApi('smart_container', ribbonCatalog?.components ?? [])
      ? builderDefaults('smart_container', ribbonCatalog?.properties ?? []) : {};
    const popup = newLayerPopup(tab, name, `custom-smart-container-${crypto.randomUUID()}`, defaults);
    applyPage({ ...page, components: [...page.components, popup] });
    setSelectionIds([popup.id]); setSelectedId(popup.id); setSelectedRegion(null); setComponentMenuId('');
    setPageSettingsOpen(false);
    setActivePanel('properties');
    setInspectorTab('Design');
    setRibbonTab('Component Design 2');
    onNotify(`${name} added. Set its W and H on the right; open it with @ThisPage.${name}.Visible = TRUE`);
  };
  /** MultiPage bar red ×: delete one tab and everything on it (the bar asked first). One Undo brings it back. */
  const deleteTab = (tabId: string) => {
    const tab = page.components.find(item => item.id === tabId);
    if (!tab) return;
    const result = removePageComponentSelection(page.components, withDescendants(page.components, [tabId]));
    if (result.locked.length) { onNotify('Unlock the tab before deleting it'); return; }
    if (!result.removed) return;
    applyPage({ ...page, components: keepTabIds(page.components, result.components) });
    setSelectionIds([]); setSelectedId(''); setSelectedRegion(null); setComponentMenuId('');
    onNotify('Tab "' + tab.label + '" deleted. Undo (Ctrl+Z) brings it back; Save keeps the change.');
  };
  /** Rename a MultiPage tab in place. */
  const renameTab = (tabId: string, name: string) => {
    const result = renameMultiPageTab(page.components, tabId, name);
    if (result.error) { onNotify(result.error); return false; }
    // A tab is a component too: code that names it follows the new name.
    const renamed = result.components !== page.components
      ? renamePageComponent(result.components, tabId, String(result.components.find(item => item.id === tabId)?.properties.navigatorName ?? name),
        componentInstanceNames(page.components).get(tabId))
      : result.components;
    if (renamed !== page.components) applyPage({ ...page, components: renamed });
    return true;
  };
  const addRecordAssignment = () => {
    const needsApp = recordScope !== 'Org Default';
    const needsProfile = recordScope === 'App and Profile' || recordScope === 'App, Record Type, and Profile';
    const needsRecordType = recordScope === 'App, Record Type, and Profile';
    const availableRecordTypes = (targetObject?.recordTypes ?? []).filter((recordType) => recordType.active);
    const formFactors = recordFormFactors.filter((factor) => factor === 'Tablet' || factor === 'Custom' || page.devices.includes(factor));
    if (!formFactors.length
      || (needsApp && !recordAppId)
      || (needsProfile && !recordProfileId)
      || (needsRecordType && !availableRecordTypes.some((recordType) => recordType.id === recordTypeId))) {
      onNotify('Choose all required assignment values and at least one supported form factor');
      return;
    }
    const assignment: PageActivationAssignmentMetadata = {
      id: `record-activation-${crypto.randomUUID()}`,
      scope: recordScope,
      appId: needsApp ? recordAppId : null,
      profileId: needsProfile ? recordProfileId : null,
      recordTypeId: needsRecordType ? recordTypeId : null,
      formFactors
    };
    if (hasOverlappingPageAssignment(assignment)) {
      onNotify('An activation assignment already exists for this target and form factor');
      return;
    }
    applyPage({ ...page, activationAssignments: [...(page.activationAssignments ?? []), assignment] });
  };
  const addHomeAssignment = () => {
    const formFactors = homeFormFactors.filter((factor) => factor === 'Tablet' || factor === 'Custom' || page.devices.includes(factor));
    if (!homeAppId || !formFactors.length || (homeScope === 'App and Profile' && !homeProfileId)) {
      onNotify('Choose an app, form factor, and profile when required');
      return;
    }
    const assignment: PageActivationAssignmentMetadata = {
      id: `home-activation-${crypto.randomUUID()}`,
      scope: homeScope,
      appId: homeAppId,
      profileId: homeScope === 'App and Profile' ? homeProfileId : null,
      recordTypeId: null,
      formFactors
    };
    if (hasOverlappingPageAssignment(assignment)) {
      onNotify('An activation assignment already exists for this app, profile, and form factor');
      return;
    }
    applyPage({ ...page, activationAssignments: [...(page.activationAssignments ?? []), assignment] });
  };
  const removePageAssignment = (id: string) => {
    const activationAssignments = (page.activationAssignments ?? []).filter((assignment) => assignment.id !== id);
    applyPage({
      ...page,
      activationAssignments,
      status: page.status === 'Active' && !activationAssignments.length ? 'Draft' : page.status
    });
  };
  /** Ids Cut / Copy act on: the whole selection (Ctrl+A = everything), else the selected one. */
  const clipboardIds = () => selectionIds.length > 1 ? selectionIds : selected ? [selected.id] : [];
  const copySelected = () => {
    const copied = copyComponentSelection(page.components, clipboardIds());
    if (!copied.length) return;
    setComponentClipboard(copied);
    if (copied.length > 1) onNotify(copied.length + ' components copied. Open any page and press Ctrl+V.');
  };
  const cutSelected = () => {
    const copied = copyComponentSelection(page.components, clipboardIds());
    if (!copied.length) return;
    const locked = copied.map(tree => page.components.find(item => item.id === tree.rootId)!).filter(isCanvasLocked);
    if (locked.length) {
      onNotify('Unlock all ' + locked.length + ' locked selected component(s) before cutting. Nothing was cut.');
      return;
    }
    if (copied.some(tree => isMultiPageTab(page.components, tree.rootId))) {
      onNotify('Tabs are deleted from the MultiPage bar under the canvas (the × on the tab). Nothing was cut.');
      return;
    }
    setComponentClipboard(copied);
    const removedIds = new Set(copied.flatMap(tree => tree.components.map(item => item.id)));
    applyPage({...page,components:stampAllTabIds(page.components).filter(item=>!removedIds.has(item.id))});
    // The first one's container stays selected, so Paste puts them back in the same place.
    const first = page.components.find(item => item.id === copied[0].rootId);
    const parentId = (copied.length === 1 && first ? rawLayoutParentId(first) : null) ?? '';
    setSelectedId(parentId);setSelectionIds(parentId?[parentId]:[]);
    if (copied.length > 1) onNotify(copied.length + ' components cut. Open any page and press Ctrl+V.');
  };
  /** Paste keeps the copied place when it is free in the destination (Cut → Paste puts it
   * back where it was, and a page-to-page paste lands in the same spot); when that place is
   * taken everything steps 24 px down-right together. Pasting into another container starts
   * at 16,16 there. Several pasted components keep their layout relative to each other. */
  const pasteOffset = (trees: readonly {root: PageComponentMetadata; sourceParent: string | null}[], parentId: string | null) => {
    const placed = trees.filter(tree => tree.root.position);
    if (!placed.length) return {dx: 0, dy: 0};
    const minX = Math.min(...placed.map(tree => tree.root.position!.x));
    const minY = Math.min(...placed.map(tree => tree.root.position!.y));
    const sameParent = placed.every(tree => tree.sourceParent === parentId);
    let x = sameParent || !parentId ? 0 : 16 - minX;
    let y = sameParent || !parentId ? 0 : 16 - minY;
    const siblings = page.components.filter(item => item.position && rawLayoutParentId(item) === parentId).map(item => item.position!);
    const taken = () => placed.some(tree => siblings.some(other =>
      other.x === tree.root.position!.x + x && other.y === tree.root.position!.y + y));
    for (let step = 0; step < 20 && taken(); step++) { x += 24; y += 24; }
    return {dx: x, dy: y};
  };
  const pasteComponent = () => {
    if (!componentClipboard?.length) return;
    // Match Insert and the runtime: a selected layout container is the paste
    // destination; selecting its child pastes a sibling inside that container.
    // A selected MultiPage pastes onto its open tab, never as a new tab.
    const parentId=multiPageInsertParent(page.components, selected
      ? (isLayoutContainer(selected) ? selected.id : rawLayoutParentId(selected))
      : null, openBuilderTabs);
    if (parentId && !page.components.some(item=>item.id===parentId && isLayoutContainer(item))) {
      onNotify('Select a valid container before pasting inside it.');
      return;
    }
    // Clones get no extra offset: pasteOffset decides where they go.
    const clones=componentClipboard.map(tree=>({
      sourceParent: rawLayoutParentId(tree.components.find(item=>item.id===tree.rootId)!),
      cloned: cloneComponentTree(tree,parentId,undefined,0)
    })).map(entry=>({...entry,root:entry.cloned.components.find(item=>item.id===entry.cloned.rootId)!}));
    const {dx,dy}=pasteOffset(clones,parentId);
    const area = canvasAreaOf(page.components, parentId, page, pagePreviewAreaRef.current);
    // Old page-layer numbers are dropped on paste (layers were replaced by MultiPage tabs).
    const layerProps=(item:PageComponentMetadata)=>parentId?item.properties
      :Object.fromEntries(Object.entries(item.properties).filter(([key])=>key!=='pageLayer'));
    const inserted=clones.flatMap(({cloned,root})=>{
      // Nested content flows inside the container, not at its former page
      // coordinates. Retain dimensions and a useful local position for unnest.
      const position=root.position?{...root.position,
        x:Math.max(0,Math.min(area.width-root.position.width,root.position.x+dx)),
        y:Math.max(0,Math.min(area.height-root.position.height,root.position.y+dy))}:undefined;
      return cloned.components.map(item=>item.id===root.id
        ?{...item,position,region:selected?.region??item.region,properties:layerProps(item)}:item);
    });
    const originalIndex=selected?page.components.findIndex(item=>item.id===selected.id):-1;
    let components=[...page.components];
    components.splice(originalIndex<0?components.length:originalIndex+1,0,...inserted);
    // The same shared nesting contract is used for paste, palette insertion,
    // drag-and-drop and published runtime. Preserve active Tabs membership.
    for(const {cloned} of clones)components=assignTabOnReparent(components,cloned.rootId,parentId,
      parentId?openBuilderTabs[parentId]:undefined);
    applyPage({...page,components});
    const rootIds=clones.map(entry=>entry.cloned.rootId);
    setSelectedId(rootIds[0]);
    setSelectionIds(rootIds);
    pendingInsertedComponentRef.current=rootIds[0];
  };
  const duplicateSelected = () => {
    if (!selected || isCanvasLocked(selected)) return;
    const snapshot=copyComponentTree(page.components,selected.id);
    const clone=cloneComponentTree(snapshot,rawLayoutParentId(selected));
    const ids=new Set(snapshot.components.map(item=>item.id));
    const lastIndex=page.components.reduce((last,item,index)=>ids.has(item.id)?index:last,-1);
    const host=rawLayoutParentId(selected);
    const isTab=Boolean(host&&page.components.some(item=>item.id===host&&item.type===MULTIPAGE_TYPE));
    let components=[...(isTab?stampTabIds(page.components,host!):page.components)];
    // A copied tab is a new tab: it gets its own id.
    const copies=isTab?clone.components.map(item=>item.id!==clone.rootId?item
      :{...item,properties:{...item.properties,pageIndex:nextTabId(components,host!)}}):clone.components;
    if(isTab)components=components.map(item=>item.id!==host?item:{...item,properties:{...item.properties,
      multiPageNextTab:nextTabId(components,host!)+1}});
    components.splice(lastIndex+1,0,...copies);
    applyPage({...page,components});
    setSelectedId(clone.rootId);
    setSelectionIds([clone.rootId]);
    setComponentMenuId('');
  };
  const alignSelected = (axis: 'x' | 'y', anchor: 'start' | 'center' | 'end') => {
    const targets = page.components.filter(component =>
      selectionIds.includes(component.id) && component.position
      && !rawLayoutParentId(component) && !isCanvasLocked(component));
    const selectedTargets = targets.length > 1 ? targets
      : selected?.position && !isCanvasLocked(selected)
        ? [selected] : [];
    if (!selectedTargets.length) return;
    const aligned = alignCanvasComponents(page.components, selectedTargets.map(component => component.id),
      axis, anchor, { width: page.canvasWidth, height: page.canvasHeight });
    applyPage({ ...page, components: aligned });
  };
  const distributeSelected = (axis: 'x'|'y') => {
    if (selectionIds.length < 3) return;
    applyPage({...page,components:distributeCanvasComponents(page.components,selectionIds,axis)});
  };
  const moveSelected = (offset: -1 | 1) => { if (selected) moveLayer(selected.id, offset); };
  const undo = () => {
    const previous = undoStack[undoStack.length - 1];
    if (!previous) return;
    setRedoStack(current => [...current, page]);
    setUndoStack(current => current.slice(0, -1));
    setSelectionRedoStack(current => [...current, { selectedId, selectionIds: [...selectionIds] }]);
    setSelectionUndoStack(current => current.slice(0, -1));
    onChange(previous);
    const previousIds = new Set(previous.components.map(component => component.id));
    const snapshot = selectionUndoStack[selectionUndoStack.length - 1];
    const restoredSelection = (snapshot?.selectionIds ?? selectionIds).filter(id => previousIds.has(id));
    setSelectionIds(restoredSelection);
    const requestedId = snapshot?.selectedId ?? selectedId;
    setSelectedId(previousIds.has(requestedId) ? requestedId : (restoredSelection[0] ?? ''));
  };
  const redo = () => {
    const next = redoStack[redoStack.length - 1];
    if (!next) return;
    setUndoStack(current => [...current, page]);
    setRedoStack(current => current.slice(0, -1));
    setSelectionUndoStack(current => [...current, { selectedId, selectionIds: [...selectionIds] }]);
    setSelectionRedoStack(current => current.slice(0, -1));
    onChange(next);
    const nextIds = new Set(next.components.map(component => component.id));
    const snapshot = selectionRedoStack[selectionRedoStack.length - 1];
    const restoredSelection = (snapshot?.selectionIds ?? selectionIds).filter(id => nextIds.has(id));
    setSelectionIds(restoredSelection);
    const requestedId = snapshot?.selectedId ?? selectedId;
    setSelectedId(nextIds.has(requestedId) ? requestedId : (restoredSelection[0] ?? ''));
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if(!editorMode)return;
      const target = event.target;
      if (event.defaultPrevented || (target instanceof HTMLElement &&
        (['INPUT','TEXTAREA','SELECT'].includes(target.tagName) || target.isContentEditable))) return;
      const command = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (command && key === 'a' && !event.altKey && !event.shiftKey &&
        !previewMode && page.components.length > 0 &&
        !(target instanceof HTMLElement && target.closest('[role="dialog"],[aria-modal="true"]'))) {
        // VB6 style: select the components of the area you are in (page, open tab or
        // container), never the area itself. No page metadata is changed, and text
        // editors keep native Ctrl/Cmd+A.
        event.preventDefault();
        const allIds = selectAllInArea(page.components, selectedId, openBuilderTabs);
        if (!allIds.length) return;
        setGroupEditId('');
        setSelectionIds(allIds);
        setSelectedId(allIds[0]);
        setSelectedRegion(null);
        setPageSettingsOpen(false);
        setComponentMenuId('');
      } else if (command && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo(); else undo();
      } else if (command && key === 'y') {
        event.preventDefault(); redo();
      } else if (command && key === 'c' && selected && !previewMode) {
        event.preventDefault(); copySelected();
      } else if (command && key === 'x' && selected && !previewMode) {
        event.preventDefault(); cutSelected();
      } else if (command && key === 'v' && componentClipboard && !previewMode) {
        event.preventDefault(); pasteComponent();
      } else if (command && key === 'd' && selected && !previewMode) {
        event.preventDefault(); duplicateSelected();
      } else if (!command && (event.key === 'Delete' || event.key === 'Backspace')
        && selected && !previewMode) {
        event.preventDefault(); removeSelected();
      } else if (command && key === 'g' && !previewMode && page.layoutMode === 'free-canvas') {
        event.preventDefault();
        if (event.shiftKey) ungroupSelected();
        else wrapSelectedInContainer();
      } else if(event.key==='Escape'&&!previewMode&&componentMenuId){
        // Esc first closes an open menu; the selection stays.
        setComponentMenuId('');
      } else if(event.key==='Escape'&&!previewMode){
        setSelectedId('');setSelectionIds([]);setGroupEditId('');
        setSelectedRegion(null);setComponentMenuId('');
      } else if(!previewMode&&page.layoutMode==='free-canvas'
        &&!event.altKey&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){
        const ids=selectionIds.length?selectionIds:(selectedId?[selectedId]:[]);
        if(!ids.length)return;
        if(target instanceof HTMLElement&&target.closest('.office-builder-ribbon,button,[role="tab"],[role="dialog"]'))return;
        event.preventDefault();
        const step=event.shiftKey?10:1;
        const dx=event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0;
        const dy=event.key==='ArrowUp'?-step:event.key==='ArrowDown'?step:0;
        // Nudge inside the component's own container (or the page), from where it is now.
        const first=page.components.find(item=>ids.includes(item.id)&&item.position);
        const parentId=first?rawLayoutParentId(first):null;
        const area=canvasAreaOf(page.components,parentId,page,pagePreviewAreaRef.current);
        const level=page.components.filter(item=>ids.includes(item.id)&&item.position&&rawLayoutParentId(item)===parentId);
        const next=translateCanvasSelection(page.components,ids,dx,dy,level.reduce(
          (limit,item)=>reachableMoveArea(limit,item.position!),area));
        if(next.some((item,index)=>item!==page.components[index]))
          applyPage({...page,components:next});
      }
    };
    // Capture first: embedded Smart controls may stop bubbling. Preserve
    // native copy/cut/paste for focused text inputs via the guard above.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  return {
    addComponent, addField, addFieldToSection, moveSectionField, importLegacyRecordLayout,
    upgradeRecordDetail, updateRecordPageControls, recordPageActionIds, recordPageActionOverrides,
    recordPageActionVisibility, recordPageLinks, recordPageRelatedSettings, updateRecordPageRelatedList,
    deleteTargets, deleteBlockedByLock, removeSelected, addRecordAssignment, addHomeAssignment,
    removePageAssignment, copySelected, cutSelected, pasteComponent, duplicateSelected, alignSelected,
    distributeSelected, moveSelected, undo, redo, addMultiPageTab, renameTab, deleteTab, addLayerPopup,
  };
}
