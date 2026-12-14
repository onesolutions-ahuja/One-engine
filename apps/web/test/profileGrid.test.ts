import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');
const runtime=read('../src/component-libraries/smart/shared/SmartRuntime.jsx');

test('Profile Grid is a grid card component registered in the manifest',()=>{
 const json=JSON.parse(read('../src/component-libraries/smart_profile_grid/component.json'));
 assert.equal(json.apiName,'smart_profile_grid');
 assert.deepEqual(json.eventDefinitions.map((e:{apiName:string})=>e.apiName),['change','click']);
 assert.ok(JSON.parse(read('../src/component-libraries/manifest.json')).components.includes('smart_profile_grid/component.json'));
 assert.match(runtime,/const isGridKind=kind=>kind==="smart_card_grid"\|\|kind==="smart_id_card"\|\|kind==="smart_profile_grid";/);
});

test('image shape and centre icon only apply when set (Card Grid unchanged)',()=>{
 assert.match(runtime,/const shaped=grid&&!overlay&&typeof p\.imageShape==="string"&&p\.imageShape\.startsWith\("shape:"\);/);
 assert.match(runtime,/const shapedImageStyle=shaped\?\{/);
 assert.match(runtime,/const showImageIcon=Boolean\(imageIconId\)&&!imageError&&!image;/);
 assert.match(runtime,/smartIconPaint\(imageIconId,p\.imageIconColor\|\|"#FFFFFF"\)/);
});

test('the property panel picks library icons with the icon gallery',()=>{
 const panel=read('../src/core/builders/PageBuilder/editor/properties/PropertyPanel.tsx');
 assert.match(panel,/kind === 'choice' && state\.options\.includes\('icons'\)/);
});
