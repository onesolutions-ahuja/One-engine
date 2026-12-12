import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {buildBundledComponent} from '../../../scripts/component-catalog.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
async function renderSmart(apiName,props={}){
 const descriptor=JSON.parse(read('../src/component-libraries/'+apiName+'/component.json'));
 const built=await buildBundledComponent(descriptor);
 const sandbox={React,module:{exports:{}},Date,Intl,URL,crypto:globalThis.crypto};
 vm.runInNewContext(built.compiledJs,sandbox);
 return renderToStaticMarkup(React.createElement(sandbox.module.exports.default,props));
}

test('a Container can be made shorter than 40',()=>{
 const resize=JSON.parse(read('../src/component-libraries/smart_container/component.json')).resize;
 assert.ok(resize.minHeight<40);
 assert.doesNotMatch(read('../src/component-libraries/smart/shared/smart.css'),
  /\.smart-editor-container-placeholder\{[^}]*min-height:48px/);
});

test('a new Toggle (shape oval) is an Apple capsule, not an ellipse',async()=>{
 const html=await renderSmart('smart_toggle',{shapeId:'shape:oval'});
 assert.match(html,/smart-switch-track[^>]*border-radius:999px/);
 assert.doesNotMatch(html,/smart-switch-track[^>]*border-radius:50%/);
});

test('an Image with no text area fills its card even with an image height set',async()=>{
 const html=await renderSmart('smart_image',{src:'https://example.com/a.png',imageHeight:100,headerBoxHeight:0});
 assert.match(html,/flex:1 1 auto/);
 assert.doesNotMatch(html,/flex:0 1 100px/);
 const captioned=await renderSmart('smart_image',{src:'https://example.com/a.png',imageHeight:100,textSource:'Hello'});
 assert.match(captioned,/flex:0 1 100px/,'with text the set image height still applies');
});

test('Layout box has no X/Y/W/H, Align or Arrange; X/Y sit in Size & spacing; page size shows with nothing selected',()=>{
 const panel=read('../src/core/builders/PageBuilder/editor/properties/PropertyPanel.tsx');
 const layout=panel.slice(panel.indexOf('<Section title="Layout"'),panel.indexOf('<Section title="Part"'));
 assert.doesNotMatch(layout,/pp-boxes|'Align'|'Arrange'/);
 assert.match(layout,/actionRow\('Size'/);
 const size=panel.slice(panel.indexOf('<Section title="Size & spacing" open={folds.open(\'Size\')} onToggle={() => folds.toggle(\'Size\')}>\n      <div className="pp-grid">\n        {s('));
 assert.match(size,/box\('x', 'X'\)\}\{box\('y', 'Y'\)/);
 assert.match(panel,/!selected && pageSize && <PageSizeView/);
 assert.match(read('../src/core/builders/PageBuilder/editor/ribbon/createPageRibbon.tsx'),/pageSize: \{/);
});
