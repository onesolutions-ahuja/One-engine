import { readPageBuilderModules } from './helpers/builderSources.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {readFileSync} from 'node:fs';
import PageBuilderActionRibbon from '../src/core/builders/PageBuilder/PageBuilderActionRibbon';
import {supportsSmartActionEvent} from '../src/core/builders/PageBuilder/SmartEventActionsRibbon';
import type {FlowDefinitionMetadata} from '../src/core/metadata/Definitions/metadata';
const read=(p:string)=>readFileSync(new URL(p,import.meta.url),'utf8');
const flows=[{id:'flow-id',apiName:'Send_Message',label:'Send Message',
 status:'Active',flowType:'Autolaunched Flow'}] as FlowDefinitionMetadata[];
const events=[{apiName:'click',label:'On Click'},{apiName:'itemSelect',label:'When a card is selected'}];
const render=(actions:Record<string,unknown>,selectedEvent='',api='smart_cart')=>
 renderToStaticMarkup(React.createElement(PageBuilderActionRibbon,{
  api,actions,eventDefinitions:events,flows,selectedEvent,
  onSelectEvent:()=>{},onChange:()=>{},onOpenCode:()=>{}
 }));
// Actions are code now (Dec 2026): a slot shows its code and opens the Code Editor; Formula/Flow
// pickers are gone from the ribbon.
test('component slots open their code, without duplicated global actions',()=>{
 const html=render({},'');
 assert.match(html,/aria-label="On Click code"/);
 assert.match(html,/aria-label="On Session Start code"/);
 assert.doesNotMatch(html,/aria-label="Flow inputs"/);
 assert.doesNotMatch(html,/aria-label="Flow outputs"/);
 assert.doesNotMatch(html,/<option value="formula">|<option value="flow">/);
 assert.doesNotMatch(html,/Custom event ID|Add trigger|Run automation \/ choose Flow/);
 assert.doesNotMatch(html,/aria-label="All component actions"/);
});
test('a saved Flow action shows as FLOW(...) code',()=>{
 const html=render({click:{actionType:'Flow',flowApiName:'Send_Message'}},'click');
 assert.match(html,/aria-label="On Click code"[^>]*>FLOW\(Send_Message\)</);
});
test('a component\'s own declared events and older saved events stay reachable',()=>{
 const html=render({itemSelect:{actionType:'Flow',flowApiName:'Send_Message'},
  legacyEvent:{actionType:'PageState',stateKey:'filterId'}},'itemSelect','smart_card_grid');
 assert.match(html,/aria-label="Other events"/);
 assert.match(html,/When a card is selected/);
 assert.match(html,/legacyEvent/);
 // The Card Grid's own event can be opened (it used to show "Not supported by this component").
 assert.doesNotMatch(html,/id="page-action-itemSelect"[^>]*disabled/);
});
test('unsupported smart component slots remain mounted disabled',()=>{
 const html=render({},'','smart_button');
 assert.match(html,/aria-label="On Change code" disabled=""/);
 for(const title of ['+ Icon','− Icon','Custom Button 1','Custom Button 2'])
  assert.match(html,new RegExp('<option value="[A-Za-z0-9]+" disabled=""[^>]*>'+title.replace(/[+]/g,'\\+')),title);
 for(const key of ['smart_cart','smart_button'])
  assert.equal(supportsSmartActionEvent(key,'click'),true);
});
test('Flow mapping UI is hidden in Actions but saved metadata helpers remain available',()=>{
 const code=read('../src/core/builders/PageBuilder/CompactActionFlowBindings.tsx');
 assert.match(code,/decodeInputSource,encodeInputSource,declaredFlowInputs,declaredFlowOutputs,mappedInputNames/);
 assert.match(code,/aria-label="Flow input variable"/);
 assert.match(code,/aria-label="Flow output Page State target"/);
 const actionRibbon=read('../src/core/builders/PageBuilder/PageBuilderActionRibbon.tsx');
 assert.doesNotMatch(actionRibbon,/CompactActionFlowBindings|onInputsChange|onOutputsChange/);
 // Actions are code now: a Flow kept as FLOW(name) keeps its saved inputs and outputs.
 assert.match(read('../src/core/builders/PageBuilder/codeEditor/codeEditorModel.ts'),/return \{\.\.\.saved,code\}/);
 const view=readPageBuilderModules();
 assert.doesNotMatch(view,/mode="actions-inline"/);
});
