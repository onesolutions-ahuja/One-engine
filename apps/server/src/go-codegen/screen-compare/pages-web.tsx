// The published app's own page code round its own components: the canvas, the
// templates and the rules for places, nesting and tabs are imported, not copied.
import * as React from 'react';
import ResponsivePageCanvas from '../../../../web/src/core/pages/PageRuntime/ResponsivePageCanvas';
import TemplatePageRuntimeLayout from '../../../../web/src/core/pages/TemplatePageRuntime/TemplatePageRuntimeLayout';
import { childrenOf, componentLayoutProps, isLayoutContainer, nestedCanvasStyle, pageAppearanceStyleKeys, pageAppearanceTarget,
  resolvePageComponentStyle } from '../../../../web/src/core/pages/TemplatePageRuntime/pageComponentLayout';
import { multiPageChildren } from '../../../../web/src/core/pages/PageRuntime/multiPageChildren';
import { isStandalonePagePresentation } from '../../../../web/src/core/pages/PageRuntime/pageRuntimePresentation';
import { componentFontStyle } from '../../../../web/src/core/components/Properties/fontChoices';
import { runtimeComponentLabel } from '../../../../web/src/core/pages/PageRuntime/smartComponentLabel';
import { registeredComponentAppearance, registeredComponentAppearanceClasses } from '../../../../web/src/core/components/RegisteredComponent/registeredComponentAppearance';

const none = () => {};

// One component exactly as a page places it: its frame, the page's appearance
// rules and the classes round it all change how it looks.
export function Case({ item, kids, props, component: Component }: any) {
  const type = `Custom:${item.type}`, own = item.properties, look = resolvePageComponentStyle(own, type, 'Desktop');
  const all = { ...own, ...componentLayoutProps(own, 'Desktop'), ...props, children: kids };
  return <div className="free-canvas-runtime-component" data-smart-frame="true"
    data-page-appearance={pageAppearanceTarget(type)} data-page-style={pageAppearanceStyleKeys(look)}
    style={{ left: item.x, top: item.y, width: item.w, height: item.h, ...look, ...componentFontStyle(own) } as any}>
    <div className={`registered-component metadrive-component-${item.type} ${registeredComponentAppearanceClasses(all)}`}
      style={{ ...registeredComponentAppearance(all), display: 'contents' }}><Component {...all}/></div></div>;
}
let api: any = null;
const reportApi = (list: any) => (api ??= { app: 'compare', list: () => Promise.resolve(list) });

export function Page({ page, library, rows, object, compile, reports }: any) {
  const canvas = page.layoutMode === 'free-canvas';
  const look = (item: any) => ({ 'data-page-appearance': pageAppearanceTarget(item.type),
    'data-page-style': pageAppearanceStyleKeys(resolvePageComponentStyle(item.properties, item.type, 'Desktop')) });
  const content = (item: any): any => {
    const type = item.type.slice('Custom:'.length), Component = library[type], records = item.properties.objectApiName ? rows : [];
    const kids = isLayoutContainer(item) ? childrenOf(page.components, item.id).filter((kid: any) => kid.visible) : [];
    const inside = isLayoutContainer(item)
      ? multiPageChildren(item, kids, kids.map((kid: any) => (canvas ? placed(kid, true) : flowing(kid))), page.components) : undefined;
    const props = { ...item.properties, ...componentLayoutProps(item.properties, 'Desktop'),
      ...(item.position ? { canvasFrameSized: true } : {}), label: runtimeComponentLabel(item, item.properties.label), properties: item.properties,
      objects: [object], records, record: records[0] ?? {}, pageState: {}, __formulaCode: { compile }, componentId: item.id, device: 'Desktop',
      children: inside, onAction: none, onNavigate: none,
      ...(type === 'smart_report_builder' ? { reportApi: reportApi(reports) } : {}) };
    return <div key={item.id} style={{ display: 'contents' }}><div
      className={`registered-component metadrive-component-${type} ${registeredComponentAppearanceClasses(props)}`}
      style={{ ...registeredComponentAppearance(props), display: 'contents' }}><Component {...props}/></div></div>;
  };
  const placed = (item: any, nested = false): any => item.visible && <div key={item.id}
    className={nested ? 'free-canvas-runtime-component nested-page-runtime' : 'free-canvas-runtime-component'}
    data-layout-component-id={item.id} data-font-scope={item.id} data-smart-frame="true" {...look(item)}
    style={{ ...(nested ? nestedCanvasStyle(page.components, item)
      : { left: item.position.x, top: item.position.y, width: item.position.width, height: item.position.height }),
      ...resolvePageComponentStyle(item.properties, item.type, 'Desktop'), ...componentFontStyle(item.properties) } as any}>{content(item)}</div>;
  const flowing = (item: any): any => item.visible && <div key={item.id} {...look(item)}
    style={{ ...resolvePageComponentStyle(item.properties, item.type, 'Desktop'),
      ...(item.properties.fillRegion === true ? { height: '100%', minHeight: 0 } : {}) } as any}>{content(item)}</div>;
  const roots = childrenOf(page.components, null);
  if (canvas) return <ResponsivePageCanvas page={page}>{roots.map((item: any) => placed(item))}</ResponsivePageCanvas>;
  const region = (name: string) => roots.filter((item: any) => (item.region ?? 'main') === name).map(flowing);
  const special = page.components.find((item: any) => item.properties.standalonePresentation === true);
  return <TemplatePageRuntimeLayout apiName={page.apiName} label={page.label} pageType={page.pageType} template={page.template}
    canvasFillColor={page.canvasFillColor} fullscreen={isStandalonePagePresentation(page)} phone={window.innerWidth < 600}
    layoutVariant={special?.properties.presentationLayout} header={region('header')} main={region('main')} sidebar={region('sidebar')}/>;
}
