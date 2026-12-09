import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const runtime=read('../src/component-libraries/smart/shared/SmartRuntime.jsx');

test('Card Grid and ID Card cards never follow the resized component frame',()=>{
 // No measured viewport and no fr / percentage tracks: a card body (and so its
 // image, header and X/Y-placed fields) keeps its size when the component is resized.
 assert.doesNotMatch(runtime,/gridViewportHeight|measureGridViewport/);
 // Fixed card size; only the runtime's extra screen width (--md-grow-x, 0 in the builder) is shared out.
 assert.match(runtime,/gridTemplateColumns:"repeat\("\+columns\+",calc\("\+cardWidth\+"px \+ var\(--md-grow-x, 0px\) \/ "\+columns\+"\)\)"/);
 assert.match(runtime,/gridAutoRows:cardHeight\+"px"/);
 const grid=runtime.slice(runtime.indexOf('else if(isGridKind(name)){'),runtime.indexOf('{previewRows.map('));
 assert.doesNotMatch(grid,/1fr|calc\(\(100%/);
 // Authored Card height / width still win over the default.
 // (the width and height come from the shared SmartResolvedProperties functions, which the Page Builder also uses to save them)
 assert.match(runtime,/const cardWidth=gridCardWidth\(p,name\);/);
 assert.match(runtime,/const cardHeight=gridCardHeight\(p,name\);/);
 const shared=read('../src/component-libraries/smart/shared/SmartResolvedProperties.mjs');
 assert.match(shared,/isTyped\(p\.cardBodyWidth\)\)return number\(p\.cardBodyWidth/);
 assert.match(shared,/isTyped\(p\.cardBodyHeight\)\)return number\(p\.cardBodyHeight/);
});

test('default card size is derived from each component\'s default footprint',()=>{
 const match=read('../src/component-libraries/smart/shared/SmartResolvedProperties.mjs').match(/export const gridCardFootprint=(\{[^;]+\});/);
 assert.ok(match,'gridCardFootprint must be declared');
 const footprint=Function('return '+match[1])();
 for(const api of ['smart_card_grid','smart_id_card']){
  const {resize}=JSON.parse(read('../src/component-libraries/'+api+'/component.json'));
  assert.deepEqual(footprint[api],[resize.defaultWidth,resize.defaultHeight],
   api+' footprint must match component.json resize defaults');
 }
});

const css=readFileSync(new URL('../src/core/pages/TemplatePageRuntime/pageComponentAppearance.css',import.meta.url),'utf8');

test('Card Body fill colours each card, never the Grid background between cards',()=>{
 // Card Body fill/border/radius/shadow are the component's own backgroundColor/borderColor/radius/shadow.
 // For Smart Card Grid and Smart ID Card they must not paint the .smart-grid surface, or the
 // space between cards takes the card colour and Grid background (gridBackgroundColor) is hidden.
 for(const key of ['background','stroke','border','shadow','radius']){
  const rule=`[data-page-appearance="collection"][data-page-style~="${key}"] .registered-component`;
  assert.ok(!css.includes(rule+' .smart-grid,'),key+' still paints every .smart-grid');
  assert.ok(css.includes(rule+':not(.metadrive-component-smart_card_grid,.metadrive-component-smart_id_card,.metadrive-component-smart_profile_grid) .smart-grid,'),key);
 }
});
