import { readPageBuilderModules } from './helpers/builderSources.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {readFileSync} from 'node:fs';
import PageBuilderActionRibbon from '../src/core/builders/PageBuilder/PageBuilderActionRibbon';

const read=(p:string)=>readFileSync(new URL(p,import.meta.url),'utf8');
const render=(actions:Record<string,unknown>,event='',api='smart_cart',code=true)=>
 renderToStaticMarkup(React.createElement(PageBuilderActionRibbon,{
  api,actions,selectedEvent:event,eventDefinitions:[],flows:[],
  onSelectEvent:()=>{},onChange:()=>{},onOpenCode:code?()=>{}:undefined,
  onButtonVisibilityChange:()=>{},
  dataFields:[{apiName:'Quantity',label:'Quantity',dataType:'Number'}]
 }));

// Actions are code now (Dec 2026): each event row opens the Code Editor; the old Formula/Flow
// pickers and the Actions formula bar are gone from the ribbon.
test('Events are three rows and Component buttons one picker plus the chosen button',()=>{
 for(const html of [
  render({}),render({click:{actionType:'Flow',flowApiName:'Some_Flow'}},'click'),
  render({qtyIncrease:{actionType:'Formula',formula:'@Quantity + 2'}},'qtyIncrease')
 ]){
  assert.match(html,/aria-label="Events"/);
  assert.match(html,/aria-label="Component buttons"/);
  assert.equal((html.match(/class="page-action-compact-event-rows"/g)||[]).length,1);
  assert.equal((html.match(/class="page-action-compact-custom-grid"/g)||[]).length,1);
  for(const name of ['On Click','On Change','On Session Start'])
   assert.ok(html.includes('aria-label="'+name+' code"'),name);
  assert.match(html,/aria-label="Choose component button"/);
  for(const name of ['+ Icon','− Icon','Custom Button 1','Custom Button 2'])
   assert.match(html,new RegExp('<option value="[A-Za-z0-9]+"[^>]*>'+name.replace(/[+]/g,'\\+')));
  for(const section of ['Flow inputs','Flow outputs','Actions formula bar'])
   assert.ok(!html.includes('aria-label="'+section+'"'));
  for(const old of ['Custom action trigger','All component actions','Show action details',
   'Number field to adjust','Minimum number after adjustment','Shared filter key',
   'Optional unit price field','Optional Page State collection to refresh'])
   assert.ok(!html.includes('aria-label="'+old+'"'),old+' should not occupy the ribbon');
 }
});

test('Cart buttons have their own eye control; other components do not',()=>{
 const html=render({customButton1:{actionType:'Flow',flowApiName:'Stored'}},'customButton1');
 assert.ok(html.includes('aria-label="Hide Custom Button 1"'));
 assert.doesNotMatch(html,/aria-label="Hide Custom Button 1"[^>]*disabled/,'the eye works when the page can change it');
 assert.ok(render({}).includes('aria-label="Hide + Icon"'));
 assert.ok(!render({},'','smart_button').includes('aria-label="Hide + Icon"'));
 const action=read('../src/core/builders/PageBuilder/PageBuilderActionRibbon.tsx');
 assert.match(action,/buttonVisibility\?\.\[slot\.key as CartButtonKey\]===false/);
 assert.match(action,/onButtonVisibilityChange\?\.\(slot\.key as CartButtonKey/);
 const page=readPageBuilderModules();
 assert.match(page,/applyCartButtonVisibility/);
 assert.match(page,/item\.properties,\[property\]:visible/);
});

test('each event shows its saved code and opens the Code Editor',()=>{
 const blank=render({});
 const flow=render({click:{actionType:'Flow',flowApiName:'Some_Flow'}},'click');
 const plus=render({qtyIncrease:{actionType:'Formula',formula:'@Quantity + 2'}},'qtyIncrease');
 assert.match(blank,/aria-label="On Click code"[^>]*>Add code…</);
 assert.match(flow,/aria-label="On Click code"[^>]*>FLOW\(Some_Flow\)</);
 assert.match(plus,/aria-label="\+ Icon code"[^>]*>@Quantity \+ 2</);
 assert.match(plus,/aria-label="Remove \+ Icon action"/);
 assert.match(render({},'','smart_cart',false),/aria-label="On Click code" disabled="" title="Select one component to edit its code"/);
 assert.match(read('../src/core/builders/PageBuilder/PageBuilderActionRibbon.tsx'),/delete next\[slot\.key\]/);
});

test('legacy action configs are kept and named, not reinterpreted',()=>{
 const nav=render({click:{actionType:'Navigate',navigationTargetType:'App Page',
   navigationPageApiName:'Dashboard'}},'click');
 assert.match(nav,/aria-label="On Click code"[^>]*>Open another page</);
 assert.match(nav,/aria-label="Remove On Click action"/);
 const css=read('../src/core/builders/PageBuilder/PageBuilderActionRibbonCompact.css');
 assert.match(css,/page-action-icon-remove/);
 const main=readPageBuilderModules();
 assert.doesNotMatch(main,/page-builder-inline-actions|Configure details|Collapse details/);
});

test('Actions tab retains natural horizontal scrolling at 127px',()=>{
 const view=read('../src/core/builders/PageBuilder/editor/ribbon/createPageRibbon.tsx');
 const base=read('../src/core/builders/PageBuilder/PageBuilderRibbonLayout.css');
 const compact=read('../src/core/builders/PageBuilder/PageBuilderActionRibbonCompact.css');
 assert.match(view,/const actionRibbonElement = \(<PageBuilderActionRibbon/);
 assert.match(view,/disabled=\{!selected\|\|actionSelectionDisabled\}/);
 assert.match(base,/overflow-x: auto !important/);
 assert.match(compact,/--page-ribbon-scroll-strip-height:127px/);
});
