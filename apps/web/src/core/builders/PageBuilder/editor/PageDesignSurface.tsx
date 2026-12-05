import BuilderTemplatePreviewLayout from '../../TemplatePreview/BuilderTemplatePreviewLayout';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { childrenOf } from '../../../pages/TemplatePageRuntime/pageComponentLayout';
import { createPageCanvasRenderer } from './canvas/createPageCanvasRenderer';
import { createPageRibbon } from './ribbon/createPageRibbon';
import type { PageBuilderProps, PageBuilderComponents } from './PageBuilderTypes';
import PageEditorToolbar from './ribbon/PageEditorToolbar';
import PageCanvasStage from './canvas/PageCanvasStage';
import type { usePageEditorState } from './usePageEditorState';
import type { usePageComponentProperties } from './inspector/usePageComponentProperties';
import type { usePagePalette } from './ribbon/usePagePalette';
import type { usePageLayoutActions } from './management/usePageLayoutActions';
import type { useCanvasGestures } from './canvas/useCanvasGestures';
import type { usePageComponentActions } from './usePageComponentActions';
import type { usePageManagement } from './management/usePageManagement';
import type { usePagePlacement } from './canvas/usePagePlacement';
import { findRegisteredComponent } from '../../../components/Registry/componentRegistryLookup';
import { appPagesOf } from './canvas/AppPageBar';
import { pageAppsWithPopups } from '../pageAppMembership';
import { loadScreenTargets } from '../screenTargets';
import PanelErrorBoundary from './PanelErrorBoundary';

const loadInspector = () => import('./inspector/PagePropertyInspector');
const loadCodeEditor = () => import('../codeEditor/PageCodeEditor');
const PagePropertyInspector = React.lazy(loadInspector);
const PageCodeEditor = React.lazy(loadCodeEditor);

interface PageDesignSurfaceProps {
  props: PageBuilderProps;
  components: PageBuilderComponents;
  editorState: ReturnType<typeof usePageEditorState>;
  componentProperties: ReturnType<typeof usePageComponentProperties>;
  palette: ReturnType<typeof usePagePalette>;
  layoutActions: ReturnType<typeof usePageLayoutActions>;
  canvasGestures: ReturnType<typeof useCanvasGestures>;
  componentActions: ReturnType<typeof usePageComponentActions>;
  management: ReturnType<typeof usePageManagement>;
  placement: ReturnType<typeof usePagePlacement>;
}

