import * as React from 'react';
import { useEffect, useMemo, useState } from 'react';
import { compilePageCached } from '../../../../pages/PageCompiler/compilePage';
import CompiledPreviewBar from '../../../../pages/PageCompiler/CompiledPreviewBar';
import { CompiledPageProvider } from '../../../../pages/PageCompiler/CompiledPageRuntime';
import { useServerPageScript } from '../../../../pages/PageCompiler/useServerPageScript';
import { canvasScaleToFitWidth } from '../../../../pages/PageRuntime/pageCanvas';
import { standaloneTemplateCanvasStyle } from '../../standaloneTemplateCanvasStyle';
import BuilderTemplatePreviewLayout from '../../../TemplatePreview/BuilderTemplatePreviewLayout';
import { formatRecordValue } from '../../../../records/RecordWorkspace/recordCsvUtils';
import { appRoutePath, type AppRoute } from '../../../../workspace/Navigation/appRouting';
import { Code2, FileCog, FileText, Grid2X2, Maximize, Minus, Move, MoveHorizontal, Plus, Puzzle } from 'lucide-react';
import { childrenOf } from '../../../../pages/TemplatePageRuntime/pageComponentLayout';
import PreviewDeviceFrame from '../../PreviewDeviceFrame';
import { convertLayersToMultiPage, layeredComponents, looseMultiPageTabs, repairLooseMultiPageTabs } from '../../multiPageBuilder';
import { componentInstanceNames } from '../../../../../../../server/src/system-support/page-component-names';
import PageStructurePanel from '../structure/PageStructurePanel';
import PropertyPanel, { type PanelTab } from '../properties/PropertyPanel';
import CodeProjectPanel from '../../codeEditor/CodeProjectPanel';
import { addAppModule, useAppModules } from '../../codeEditor/appModules';
import { openCodeOnPage } from '../../codeEditor/codeOpen';
import { appPagesOf } from './AppPageBar';

import type { createPageRibbon } from '../ribbon/createPageRibbon';
import type { usePageEditorState } from '../usePageEditorState';
import type { usePagePlacement } from './usePagePlacement';
import type { PageBuilderProps } from '../PageBuilderTypes';
import type { PageBuilderComponents } from '../PageBuilderTypes';
import type { useCanvasGestures } from './useCanvasGestures';
import type { createPageCanvasRenderer } from './createPageCanvasRenderer';
import type { usePageComponentProperties } from '../inspector/usePageComponentProperties';

