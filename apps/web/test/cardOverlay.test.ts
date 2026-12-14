import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {smartColorWithAlpha,smartOverlayBoxStyle,smartDetailsHidden} from '../src/component-libraries/smart/shared/SmartCardOverlay.js';

const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');
const runtime=read('../src/component-libraries/smart/shared/SmartRuntime.jsx');

test('frosted colour: hex becomes rgba, other colours use color-mix',()=>{
 assert.equal(smartColorWithAlpha('#ffffff',0.6),'rgba(255,255,255,0.6)');
 assert.equal(smartColorWithAlpha('#0f5',0.6),'rgba(0,255,85,0.6)');
 assert.equal(smartColorWithAlpha('teal',0.6),'color-mix(in srgb, teal 60%, transparent)');
 assert.equal(smartColorWithAlpha('',0.5),'rgba(255,255,255,0.5)');
});

test('overlay box: solid Card Body colour, or see-through with blur when Frosted',()=>{
 const solid=smartOverlayBoxStyle({},{color:'#123456',inset:10,radius:12}) as Record<string,unknown>;
 assert.equal(solid.background,'#123456');
 assert.equal(solid.backdropFilter,undefined);
 assert.equal(solid.position,'absolute');
 assert.equal(solid.left,10);assert.equal(solid.bottom,10);
 const frosted=smartOverlayBoxStyle({overlayFrosted:true,overlayBlur:20},{color:'#ffffff',inset:8,radius:12}) as Record<string,unknown>;
 assert.equal(frosted.background,'rgba(255,255,255,0.6)');
 assert.equal(frosted.backdropFilter,'blur(20px) saturate(160%)');
 assert.equal(frosted.WebkitBackdropFilter,'blur(20px) saturate(160%)');
 assert.equal(frosted['--smart-overlay-solid'],'#ffffff');
 // Saved as text by some editors; blank blur uses 12px; blur is kept in 0..60.
 const text=smartOverlayBoxStyle({overlayFrosted:'true'},{color:'#fff',inset:0,radius:0}) as Record<string,unknown>;
 assert.equal(text.backdropFilter,'blur(12px) saturate(160%)');
 const big=smartOverlayBoxStyle({overlayFrosted:true,overlayBlur:500},{color:'#fff',inset:0,radius:0}) as Record<string,unknown>;
 assert.equal(big.backdropFilter,'blur(60px) saturate(160%)');
});

test('Show details = selected hides the rest until the card is selected (never in the Builder)',()=>{
 assert.equal(smartDetailsHidden({},false),false);
 assert.equal(smartDetailsHidden({detailsReveal:'always'},false),false);
 assert.equal(smartDetailsHidden({detailsReveal:'selected'},false),true);
 assert.equal(smartDetailsHidden({detailsReveal:'selected'},true),false);
 assert.equal(smartDetailsHidden({detailsReveal:'selected',builderPreview:true},false),false);
});

test('runtime: overlay only on grid cards, image fills the card, value stays visible',()=>{
 assert.match(runtime,/const overlay=grid&&!idCard&&imagePlacement==="overlay";/);
 assert.match(runtime,/\.\.\.\(overlay\?\{position:"absolute",inset:0,flex:"none",maxHeight:"none",order:0\}:\{\}\)/);
 assert.match(runtime,/<\/div>:overlay\?overlayNode:headerNode\}/);
 assert.match(runtime,/\?<>\{renderDetails\("value"\)\}\{revealRest\(renderDetails\("rest"\)\)\}<\/>/);
 const css=read('../src/component-libraries/smart/shared/smart.css');
 assert.match(css,/prefers-reduced-transparency:reduce\)\{\.smart-card-overlay-frosted\{/);
});

test('ribbon: Overlay is offered only where the component allows it',()=>{
 const design2=read('../src/core/builders/PageBuilder/Design2IconDropdown.tsx');
 assert.match(design2,/option\.value!=='overlay'\|\|Boolean\(allowed\?\.includes\('overlay'\)\)/);
 const legacy=read('../src/core/builders/PageBuilder/SmartIconDropdown.tsx');
 assert.match(legacy,/allOptions\.filter\(option=>option\.value!=='overlay'\)/);
});
