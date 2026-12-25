import assert from 'node:assert/strict';
import test from 'node:test';
import {loadComponentCatalog,buildBundledComponent} from '../../../scripts/component-catalog.mjs';

test('Smart-only components compile with no retired One/UNE renderers',async()=>{
 const {components}=await loadComponentCatalog();
 assert.ok(components.length>=17);
 assert.equal(components.every(item=>/^smart_[a-z0-9_]+$/.test(item.apiName)),true);
 for(const name of ['smart_button','smart_text','smart_card_grid']){
  const definition=components.find(item=>item.apiName===name);
  assert.ok(definition,name+' must be registered');
  const compiled=await buildBundledComponent(definition);
  assert.ok(compiled.compiledJs.length>0,name+' has no executable Smart renderer');
 }
});