import { pendingAppPageDeletes, restoreAppPage } from '../management/appDraftStore';
import type { AppVersion } from '../management/appVersions';
import AppVersions from '../../../../applications/AppManager/AppVersions';
export default function PageCanvasStage({ ribbon, editorState, placement, props, components, canvasGestures, canvasRenderer, componentProperties, componentActions, onSwitchPage, onAddPage, onDeletePage, onRestoreAppVersion, codeEditor }: {
  ribbon: ReturnType<typeof createPageRibbon>;
  editorState: ReturnType<typeof usePageEditorState>;
  placement: ReturnType<typeof usePagePlacement>;
  props: PageBuilderProps;
  components: PageBuilderComponents;
  canvasGestures: ReturnType<typeof useCanvasGestures>;
  canvasRenderer: ReturnType<typeof createPageCanvasRenderer>;
  componentProperties: ReturnType<typeof usePageComponentProperties>;
  componentActions: { addMultiPageTab: (multiPageId: string) => void; addLayerPopup: (tabId: string) => void; renameTab: (tabId: string, name: string) => boolean; deleteTab: (tabId: string) => void };
  /** Switch to another page of the app (asks before discarding unsaved edits). */
  onSwitchPage?: (apiName: string) => void;
  /** Add an App page or a Popup to the app (bottom bar +). */
  onAddPage?: (type: 'App Page' | 'In-Screen Page', label: string) => void;
  /** Red X on the page bar: delete the open page permanently. */
  onDeletePage?: (apiName: string, next?: string) => void;
  onRestoreAppVersion?: (version: AppVersion) => Promise<boolean>;
  /** The Code Editor: shown where the canvas is while it is open (the canvas comes back when it closes). */
  codeEditor?: React.ReactNode;
}) {
  const { designInPanel, ribbonComponentSelector, ribbonNavigation, renderRibbonPanel } = ribbon;
  const {
    fitFullPage, setFitScale, pagePreviewAreaRef, canvasRefreshKey, previewMode,
    suppressCanvasClickRef, setSelectedId, setSelectionIds, setGroupEditId, setSelectedRegion,
    setRibbonTab, setPageSettingsOpen, setActivePanel, builderAppApiName,
    previewPageDefinitionCache, device, fitCanvas, fitScale, canvasZoom, canvasSnap,
    marqueeOverlayRef, selected, openAddBlocks, canvasGuideXRef, canvasGuideYRef, targetObject,
    previewRecordId, previewRecord, setPreviewRecordId, previewRecords, fields, previewFieldValue,
    stringList, template, openBuilderTabs, setOpenBuilderTabs, selectedId, applyPage, editorLayoutLoaded,
    appVersionsOpen, setAppVersionsOpen, selectionIds, ribbonTab, setFitCanvas, setFitFullPage, setCanvasZoom,
    openDesignSection, toggleDesignSection,
  } = editorState;
  // Left panel: Page structure (pages + components), Insert (blocks), Page settings or Code (VBA's Project window).
  const [leftPanel, setLeftPanel] = useState<'pages' | 'insert' | 'settings' | 'code'>('pages');
  // Right panel: Design / Data / Visibility show parts of the same Design editor (actions are code now).
  const [rightView, setRightView] = useState<PanelTab>('Design');
  const showComponentPanel = () => {
    if (ribbonTab !== 'Component Design 2') setRibbonTab('Component Design 2');
  };
  const { handleDrop } = placement;
  // Restoring a page marked for deletion only changes the app draft store: redraw the page bar.
  const [, setRestoredTick] = useState(0);
  const { page, apps, objects, pages, reports, libraryComponents, flows, onLaunchFlow } = props;
  const { LightningAppRuntime } = components;
  // The app whose pages Page structure lists (as the old page bar under the canvas did).
  const structureApp = onSwitchPage && ['App Page', 'Home Page', 'In-Screen Page'].includes(page.pageType)
    ? apps.find(item => item.apiName === builderAppApiName) ?? apps.find(item => item.navigationPageApiNames?.includes(page.apiName))
    : undefined;
  const {
    startCanvasMarquee, moveCanvasMarquee, endCanvasMarquee, moveCanvasGroupGesture,
    endCanvasGroupGesture, startCanvasGroupGesture,
  } = canvasGestures;
  const { renderPageComponent, renderRegion } = canvasRenderer;
  // Code: the app's pages and modules (modules belong to an app: none for a record page).
  const codeApp = structureApp?.apiName;
  const { modules: codeModules } = useAppModules(codeApp, props.request);
  const codeTarget = editorState.codeEditorTarget;
  const codeOpen = !codeTarget ? '' : codeTarget.componentId.startsWith('__module:')
    ? 'module:' + codeTarget.componentId.slice('__module:'.length) : 'page:' + page.apiName;
  const openPageCode = (apiName: string) => {
    if (apiName !== page.apiName) {
      // Unsaved code stays with its page (codeDraftStore): switching never throws it away.
      if (!onSwitchPage) return;
      // The other page loads afresh: its code opens as soon as it is there.
      openCodeOnPage(apiName, { componentId: '__general' });
      onSwitchPage(apiName);
      return;
    }
    editorState.setCodeEditorTarget({ componentId: '__general' });
  };
  const { addMultiPageTab, addLayerPopup, renameTab, deleteTab } = componentActions;
  const { selectedGroupBounds, selectedGroupMembers } = componentProperties;
  // Preview runs the compiled page: compiled once per opened draft, not per component.
  const designBars = !previewMode;
  const renderTopLevel = () => {
    const top = childrenOf(page.components, null);
    const render = (component: typeof top[number]) => renderPageComponent(component, page.components.findIndex((item) => item.id === component.id));
    return top.map(render);
  };
  const compiledPreview = useMemo(() => previewMode ? compilePageCached(page, objects, {strictLegacy:true}) : null, [previewMode, page, objects]);
  // Preview: the server converts the page exactly as shown (no Save needed) and Preview runs that file.
  const layoutVariant = page.layoutVariant ?? 'Desktop';
  const serverScript = useServerPageScript(props.request, page, layoutVariant, previewMode);
  const script = serverScript.status === 'ready' ? serverScript.script : null;
  const scriptPending = serverScript.status === 'loading';
  const previewBar = compiledPreview && <CompiledPreviewBar compiled={script?.plan ?? compiledPreview}
    request={props.request} variant={layoutVariant} script={script} page={page}
    note={serverScript.status === 'failed' ? 'The server could not convert this page (' + serverScript.error + '): running the browser plan' : ''} />;
  // Record pages preview on the builder canvas: run it on the compiled runtime too.
  const withRecordPreviewRuntime = (content: React.ReactElement) => compiledPreview && page.pageType === 'Record Page'
    ? scriptPending ? <div className="records-message" role="status">Loading the server-built page…</div>
      : <>{previewBar}
        <CompiledPageProvider compiled={compiledPreview} script={script} components={page.components} objects={objects} request={props.request}
          pageSessionKey={(builderAppApiName || apps[0]?.apiName || 'Records') + ':' + page.apiName}
          recordId={previewRecordId || String(previewRecord?.Id ?? '')}>{content}</CompiledPageProvider></>
    : content;
  useEffect(() => {
    const previewArea = pagePreviewAreaRef.current;
    if (!fitCanvas || page.layoutMode !== 'free-canvas' || !previewArea) {
      setFitScale(1);
      return;
    }
    const updateScale = () => {
      // clientWidth includes padding but excludes a vertical scrollbar.
      // The viewport has 6px padding on each side: subtract the real insets,
      // not the old 8px constant, or Fit Width creates a horizontal scrollbar.
      // That scrollbar changes available height/width and makes the canvas jump.
      const style=window.getComputedStyle(previewArea);
      const horizontalInset=(Number.parseFloat(style.paddingLeft)||0)+
        (Number.parseFloat(style.paddingRight)||0);
      const verticalInset=(Number.parseFloat(style.paddingTop)||0)+
        (Number.parseFloat(style.paddingBottom)||0);
      const availableWidth=Math.max(1,previewArea.clientWidth-horizontalInset-2);
      const availableHeight=Math.max(1,previewArea.clientHeight-verticalInset-2);
      const widthScale=canvasScaleToFitWidth(page.canvasWidth,availableWidth);
      const heightScale=Math.min(1,Math.max(0.01,availableHeight/page.canvasHeight));
      const nextScale=fitFullPage?Math.min(widthScale,heightScale):widthScale;
      setFitScale(previous=>Math.abs(previous-nextScale)<0.0005?previous:nextScale);
    };
    updateScale();
    const observer = new ResizeObserver(updateScale);
    observer.observe(previewArea);
    return () => observer.disconnect();
  }, [fitCanvas, fitFullPage, page.layoutMode, page.canvasWidth, page.canvasHeight]);

  return <>
{designInPanel && <aside className="page-builder-left-dock" aria-label="Pages and blocks">
          <nav className="page-builder-left-rail" role="tablist" aria-label="Left panel">
            {([['pages','Pages',FileText],['insert','Insert',Puzzle],['settings','Page settings',FileCog],['code','Code',Code2]] as const).map(([key,label,Icon])=>
              <button key={key} type="button" role="tab" aria-selected={leftPanel===key}
                className={leftPanel===key?'active':''} title={label}
                onClick={()=>setLeftPanel(key)}><Icon size={19} aria-hidden="true"/><span>{label}</span></button>)}
          </nav>
          <div className="page-builder-left-content">
            {leftPanel==='pages'&&<PageStructurePanel app={structureApp} pages={pages} page={page}
              components={page.components} libraryComponents={libraryComponents} request={props.request} renderIcon={ribbon.renderPaletteIcon}
              selectedId={selectedId} selectionIds={selectionIds} openTabs={openBuilderTabs}
              onPickPage={structureApp && onSwitchPage ? apiName => {
                // Pages panel: one click = that page's DESIGN (Code closes). The Code panel opens code.
                // Unsaved code is kept (codeDraftStore) and shown again when Code opens.
                if (editorState.codeEditorTarget) editorState.setCodeEditorTarget(null);
                if (apiName !== page.apiName) onSwitchPage(apiName);
              } : undefined}
              onRenamePage={structureApp ? (apiName, label) => {
                // The page name lives on the page itself (like Page Properties), not in the layout draft:
                // saved now, as the old page bar did. Unsaved layout edits stay.
                const saved = pages.find(item => item.apiName === apiName)?.label ?? (apiName === page.apiName ? page.label : undefined);
                void props.onUpdatePageDetails(apiName, label, undefined, saved ?? label);
              } : undefined}
              onDeletePage={structureApp ? onDeletePage : undefined} onAddPage={structureApp ? onAddPage : undefined}
              deletingPages={props.appModeId ? pendingAppPageDeletes(props.appModeId) : undefined}
              onRestorePage={apiName => {
                if (!props.appModeId) return;
                restoreAppPage(props.appModeId, apiName);
                setRestoredTick(tick => tick + 1);
              }}
              onSelect={(id, mode) => {
                // In Code, a click on a component goes to its code (VB6); in Design it selects it.
                if (editorState.codeEditorTarget && !editorState.codeEditorTarget.componentId.startsWith('__module:')) {
                  setSelectedId(id); setSelectionIds([id]);
                  editorState.setCodeEditorTarget({ componentId: id });
                  return;
                }
                ribbon.selectComponent(id, mode); showComponentPanel();
              }}
              onRenameComponent={ribbon.renameComponent}
              onDeleteSelected={ribbon.removeSelected}
              deleteDisabled={!selected || ribbon.deleteBlockedByLock}
              onOpenTab={(multiPageId, tabId) => {
                setOpenBuilderTabs(old => ({ ...old, [multiPageId]: tabId }));
                setGroupEditId(''); setSelectionIds([tabId]); setSelectedRegion(null); setSelectedId(tabId);
                showComponentPanel();
              }}
              onAddTab={multiPageId => addMultiPageTab(multiPageId)}
              onAddPopup={tabId => { addLayerPopup(tabId); showComponentPanel(); }}
              onRenameTab={(tabId, name) => renameTab(tabId, name)}
              onDeleteTab={tabId => deleteTab(tabId)}
              onOpenCode={previewMode ? undefined : id => { setSelectedId(id); setSelectionIds([id]); editorState.setCodeEditorTarget({ componentId: id }); }} />}
            {leftPanel==='code'&&<CodeProjectPanel title={structureApp?.label || page.label || page.apiName}
              pages={structureApp ? appPagesOf(structureApp, pages) : [page]} open={codeOpen}
              onOpenPage={openPageCode}
              modules={codeApp ? codeModules : undefined}
              onOpenModule={name => editorState.setCodeEditorTarget({ componentId: '__module:' + name })}
              onAddModule={codeApp ? () => { const name = addAppModule(codeApp); if (name) editorState.setCodeEditorTarget({ componentId: '__module:' + name }); } : undefined} />}
            {/* Insert and Page settings keep their dock styling (same tiles and fields as before). */}
            {(leftPanel==='insert'||leftPanel==='settings')&&<div className="page-builder-design-dock page-builder-left-host">
              <section className="office-builder-ribbon page-builder-design-dock-ribbon" aria-label={leftPanel==='insert'?'Insert':'Page settings'}>
                <div className="office-ribbon-content page-builder-left-tab-content">
                  {leftPanel==='insert'?ribbon.insertRibbon:ribbon.pageSettingsPanel}
                </div>
              </section>
            </div>}
          </div>
        </aside>}
        <div className="page-preview-area" ref={pagePreviewAreaRef}>
          {!previewMode && page.layoutMode === 'free-canvas' && (() => {
            // Pages built with the old layers: every layer is drawn on top of the others now that
            // layers are gone. One click turns them into MultiPage tabs (layer n → tab n); Undo reverts.
            const loose = looseMultiPageTabs(page.components);
            const takenNames = () => new Set([...componentInstanceNames(page.components).values()].map(name => name.toLowerCase()));
            if (loose.length && !layeredComponents(page.components).length) {
              const taken = takenNames();
              const free = (base: string) => { let name = base; for (let n = 1; taken.has(name.toLowerCase()); n++) name = base.replace(/\d*$/, '') + n; taken.add(name.toLowerCase()); return name; };
              return <div className="page-layers-notice" role="alert">
                <span><strong>{loose.length} component{loose.length === 1 ? ' was' : 's were'} put straight into a MultiPage</strong> ({loose.map(item => item.label).join(', ')}), so {loose.length === 1 ? 'it fills' : 'they fill'} it and cannot be moved or resized.</span>
                <button type="button" className="btn btn-brand" onClick={() => {
                  applyPage({ ...page, components: repairLooseMultiPageTabs(page.components, () => free('smartcontainer1')) });
                  setSelectedId(''); setSelectionIds([]);
                }}>Fix: give each its own tab</button>
              </div>;
            }
            const layered = layeredComponents(page.components);
            if (!layered.length) return null;
            const count = new Set(layered.map(item => item.properties.pageLayer)).size;
            const taken = new Set([...componentInstanceNames(page.components).values()].map(name => name.toLowerCase()));
            const free = (base: string) => { let name = base; for (let n = 2; taken.has(name.toLowerCase()); n++) name = base + n; taken.add(name.toLowerCase()); return name; };
            return <div className="page-layers-notice" role="alert">
              <span><strong>This page still uses {count} old layers.</strong> They are all drawn on top of each other, so moving and clicking pick the wrong item.</span>
              <button type="button" className="btn btn-brand" onClick={() => {
                const multiPage = free('Screens');
                applyPage({ ...page, components: convertLayersToMultiPage(page.components, page,
                  { multiPage, tab: layer => free('Screen' + layer) }) });
                setSelectedId(''); setSelectionIds([]);
              }}>Convert to MultiPage tabs</button>
              <small>Layer 2 becomes tab 2 of "Screens"; SCREEN(page, 2) becomes SCREEN(page, Screens, 2). Undo brings it back; Save keeps it.</small>
            </div>;
          })()}
          {codeEditor && !previewMode && <div className="page-code-host">{codeEditor}</div>}
          <div className="page-stage" key={canvasRefreshKey}
            onPointerDownCapture={() => {
              if (previewMode) return;
              // Canvas drag/select calls preventDefault, which otherwise leaves the
              // previous ribbon input focused with a visible editing caret.
              // Blur only ribbon editors, never controls inside the canvas.
              const active = document.activeElement;
              if (active instanceof HTMLElement &&
                  active.closest('.office-builder-ribbon') &&
                  active.matches('input,textarea,select,[contenteditable="true"]')) {
                active.blur();
              }
            }}
            onClick={(event) => {
            if(suppressCanvasClickRef.current){suppressCanvasClickRef.current=false;return;}
            if(previewMode||event.ctrlKey||event.metaKey||event.shiftKey
              ||(event.target as HTMLElement).closest('.record-component,.canvas-drop-zone,button,input,select,textarea'))return;
            setSelectedId('');setSelectionIds([]);setGroupEditId('');
            setSelectedRegion(null);setRibbonTab('Add Block');setPageSettingsOpen(false);setActivePanel(null);
          }} onDragOver={previewMode ? undefined : (event) => event.preventDefault()}
             onDrop={previewMode ? undefined : (event) => handleDrop(event)}
             // Blank until the editor has this page's layout, so another layout never flashes.
             style={codeEditor && !previewMode ? { display: 'none' } : props.editorMode && !editorLayoutLoaded ? { visibility: 'hidden' } : undefined}>
            {previewMode && page.pageType !== 'Record Page' ? <div className="page-builder-live-runtime" aria-label="Compiled runtime preview of current draft">
              {previewBar}
              {/* Phone/Tablet Preview runs inside a device-sized screen that scrolls
                  on its own, like Chrome's device mode. SCREEN(...,popup) pages
                  open inside this screen (data-formula-screen-host). */}
              <PreviewDeviceFrame device={device} width={page.canvasWidth} height={page.canvasHeight} layoutVariant={page.layoutVariant}>
              {scriptPending ? <div className="records-message" role="status">Loading the server-built page…</div> :
              <LightningAppRuntime compiledPage={script?.plan ?? compiledPreview ?? undefined} compiledScript={script}
                appId={builderAppApiName || apps[0]?.apiName || 'Records'}
                pageApiName={page.apiName} previewPage={page}
                inScreenPage={page.pageType === 'In-Screen Page'}
                pageDefinitionCache={previewPageDefinitionCache.current}
                objects={objects} apps={apps} pages={pages} reports={reports}
                libraryComponents={libraryComponents} availableFlows={flows}
                formFactor={device} previewLayoutDevice={device}
                onNavigate={(route:AppRoute) => { window.open(appRoutePath(route),'_blank','noopener,noreferrer'); }}
                onLaunchFlow={onLaunchFlow} onStandaloneModeChange={() => {}} />}
              </PreviewDeviceFrame>
            </div> : withRecordPreviewRuntime(<div
              className={`record-preview ${page.layoutMode === 'free-canvas' ? 'free-canvas-preview' : page.pageType === 'Record Page' ? 'record-page-preview' : page.pageType === 'App Page' ? 'app-page-preview' : 'home-page-preview'} ${device === 'Phone' ? 'phone-preview' : device === 'Tablet' ? 'tablet-preview' : ''}`}
              style={{...(page.layoutMode === 'free-canvas' ? {
                width: page.canvasWidth * (fitCanvas ? fitScale : canvasZoom/100),
                height: page.canvasHeight * (fitCanvas ? fitScale : canvasZoom/100),
                minHeight: 0,
                overflow: 'hidden'
              } : page.layoutMode === 'template' && page.components.some(c => c.visible && c.properties?.standalonePresentation === true) ? standaloneTemplateCanvasStyle(page.canvasWidth, page.canvasHeight) : {}),backgroundColor:page.canvasFillColor??'#ffffff'}}
            >
              {page.layoutMode === 'free-canvas' ? <div
                className={`free-canvas-stage ${canvasSnap && !previewMode ? 'canvas-grid-on' : ''} ${!previewMode ? 'canvas-editing' : ''}`}
                style={{
                  width: page.canvasWidth,
                  height: page.canvasHeight,
                   backgroundColor:page.canvasFillColor??'#ffffff',
                   transform: (fitCanvas || canvasZoom!==100) ? `scale(${fitCanvas?fitScale:canvasZoom/100})` : undefined,
                  transformOrigin: 'top left',
                  // Editor chrome (move edges, selection frame) keeps its screen size at any zoom.
                  '--canvas-inverse-scale': String(1/Math.max(0.05,fitCanvas?fitScale:canvasZoom/100))
                } as React.CSSProperties}
                onPointerDown={!previewMode?startCanvasMarquee:undefined}
                onPointerMove={!previewMode?moveCanvasMarquee:undefined}
                onPointerUp={!previewMode?event=>endCanvasMarquee(event):undefined}
                onPointerCancel={!previewMode?event=>endCanvasMarquee(event,true):undefined}
              >
                {renderTopLevel()}
                {!previewMode&&<div ref={marqueeOverlayRef} className="canvas-selection-marquee" aria-hidden="true"/>}
                {!previewMode && selectedGroupBounds && selected && <div className="canvas-group-outline"
                  role="group" aria-label="Move or resize selected group" style={{
                    left:selectedGroupBounds.x,top:selectedGroupBounds.y,
                    width:selectedGroupBounds.width,height:selectedGroupBounds.height
                  }}
                  onPointerMove={moveCanvasGroupGesture}
                  onPointerUp={endCanvasGroupGesture}
                  onPointerCancel={event=>endCanvasGroupGesture(event,true)}
                  onClick={event=>event.stopPropagation()}>
                  <span className="canvas-group-selection-count" aria-hidden="true">{selectedGroupMembers.length} selected</span>
                  <button type="button" className="canvas-group-move-handle"
                    aria-label="Move grouped components" title="Drag to move grouped components"
                    onPointerDown={event=>startCanvasGroupGesture(event,'move')}
                    onClick={event=>event.stopPropagation()}><Move size={16}/></button>
                  {(['n','ne','e','se','s','sw','w','nw'] as const).map(edge=><button key={edge}
                    type="button" aria-label={`Resize grouped components ${edge}`}
                    className={`canvas-group-handle resize-${edge}`}
                    onPointerDown={event=>startCanvasGroupGesture(event,'resize',edge)}
                    onPointerMove={moveCanvasGroupGesture}
                    onPointerUp={endCanvasGroupGesture}
                    onPointerCancel={event=>endCanvasGroupGesture(event,true)}
                    onClick={event=>event.stopPropagation()}/>)}
                </div>}
                {!page.components.length && <div className="free-canvas-empty builder-empty-start"><strong>Your page is ready to design</strong><span>Choose a block or drag one from the library.</span><button type="button" className="btn btn-brand" onClick={() => { openAddBlocks(); setLeftPanel('insert'); }}><Plus size={15}/> Add a block</button></div>}
                {!previewMode && <><div ref={canvasGuideXRef} className="canvas-magnet-guide canvas-magnet-guide-x" aria-hidden="true" />
                  <div ref={canvasGuideYRef} className="canvas-magnet-guide canvas-magnet-guide-y" aria-hidden="true" /></>}
              </div> : <>
              {page.pageType === 'Record Page' ? <>
                <div className="record-preview-nav">
                  <div className="record-object-icon">{(targetObject?.label ?? page.targetObject).charAt(0)}</div>
                  <div><strong>{targetObject?.label ?? page.targetObject} preview</strong><small>{page.targetObject} · Recently Viewed</small></div>
                  <label>Preview record <select aria-label="Preview record" value={previewRecordId||String(previewRecord?.Id??'')}
                     onChange={event=>setPreviewRecordId(event.target.value)}>
                     {!previewRecords.length&&<option value="">No accessible records</option>}
                     {previewRecords.map(item=><option key={String(item.Id)} value={String(item.Id)}>
                       {formatRecordValue(item.Name??item.Id)}</option>)}
                   </select></label>
                </div>
                {page.components.some((component) => component.type === 'Highlights Panel' && component.visible) && <div className="record-highlight">{fields.slice(0, 5).map((field) => <div key={field.apiName}><small>{field.label}</small><strong>{previewFieldValue(field.apiName)}</strong></div>)}</div>}
                {page.components.some((component) => component.type === 'Tabs' && component.visible) && <div className="record-tabs">{stringList(page.components.find((component) => component.type === 'Tabs')?.properties.tabs, ['Related', 'Details', 'News']).map((tab, index) => <span className={index === 0 ? 'active' : ''} key={`${tab}-${index}`}>{tab}</span>)}</div>}
              </> : page.pageType === 'App Page' ? (!page.components.some(item=>item.properties?.standalonePresentation===true) && <div className="app-page-shell-header"><div className="record-object-icon"><Grid2X2 size={17} /></div><div><small>Lightning App</small><strong>{page.label}</strong></div></div>) : <div className="home-page-shell-header"><small>HOME</small><strong>{page.label}</strong><span>Your workspace overview</span></div>}
              {page.components.some(item=>item.properties?.standalonePresentation===true)
                ? <BuilderTemplatePreviewLayout page={page} phone={device==='Phone'}
                    header={renderRegion('header')} main={renderRegion('main')} sidebar={renderRegion('sidebar')}/>
                : <div className={`page-template-regions template-${template.id}`}>
                    {template.regions.includes('header') && renderRegion('header')}
                    <div className="page-template-content">
                      {renderRegion('main')}
                      {template.regions.includes('sidebar') && renderRegion('sidebar')}
                    </div>
                  </div>}
              </>}
            </div>)}
          </div>
          {designBars && <div className="page-builder-zoom-bar" role="group" aria-label="Layout and zoom">
            {/* Desktop / Tablet / Mobile / Custom (same layout tabs as before). */}
            <div className="page-builder-zoom-layouts">{ribbon.layoutTabs}</div>
            {page.layoutMode === 'free-canvas' && <>
            <i className="page-builder-zoom-sep" />
            <button type="button" aria-label="Zoom out" title="Zoom out"
              onClick={() => { const now = fitCanvas ? Math.round(fitScale * 100) : canvasZoom; setFitCanvas(false); setCanvasZoom(Math.max(20, now - 10)); }}><Minus size={15} /></button>
            <span className="page-builder-zoom-value">{fitCanvas ? Math.round(fitScale * 100) : canvasZoom}%</span>
            <button type="button" aria-label="Zoom in" title="Zoom in"
              onClick={() => { const now = fitCanvas ? Math.round(fitScale * 100) : canvasZoom; setFitCanvas(false); setCanvasZoom(Math.min(200, now + 10)); }}><Plus size={15} /></button>
            <i className="page-builder-zoom-sep" />
            <button type="button" aria-pressed={fitCanvas && fitFullPage} onClick={() => { setFitCanvas(true); setFitFullPage(true); }}><Maximize size={14} />Fit to screen</button>
            <button type="button" aria-pressed={fitCanvas && !fitFullPage} onClick={() => { setFitCanvas(true); setFitFullPage(false); }}><MoveHorizontal size={14} />Fit width</button>
            </>}
          </div>}
        </div>
        {/* Code mode: no property panel (the code gets the room); it comes back in Design. */}
        {designInPanel && !codeEditor && <aside className="pp-dock" aria-label="Properties">
          {(() => {
            const name = selected ? componentInstanceNames(page.components).get(selected.id) ?? selected.label ?? '' : page.label;
            const type = selected ? (selected.type.startsWith('Custom:')
              ? libraryComponents.find(item => item.apiName === selected.type.slice(7))?.label ?? selected.type.slice(7).replace(/^smart_/, '').replace(/_/g, ' ')
              : selected.type) : 'Select a component to edit it';
            const parts = ribbon.propertyPanelParts;
            return <PropertyPanel name={name + (selected && selectionIds.length > 1 ? ' +' + (selectionIds.length - 1) : '')}
              type={type} tab={rightView}
              onTab={next => {
                setRightView(next);
                if (ribbonTab !== 'Component Design 2') setRibbonTab('Component Design 2');
              }}
              design={parts.design} source={parts.source}
              info={parts.info} iconPicker={parts.iconPicker} pageSize={parts.pageSize} />;
          })()}
        </aside>}
    {appVersionsOpen && props.appModeId && <div className="modal-backdrop" role="presentation"
      onMouseDown={event => { if (event.target === event.currentTarget) setAppVersionsOpen(false); }}>
      <div className="modal app-versions-dialog" role="dialog" aria-modal="true" aria-labelledby="app-versions-dialog-title">
        <header className="app-versions-dialog-head">
          <h2 id="app-versions-dialog-title">{(apps.find(item => item.apiName === props.appModeId)?.label ?? props.appModeId) + ' versions'}</h2>
          <button type="button" className="btn btn-small" onClick={() => setAppVersionsOpen(false)}>Close</button>
        </header>
        <AppVersions appApiName={props.appModeId} request={props.request}
          pageLabel={apiName => pages.find(item => item.apiName === apiName)?.label ?? apiName}
          onRestore={onRestoreAppVersion ? async version => {
            const done = await onRestoreAppVersion(version);
            if (done) setAppVersionsOpen(false);
            return done;
          } : undefined} />
      </div>
    </div>}
  </>;
}
