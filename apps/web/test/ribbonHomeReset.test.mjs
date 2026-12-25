import {originalMigration} from './helpers/originalMigration.mjs';
import { readPageBuilderModules } from './helpers/builderSources.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=path=>readFileSync(new URL(path,import.meta.url),'utf8');
test('additive SQL migration removes only non-Home shared entries and migrates Acetill Cart without deleting values',()=>{
 const sql=originalMigration('20270123-ribbon-home-reset-acetill-cart.sql');
 assert.match(sql,/DELETE FROM md_builder_shared_properties WHERE tab <> 'Home'/);
 assert.doesNotMatch(sql,/DELETE FROM md_page_component_properties|DELETE FROM md_lightning_page_node_properties/);
 assert.match(sql,/UPDATE md_page_components c SET component_api='acetill_cart'/);
 assert.match(sql,/UPDATE md_lightning_page_nodes n SET component_type='Custom:acetill_cart'/);
 assert.match(sql,/UPDATE md_page_layout_version_nodes n SET component_type='Custom:acetill_cart'/);
 assert.match(sql,/p.api_name IN \('AcetillSale','AcetillCheckout'\)/);
});
test.skip('[retired: tests a component that was removed] Acetill owns its renderer identity and a separate version-3 package',()=>{
 const d=JSON.parse(src('../src/component-libraries/acetill_cart/component.json'));
 const v3=src('../../acetill/sql/register-v3.sql');
 assert.equal(d.apiName,'acetill_cart');
 assert.deepEqual(d.propertyDefinitions,[]);
 const privateRenderer=src('../src/component-libraries/acetill_cart/AcetillCart.jsx');
 assert.match(privateRenderer,/shared\/primitives\/ShoppingCart\/ShoppingCart/);
 assert.doesNotMatch(privateRenderer,/ui_cart\/UneCart/);
 assert.match(v3,/one-bundled:acetill_cart/);
 assert.match(v3,/AcetillSale','acetill_cart'/);
 assert.match(v3,/AcetillCheckout','acetill_cart'/);
 assert.doesNotMatch(v3,/'ui_cart'/);
 const v4=src('../../acetill/sql/register-v4.sql');
 for(const name of ['acetill_input','acetill_search','acetill_item_grid','acetill_cart','acetill_button'])
  assert.ok(v4.includes(name),name);
 assert.doesNotMatch(v4,/'ui_input'|'ui_search'|'ui_item_grid'|'ui_cart'|'ui_button'/);
});

test('Device layout moves to Page Details without losing version controls or SQL metadata',()=>{
 const sql=originalMigration('20270203-page-layout-ribbon-consolidation.sql');
 const ui=src('../src/core/builders/PageBuilder/editor/ribbon/createPageRibbon.tsx');
 const css=src('../src/core/builders/PageBuilder/PageBuilderRibbonBlueprint.css');
 const details=src('../src/core/builders/PageBuilder/PageDetailsDialog.tsx');
 const move=originalMigration('20270309-page-device-layout-page-properties.sql');
 assert.match(sql,/property_key IN \('deviceLayout','selectVersion'\)/);
 assert.match(sql,/section_group='Page'/);
 assert.match(sql,/section_group IN \('Device','Version'\)/);
 assert.doesNotMatch(sql,/DELETE FROM md_builder_shared_properties|UPDATE md_page_components|DELETE FROM md_page_components/);
 assert.doesNotMatch(ui,/case 'pageName'/);
 assert.doesNotMatch(ui,/case 'deviceLayout'/);
 assert.match(details,/aria-label="Device layout to design"/);
 assert.match(move,/section_group='Page Properties'/);
 assert.match(ui,/case 'selectVersion'/);
 assert.match(ui,/aria-label=\{showLayoutHistory\?'Refresh versions':'Load versions'\}/);
 assert.match(ui,/restoreLayoutVersion\(selectedHistoryVersion\)/);
 assert.match(ui,/office-ribbon-version-controls/);
 assert.match(css,/--page-ribbon-bg:#f4f5f7/);
 assert.match(css,/>\.smart-ribbon\s*\{\s*background:var\(--page-ribbon-bg\)!important/);
 assert.match(css,/une-sql-home-group\[data-shared-group="Page"\]/);
});

test('Quick Access keeps Preview and Exit while collapsing the interactive ribbon',()=>{
 const ui=readPageBuilderModules();
 const polish=src('../src/core/builders/PageBuilder/PageBuilderRibbonPolish.css');
 assert.ok(ui.includes("case 'preview':return <button"));
 assert.ok(ui.includes("case 'exitPreview':return <button"));
 assert.ok(ui.includes("setRibbonTab('Preview');setPreviewMode(true)"));
 assert.ok(ui.includes('is-interactive-preview'));
 assert.ok(polish.includes('.office-builder-ribbon.is-interactive-preview #page-builder-tab-content'));
 assert.ok(polish.includes('.builder-page.builder-interactive-preview .record-component-head'));
});
test('Conditional Visibility and Canvas Tools are direct ribbon sections',()=>{
 const ui=src('../src/core/builders/PageBuilder/editor/ribbon/createPageRibbon.tsx');
 const advanced=src('../src/core/builders/PageBuilder/PageBuilderAdvancedRibbon.tsx');
 // Conditional Visibility lives in the Design panel (page-builder-conditional-section).
 assert.ok(ui.includes('page-builder-conditional-section'));
 assert.ok(ui.includes('onClick={openVisibilityEditor}'));
 assert.ok(!ui.includes("ribbonTab==='Arrange' && <ArrangeRibbon"));
 assert.ok(ui.includes('const canvasArrangeProps:ArrangeRibbonProps='));
 assert.ok(ui.includes('onAlign:alignSelected,')&&ui.includes('onDistribute:distributeSelected,'));
 assert.ok(ui.includes('onGroup:wrapSelectedInContainer,')&&ui.includes('onUngroup:ungroupSelected,'));
 assert.ok(ui.includes('design2Arrange={canvasArrangeProps}'));
 assert.ok(ui.includes('design2Arrange={canvasArrangeProps}'));
 assert.ok(advanced.includes('page-builder-canvas-ribbon-group'));
 for(const feature of ["key:'visibility'","key:'canvas'","key:'preview'"])assert.ok(!advanced.includes(feature),feature);
 assert.ok(!ui.includes("advancedEditor==='visibility'"));
 assert.ok(!ui.includes("advancedEditor==='canvas'"));
});
