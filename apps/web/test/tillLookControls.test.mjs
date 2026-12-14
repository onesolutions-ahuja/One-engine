import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

globalThis.React=React;
// The app's formula converter (page code): the one formula engine components use.
await import('../src/core/pages/PageCompiler/formulaText.ts');
const {default:SmartRuntime}=await import('../src/component-libraries/smart/shared/SmartRuntime.jsx');
const {uiPropertyProps,uiPropertyValue,uiProperty}=await import('../../server/src/expression-engine/FormulaComponentState.ts');
const {partSnapRule}=await import('../src/core/builders/PageBuilder/canvasPartSnap.ts');
const {supportsSmartActionEvent}=await import('../src/core/builders/PageBuilder/SmartEventActionsRibbon.tsx');

const render=(kind,p={})=>renderToStaticMarkup(React.createElement(SmartRuntime,{kind,records:[],...p}));
const button=(p={})=>render('smart_button',{label:'Select customer',shapeId:'users-round',...p});

test('Smart Button icon side: top/bottom stack the icon over/under the caption; blank keeps the old layout',()=>{
 assert.doesNotMatch(button(),/data-icon-place/);
 const top=button({iconPlacement:'top'});
 assert.match(top,/data-icon-place="top"/);
 assert.match(top,/flex-direction:column/);
 const bottom=button({iconPlacement:'bottom'});
 assert.match(bottom,/data-icon-place="bottom"/);
 assert.match(bottom,/smart-button-glyph[^>]*order:2/);
 // Left wins over the alignment rule that put the icon at the far end.
 assert.doesNotMatch(button({iconPlacement:'left',labelAlignment:'left'}),/data-icon-side="end"/);
 // An unknown value or a button without a caption changes nothing.
 assert.doesNotMatch(button({iconPlacement:'diagonal'}),/data-icon-place/);
 assert.doesNotMatch(button({iconPlacement:'top',label:''}),/data-icon-place/);
});

test('Smart Button underline: colour and thickness draw a bar; blank, none or transparent draw none',()=>{
 const html=button({underlineColor:'#F5B700',underlineWidth:4});
 assert.match(html,/data-underline="true"/);
 assert.match(html,/--smart-underline-color:#F5B700/);
 assert.match(html,/--smart-underline-width:4px/);
 assert.match(button({underlineColor:'#F5B700'}),/--smart-underline-width:3px/);
 for(const off of ['','none','transparent'])assert.doesNotMatch(button({underlineColor:off}),/data-underline/);
 assert.doesNotMatch(button({underlineColor:'#F5B700',underlineWidth:0}),/data-underline/);
});

test('actions can set a button underline colour like its other colours',()=>{
 assert.equal(uiProperty('underlinecolor'),'UnderlineColor');
 assert.equal(uiPropertyValue('UnderlineColor','#F5B700'),'#F5B700');
 assert.throws(()=>uiPropertyValue('UnderlineColor','url(x)'),/colour/);
 assert.deepEqual(uiPropertyProps({UnderlineColor:'transparent'},'smart_button'),{underlineColor:'transparent'});
 assert.deepEqual(uiPropertyProps({UnderlineColor:''},'smart_button'),{});
});

const objects=[{apiName:'CartLine',fields:[{apiName:'Quantity',label:'Quantity',dataType:'Number'},
 {apiName:'Name',label:'Name',dataType:'Text'}]}];
const cart=(p={})=>render('smart_cart',{objectApiName:'CartLine',objects,
 records:[{Id:'line-1',Name:'Cola',Quantity:2}],textSource:'@CartLine.Name',column3Source:'@CartLine.Quantity',
 actionFlows:{qtyIncrease:{actionType:'Formula',formula:'=""'},qtyDecrease:{actionType:'Formula',formula:'=""'},
  change:{actionType:'Formula',formula:'=""'},customButton3:{actionType:'Formula',formula:'=""'}},
 customButton1Visible:false,customButton2Visible:false,...p});

test('Cart Custom Button 3 and 4: shown once on (or given an action), with icon and their own area',()=>{
 const html=cart({customButton3Label:'Note',customButton3Icon:'pencil',customButton3Display:'icon',
  customButton4Visible:true,customButton4Label:'Delete',builderPreview:false});
 assert.match(html,/aria-label="Note"/);
 assert.match(html,/smart-cart-custom-action has-icon/);
 assert.match(html,/title="Note"/,'icon-only button keeps its name as a tooltip');
 assert.match(html,/>Delete<\/span>/);
 assert.doesNotMatch(cart({customButton3Visible:false}),/aria-label="Custom Button 3"/);
 assert.equal(partSnapRule('Custom:smart_cart','Button 3')?.property,'customButton3Placement');
 assert.equal(partSnapRule('Custom:smart_cart','Button 6')?.property,'customButton4Placement');
 for(const event of ['customButton3','customButton4','change'])
  assert.ok(supportsSmartActionEvent('smart_cart',event),event);
});

test('Cart quantity side "selected": the column shows the number, − qty + sit in the selected row bar',()=>{
 const every=cart();
 assert.match(every,/smart-cart-cell-qty[^>]*>[^]*?smart-cart-qty-controls/);
 assert.doesNotMatch(every,/smart-cart-expanded-qty/);
 const selected=cart({qtyPlacement:'selected'});
 assert.match(selected,/class="smart-cart-expanded-qty"><div class="smart-cart-qty-controls" data-in-bar="true"/);
 assert.equal((selected.match(/smart-cart-qty-controls/g)||[]).length,1,'only the selected row has controls');
});

test('Cart quantity box: the quantity is a typing box; without an On Change it cannot be typed in',()=>{
 const html=cart({qtyInput:true});
 assert.match(html,/<input type="text" inputMode="numeric"[^>]*class="smart-cart-qty-input"[^>]*value="2"/);
 const noChange=cart({qtyInput:true,actionFlows:{}});
 assert.match(noChange,/class="smart-cart-qty-input"[^>]*disabled=""/);
 assert.doesNotMatch(cart(),/smart-cart-qty-input/);
});
