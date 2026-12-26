import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const runtime=read('../src/component-libraries/smart/shared/SmartRuntime.jsx');

test('a page can pick a card, or the one last picked on this device ("last")',()=>{
 assert.match(runtime,/if\(wanted==="last"\)\{\s*remembersCard\.current=true;/);
 // The word "last" is never left as the selection: with nobody remembered, nobody is picked.
 assert.match(runtime,/if\(givenCard==="last"\)fire\("change",null\);/);
 // Picked with its record, as a tap does, so names and formulas read it.
 assert.match(runtime,/fire\("change",\{record:row,recordId:id,selectedRecordIds:\[id\]\}\)/);
});

test('the till\'s keyboard stays off a number pad, which has its own keys',()=>{
 assert.match(read('../../go-runtime/engine/till/app/keyboard.js'),/!el\.closest\('\[data-numpad-id\]'\)/);
});
