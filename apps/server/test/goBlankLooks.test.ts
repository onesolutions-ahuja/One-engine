import test from 'node:test';
import assert from 'node:assert/strict';
import {effectiveProperties} from '../src/go/properties';
import {GO_CATALOG} from '../src/go/catalog';

const component=(library:string,properties:Record<string,unknown>)=>({library,properties} as never);

test('PublishGO: looks that are not set stay blank (no shadow, no dark dock keys)',()=>{
  const box=effectiveProperties(component('smart_container',{}));
  assert.ok(box.shadow===undefined||box.shadow==='none');
  const dock=effectiveProperties(component('smart_dock',{}));
  assert.equal(dock.numpadKeyFill,undefined);
  assert.equal(dock.backgroundColor,undefined);
});

test('PublishGO: typed looks are kept as typed',()=>{
  assert.equal(effectiveProperties(component('smart_container',{shadow:'large'})).shadow,'large');
});

test('PublishGO: no shadow is added to components the builder draws without one',()=>{
  for(const library of ['smart_container','smart_button','smart_text','smart_textbox','smart_cart','smart_card_grid','smart_tabs','smart_numpad'])
    for(const [key,entry] of Object.entries(GO_CATALOG[library]!))
      if(entry[1]==='shadow')assert.ok(entry[2]===undefined||entry[2]==='none',library+' '+key+' = '+String(entry[2]));
});
