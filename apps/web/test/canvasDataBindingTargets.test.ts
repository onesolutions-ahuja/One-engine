import {originalMigration} from './helpers/originalMigration.mjs';
import { readPageBuilderModules } from './helpers/builderSources.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readCanvasBinding,writeCanvasBinding} from '../src/core/builders/PageBuilder/canvasDataBindingTargets';

const source=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');
test('editing a static tab caption upgrades legacy arrays to stable editable identities',()=>{
 const original={tabs:['Home','Offers','Settings'],tabCount:3};
 const target={propertyKey:'tabCaptionFormula',itemIndex:1};
 const edited=writeCanvasBinding(original,target,'=@OfferName');
 assert.deepEqual(original.tabs,['Home','Offers','Settings']);
 assert.equal(readCanvasBinding(edited,target),'=@OfferName');
 const tabs=edited.tabs as Array<{id:string;label:string}>;
 assert.deepEqual(tabs.map(t=>t.id),['static-tab-0','static-tab-1','static-tab-2']);
 const reordered={...edited,tabs:[tabs[2],tabs[1],tabs[0]]};
 assert.equal(readCanvasBinding(reordered,{propertyKey:'tabCaptionFormula',itemId:'static-tab-1'}),'=@OfferName');
});
test('generated tabs are persisted only when authored, and direct fields retain original metadata keys',()=>{
 const props={tabCount:4,label:'All'};
 assert.equal(readCanvasBinding(props,{propertyKey:'tabCaptionFormula',itemIndex:0}),'All');
 const edited=writeCanvasBinding(props,{propertyKey:'tabCaptionFormula',itemIndex:2},'=@Category');
 assert.equal((edited.tabs as unknown[]).length,4);
 assert.equal(readCanvasBinding(edited,{propertyKey:'tabCaptionFormula',itemIndex:2}),'=@Category');
 assert.deepEqual(props,{tabCount:4,label:'All'});
 const image=writeCanvasBinding({imageSource:'@Old'}, {propertyKey:'imageSource'}, '@New');
 assert.deepEqual(image,{imageSource:'@New',imageSourceMode:'field'});
 assert.equal(readCanvasBinding({placeholder:'@Search'}, {propertyKey:'label'},'placeholder'),'@Search');
});
test('stale tab binding ids never redirect an edit to another tab',()=>{
 const original={tabs:[{id:'a',label:'First'},{id:'b',label:'Second'}]};
 const stale={propertyKey:'tabCaptionFormula',itemId:'deleted',itemIndex:0};
 assert.equal(readCanvasBinding(original,stale),'');
 assert.deepEqual(writeCanvasBinding(original,stale,'Wrong'),original);
});
test('one builder-only overlay routes selected icons to SQL-approved expressions',()=>{
 const icons=source('../src/core/builders/PageBuilder/CanvasDataBindingIcons.tsx');
 const builder=readPageBuilderModules();
 const ribbon=source('../src/core/builders/PageBuilder/SmartRibbon.tsx');
 const sql=originalMigration('20271113-canvas-formula-binding-icons.sql');
 const cart=source('../src/component-libraries/smart_cart/SmartCart.jsx');
 const runtime=source('../src/component-libraries/smart/shared/SmartRuntime.jsx');
 assert.match(icons,/p\.tab==='Data'&&p\.components\.includes\(api\)/);
 assert.match(icons,/p\.id!=='collectionFormula'/);
 assert.match(ribbon,/aria-label="Select items source formula"/);
 assert.match(ribbon,/setSelectedDataField\('collectionFormula'\)/);
 assert.match(icons,/onPointerDown=\{event=>event\.stopPropagation\(\)\}/);
 assert.match(builder,/!previewMode&&!libraryPreview&&selectedId===component\.id/);
 // The Data tab is retired: field icons feed the always-visible topbar Formula Bar.
 assert.match(builder,/tab==='Component Data'\)tab='Component Design 2'/);
 assert.match(builder,/dataRibbon\('formulaBar'\)/);
 assert.match(builder,/data-component-id=\{libraryPreview \? undefined : component\.id\}/);
 assert.match(builder,/canvasBinding=\{canvasBinding\}/);
 assert.match(builder,/const smartRibbonElement =/);
 assert.match(ribbon,/canvasBinding\?\.requestId/);
 assert.match(ribbon,/querySelector<HTMLInputElement>\('\.smart-formula input'\)\?\.focus\(\)/);
 assert.doesNotMatch(ribbon,/<div className="smart-data-sections">/);
 for(const key of ['cartSupportingSource','cartColumn1Header','subtotalLabel',
  'lookupValueFormula','selectedDate','tabCaptionFormula'])assert.ok(sql.includes("'"+key+"'"));
 for(const attr of ['"label"','"imageSource"','"totalLabel"','"totalValue"'])
  assert.ok(cart.includes('data-md-bind={p.builderPreview?'+attr+':undefined}'),attr);
 for(const attr of ['"selectedDate"','"label lookupValueFormula"'])
  assert.ok(runtime.includes('data-md-bind={p.builderPreview?'+attr+':undefined}'),attr);
 assert.ok(runtime.includes('data-md-bind={p.builderPreview&&p.collectionFormula?'));

});