export default function PageDesignSurface({
  props, components, editorState, componentProperties, palette, layoutActions,
  canvasGestures, componentActions, management, placement,
}: PageDesignSurfaceProps) {
  const { page, editorMode } = props;
  // Fetch the panels' code as soon as the builder opens: a deploy later in the session removes
  // these files' old names, and opening Code or Properties then would fail (audit F2).
  React.useEffect(() => { if (editorMode) { void loadInspector().catch(() => undefined); void loadCodeEditor().catch(() => undefined); } }, [editorMode]);
  const { externalPreviewTarget, device, activePanel, componentPanelWidth } = editorState;
  const canvasRenderer = createPageCanvasRenderer(editorState, props, componentProperties, canvasGestures, placement, componentActions, layoutActions, components);
  const ribbon = createPageRibbon(editorState, layoutActions, props, componentProperties, componentActions, management, palette);
  const { renderPageComponent } = canvasRenderer;
  const { designInPanel } = ribbon;
  // The Code Editor's Page box lists this app's pages (App Builder), else only this page.
  const codeEditorApp = ['App Page', 'Home Page', 'In-Screen Page'].includes(page.pageType)
    ? props.apps.find(item => item.apiName === editorState.builderAppApiName)
      ?? props.apps.find(item => item.navigationPageApiNames?.includes(page.apiName))
    : undefined;
  const codeEditorElement = editorState.codeEditorTarget && !editorState.previewMode ? <PanelErrorBoundary name="Code Editor"><React.Suspense fallback={null}><PageCodeEditor
    page={page} pages={props.pages} objects={props.objects} flows={props.flows}
    pageChoices={codeEditorApp ? appPagesOf(codeEditorApp, props.pages) : [page]}
    eventDefinitions={component => component.type.startsWith('Custom:')
      ? findRegisteredComponent(props.libraryComponents, component.type.slice(7), 'page')?.eventDefinitions ?? [] : []}
    start={editorState.codeEditorTarget!}
    onSelectComponent={id => { editorState.setSelectedId(id); editorState.setSelectionIds([id]); }}
    loadScreenTargets={name => loadScreenTargets(props.request, name)}
    screenApps={() => {
      const pageApps = pageAppsWithPopups(props.apps, props.pages);
      return { current: props.appModeId || pageApps.get(page.apiName)?.[0],
        apps: props.apps.map(app => ({ apiName: app.apiName, label: app.label })), pageApps };
    }}
    homePageOf={app => props.apps.find(item => item.apiName === app)?.homePageApiName}
    onOpen={target => editorState.setCodeEditorTarget(target)}
    onSave={async components => {
      const next = { ...page, components: components as typeof page.components };
      editorState.applyPage(next);
      return await management.savePage(undefined, next) ?? false;
    }}
    app={codeEditorApp?.apiName} appModeId={props.appModeId} request={props.request}
    onApply={components => editorState.applyPage({ ...page, components: components as typeof page.components })}
    onClose={() => editorState.setCodeEditorTarget(null)} /></React.Suspense></PanelErrorBoundary> : undefined;
  return <>
        {externalPreviewTarget && createPortal(
          <div className="external-page-preview">
            <div className={`external-preview-viewport ${device.toLowerCase()}`}>
              <div className={`record-preview ${page.layoutMode === 'free-canvas' ? 'free-canvas-preview' : 'record-page-preview'} ${device === 'Phone' ? 'phone-preview' : device === 'Tablet' ? 'tablet-preview' : ''}`}>
                {page.layoutMode === 'free-canvas'
                  ? <div className="free-canvas-stage" style={{ width: page.canvasWidth, height: page.canvasHeight, position: 'relative' }}>
                      {childrenOf(page.components, null).map((component) => renderPageComponent(component, page.components.findIndex((item) => item.id === component.id), true, true))}
                    </div>
                  : <BuilderTemplatePreviewLayout page={page} phone={device==='Phone'}
                      header={childrenOf(page.components,null).filter(item=>(item.region??'main')==='header').map((item,index)=>renderPageComponent(item,index,true,true))}
                      main={childrenOf(page.components,null).filter(item=>(item.region??'main')==='main').map((item,index)=>renderPageComponent(item,index,true,true))}
                      sidebar={childrenOf(page.components,null).filter(item=>item.region==='sidebar').map((item,index)=>renderPageComponent(item,index,true,true))}/>}
              </div>
            </div>
          </div>,
          externalPreviewTarget
        )}
        {editorMode && <>
        <PanelErrorBoundary name="Ribbon"><PageEditorToolbar editorState={editorState} ribbon={ribbon} props={props} componentProperties={componentProperties} /></PanelErrorBoundary>

        <div className={`page-builder-layout canvas-unified-builder reference-builder-layout ${page.layoutMode === 'free-canvas' ? 'modern-canvas-builder' : ''} ${activePanel === null ? 'unified-panel-collapsed' : ''} ${designInPanel ? 'has-design-dock' : ''}`}
          style={{ '--component-panel-width': `${componentPanelWidth}px` } as React.CSSProperties}>
        <PanelErrorBoundary name="Canvas"><PageCanvasStage ribbon={ribbon} editorState={editorState} placement={placement} props={props} components={components} canvasGestures={canvasGestures} canvasRenderer={canvasRenderer} componentProperties={componentProperties} componentActions={componentActions} onSwitchPage={layoutActions.selectSavedPage} onAddPage={management.addAppPage} onDeletePage={management.deletePagePermanently} onRestoreAppVersion={management.restoreAppVersionHere} codeEditor={codeEditorElement} /></PanelErrorBoundary>
  {editorState.ribbonPropertyHost && <PanelErrorBoundary name="Properties"><React.Suspense fallback={null}><PagePropertyInspector editorState={editorState} props={props} placement={placement} components={components} componentProperties={componentProperties} ribbon={ribbon} componentActions={componentActions} /></React.Suspense></PanelErrorBoundary>}
        </div>
        </>}
  </>;
}
