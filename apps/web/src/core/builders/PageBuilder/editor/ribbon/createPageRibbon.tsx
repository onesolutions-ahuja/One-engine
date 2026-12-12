import { renamePageComponent } from '../../componentRename';
import { componentInstanceNames } from '../../../../../../../server/src/system-support/page-component-names';
import { multiPageNavigatorScope } from '../../multiPageBuilder';
import { componentStateName } from '../../../../../../../server/src/expression-engine/FormulaComponentState';
import * as React from 'react';
import {
ArrowLeft, Check, ClipboardPaste, Copy, Database, Eye, EyeOff, Filter, Type, MoveHorizontal,
MoveVertical, Puzzle, Smartphone, RefreshCw, Save, Scissors, SlidersHorizontal, Undo2, Redo2, Trash2,
Workflow, Layers3, ChevronDown, FileCog, Monitor, Tablet as TabletIcon, LayoutGrid
} from 'lucide-react';
import RibbonColorPalette from '../../RibbonColorPalette';
import PageComponentNavigator from '../../PageComponentNavigator';
import PageBuilderActionRibbon from '../../PageBuilderActionRibbon';
import { pageStateChoices } from '../../pageStateChoices';
import SmartRibbon, { type PropertyPanelModel } from '../../SmartRibbon';
import type { PanelComponentInfo } from '../properties/PropertyPanel';
import BuilderNumberInput from '../../BuilderNumberInput';
import SmartInsertRibbon from '../../SmartInsertRibbon';
import type { ArrangeRibbonProps } from '../../ArrangeRibbon';
import type { AdvancedFeature } from '../../PageBuilderAdvancedRibbon';
import PageBuilderAdvancedSections from '../../PageBuilderAdvancedSections';
import SmartIconGallery from '../../SmartIconGallery';
import { isBuilderApi, builderDefaults, type BuilderApi } from '../../builderPropertyInventory';
import { isCanvasLocked } from '../../canvasInteractions';
import { canvasGroupKey, canMoveCanvasLayer, fitCanvasComponentToPage } from '../../canvasLayerGroups';
import { updateSharedCanvasProperties, updateSharedCanvasPositions } from '../../canvasSharedRibbonProperties';
import { selectCanvasIds } from '../../canvasSelectionInteractions';
import { childrenOf, isLayoutContainer, rawLayoutParentId } from '../../../../pages/TemplatePageRuntime/pageComponentLayout';
import { type PageLayoutVariant } from '../../../../metadata/Definitions/metadata';
import { pageLayoutOptionLabel, PAGE_LAYOUT_ORDER, designedPageLayouts } from '../../pageLayoutSummary';

import type { usePageEditorState } from '../usePageEditorState';
import type { usePageLayoutActions } from '../management/usePageLayoutActions';
import type { PageBuilderProps } from '../PageBuilderTypes';
import type { usePageComponentProperties } from '../inspector/usePageComponentProperties';
import type { usePageComponentActions } from '../usePageComponentActions';
import type { usePageManagement } from '../management/usePageManagement';
import { pageAppsWithPopups } from '../../pageAppMembership';
import type { ScreenPickerApps } from '../../screenPickerTree';
/** Smart Dock items 1..count with their plain labels (formula labels are not shown). */
const dockItemChoices=(properties:Record<string,unknown>)=>{
 const raw=Math.trunc(Number(properties.dockItemCount));
 const count=Number.isFinite(raw)&&raw>=1?Math.min(12,raw):4;
 return Array.from({length:count},(_,i)=>{
  const label=String(properties['dockItem'+(i+1)+'Label']??'').trim();
  return {index:i+1,label:label.startsWith('=')||label.includes('@')?'':label};
 });
};
import type { usePagePalette } from './usePagePalette';

