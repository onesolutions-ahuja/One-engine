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
import { Grid2X2, Move, Plus } from 'lucide-react';
import { childrenOf } from '../../../../pages/TemplatePageRuntime/pageComponentLayout';
import PreviewDeviceFrame from '../../PreviewDeviceFrame';
import MultiPageBar from './MultiPageBar';
import { convertLayersToMultiPage, layeredComponents, looseMultiPageTabs, repairLooseMultiPageTabs } from '../../multiPageBuilder';
import { componentInstanceNames } from '../../../../../../../server/src/system-support/page-component-names';
import AppPageBar from './AppPageBar';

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
export default function PageCanvasStage({ ribbon, editorState, placement, props, components, canvasGestures, canvasRenderer, componentProperties, componentActions, onSwitchPage, onAddPage, onDeletePage, onRestoreAppVersion }: {
  ribbon: ReturnType<typeof createPageRibbon>;
  editorState: ReturnType<typeof usePageEditorState>;
  placement: ReturnType<typeof usePagePlacement>;
  props: PageBuilderProps;
  components: PageBuilderComponents;
  canvasGestures: ReturnType<typeof useCanvasGestures>;
  canvasRenderer: ReturnType<typeof createPageCanvasRenderer>;
  componentProperties: ReturnType<typeof usePageComponentProperties>;
  componentActions: { addMultiPageTab: (multiPageId: string) => void; renameTab: (tabId: string, name: string) => boolean; deleteTab: (tabId: string) => void };
  /** Switch to another page of the app (asks before discarding unsaved edits). */
  onSwitchPage?: (apiName: string) => void;
  /** Add an App page or a Popup to the app (bottom bar +). */
  onAddPage?: (type: 'App Page' | 'In-Screen Page', label: string) => void;
  /** Red X on the page bar: delete the open page permanently. */
  onDeletePage?: (apiName: string, next?: string) => void;
  onRestoreAppVersion?: (version: AppVersion) => Promise<boolean>;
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
    appVersionsOpen, setAppVersionsOpen,
  } = editorState;
  const { handleDrop } = placement;
  // Restoring a page marked for deletion only changes the app draft store: redraw the page bar.
  const [, setRestoredTick] = useState(0);
  const { page, apps, objects, pages, reports, libraryComponents, flows, onLaunchFlow } = props;
  const { LightningAppRuntime } = components;
  const {
    startCanvasMarquee, moveCanvasMarquee, endCanvasMarquee, moveCanvasGroupGesture,
    endCanvasGroupGesture, startCanvasGroupGesture,
  } = canvasGestures;
  const { renderPageComponent, renderRegion } = canvasRenderer;
  const { addMultiPageTab, renameTab, deleteTab } = componentActions;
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
{designInPanel && <aside className="page-builder-design-dock" aria-label="Page Builder panel">
          {/* Insert / Design / Actions / Page settings: an icon rail down the left of the panel. */}
          <div className="page-builder-design-dock-rail">{ribbonNavigation}</div>
          <div className="page-builder-design-dock-main">
            <div className="page-builder-design-dock-header">
              {ribbonComponentSelector}
            </div>
            {/* Reuse the shared ribbon editor and SQL-backed Design 2 slot matrix in the left dock. */}
            <section className="office-builder-ribbon page-builder-design-dock-ribbon" aria-label="Page Builder panel controls">
              {renderRibbonPanel()}
            </section>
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
             style={props.editorMode && !editorLayoutLoaded ? { visibility: 'hidden' } : undefined}>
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
                  transformOrigin: 'top left'
                }}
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
                {!page.components.length && <div className="free-canvas-empty builder-empty-start"><strong>Your page is ready to design</strong><span>Choose a block or drag one from the library.</span><button type="button" className="btn btn-brand" onClick={() => openAddBlocks()}><Plus size={15}/> Add a block</button></div>}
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
          <div className="page-builder-bottom-bars">
            {designBars && <MultiPageBar components={page.components} selectedId={selectedId} remembered={openBuilderTabs}
              layouts={ribbon.layoutTabs}
              onOpen={(multiPageId, tabId) => {
                setOpenBuilderTabs(old => ({ ...old, [multiPageId]: tabId }));
                setGroupEditId(''); setSelectionIds([tabId]); setSelectedRegion(null); setSelectedId(tabId);
              }}
              onAdd={multiPageId => addMultiPageTab(multiPageId)}
              onRename={(tabId, name) => renameTab(tabId, name)}
              onDelete={tabId => deleteTab(tabId)} />}
            {onSwitchPage && ['App Page', 'Home Page', 'In-Screen Page'].includes(page.pageType) && (() => {
              const app = apps.find(item => item.apiName === builderAppApiName)
                ?? apps.find(item => item.navigationPageApiNames?.includes(page.apiName));
              return app ? <AppPageBar app={app} pages={pages} current={page.apiName} onPick={onSwitchPage} onAdd={onAddPage}
                onRename={label => {
                  // The page name lives on the page itself (like Page Properties), not in the layout draft:
                  // save it now so the bar and the app show the new name. Unsaved layout edits stay.
                  const saved = pages.find(item => item.apiName === page.apiName)?.label ?? page.label;
                  void props.onUpdatePageDetails(page.apiName, label, undefined, saved);
                }} onDelete={onDeletePage}
                deleting={pendingAppPageDeletes(props.appModeId)}
                onRestore={apiName => {
                  if (!props.appModeId) return;
                  restoreAppPage(props.appModeId, apiName);
                  setRestoredTick(tick => tick + 1);
                }} /> : null;
            })()}
          </div>
        </div>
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