test('every Smart binding icon is field-anchored, never positioned in an arbitrary bottom grid',()=>{
 const icons=source('../src/core/builders/PageBuilder/CanvasDataBindingIcons.tsx');
 const css=source('../src/core/builders/PageBuilder/CanvasDataBindingIcons.css');
 const runtime=source('../src/component-libraries/smart/shared/SmartRuntime.jsx');
 assert.match(icons,/querySelectorAll<HTMLElement>\('\[data-md-bind\]'\)/);
 assert.match(icons,/const clipped=clipRect\(element,host\)/);
 assert.match(icons,/const anchor=clipped\?/);
 assert.match(icons,/available\.set\(key,/);
 assert.doesNotMatch(icons,/if\(!clipped\)continue/);
 assert.match(icons,/const selected=new Set<string>\(\)/);
 assert.match(icons,/propertyKey==='tabCaptionFormula'/);
 assert.match(icons,/return null; \/\/ Never manufacture a grid/);
 assert.doesNotMatch(icons,/is-fallback|unrendered:|const missing=|missing\.forEach/);
 assert.match(source('../src/core/builders/PageBuilder/canvasDataBindingTargets.ts'),/smart_tabs:\{tabCaptionFormula:'Tab caption'/);
 assert.match(source('../src/core/builders/PageBuilder/canvasDataBindingTargets.ts'),/smart_cart:\{label:'Cart title',collectionFormula:'Cart items source'/);
 assert.match(css,/\.builder-page \.record-component\.selected/);
 assert.doesNotMatch(css,/\.modern-canvas-builder .*\.canvas-data-icon-button/);
 assert.match(runtime,/p\.builderPreview&&p\.collectionFormula&&\(dynamic\|\|hasCollection\)/);
 assert.match(runtime,/dynamic\|\|hasCollection\?"textSource":"tabCaptionFormula"/);
});

test('data icons: centred on boxes, zoom-safe, pointer cursor, green when active',()=>{
 const icons=source('../src/core/builders/PageBuilder/CanvasDataBindingIcons.tsx');
 const css=source('../src/core/builders/PageBuilder/CanvasDataBindingIcons.css');
 const handles=source('../src/core/builders/PageBuilder/SmartCanvasHandles.css');
 const runtime=source('../src/component-libraries/smart/shared/SmartRuntime.jsx');
 // Zoom-safe: icons are placed in screen pixels in a page-level layer (same 22px at any zoom).
 assert.match(icons,/className="canvas-data-icon-layer"/);
 assert.match(css,/\.canvas-data-icon-layer\{position:fixed/);
 assert.match(icons,/\{x:centreX\+step,y:middle\}/);
 assert.match(icons,/draggable=\{false\}/);
 assert.match(icons,/resize\.observe\(element\)/);
 assert.match(css,/is-active[\s\S]*?background:#22c55e/);
 assert.match(css,/cursor:pointer!important/);
 assert.match(handles,/:not\(\.free-canvas-move-edge\):not\(\.canvas-data-bindings\)/);
 assert.match(runtime,/!String\(p\.imageSource\?\?p\.src\?\?""\)\.trim\(\)/);
});


test('compact text and dense Cart expose a portal picker without increasing component size',()=>{
 const icons=source('../src/core/builders/PageBuilder/CanvasDataBindingIcons.tsx');
 const css=source('../src/core/builders/PageBuilder/CanvasDataBindingIcons.css');
 // Every metadata-approved expression remains selectable even if its visual
 // anchor is clipped, has zero height, or cannot fit a 22px direct icon.
 assert.match(icons,/const available=new Map<string,BindingEntry>\(\)/);
 assert.match(icons,/if\(propertyKey!=='tabCaptionFormula'\)/);
 assert.match(icons,/remaining=\[\.\.\.available\.values\(\)\]\.filter/);
 assert.match(icons,/if\(selected\.has\(key\)\|\|!anchor\)return/);
 // The overflow button sits outside the shape, so no icon has to make room for it.
 assert.match(icons,/roomRight\?hostRect\.right\+12/);
 assert.match(icons,/createPortal\(/);
 assert.match(icons,/document\.body/);
 assert.match(icons,/aria-label="Search data fields"/);
 assert.match(icons,/overflow\.filter\(target=>/);
 assert.match(icons,/maxHeight:panelHeight/);
 assert.match(icons,/onChoose\(\{propertyKey:target\.propertyKey,itemIndex:target\.itemIndex/);
 assert.match(icons,/window\.addEventListener\('scroll',schedule,true\)/);
 assert.match(css,/\.canvas-data-overflow-trigger\{/);
 assert.match(css,/\.canvas-data-overflow-list\{overflow-y:auto/);
 assert.match(css,/\.canvas-data-overflow-panel\{/);
 // The browser portal must not alter published components or their dimensions.
 assert.doesNotMatch(css,/\.smart-cart\s*\{/);
 assert.doesNotMatch(css,/\.smart-display-text\s*\{/);
});