export function createPageRibbon(
  editorState: ReturnType<typeof usePageEditorState>,
  layoutActions: ReturnType<typeof usePageLayoutActions>,
  props: PageBuilderProps,
  componentProperties: ReturnType<typeof usePageComponentProperties>,
  componentActions: ReturnType<typeof usePageComponentActions>,
  management: ReturnType<typeof usePageManagement>,
  palette: ReturnType<typeof usePagePalette>,
) {
  const {
    selected, stringList, defaultRelatedLists, relatedListOptions, previewMode, setAdvancedEditor,
    setRibbonTab, setPreviewMode, applyPage, saving, selectedHistoryVersion, layoutVersions,
    showLayoutHistory, setSelectedHistoryVersion, ribbonCatalog, updateComponent,
    componentClipboard, undoStack, redoStack, switchingLayout, setInspectorTab, setActivePanel,
    selectionIds, ribbonTab, selectedId, paletteInsertRegion, setPaletteInsertRegion,
    inspectorSection, setInspectorSection, openDesignSection, toggleDesignSection,
    selectedCartColumn, setSelectedCartColumn,
    canvasBinding, selectRibbonTab, ribbonStripRef,
    setGroupEditId, setSelectionIds, setSelectedId, setSelectedRegion, setPageSettingsOpen,
    pagePreviewAreaRef, setFitCanvas, setFitFullPage, fitCanvas, fitFullPage, setCanvasZoom,
    canvasZoom, fitScale, advancedEditor, setRibbonPropertyHost, layoutSummaries, layoutCopySource,
    setLayoutCopySource, setPageDetailsApi, setInlineActionEvent, fetchLayoutSummaries, openBuilderTabs,
    setAppVersionsOpen,
  } = editorState;
  const {
    safeBackToPages, restoreLayoutVersion, loadLayoutHistory, placeSelectedLayer,
    wrapSelectedInContainer, ungroupSelected, switchLayoutVariant,
  } = layoutActions;
  const { page, objects, libraryComponents, onNotify, pages, request, flows } = props;
  const {
    selectedBuilderComponent, ribbonSelectedMembers, canGroupSelected, selectedGroupMembers,
    dataSharedPropertyIds, dataMixedPropertyIds, dataSelectedMembers, sharedRibbonDefinitions,
    ribbonSharedPropertyIds, ribbonMixedPropertyIds, validateInstanceName, openVisibilityEditor,
    selectedCustomDefinition, actionMembers, selectedActions, actionOptions, activeActionEvent,
    actionSelectionDisabled, mixedActionEventIds, mixedActionButtonVisibilityKeys, applyActionFlows, applyCartButtonVisibility,
  } = componentProperties;
  const {
    cutSelected, copySelected, pasteComponent, deleteTargets, deleteBlockedByLock, removeSelected,
    undo, redo, alignSelected, distributeSelected, moveSelected, addComponent,
  } = componentActions;
  const { saveCurrent, publishCurrentLayout, publishGoCurrent, copyLayoutFrom } = management;
  const { paletteComponents, renderPaletteIcon } = palette;

  const selectedRelatedLists = selected
    ? stringList(selected.properties.relatedLists, defaultRelatedLists)
    : defaultRelatedLists;
  const componentRelatedListOptions = [
    ...relatedListOptions,
    ...selectedRelatedLists
      .filter((name) => !relatedListOptions.some((option) => option.apiName === name))
      .map((apiName) => ({ apiName, label: apiName }))
  ];
  const enterInteractivePreview=()=>{
    if(previewMode)return;
    if(!window.confirm('Interactive preview can execute configured Flows and update records. Continue?'))return;
    setAdvancedEditor(null);setRibbonTab('Preview');setPreviewMode(true);
  };
  const exitInteractivePreview=()=>{setPreviewMode(false);setRibbonTab('Component Design 2');};
  // Page-level controls remain SQL-owned; present them on the top bar or Layout,
  // without changing their saved values, action callbacks or the global Smart inventory.
  const homeValue=(key:string):React.ReactNode=>{
    switch(key){
      case 'backIcon':return <button type="button" title="Back to pages" aria-label="Back to pages"
        onClick={safeBackToPages}><ArrowLeft size={21}/></button>;

      case 'canvasWidth':return <BuilderNumberInput key={page.apiName+':'+page.layoutVariant+':width'}
        aria-label="Page width" min={320} max={10000} step={1} integer
        disabled={page.layoutVariant!=='Custom'} value={page.canvasWidth}
        onValueChange={n=>applyPage({...page,canvasWidth:n})}/>;
      case 'canvasFillColor':return <input aria-label="Canvas Fill Color" type="color"
         value={/^#[0-9a-fA-F]{6}$/.test(page.canvasFillColor??'')?page.canvasFillColor:'#ffffff'}
         onChange={e=>applyPage({...page,canvasFillColor:e.target.value})}/>;
       case 'canvasHeight':return <BuilderNumberInput key={page.apiName+':'+page.layoutVariant+':height'}
        aria-label="Page height" min={320} max={10000} step={1} integer
        // Width is fixed by the device (Mobile 390, Tablet 1024), but height is
        // page length: phone/tablet pages scroll, so builders must be able to
        // make the canvas taller to keep adding components below the fold.
        value={page.canvasHeight}
        onValueChange={n=>applyPage({...page,canvasHeight:n})}/>;
      // Editing an app: versions are the app's (App Manager > Versions), not one page's.
      case 'restoreVersion':return props.appModeId?null:<button type="button" aria-label="Restore version" title="Restore selected version"
        disabled={saving||selectedHistoryVersion===null||
         layoutVersions.find(v=>v.version===selectedHistoryVersion)?.draft===true}
        onClick={()=>{if(selectedHistoryVersion!==null)void restoreLayoutVersion(selectedHistoryVersion);}}>
        Restore</button>;
      case 'selectVersion':return props.appModeId?null:<div className="office-ribbon-stack office-ribbon-version-controls">
        <button type="button" aria-label={showLayoutHistory?'Refresh versions':'Load versions'}
          title={showLayoutHistory?'Refresh versions':'Load versions'}
          onClick={()=>void loadLayoutHistory()}>
          <Undo2 size={15}/></button>
        <select aria-label="Select Version" disabled={!showLayoutHistory||!layoutVersions.length}
          value={selectedHistoryVersion??''} onChange={e=>setSelectedHistoryVersion(Number(e.target.value))}>
          <option value="">Choose version…</option>
          {layoutVersions.map(item=><option key={item.version} value={item.version}>
            v{item.version}{item.published?' · Published':''}{item.draft?' · Draft':''}
          </option>)}
        </select>
      </div>;
      case 'preview':return <button type="button" className="office-ribbon-icon-button"
        aria-label="Preview page" title="Preview page" disabled={previewMode}
        onClick={enterInteractivePreview}><Eye size={17}/><span className="office-ribbon-quick-text">Preview</span></button>;
      case 'exitPreview':return <button type="button" className="office-ribbon-icon-button"
        aria-label="Exit preview" title="Exit preview" disabled={!previewMode}
        onClick={exitInteractivePreview}><EyeOff size={17}/><span className="office-ribbon-quick-text">Exit preview</span></button>;
      case 'resetIcon':return <button type="button" aria-label="Reset component" title="Reset component"
        disabled={!selectedBuilderComponent||!selected} onClick={()=>{
          if(!selected||!ribbonCatalog||!isBuilderApi(selected.type.slice(7),ribbonCatalog.components))return;
          const keys=new Set(ribbonCatalog.properties.flatMap(row=>
            [row.id,...Object.values(row.valueKeys??{})]));
          const retained=Object.fromEntries(Object.entries(selected.properties).filter(([k])=>!keys.has(k)));
          updateComponent(selected.id,{properties:{...retained,
            ...builderDefaults(selected.type.slice(7),ribbonCatalog.properties)}});
        }}><RefreshCw size={18}/></button>;
      case 'cut':return <button className="office-ribbon-icon-button" aria-label="Cut" title="Cut"
        disabled={!selected||isCanvasLocked(selected)} onClick={cutSelected}><Scissors size={17}/></button>;
      case 'copy':return <button className="office-ribbon-icon-button" aria-label="Copy" title="Copy"
        disabled={!selected} onClick={copySelected}><Copy size={17}/></button>;
      case 'paste':return <button className="office-ribbon-icon-button" aria-label="Paste" title="Paste"
        disabled={!componentClipboard} onClick={pasteComponent}><ClipboardPaste size={17}/></button>;
      case 'delete':return <button type="button" className="office-ribbon-icon-button"
        aria-label="Delete selected component"
        title={deleteTargets.length>1?'Delete '+deleteTargets.length+' selected components':'Delete selected component'}
        disabled={!selected||previewMode||deleteBlockedByLock}
        onClick={removeSelected}><Trash2 size={17}/></button>;
      case 'undo':return <button className="office-ribbon-icon-button" aria-label="Undo" title="Undo"
        disabled={!undoStack.length} onClick={undo}><Undo2 size={17}/></button>;
      case 'redo':return <button className="office-ribbon-icon-button" aria-label="Redo" title="Redo"
        disabled={!redoStack.length} onClick={redo}><Redo2 size={17}/></button>;
      case 'save':return <button className={'office-ribbon-icon-button'+(undoStack.length?' has-unsaved-changes':'')}
        aria-label={undoStack.length?'Save (unsaved changes)':'Save'}
        title={(props.appModeId?'Save all changed pages of the app':'Save page')+(undoStack.length?': you have unsaved changes':'')}
        disabled={saving} onClick={()=>void saveCurrent()}><Save size={17}/><span className="office-ribbon-quick-text">Save</span></button>;
      // App, popup and home pages are published with their whole app (App Studio), never one by one.
      // Save never makes anything live: a draft page is Activated, an active page Published, an app Published.
      case 'activate':{
        if(['App Page','In-Screen Page','Home Page'].includes(page.pageType)&&!props.appModeId)return null;
        const live=page.status==='Active'&&!props.appModeId;
        const label=props.appModeId?'Publish':live?'Publish':'Activate';
        return <button className="office-ribbon-icon-button"
        aria-label={props.appModeId?'Publish app':live?'Publish page':'Activate'}
        title={props.appModeId?'Publish all changed pages of the app':live?'Make the saved edits live':'Activate page'}
        disabled={saving||switchingLayout}
        onClick={()=>void publishCurrentLayout()}><Check size={17}/><span className="office-ribbon-quick-text">{label}</span></button>;}
      // PublishGO: Publish the app, then make its separate Go app ("<APP_API>_GO").
      case 'publishGo':
        if(!props.appModeId)return null;
        return <button className="office-ribbon-icon-button" aria-label="Publish app and make Go app"
        title="Publish the app, then make it a plain React app (its own app, <APP>_GO)"
        disabled={saving||switchingLayout}
        onClick={()=>void publishGoCurrent()}><Check size={17}/><span className="office-ribbon-quick-text">PublishGO</span></button>;
      default:return null;
    }
  };
  const openAdvanced=(feature:AdvancedFeature)=>{
    if(['responsive','nesting','properties'].includes(feature)&&!selected)return;
    if(feature==='recordPage'&&page.pageType!=='Record Page')return;
    if(feature==='properties'){setInspectorTab('Data & Actions');setActivePanel('properties');}
    // Arrange → Nesting and other deep links must activate the inline Advanced tab.
    setRibbonTab('Component Action');
    setAdvancedEditor(feature);
  };
  // One callback/availability contract serves Arrange and the Design 2 fixed
  // R0 C7-C20 command row. Both edit the same page and Undo history.
  const canvasArrangeProps:ArrangeRibbonProps={
    freeCanvas:page.layoutMode==='free-canvas',
    hasSelection:!!selected,
    locked:ribbonSelectedMembers.some(isCanvasLocked),
    selectedCount:selectionIds.length,
    canGroup:canGroupSelected,
    canBringToFront:!!selected&&canMoveCanvasLayer(page.components,selected.id,'front'),
    canSendBackward:!!selected&&canMoveCanvasLayer(page.components,selected.id,'backward'),
    canFitToCanvas:!!selected&&selectionIds.length<=1&&!!selected.position&&
      !rawLayoutParentId(selected)&&!canvasGroupKey(selected)&&!isCanvasLocked(selected),
    canUngroup:!!selected&&!isCanvasLocked(selected)&&
      (canvasGroupKey(selected)
        ?selectedGroupMembers.every(item=>!isCanvasLocked(item))
        :selected.type==='Container'&&childrenOf(page.components,selected.id).length>0
          &&childrenOf(page.components,selected.id).every(item=>!isCanvasLocked(item))),
    onAlign:alignSelected,
    onDistribute:distributeSelected,
    onMove:moveSelected,
    onPlace:placeSelectedLayer,
    onGroup:wrapSelectedInContainer,
    onUngroup:ungroupSelected,
    onLock:()=>{
      if(!selected)return;
      const members=ribbonSelectedMembers.length?ribbonSelectedMembers:[selected];
      const nextLocked=!members.some(isCanvasLocked);
      const ids=new Set(members.map(item=>item.id));
      applyPage({...page,components:page.components.map(item=>ids.has(item.id)
        ?{...item,properties:{...item.properties,editorLocked:nextLocked}}:item)});
    },
    onNesting:()=>openAdvanced('nesting'),
    onFitToCanvas:()=>{
      if(!selected)return;
      applyPage({...page,components:fitCanvasComponentToPage(page.components,selected.id,
        {width:page.canvasWidth,height:page.canvasHeight})});
    }
  };
  // Top bar: Preview, Save, Publish. Undo/Redo/Cut/Copy/Paste keep their keyboard shortcuts; Delete is the
  // bin on the selected row of Page structure (and the Delete key).
  const quickAccessOrder=['preview','exitPreview','save','activate','publishGo'] as const;
  const journeyTabs: Array<typeof ribbonTab> = // Advanced and View controls live in Actions and Design.
  ['Add Block','Component Design 2','Component Action','Page Settings'];
  const ribbonTabsVisible: Array<typeof ribbonTab> = [...journeyTabs];

  const addPaletteComponent = (type: string) => {
    const selectedIndex = page.components.findIndex((component) => component.id === selectedId);
    const selectedRegion = paletteInsertRegion ?? page.components[selectedIndex]?.region ?? 'main';
    const parentId = paletteInsertRegion ? null : selected && isLayoutContainer(selected) ? selected.id : selected ? rawLayoutParentId(selected) : null;
    addComponent(type, paletteInsertRegion ? page.components.length : selectedIndex >= 0 ? selectedIndex + 1 : page.components.length, selectedRegion, undefined, parentId);
    setPaletteInsertRegion(null);
  };
  // The existing SmartRibbon is hosted only by the left editor dock.
  const selectedRibbonApi = selected ? (selected.type.startsWith('Custom:')?selected.type.slice(7):selected.type) : '';
  const selectedHasDataRibbon = Boolean(selected && ribbonCatalog && selectedBuilderComponent &&
    ribbonCatalog.properties.some(property=>property.tab==='Data'&&
      property.components.includes(selectedRibbonApi as BuilderApi)));
  // Keep Object Source available for every Design-selected component. Existing SQL
  // property grants still decide whether an Object selector and the + action are
  // enabled; unsupported components show the same collapsed, disabled controls.
  // The Formula Bar remains conditional on real data-binding capabilities.
  const dataRibbon = (part:'formulaBar'|'source',renderPanel?:(model:PropertyPanelModel)=>React.ReactNode) => selected && ribbonCatalog &&
    (part==='source'||selectedHasDataRibbon) ? (
    <SmartRibbon key={'smart-data-'+part} tab="Data" part={part} api={selectedRibbonApi} renderPanel={renderPanel}
      inspectorSection={inspectorSection} onInspectorSectionChange={setInspectorSection}
      openDesignSection={openDesignSection} onToggleDesignSection={toggleDesignSection}
      definitions={ribbonCatalog.properties}
      properties={selected.properties} objects={objects} pageObjectApiName={page.targetObject}
      componentId={selected.id} pageComponents={page.components}
      canvasBinding={canvasBinding}
      sharedPropertyIds={dataSharedPropertyIds} mixedPropertyIds={dataMixedPropertyIds}
      selectedApis={dataSelectedMembers.map(item=>item.type.startsWith('Custom:')?item.type.slice(7):item.type)}
      onChange={(properties:Record<string,unknown>,editedKeys?:readonly string[])=>{
        if(dataSelectedMembers.length>1)
          applyPage({...page,components:updateSharedCanvasProperties(
            page.components,selected.id,dataSelectedMembers,sharedRibbonDefinitions,'Data',properties,editedKeys)});
        else updateComponent(selected.id,{properties});
      }}
      position={selected.position} layoutMode={page.layoutMode}/>
  ) : null;
  const renderSmartRibbon = (part?:'designTail',renderPanel?:(model:PropertyPanelModel)=>React.ReactNode) => (selected && ribbonCatalog && ((selectedBuilderComponent && (Boolean(renderPanel)||ribbonTab==='Component Design 2'||ribbonTab==='Component Layout')) ||(!selectedBuilderComponent && (Boolean(renderPanel)||ribbonTab==='Component Design 2')))) ? (<>
              {!renderPanel&&part!=='designTail'&&ribbonTab==='Component Design 2'&&dataRibbon('source')}
              <SmartRibbon part={part} renderPanel={renderPanel}
                tab={renderPanel?'Design2':ribbonTab==='Component Layout'?'Layout':
                  ribbonTab==='Component Design 2'?'Design2':'Design'}
                api={selected.type.startsWith('Custom:')?selected.type.slice(7):selected.type}
                definitions={ribbonCatalog.properties}
                design2Slots={ribbonCatalog.design2Slots}
                design2SlotRules={ribbonCatalog.design2SlotRules}
                design2Arrange={canvasArrangeProps}
                inspectorSection={inspectorSection} onInspectorSectionChange={setInspectorSection}
                openDesignSection={openDesignSection} onToggleDesignSection={toggleDesignSection}
                selectedCartColumn={selectedCartColumn} onSelectCartColumn={column=>setSelectedCartColumn(column)}
                properties={selected.properties} objects={objects} pageObjectApiName={page.targetObject}
                componentId={selected.id} pageComponents={page.components}
                canvasBinding={canvasBinding}
                sharedPropertyIds={ribbonSharedPropertyIds} mixedPropertyIds={ribbonMixedPropertyIds}
                selectedApis={ribbonSelectedMembers.map(item=>item.type.startsWith('Custom:')?item.type.slice(7):item.type)}
                onChange={(properties:Record<string,unknown>,editedKeys?:readonly string[])=>{
                  // Tabs' Body Width/Height edit individual tabs; resize the frame in lockstep.
                  if(selected.type==='Custom:smart_tabs'&&ribbonSelectedMembers.length===1&&
                    ['tabWidth','tabHeight','tabCount','tabOrientation'].some(key=>
                      properties[key]!==selected.properties[key])){
                    const size=(key:string,fallback:number)=>Math.max(1,Number(properties[key]??selected.properties[key]??fallback)||fallback);
                    const count=Math.max(1,Math.floor(size('tabCount',3)));
                    const vertical=properties.tabOrientation==='vertical';
                    const gap=Math.max(0,Number(properties.tabGap??0)||0);
                    const width=Math.round(vertical?size('tabWidth',120):size('tabWidth',120)*count+gap*(count-1));
                    const height=Math.round(vertical?size('tabHeight',44)*count+gap*(count-1):size('tabHeight',44));
                    const position=selected.position?{...selected.position,width,height}:undefined;
                    updateComponent(selected.id,{properties,...(position?{position}:{})});
                  }else if(ribbonSelectedMembers.length>1){
                    const tab=ribbonTab==='Component Layout'?'Layout':
                      ribbonTab==='Component Design 2'?'Design2':'Design';
                    applyPage({...page,components:updateSharedCanvasProperties(
                      page.components,selected.id,ribbonSelectedMembers,sharedRibbonDefinitions,tab,properties,editedKeys)});
                  }else updateComponent(selected.id,{properties});
                }}
                componentVisible={selected.visible!==false}
                onVisibleChange={visible=>{
                  if(ribbonSelectedMembers.length>1){
                    const ids=new Set(ribbonSelectedMembers.map(item=>item.id));
                    applyPage({...page,components:page.components.map(item=>
                      ids.has(item.id)?{...item,visible}:item)});
                  }else updateComponent(selected.id,{visible});
                }}
                position={selected.position} layoutMode={page.layoutMode}
                onPositionChange={(position,editedFields)=>{
                  if(ribbonSelectedMembers.length>1)
                    applyPage({...page,components:updateSharedCanvasPositions(
                      page.components,selected.id,ribbonSelectedMembers,ribbonCatalog.properties,position,editedFields)});
                  else updateComponent(selected.id,{position});
                }}/>
  </>) : null;
  const smartRibbonElement=renderSmartRibbon();
  const insertRibbon = (<SmartInsertRibbon
            items={paletteComponents}
            onInsert={addPaletteComponent}
            renderIcon={renderPaletteIcon}/>);
  /** Select a component (component picker and Page structure): selects it and scrolls it into view. */
  const selectComponent=(id:string,mode:Parameters<typeof selectCanvasIds>[3])=>{
    const next=selectCanvasIds(page.components,selectionIds,id,mode,selectedId);
    setGroupEditId(mode==='member'?id:'');
    setSelectionIds(next);
    setSelectedId(next.includes(id)?id:(next[0]??''));
    setSelectedRegion(null);setPageSettingsOpen(false);
    if(next.includes(id))window.requestAnimationFrame(()=>{
      const nodes=pagePreviewAreaRef.current?.querySelectorAll<HTMLElement>('[data-component-id]');
      Array.from(nodes??[]).find(node=>node.dataset.componentId===id)
        ?.scrollIntoView({block:'nearest',inline:'nearest',behavior:'smooth'});
    });
  };
  const renameComponent=(id:string,name:string)=>{
    const component=page.components.find(item=>item.id===id);
    if(!component)return;
    const proposed=name.trim();
    const error=validateInstanceName(id,proposed);
    if(error){onNotify(error);return;}
    // The code and formulas that name it are renamed too (@ThisPage.Old -> @ThisPage.New).
    const renamed=renamePageComponent(page.components,id,proposed);
    applyPage({...page,components:renamed.map(item=>item.id===id?{...item,properties:{...item.properties,navigatorName:proposed}}:item)});
  };
  const ribbonComponentSelector = (!previewMode && <div className="office-builder-ribbon page-builder-global-selector" aria-label="Selected page component">
    <PageComponentNavigator components={page.components} libraryComponents={libraryComponents}
              pageKey={page.apiName+':'+(page.layoutVariant??'Desktop')}
              selectedId={selectedId} selectionIds={selectionIds}
              scope={multiPageNavigatorScope(page.components,selectedId,openBuilderTabs)}
              onSelectMany={ids=>{setGroupEditId('');setSelectionIds(ids);setSelectedId(ids[0]??'');setSelectedRegion(null);setPageSettingsOpen(false);
                onNotify(ids.length+' selected. Press Delete to remove them (Undo brings them back).');}}
              onSelect={selectComponent}
              onRename={renameComponent}/>
  </div>);
  /** Page type, default layout, start page and versions (left rail > Page settings). */
  const pageSettingsPanel = (<div className="page-settings-ribbon">
            <label className="page-settings-ribbon-field"><span>API name</span>
              <input className="form-control" aria-label="Selected page API name" value={page.apiName} readOnly title="Fixed: formulas, CSV and links use it"/></label>
            {page.layoutMode==='free-canvas'&&<>
              <label className="page-settings-ribbon-field" data-ribbon-property="canvasWidth"><span>Width</span>{homeValue('canvasWidth')}</label>
              <label className="page-settings-ribbon-field" data-ribbon-property="canvasHeight"><span>Height</span>{homeValue('canvasHeight')}</label>
              <small>Page size in pixels. Width can change on the Custom layout only.</small>
            </>}
            <label className="page-settings-ribbon-field"><span>Page type</span>
              <select aria-label="Page type" value={page.pageType}
                disabled={page.pageType!=='App Page'&&page.pageType!=='In-Screen Page'}
                onChange={event=>applyPage({...page,pageType:event.target.value as typeof page.pageType})}>
                {(page.pageType==='App Page'||page.pageType==='In-Screen Page'
                  ?['App Page','In-Screen Page'] as const:[page.pageType]).map(type=><option key={type} value={type}>{type}</option>)}
              </select></label>
            <small>{page.pageType==='App Page'?'App page: opens from the app menu.'
              :page.pageType==='In-Screen Page'?'In-screen page: opens on top of another screen with SCREEN(...).'
              :'This page type is fixed.'}</small>
            <label className="page-settings-ribbon-field"><span>Default layout</span>
              <select aria-label="Default layout" value={layoutSummaries[page.apiName]?.primary??''}
                onChange={event=>{
                  const variant=event.target.value as PageLayoutVariant;
                  void request(`/metadata/pages/${encodeURIComponent(page.apiName)}/default-layout/${variant}`,{method:'PUT'})
                    .then(()=>fetchLayoutSummaries([page.apiName]))
                    .then(()=>onNotify('This page now opens in '+variant))
                    .catch((error:unknown)=>onNotify(error instanceof Error?error.message:'Unable to change the default layout'));
                }}>
                {!layoutSummaries[page.apiName]&&<option value="">Loading…</option>}
                {PAGE_LAYOUT_ORDER.map(variant=><option key={variant} value={variant}>{variant}</option>)}
              </select></label>
            <small>The layout this page opens in, e.g. from the app's page bar.</small>
            {props.appModeId&&(()=>{
              // App Studio: the app's start page (where it opens) and its versions.
              const app=props.apps.find(item=>item.apiName===props.appModeId);
              const inMenu=Boolean(app?.navigationPageApiNames?.includes(page.apiName));
              const isStart=Boolean(app)&&(app!.homePageApiName||app!.navigationPageApiNames?.[0])===page.apiName;
              return <>
                <label className="page-settings-ribbon-check"><input type="checkbox" checked={isStart}
                  disabled={!app||!inMenu||isStart||saving}
                  onChange={event=>{if(!app||!event.target.checked)return;
                    void props.onSaveApp({...app,homePageApiName:page.apiName},true)
                      .then(()=>onNotify('"'+page.label+'" is now the start page of '+app.label))
                      .catch((error:unknown)=>onNotify(error instanceof Error?error.message:'Unable to change the start page'));}}/>
                  Start page of the app</label>
                <small>{isStart?'The app opens on this page.':inMenu?'Tick to open the app on this page.':'Popups cannot be the start page.'}</small>
                <button type="button" className="btn btn-small page-settings-versions" onClick={()=>setAppVersionsOpen(true)}>
                  App versions…</button>
              </>;
            })()}
          </div>);
  const designInPanel = !previewMode;
  const ribbonNavigation = (<nav className="office-ribbon-tabs" role="tablist" aria-label="Page Builder tabs">
              {ribbonTabsVisible.map((tab,index) => {
                const Icon = {
                  'Add Block': Puzzle,
                  'Component Data': Database,
                  'Component Content': Type,
                  'Component Design 2': SlidersHorizontal,

                  Arrange: Layers3, Advanced: SlidersHorizontal,
                  'Component Style': Type,
                  'Component Responsive': Smartphone,
                  'Component Layout': Layers3,
                  'Component Action': Workflow,
                  Preview: Eye, Filters: Filter, Source: Database, 'Page Settings': FileCog
                }[tab];
                const label = {
                  'Add Block': 'Insert',
                  'Component Data': 'Data',
                  'Component Content': 'Content',
                  'Component Design 2': 'Design',

                  Arrange: 'Arrange', Advanced: 'Advanced',
                  'Component Style': 'Format',
                  'Component Responsive': 'Responsive',
                  'Component Layout': 'Layout',
                  'Component Action': 'Actions',
                  Preview: 'View', Filters: 'Filters', Source: 'Source', 'Page Settings': 'Page settings'
                }[tab];
                return <button key={tab} id={`page-builder-tab-${index}`} type="button"
                  role="tab" tabIndex={ribbonTab===tab?0:-1} aria-selected={ribbonTab === tab}
                  aria-controls="page-builder-tab-content"
                  className={ribbonTab===tab?'active':''} disabled={!selected && (tab.startsWith('Component ') && tab!=='Component Layout')} title={!selected && (tab.startsWith('Component ') && tab!=='Component Layout' )?'Select a component to edit its settings':label} onClick={() => selectRibbonTab(tab)}>
                  <Icon size={16} aria-hidden="true"/><span>{label}</span>
                </button>;
              })}
            </nav>);
  // SCREEN picker: pages grouped by app, this app first (worked out only when the picker opens).
  const screenApps=():ScreenPickerApps=>{
    const pageApps=pageAppsWithPopups(props.apps,pages);
    return {current:props.appModeId||pageApps.get(page.apiName)?.[0],
      apps:props.apps.map(app=>({apiName:app.apiName,label:app.label})),pageApps};
  };
  const actionRibbonElement = (<PageBuilderActionRibbon objects={objects} pages={pages} request={request} screenApps={screenApps}
              api={selected?.type.startsWith('Custom:')?selected.type.slice(7):selected?.type??''}
              selectedApis={actionMembers.map(item=>item.type.startsWith('Custom:')?item.type.slice(7):item.type)}
              actions={selectedActions} mixedEventIds={mixedActionEventIds}
              mixedButtonVisibilityKeys={mixedActionButtonVisibilityKeys} eventDefinitions={actionOptions} flows={flows}
              stateOptions={pageStateChoices(page.components)}
              ownerName={selected?componentStateName(componentInstanceNames(page.components).get(selected.id))??'':''}
              dockItems={/smart_dock$/.test(selected?.type??'')?dockItemChoices(selected!.properties):[]}
              dataFields={objects.find(item=>item.apiName===
                String(selected?.properties.objectApiName||page.targetObject||''))?.fields??[]}
              selectedEvent={activeActionEvent} disabled={!selected||actionSelectionDisabled}
              onSelectEvent={setInlineActionEvent}
              onChange={applyActionFlows}
              buttonVisibility={{
                qtyIncrease:selected?.properties.qtyIncreaseVisible!==false,
                qtyDecrease:selected?.properties.qtyDecreaseVisible!==false,
                ...Object.fromEntries([1,2,3,4].map(n=>{
                  const key='customButton'+n,flag=selected?.properties[key+'Visible'];
                  // Smart Table row buttons are hidden until shown (or already given an action).
                  const table=selected?.type==='Custom:smart_table'||selected?.type==='smart_table';
                  return [key,table?flag===true||(flag!==false&&Boolean((selected?.properties.actionFlows as Record<string,unknown>|undefined)?.[key])):flag!==false];
                }))
              }}
              onButtonVisibilityChange={applyCartButtonVisibility}
              onOpenCode={selected&&actionMembers.length<2?event=>editorState.setCodeEditorTarget({componentId:selected.id,event:event||undefined}):undefined}/>);
  const advancedProps: Omit<React.ComponentProps<typeof PageBuilderAdvancedSections>,'section'|'onInspectorHost'> = {
            layout:{
              current:page.layoutVariant??'Desktop',
              options:PAGE_LAYOUT_ORDER.map(variant=>({value:variant,
                label:pageLayoutOptionLabel(variant,layoutSummaries[page.apiName])})),
              busy:switchingLayout||saving,
              onSwitch:variant=>void switchLayoutVariant(variant as PageLayoutVariant),
              copySource:layoutCopySource,
              onCopySource:variant=>setLayoutCopySource(variant as PageLayoutVariant|''),
              onCopy:()=>{if(layoutCopySource)void copyLayoutFrom(layoutCopySource);}
            },
            assignment:{
              // App Studio pages belong to their app: no assignment is set by hand there.
              enabled:page.pageType==='Record Page'||(page.pageType==='Home Page'&&!props.appModeId),
              assigned:(page.activationAssignments??[]).length>0,
              isDefault:(page.activationAssignments??[]).some(item=>item.scope===
                (page.pageType==='Record Page'?'Org Default':'App Default')),
              onAdd:()=>setPageDetailsApi(page.apiName)
            },
            properties:{
              selected:!!selected,nameEditable:!!selected&&!isCanvasLocked(selected),
              apiName:selected?.type.startsWith('Custom:')?selected.type.slice(7):selected?.type??'',
              instanceName:selected?componentInstanceNames(page.components).get(selected.id)??'':'',
              validateInstanceName:value=>selected?validateInstanceName(selected.id,value):'Select a component.',
              onInstanceName:value=>{
                if(!selected)return;
                const error=validateInstanceName(selected.id,value);
                if(error){onNotify(error);return;}
                applyPage({...page,components:renamePageComponent(page.components,selected.id,value.trim())});
              },
              visible:selected?.visible!==false,
              readOnly:!!selected&&(selectedCustomDefinition?.propertyDefinitions?.some(def=>def.propertyKey==='readonly')
                ?selected.properties.readonly!==false:selected.properties.readOnlyOnLayout===true),
              canReadOnly:!!selected&&(selected.type==='Record Field'
                ||Boolean(selectedCustomDefinition?.propertyDefinitions?.some(def=>def.propertyKey==='readonly'))),
              onVisible:value=>{if(selected)updateComponent(selected.id,{visible:value});},
              onReadOnly:value=>{
                if(!selected)return;
                const metadataReadonly=selectedCustomDefinition?.propertyDefinitions?.some(def=>def.propertyKey==='readonly');
                updateComponent(selected.id,{properties:metadataReadonly
                  ?{...selected.properties,readonly:value}
                  :{...selected.properties,readOnlyOnLayout:value,requiredOnLayout:false}});
              }
            },
            nesting:{
              accepted:!!selected&&isLayoutContainer(selected),
              canChange:!!selected&&(!!selectedCustomDefinition||isLayoutContainer(selected)),
              onAccepted:value=>{
                if(!selected)return;
                if(!value&&childrenOf(page.components,selected.id).length){
                  onNotify('Move children out before disabling nesting.');return;
                }
                updateComponent(selected.id,{properties:{...selected.properties,layoutContainer:value}});
              }
            }
  };
  // New property panel (right side): data + actions only; it draws its own UI.
  const panelInfo: PanelComponentInfo | null = selected ? {
    apiName: advancedProps.properties.apiName,
    name: advancedProps.properties.instanceName,
    nameEditable: advancedProps.properties.nameEditable,
    validateName: value => advancedProps.properties.validateInstanceName(value),
    setName: value => advancedProps.properties.onInstanceName(value),
    visible: advancedProps.properties.visible,
    setVisible: value => advancedProps.properties.onVisible(value),
    readOnly: advancedProps.properties.readOnly,
    canReadOnly: advancedProps.properties.canReadOnly,
    setReadOnly: value => advancedProps.properties.onReadOnly(value),
    nestingAccepted: advancedProps.nesting.accepted,
    nestingCanChange: advancedProps.nesting.canChange,
    setNesting: value => advancedProps.nesting.onAccepted(value),
    editConditions: openVisibilityEditor,
    layout: advancedProps.layout ? {
      current: advancedProps.layout.current, options: advancedProps.layout.options, busy: advancedProps.layout.busy,
      switchTo: advancedProps.layout.onSwitch, copySource: advancedProps.layout.copySource,
      setCopySource: advancedProps.layout.onCopySource, copy: advancedProps.layout.onCopy,
    } : undefined,
    assignment: { enabled: advancedProps.assignment.enabled, assigned: advancedProps.assignment.assigned,
      isDefault: advancedProps.assignment.isDefault, edit: advancedProps.assignment.onAdd },
  } : null;
  const propertyPanelParts = {
    design: (render: (model: PropertyPanelModel) => React.ReactNode) => renderSmartRibbon(undefined, render),
    source: (render: (model: PropertyPanelModel) => React.ReactNode) => dataRibbon('source', render),
    info: panelInfo,
    // Nothing selected: the panel shows the page's own Size & spacing (same rules as Page settings).
    pageSize: {
      width: page.canvasWidth, height: page.canvasHeight, widthEditable: page.layoutVariant === 'Custom',
      setWidth: (n: number) => applyPage({ ...page, canvasWidth: n }),
      setHeight: (n: number) => applyPage({ ...page, canvasHeight: n }),
    },
    iconPicker: selected?.type==='Custom:smart_icon'
      ? <SmartIconGallery value={String(selected.properties.iconId??'house')}
          disabled={ribbonSelectedMembers.some(item=>item.type!=='Custom:smart_icon'||isCanvasLocked(item))}
          onChange={iconId=>{
            if(ribbonSelectedMembers.length>1){
              const ids=new Set(ribbonSelectedMembers.map(item=>item.id));
              applyPage({...page,components:page.components.map(item=>ids.has(item.id)
                ?{...item,properties:{...item.properties,iconId}}:item)});
            }else updateComponent(selected.id,{properties:{...selected.properties,iconId}});
          }}/> : undefined,
  };
  const renderRibbonPanel = () => (<div id="page-builder-tab-content" ref={ribbonStripRef}
          className="office-ribbon-content" role="tabpanel" aria-hidden={previewMode} aria-label={ribbonTab}
          aria-labelledby={`page-builder-tab-${Math.max(0,ribbonTabsVisible.indexOf(ribbonTab))}`}>
          {ribbonTab==='Add Block' && insertRibbon}
          {ribbonTab==='Page Settings' && pageSettingsPanel}
          {page.pageType==='Print Template'&&page.layoutMode==='template'&&selected&&ribbonTab==='Component Layout'&&
            <label><input type="checkbox" checked={selected.properties.printBreakBefore===true} onChange={event=>
              updateComponent(selected.id,{properties:{...selected.properties,printBreakBefore:event.target.checked}})}/>Page break before component</label>}
          {ribbonTab==='Component Action' && actionRibbonElement}
          {ribbonTab==='Component Action' && <PageBuilderAdvancedSections section={advancedEditor} onInspectorHost={setRibbonPropertyHost} {...advancedProps}/>}
          {selected?.type==='Custom:smart_icon' && ribbonTab==='Component Design 2' &&
            <SmartIconGallery value={String(selected.properties.iconId??'house')}
              disabled={ribbonSelectedMembers.some(item=>item.type!=='Custom:smart_icon'||isCanvasLocked(item))}
              onChange={iconId=>{
                if(ribbonSelectedMembers.length>1){
                  const ids=new Set(ribbonSelectedMembers.map(item=>item.id));
                  applyPage({...page,components:page.components.map(item=>ids.has(item.id)
                    ?{...item,properties:{...item.properties,iconId}}:item)});
                }else updateComponent(selected.id,{properties:{...selected.properties,iconId}});
              }}/>}
          {smartRibbonElement}
          {ribbonTab==='Component Design 2' && <section className="smart-inspector-section page-builder-dock-section page-builder-canvas-section">
            <button type="button" className="smart-inspector-section-toggle"
              aria-expanded={openDesignSection==='Canvas'} onClick={()=>toggleDesignSection('Canvas')}>
              <ChevronDown size={15} aria-hidden="true"/>Canvas
            </button>
            {openDesignSection==='Canvas'&&<div className="page-builder-dock-section-body">
              <div className="page-builder-canvas-fields">
                <label data-ribbon-property="canvasWidth" className="une-sql-home-control une-ribbon-size-with-icon" title="Canvas Width">
                  <span className="une-ribbon-embedded-icon"><MoveHorizontal size={17}/></span>
                  {homeValue('canvasWidth')}
                </label>
                <label data-ribbon-property="canvasHeight" className="une-sql-home-control une-ribbon-size-with-icon" title="Canvas Height">
                  <span className="une-ribbon-embedded-icon"><MoveVertical size={17}/></span>
                  {homeValue('canvasHeight')}
                </label>
                <div data-ribbon-property="canvasFillColor" className="une-sql-home-control une-ribbon-canvas-colour">
                  <RibbonColorPalette variant="property" kind="fill" label="Canvas Fill Color"
                    value={page.canvasFillColor??'#ffffff'}
                    onChange={colour=>applyPage({...page,canvasFillColor:colour})}/>
                </div>
              </div>
              <div className="page-builder-canvas-zoom" role="group" aria-label="Zoom">
                <button type="button" onClick={()=>{setFitCanvas(true);setFitFullPage(true);}}
                  aria-pressed={fitCanvas&&fitFullPage}>Fit to Screen</button>
                <button type="button" onClick={()=>{setFitCanvas(true);setFitFullPage(false);}}
                  aria-pressed={fitCanvas&&!fitFullPage}>Fit Width</button>
                <label className="ribbon-view-zoom-number" title="Canvas zoom percentage">
                  <input type="number" min={20} max={200} step={5} aria-label="Canvas zoom percentage"
                    value={fitCanvas?Math.round(fitScale*100):canvasZoom}
                    onChange={event=>{const value=Number(event.target.value);
                      if(Number.isFinite(value)){setFitCanvas(false);setCanvasZoom(Math.min(200,Math.max(20,value)));}}}/>%
                </label>
              </div>
            </div>}
          </section>}
          {ribbonTab==='Component Design 2' && <section className="smart-inspector-section page-builder-dock-section page-builder-conditional-section">
            <button type="button" className="smart-inspector-section-toggle"
              aria-expanded={openDesignSection==='Conditional Visibility'} onClick={()=>toggleDesignSection('Conditional Visibility')}>
              <ChevronDown size={15} aria-hidden="true"/>Conditional Visibility
            </button>
            {openDesignSection==='Conditional Visibility'&&<div className="page-builder-dock-section-body">
              <div className="page-builder-visibility-controls">
                <button type="button" className="office-ribbon-icon-button" aria-label="Edit conditional visibility"
                  title="Edit conditional visibility" disabled={!selected} onClick={openVisibilityEditor}>
                  <Filter size={17} aria-hidden="true"/></button>
                <button type="button" disabled={!selected} onClick={openVisibilityEditor}>Conditions</button>
              </div>
            </div>}
          </section>}
          {ribbonTab==='Component Design 2'&&renderSmartRibbon('designTail')}
        </div>);

  /** Desktop / Tablet / Mobile / Custom tabs (right of the MultiPage bar); a dot marks a layout with its own design. */
  const layoutIcons = { Desktop: Monitor, Tablet: TabletIcon, Mobile: Smartphone, Custom: LayoutGrid } as const;
  const layoutTabs = (
    <div className="page-layout-tabs" role="tablist" aria-label="Page layout">
      {(['Desktop', 'Tablet', 'Mobile', 'Custom'] as const).map(variant => {
        const designed = designedPageLayouts(layoutSummaries[page.apiName]).some(item => item.variant === variant);
        const Icon = layoutIcons[variant];
        return <button key={variant} type="button" role="tab" aria-selected={(page.layoutVariant ?? 'Desktop') === variant}
          className={'page-layout-tab' + ((page.layoutVariant ?? 'Desktop') === variant ? ' is-current' : '')}
          disabled={switchingLayout || saving || previewMode}
          title={pageLayoutOptionLabel(variant, layoutSummaries[page.apiName])}
          onClick={() => { if ((page.layoutVariant ?? 'Desktop') !== variant) void switchLayoutVariant(variant as PageLayoutVariant); }}>
          <Icon size={15} aria-hidden="true" />{variant}{designed && <i className="page-layout-dot" aria-label="Has a design" />}
        </button>;
      })}
    </div>
  );
  return {
    selectedRelatedLists, componentRelatedListOptions, homeValue, quickAccessOrder, dataRibbon,
    designInPanel, ribbonComponentSelector, ribbonNavigation, renderRibbonPanel, layoutTabs,
    insertRibbon, pageSettingsPanel, renderPaletteIcon, propertyPanelParts, selectComponent, renameComponent, removeSelected, deleteTargets, deleteBlockedByLock,
  };
}
