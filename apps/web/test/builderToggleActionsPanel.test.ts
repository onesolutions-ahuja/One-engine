import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');

test('a toggle keeps the iOS switch shape in any box and starts iOS sized',()=>{
 const css=read('../src/component-libraries/smart/shared/smart.css');
 assert.match(css,/\.smart_toggle>\.smart-switch\{container-type:size/);
 assert.match(css,/width:min\(100cqw,100cqh \* 51 \/ 31\);height:min\(100cqh,100cqw \* 31 \/ 51\)/);
 const json=JSON.parse(read('../src/component-libraries/smart_toggle/component.json'));
 assert.deepEqual(json.resize,{defaultWidth:64,defaultHeight:40,minWidth:40,minHeight:24});
});

test('multi-line formula boxes wrap; Enter still finishes',()=>{
 // Actions are written in the Code Editor now (no formula box in the Actions ribbon).
 assert.doesNotMatch(read('../src/core/builders/PageBuilder/PageBuilderActionRibbon.tsx'),/Selected action formula/);
 const field=read('../src/core/builders/PageBuilder/SmartFormulaField.tsx');
 assert.match(field,/\?<textarea ref=\{input\} rows=\{rows\}/);
 assert.match(field,/if\(multiline\)event\.preventDefault\(\);/);
 const css=read('../src/core/builders/PageBuilder/SmartFormulaField.css');
 assert.match(css,/\.smart-formula-multiline>textarea\{[^}]*white-space:pre-wrap/);
});

test('component buttons are one dropdown and one action row',()=>{
 const ribbon=read('../src/core/builders/PageBuilder/PageBuilderActionRibbon.tsx');
 assert.match(ribbon,/aria-label="Choose component button"/);
 assert.match(ribbon,/\{slotPicker\(chosenButton\)\}/);
 assert.doesNotMatch(ribbon,/componentSlots\.map\(slot=>slotPicker\(slot\)\)/);
});
