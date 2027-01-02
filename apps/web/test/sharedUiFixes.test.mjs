import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');

test('Dates and times use the business time zone (Company Settings) before the device zone',()=>{
 const text=read('../src/core/pages/PageCompiler/formulaText.ts');
 assert.match(text,/export function businessTimeZone\(\):string\{/);
 assert.match(text,/validZone\(companyZone\(\)\)\|\|validZone\(identity\(\)\?\.user\?\.TimeZone\)/);
 assert.match(text,/try\{return tenantValue\('Timezone'\);\}catch\{return '';\}/,'a missing company setting never breaks a date');
 const runtime=read('../src/core/pages/PageCompiler/pageCodeRuntime.ts');
 assert.match(runtime,/timeZone\(\)\{return businessTimeZone\(\);\}/);
 assert.match(runtime,/timeZone:businessTimeZone\(\)\}\);/,'server taps get the same zone');
 assert.doesNotMatch(runtime,/resolvedOptions\(\)\.timeZone:undefined/);
});

test('Popups take the corner radius of their own sheet and reserve no scrollbar strip',()=>{
 const dialog=read('../src/core/pages/PageRuntime/FormulaScreenDialog.tsx');
 assert.match(dialog,/export function matchSheetRadius\(/);
 assert.match(dialog,/dialog\.formula-screen-modal\{padding:0;border:0;border-radius:var\(--formula-screen-radius,12px\);overflow:auto;\n/);
 assert.match(dialog,/\[0,150,600\]\.map\(delay=>window\.setTimeout\(\(\)=>\{const corners=matchSheetRadius\(popupBox\(\)\);/);
 // Remembered for the next opening, so the corners do not change just after the popup is there.
 assert.match(dialog,/if\(corners\)cornersOf\.set\(screen\.page,corners\);\},delay\)\)/);
});

test('Tab scroll arrows: a round chevron centred on the tabs, no grey box on plain tabs',()=>{
 const runtime=read('../src/component-libraries/smart/shared/SmartRuntime.jsx');
 assert.match(runtime,/className="smart-tabs-arrow-icon"/);
 assert.match(runtime,/background:fade\?"linear-gradient/);
 assert.match(read('../src/component-libraries/smart/shared/smart.css'),/\.smart-tabs-arrow-icon\{display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:50%/);
});

test('Grid card images leave room for the name, price and buttons',()=>{
 assert.match(read('../src/component-libraries/smart/shared/SmartRuntime.jsx'),/grid\?\(hasImageHeight\?"0 1 "\+imageHeight\+"px":"1 1 0px"\)/);
});

test('Popups move by style only (the graphics card does it): no script animation, no blur, still for reduced motion',()=>{
 const dialog=read('../src/core/pages/PageRuntime/FormulaScreenDialog.tsx');
 assert.doesNotMatch(dialog,/\.animate\(/);
 assert.doesNotMatch(dialog,/translateY\(55vh\)/);
 assert.doesNotMatch(dialog,/backdrop-filter/);
 // One grey layer: a popover popup has its shade, so not the browser's backdrop as well.
 assert.match(dialog,/dialog\.formula-screen-modal\[popover\]::backdrop\{display:none\}/);
 assert.match(dialog,/prefers-reduced-motion:reduce\)\{dialog\.formula-screen-modal/);
});

test('A toggle never shows its checkbox: only the track and knob draw',()=>{
 const runtime=read('../src/component-libraries/smart/shared/SmartRuntime.jsx');
 // The checkbox is the switch's real on/off value, but it must stay invisible.
 // It is hidden inline, not only in smart.css, so a page that draws the toggle
 // without that stylesheet still shows no blue box.
 assert.match(runtime,/className="smart-switch"/);
 assert.match(runtime,/type="checkbox" role="switch"/);
 assert.match(runtime,/opacity:0,appearance:"none"/);
 assert.match(read('../src/component-libraries/smart/shared/smart.css'),/\.smart-switch>input\{[^}]*opacity:0;appearance:none/);
});

test('Page settings shows the page width and height boxes',()=>{
 const ribbon=readFileSync(new URL('../src/core/builders/PageBuilder/editor/ribbon/createPageRibbon.tsx',import.meta.url),'utf8');
 const panel=ribbon.slice(ribbon.indexOf('const pageSettingsPanel'),ribbon.indexOf('const designInPanel'));
 assert.match(panel,/homeValue\('canvasWidth'\)/);
 assert.match(panel,/homeValue\('canvasHeight'\)/);
});

test('a locked popup (forced / fullscreen) stops Escape and reopens if the browser closes it',()=>{
 const dialog=read('../src/core/pages/PageRuntime/FormulaScreenDialog.tsx');
 assert.match(dialog,/if\(event\.key==='Escape'&&dialog\.open\)\{event\.preventDefault\(\);event\.stopPropagation\(\);\}/);
 assert.match(dialog,/dialog\.addEventListener\('close',reopen\)/);
 assert.match(dialog,/onCancel=\{event=>\{event\.preventDefault\(\);if\(!locked\)close\.current\(\);\}\}/);
});
