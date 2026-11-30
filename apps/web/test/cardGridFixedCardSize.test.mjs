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
 assert.match(runtime,/const cardWidth=authoredCardWidth\?\?/);
 assert.match(runtime,/const cardHeight=authoredCardHeight\?\?/);
});

test('default card size is derived from each component\'s default footprint',()=>{
 const match=runtime.match(/const gridCardFootprint=(\{[^;]+\});/);
 assert.ok(match,'gridCardFootprint must be declared');
 const footprint=Function('return '+match[1])();
 for(const api of ['smart_card_grid','smart_id_card']){
  const {resize}=JSON.parse(read('../src/component-libraries/'+api+'/component.json'));
  assert.deepEqual(footprint[api],[resize.defaultWidth,resize.defaultHeight],
   api+' footprint must match component.json resize defaults');
 }
});
