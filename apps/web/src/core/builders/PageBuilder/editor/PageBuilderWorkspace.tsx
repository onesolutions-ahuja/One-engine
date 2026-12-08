import { PageFormulaScope } from '../../../components/RegisteredComponent/PageFormulaScope';
import * as React from 'react';

import { usePageEditorState } from './usePageEditorState';
import { usePageComponentProperties } from './inspector/usePageComponentProperties';
import { usePagePalette } from './ribbon/usePagePalette';
import { usePageLayoutActions } from './management/usePageLayoutActions';
import { useCanvasGestures } from './canvas/useCanvasGestures';
import { usePageComponentActions } from './usePageComponentActions';
import { usePageManagement } from './management/usePageManagement';
import { usePagePlacement } from './canvas/usePagePlacement';
import type { PageBuilderProps, PageBuilderComponents } from './PageBuilderTypes';
import PageRecordControls from './inspector/PageRecordControls';
import PageManagerView from './management/PageManagerView';
import PageManagerDialogs from './management/PageManagerDialogs';

const PageDesignSurface = React.lazy(() => import('./PageDesignSurface'));

export function createPageBuilder(components: PageBuilderComponents) {
  return function PageBuilder(props: PageBuilderProps) {
    const editorState = usePageEditorState(props);
    const componentProperties = usePageComponentProperties(props, editorState);
    const palette = usePagePalette(props, editorState);
    const layoutActions = usePageLayoutActions(props, editorState, componentProperties);
    const canvasGestures = useCanvasGestures(editorState, props, componentProperties);
    const componentActions = usePageComponentActions(props, editorState, componentProperties, layoutActions);
    const management = usePageManagement(props, editorState, layoutActions);
    const placement = usePagePlacement(editorState, props, componentActions);
    const { page, libraryComponents, editorMode } = props;
    const { isPhoneBuilder, previewMode, externalPreviewTarget } = editorState;

    return (
      <PageFormulaScope key={page?.apiName} components={page?.components} catalog={libraryComponents}><div className={`builder-page ${editorMode ? "builder-editor-mode" : "builder-list-mode"} ${isPhoneBuilder ? 'builder-phone-read-mode' : ''} ${previewMode ? 'builder-interactive-preview' : ''}`}>
        <PageRecordControls props={props} editorState={editorState} />
        {editorMode && isPhoneBuilder && <p className="builder-phone-guidance" role="status">
          Phone preview: tap a component to edit its properties. Drag-and-drop and canvas positioning are available on tablet and desktop.
        </p>}
        <PageManagerView props={props} editorState={editorState} management={management} layoutActions={layoutActions} />
        {(editorMode || externalPreviewTarget) && <React.Suspense fallback={<p role="status">Loading page editor…</p>}>
          <PageDesignSurface props={props} components={components} editorState={editorState}
            componentProperties={componentProperties} palette={palette} layoutActions={layoutActions}
            canvasGestures={canvasGestures} componentActions={componentActions} management={management}
            placement={placement} />
        </React.Suspense>}
        <PageManagerDialogs props={props} editorState={editorState} management={management} />
        {/* Publish: everything waits (no clicks) until it has finished; then one message says the result. */}
        {management.publishing && <div role="alertdialog" aria-modal="true" aria-busy="true" aria-label="Publishing"
          style={{position:'fixed',inset:0,zIndex:10000,display:'flex',alignItems:'center',justifyContent:'center',
            background:'rgba(255,255,255,0.6)',cursor:'wait'}}>
          <style>{'@keyframes publish-spin{to{transform:rotate(360deg)}}'}</style>
          <div style={{display:'flex',alignItems:'center',gap:12,padding:'16px 24px',borderRadius:8,
            background:'#fff',boxShadow:'0 4px 24px rgba(0,0,0,0.15)',fontSize:15}}>
            <span style={{width:22,height:22,border:'3px solid #d0d5dd',borderTopColor:'#1a73e8',borderRadius:'50%',
              animation:'publish-spin 0.8s linear infinite'}}/>
            Publishing… please wait
          </div>
        </div>}
      </div></PageFormulaScope>
    );
  };
}
