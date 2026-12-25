import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {transform} from 'esbuild';
import {loadComponentCatalog,buildBundledComponent} from '../../../scripts/component-catalog.mjs';
import {metadataReference,resolveMetadataProperties} from '../src/core/metadata/Definitions/metadataReferences';
import {buildChatterView} from '../src/core/records/RecordWorkspace/chatterRecordAdapter';
import {presentPageRecords} from '../src/core/records/RecordWorkspace/recordPresentationAdapters';
import type {ObjectMetadata,FlowDefinitionMetadata} from '../src/core/metadata/Definitions/metadata';
import {pageLayoutForRecord} from '../src/core/records/RecordWorkspace/recordMetadataUtils';
import {declaredFlowOutputs,resolveFlowOutputBindings,encodeInputSource,decodeInputSource,resolveStructuredFlowInput} from '../src/core/automation/FlowScreen/flowInputBindings';
import {pageComponentRecordQuery,filterPageComponentRecords,bindPageStateProperties,activePageRecordFilters} from '../src/core/pages/PageRuntime/pageComponentBindings';
import {compareMetadataValue} from '../src/core/metadata/Definitions/metadataValueComparison';
import {supportedFilterOperators,isNumericFilterField,isBooleanFilterField,examineRecordFilter} from '../src/core/records/RecordWorkspace/recordFilterMetadata';

const object={id:'object-id',apiName:'RenamedObject',fields:[{id:'field-id',apiName:'RenamedPrice'}]} as ObjectMetadata;
const flow={id:'flow-id',apiName:'RenamedFlow'} as FlowDefinitionMetadata;
test('Object, Field, filters and Flow references survive API renames without rewriting a page',()=>{
 const properties={objectApiName:metadataReference('object-id'),priceFieldApiName:metadataReference('field-id'),
  filters:[{field:metadataReference('field-id'),operator:'equals',value:10}],
  actionFlows:{checkout:{flowApiName:metadataReference('flow-id')}}};
 const result=resolveMetadataProperties(properties,[object],[flow]);
 assert.equal(result.objectApiName,'RenamedObject');assert.equal(result.priceFieldApiName,'RenamedPrice');
 assert.equal((result.filters as {field:string}[])[0].field,'RenamedPrice');
 assert.equal((result.actionFlows as any).checkout.flowApiName,'RenamedFlow');
 assert.equal(properties.objectApiName,metadataReference('object-id'));
});
test('unknown references remain invalid and cannot fall back to a different object or field',()=>{
 const props={objectApiName:metadataReference('deleted'),priceFieldApiName:metadataReference('field-id')};
 assert.deepEqual(resolveMetadataProperties(props,[object],[flow]),props);
 assert.equal(resolveMetadataProperties({objectApiName:'RenamedObject',priceFieldApiName:'Legacy'},[object],[]).priceFieldApiName,'Legacy');
});
test('dynamic related-record filter isolates current parent and blocks missing page state',()=>{
 const fields=[{apiName:'Cart',label:'Cart',dataType:'Lookup(Cart)',
  relationship:{targetObject:'Cart',type:'Lookup',relationshipName:'Cart',childRelationshipName:'CartLines'}}] as any;
 const definitions=[{field:'Cart',operator:'Equals',value:{source:'PageState',key:'CurrentCartId'}}];
 const missing=pageComponentRecordQuery(definitions,fields,{pageState:{}});
 assert.equal(missing.blocked,true);
 assert.deepEqual(filterPageComponentRecords([{Cart:'a'}],definitions,fields,{pageState:{}}),[]);
 const context={pageState:{CurrentCartId:'cart-1'}};
 assert.deepEqual(pageComponentRecordQuery(definitions,fields,context),
   {blocked:false,filter:{field:'Cart',value:'cart-1',related:true},
    filters:[{field:'Cart',operator:'eq',value:'cart-1'}],filterLogic:undefined,serverFilterable:true});
 assert.deepEqual(filterPageComponentRecords(
   [{Cart:'cart-1',Id:'line-1'},{Cart:'cart-2',Id:'line-2'}],definitions,fields,context),
   [{Cart:'cart-1',Id:'line-1'}]);
});
test('native wildcard field comparisons compile to guarded server filters',async()=>{
 const {compileRecordFilterFormula,validateRecordFilterFormula}=
  await import('../src/core/pages/PageRuntime/recordFilterFormula');
 const fields=[
  {apiName:'Name',label:'Name',dataType:'Text'},
  {apiName:'Amount',label:'Amount',dataType:'Currency'},
  {apiName:'Category',label:'Category',dataType:'Lookup(Category)',
   relationship:{targetObject:'Category',type:'Lookup'}}
 ] as any;
 const direct=compileRecordFilterFormula('@Name = "B*"',fields);
 assert.equal(direct.blocked,false);
 assert.deepEqual(direct.filters,[{field:'Name',operator:'matches',value:'B*'}]);
 assert.equal(validateRecordFilterFormula('@Name = "B*"',fields),null);
 const all=compileRecordFilterFormula('IF(ISBLANK(@ThisPage.Input.search), TRUE, @Name = @ThisPage.Input.search)',
  fields,{search:'*'});
 assert.equal(all.blocked,false);
 assert.deepEqual(all.filters,[{field:'Name',operator:'matches',value:'*'}]);
 assert.equal(validateRecordFilterFormula('IF(ISBLANK(@ThisPage.Input.search), TRUE, @Name = @ThisPage.Input.search)',fields),null);
 const missing=compileRecordFilterFormula('IF(ISBLANK(@ThisPage.Input.search), TRUE, @Name = @ThisPage.Input.search)',
  fields,{});
 assert.equal(missing.blocked,false);
 assert.deepEqual(missing.filters,[]);
 assert.deepEqual(compileRecordFilterFormula('@Name = "Drinks"',fields).filters,
  [{field:'Name',operator:'eq',value:'Drinks'}]);
 assert.deepEqual(compileRecordFilterFormula('@Name = "~*"',fields).filters,
  [{field:'Name',operator:'matches',value:'~*'}]);
 assert.deepEqual(compileRecordFilterFormula('@Category = @ThisPage.Input.categoryId',
  fields,{categoryId:'*'}).filters,
  [{field:'Category',operator:'isNotBlank',value:''}]);
 assert.equal(compileRecordFilterFormula('@Amount = "*"',fields).blocked,true);
 assert.equal(compileRecordFilterFormula('@Unknown = "*"',fields).blocked,true);
 assert.equal(compileRecordFilterFormula('@Name = "'+'*'.repeat(257)+'"',fields).blocked,true);
 assert.deepEqual(pageComponentRecordQuery([],fields,{},'AND','@Name = "*"').filters,
  [{field:'Name',operator:'matches',value:'*'}]);
 assert.deepEqual(pageComponentRecordQuery([],fields,{},'AND',
  'AND(@Active = TRUE, @Name = "*")').blocked,true);
});
test('numeric and date filters support inclusive comparisons and blank checks',()=>{
 const fields=[
  {apiName:'Amount',label:'Amount',dataType:'Currency'},
  {apiName:'DueDate',label:'Due Date',dataType:'Date'},
  {apiName:'Summary',label:'Summary',dataType:'Text'}
 ] as any;
 const records=[
  {Amount:10,DueDate:'2026-10-28',Summary:''},
  {Amount:11,DueDate:'2026-10-29',Summary:'Ready'},
  {Amount:12,DueDate:'2026-10-30',Summary:null}
 ];
 assert.deepEqual(filterPageComponentRecords(records,
  [{field:'Amount',operator:'Greater Than or Equal',value:'11'}],fields),records.slice(1));
 assert.deepEqual(filterPageComponentRecords(records,
  [{field:'DueDate',operator:'Less Than or Equal',value:'2026-10-29'}],fields),records.slice(0,2));
 assert.deepEqual(filterPageComponentRecords(records,
  [{field:'Summary',operator:'Is Blank',value:''}],fields),[records[0],records[2]]);
 assert.deepEqual(filterPageComponentRecords(records,
  [{field:'Summary',operator:'Is Not Blank',value:''}],fields),[records[1]]);
});
test('existing empty-string Equals and Not Equals semantics are preserved',()=>{
 assert.equal(compareMetadataValue('','Equals',''),true);
 assert.equal(compareMetadataValue('','Not Equals','x'),true);
 assert.equal(compareMetadataValue('','Contains',''),true);
 assert.equal(compareMetadataValue(null,'Equals',''),false);
 assert.equal(compareMetadataValue(null,'Is Blank',''),true);
});
test('filter operators unwrap formula return types and compare multi-select values as sets',()=>{
 const currency={apiName:'Amount',label:'Amount',dataType:'Formula(Currency)'} as any;
 const checkbox={apiName:'Active',label:'Active',dataType:'Formula(Checkbox)'} as any;
 const multi={apiName:'Tags',label:'Tags',dataType:'Multi-Select Picklist'} as any;
 assert.equal(isNumericFilterField(currency),true);
 assert.equal(isBooleanFilterField(checkbox),true);
 assert.ok(supportedFilterOperators(currency).includes('Greater Than or Equal'));
 assert.ok(supportedFilterOperators(multi).includes('Includes'));
 assert.equal(compareMetadataValue('Red;Blue','Includes','Blue'),true);
 assert.equal(compareMetadataValue('Red;Blue','Includes','lu'),false);
 assert.equal(compareMetadataValue('Red;Blue','Excludes','Green'),true);
 assert.equal(compareMetadataValue('Red;Blue','Excludes','Red'),false);
 assert.equal(compareMetadataValue('10:45','Greater Than','09:30'),true);
});
test('Flow outputs can supply state filters, display values and downstream Flow inputs',()=>{
 // Flow input mappings are picked from a list; the stored code is internal.
 assert.equal(encodeInputSource('Page State','CurrentCartId',[]),'$state.CurrentCartId');
 assert.equal(decodeInputSource('$state.CurrentCartId').detail,'CurrentCartId');
 // The formula spelling of the same value decodes to the same mapping.
 assert.equal(decodeInputSource('@ThisPage.Input.CurrentCartId').detail,'CurrentCartId');
 assert.equal(decodeInputSource('@ThisPage.Session.Id').kind,'Session');
 assert.throws(()=>encodeInputSource('Page State','bad.key',[]));
 assert.deepEqual(bindPageStateProperties({value:0,label:'Total',
  stateBindings:{value:'CartTotal',label:'Missing'}},{CartTotal:1200}),
  {value:1200,label:'Total',stateBindings:{value:'CartTotal',label:'Missing'}});
});
test('Flow page output mappings expose only declared active-version outputs and validate page-state keys',()=>{
 const activeFlow={
  ...flow,activeVersion:2,resources:[
   {name:'oldOutput',label:'Old',type:'Variable',dataType:'Text',isCollection:false,
    availableForInput:false,availableForOutput:true},
   {name:'result',label:'Result',type:'Variable',dataType:'Text',isCollection:false,
    availableForInput:false,availableForOutput:true}
  ],versions:[
   {versionNumber:1,status:'Obsolete',savedAt:'',elements:[],connectors:[],resources:[
    {name:'oldOutput',label:'Old',type:'Variable',dataType:'Text',isCollection:false,
     availableForInput:false,availableForOutput:true}
   ]},
   {versionNumber:2,status:'Active',savedAt:'',elements:[],connectors:[],resources:[
    {name:'result',label:'Result',type:'Variable',dataType:'Text',isCollection:false,
     availableForInput:false,availableForOutput:true}
   ]}
  ]
 } as FlowDefinitionMetadata;
 assert.deepEqual(declaredFlowOutputs(activeFlow).map(resource=>resource.name),['result']);
 assert.deepEqual(resolveFlowOutputBindings({result:'done'},{result:'checkoutStatus'}),
  [{key:'checkoutStatus',value:'done'}]);
 assert.throws(()=>resolveFlowOutputBindings({result:'done'},{result:'bad.key'}),/valid variable names/);
});
const mappings={conversationDirectionFieldApiName:'way',conversationAccountFieldApiName:'account',
 conversationFromFieldApiName:'sender',conversationToFieldApiName:'recipient',conversationOccurredFieldApiName:'time',
 conversationBodyFieldApiName:'content',conversationIncomingValue:'IN',conversationOutgoingValue:'OUT'};
const rows=[{Id:'a',way:'IN',account:'allowed',sender:'123',time:'2026-01-01',content:'First'},
 {Id:'b',way:'OUT',account:'other',recipient:'123',time:'2026-01-02',content:'Private'}];
test('conversation adapter accepts a completely different schema and configured direction values',()=>{
 const result=buildChatterView(rows,mappings);
 assert.equal(result.conversations.length,2);assert.equal(result.messages[0].body,'First');
 assert.equal(result.messages[1].direction,'outbound');
 assert.deepEqual(buildChatterView(rows).messages,[]);
});
test('conversation presentation cannot expose another channel or grant send/assign itself',()=>{
 const result=presentPageRecords('ConversationThread',rows,{userId:'user',viewAll:false,
  grants:[{channelAccountId:'allowed',canRead:true,canSend:false,canAssign:false}]},mappings) as any;
 assert.deepEqual(result.messages.map((m:any)=>m.id),['a']);
 assert.equal(result.conversations[0].canSend,false);assert.equal(result.conversations[0].canAssign,false);
});

async function cartModule(React:unknown,window:unknown={}) {
 const source=await readFile(new URL('../src/component-libraries/shared/primitives/ShoppingCart/ShoppingCart.jsx',import.meta.url),'utf8');
 const built=await transform(source+'\nexport {currency,makeSnapshot,ShoppingCartTill};',{loader:'jsx',format:'cjs'});
 const sandbox={module:{exports:{} as any},React,window,document:{querySelector:()=>null},
  crypto:globalThis.crypto,Intl,URL,BroadcastChannel:undefined};
 vm.runInNewContext(built.code,sandbox);return sandbox.module.exports;
}
test.skip('[retired: tests a removed app or component] VAT-enabled cart rejects products without an explicit boolean tax classification',async()=>{
 const source=await readFile(new URL('../src/component-libraries/shared/primitives/ShoppingCart/ShoppingCart.jsx',import.meta.url),'utf8');
 assert.match(source,/vatRate > 0 && typeof vatValue !== "boolean"/);
 assert.match(source,/This product has no verified VAT applicability value/);
 assert.match(source,/vatApplicable: vatValue === true/);
});
test.skip('[retired: tests a removed app or component] basket cannot add products until VAT settings load and product tax status is explicitly verified',async()=>{
 const slots:any[]=[];let cursor=0;const scheduled:(()=>void)[]=[];const deps:any[][]=[];
 const handlers=new Map<string,any>();
 const React={createElement:(type:any,props:any,...children:any[])=>({type,props:props??{},children}),
  useState:(initial:any)=>{const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return[slots[i],(v:any)=>{slots[i]=typeof v==='function'?v(slots[i]):v;}];},
  useRef:(initial:any)=>{const i=cursor++;return slots[i]??(slots[i]={current:initial});},
  useEffect:(fn:()=>void,d:any[]=[])=>{const i=cursor++;if(!deps[i]||d.some((v,j)=>v!==deps[i][j])){deps[i]=d;scheduled.push(fn);}}};
 const window={addEventListener:(name:string,callback:any)=>handlers.set(name,callback),removeEventListener:()=>{}};
 const m=await cartModule(React,window);
 let releaseSettings:(value:any)=>void=()=>{};
 const settings=new Promise(resolve=>{releaseSettings=resolve});
 const props={viewMode:'basket',currencyCode:'GBP',vatRate:'',nameFieldApiName:'Label',priceFieldApiName:'Amount',
  vatApplicableFieldApiName:'Taxable',checkoutStatusOutput:'Status',checkoutRequestOutput:'Request',
  cartTargetKey:'cart',pageSessionKey:'page',loadCompanySettings:()=>settings};
 const render=()=>{cursor=0;m.ShoppingCartTill({props});for(const effect of scheduled.splice(0))effect();};
 const send=(product:any)=>handlers.get('metadrive:page-cart-add')({
  detail:{pageSessionKey:'page',cartTargetKey:'cart',record:product}
 });
 render();
 send({Id:'p1',Label:'Apple',Amount:1,Taxable:true});
 assert.equal(slots[0].length,0);
 assert.match(slots[3],/Financial settings are not ready/);
 releaseSettings({standardVatRate:20});
 await new Promise(resolve=>setTimeout(resolve,0));
 render();
 send({Id:'p1',Label:'Apple',Amount:1});
 assert.equal(slots[0].length,0);
 assert.match(slots[3],/no verified VAT applicability/);
 send({Id:'p1',Label:'Apple',Amount:1,Taxable:false});
 assert.equal(slots[0].length,1);
 assert.equal(slots[0][0].vatApplicable,false);
});
test.skip('[retired: tests a removed app or component] cart formatting does not invent a currency or an age approval outcome',async()=>{
 const m=await cartModule({});
 assert.throws(()=>m.currency(100,undefined));
 assert.match(m.currency(1234,'EUR'),/12/);
 const snapshot=m.makeSnapshot([{name:'Restricted',quantity:1,unitPriceMinor:200,ageRestricted:true}],'basket');
 assert.equal(snapshot.status,'basket');
});
test.skip('[retired: tests a removed app or component] Flow rejection preserves basket and never initiates a second checkout',async()=>{
 const slots:any[]=[];let cursor=0;const scheduled:(()=>void)[]=[];const deps:any[][]=[];
 const React={createElement:(type:any,props:any,...children:any[])=>({type,props:props??{},children}),
  useState:(initial:any)=>{const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return[slots[i],(v:any)=>{slots[i]=typeof v==='function'?v(slots[i]):v;}];},
  useRef:(value:any)=>{const i=cursor++;return slots[i]??(slots[i]={current:value});},
  useEffect:(fn:()=>void,d:any[]=[])=>{const i=cursor++;if(!deps[i]||d.some((v,j)=>v!==deps[i][j])){deps[i]=d;scheduled.push(fn);}}};
 const events=new Map();const window={addEventListener:(k:string,fn:any)=>events.set(k,fn),removeEventListener:()=>{}};
 const m=await cartModule(React,window);let calls=0;
 const props={viewMode:'basket',currencyCode:'EUR',vatRate:0,nameFieldApiName:'Label',priceFieldApiName:'Amount',
  checkoutStatusOutput:'State',checkoutRequestOutput:'Request',checkoutMessageOutput:'Notice',
  actionFlows:{checkout:{flowApiName:'ConfiguredCheckout'}},
  onAction:async(action:any)=>{calls++;return {outputs:{State:'failed',Request:action.value.requestId,Notice:'Approval refused'}};}};
 const render=()=>{cursor=0;const tree=m.ShoppingCartTill({props});for(const fn of scheduled.splice(0))fn();return tree;};
 render();await new Promise(resolve=>setTimeout(resolve,0));
 slots[0]=[{productId:'item',name:'Restricted',quantity:1,unitPriceMinor:100,vatApplicable:false,ageRestricted:true}];
 const tree=render();
 const find=(node:any):any=>{
  if(!node||typeof node!=='object')return undefined;
  if(node.type==='button'&&node.props.className==='one-btn one-btn--primary')return node;
  for(const child of node.children??[]){for(const item of Array.isArray(child)?child:[child]){const result=find(item);if(result)return result;}}
 };
 const button=find(tree);assert.equal(button.props.disabled,false);button.props.onClick();
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(calls,1);assert.equal(slots[0].length,1);assert.equal(slots[0][0].ageRestricted,true);
 // Another interview using the same Flow cannot change this checkout.
 events.get('metadrive:flow-completed')({detail:{flowApiName:'ConfiguredCheckout',outputs:{State:'complete',Request:'other'}}});
 assert.equal(slots[6],'failed');
});
test('secondary object field bindings resolve only within their selected object',()=>{
 const contacts={id:'contacts',apiName:'People',fields:[{id:'contact-name',apiName:'FullLabel'}]} as ObjectMetadata;
 const p={objectApiName:'RenamedObject',contactsObjectApiName:'metadata:contacts',contactNameFieldApiName:'metadata:contact-name'};
 assert.equal(resolveMetadataProperties(p,[object,contacts],[]).contactNameFieldApiName,'FullLabel');
 assert.equal(resolveMetadataProperties({...p,contactsObjectApiName:'metadata:deleted'},[object,contacts],[]).contactNameFieldApiName,'metadata:contact-name');
});
test.skip('[retired: tests a removed app or component] ChatterInbox compatibility retains the shared conversation renderer and all registered JSX compiles',async()=>{
 const {components}=await loadComponentCatalog();
 const alias=components.find((c:any)=>c.apiName==='ChatterInbox');
 const canonical=components.find((c:any)=>c.apiName==='ui_conversation');
 assert.ok(alias,'existing ChatterInbox pages retain their compatibility registration');
 assert.ok(canonical,'UNE conversation is the canonical registration');
 assert.equal(components.some((c:any)=>c.apiName==='OneConversation'),false,
  'retired OneConversation is not registered as a separate component');
 assert.equal(alias.jsxFile,'component-libraries/shared/primitives/Conversation/Conversation.jsx');
 assert.equal(alias.cssFile,'component-libraries/shared/primitives/Conversation/Conversation.css');
 assert.deepEqual(alias.defaults.actionFlows,{});
 assert.equal(canonical.jsxFile,'component-libraries/ui_conversation/UiConversation.jsx');
 assert.ok(!canonical.propertyDefinitions.some((p:any)=>p.propertyKey==='conversationsObjectApiName'),
  'AceChatter source mapping is private runtime configuration');
 const wrapper=await readFile(new URL('../src/component-libraries/ui_conversation/UiConversation.jsx',import.meta.url),'utf8');
 assert.ok(wrapper.includes('from "../shared/primitives/Conversation/Conversation.jsx"') ||
  wrapper.includes("from '../shared/primitives/Conversation/Conversation.jsx'"),
  'UI conversation imports the shared renderer');
 assert.ok(wrapper.includes('<OneComponent '),'UNE wrapper actually renders the shared component');
 for(const definition of components){
  const built=await buildBundledComponent(definition);
  assert.ok(built.compiledJs,definition.apiName);assert.ok(built.cssSource,definition.apiName);
 }
});

test('record page layout assignments resolve profile, type and wildcard defaults',()=>{
 const layouts=['fallback','specific','type','profile','wildcard'].map(id=>({
   id,label:id,sections:[],actions:['New','Edit'],relatedLists:[],customLinks:[]
 }));
 const object={
   apiName:'Order__c',fields:[],recordTypes:[{id:'retail',isDefault:true}],
   pageLayouts:layouts,pageLayoutAssignments:[
     {profileId:'manager',recordTypeId:'retail',pageLayoutId:'specific'},
     {profileId:'*',recordTypeId:'retail',pageLayoutId:'type'},
     {profileId:'manager',recordTypeId:'*',pageLayoutId:'profile'},
     {profileId:'*',recordTypeId:'*',pageLayoutId:'wildcard'}
   ]
 } as unknown as ObjectMetadata;
 assert.equal(pageLayoutForRecord(object,'retail','manager')?.id,'specific');
 assert.equal(pageLayoutForRecord(object,'retail','cashier')?.id,'type');
 assert.equal(pageLayoutForRecord(object,'wholesale','manager')?.id,'profile');
 assert.equal(pageLayoutForRecord(object,'wholesale','cashier')?.id,'wildcard');
 assert.equal(pageLayoutForRecord({...object,pageLayoutAssignments:[]},'','manager')?.id,'fallback');
 assert.equal(pageLayoutForRecord(object,'','cashier')?.id,'type');
});

test('Page Builder record filters support AND or OR without unsafe server prefiltering',()=>{
 const fields=[
  {apiName:'Status',label:'Status',dataType:'Text'},
  {apiName:'Category',label:'Category',dataType:'Text'}
 ] as any;
 const filters=[
  {field:'Status',operator:'Equals',value:'Active'},
  {field:'Category',operator:'Equals',value:'Featured'}
 ];
 const records=[
  {Status:'Active',Category:'Standard'},
  {Status:'Inactive',Category:'Featured'},
  {Status:'Active',Category:'Featured'},
  {Status:'Inactive',Category:'Standard'}
 ];
 assert.deepEqual(filterPageComponentRecords(records,filters,fields,{},'AND'),[records[2]]);
 assert.deepEqual(filterPageComponentRecords(records,filters,fields,{},'OR'),records.slice(0,3));
 const dynamic=[
  {field:'Status',operator:'Equals',value:{source:'PageState',key:'status'}},
  {field:'Category',operator:'Equals',value:'Featured'}
 ];
 const context={pageState:{status:'Active'}};
 const query=pageComponentRecordQuery(dynamic,fields,context,'OR');
 assert.equal(query.filter,undefined);
 assert.deepEqual(query.filters,[
  {field:'Status',operator:'eq',value:'Active'},
  {field:'Category',operator:'eq',value:'Featured'}
 ]);
 assert.equal(query.filterLogic,'1 OR 2');
 assert.equal(query.serverFilterable,true);
 assert.deepEqual(filterPageComponentRecords(records,dynamic,fields,context,'OR'),records.slice(0,3));
});
test('record component queries translate supported filters and disable unsafe formula paging',()=>{
 const fields=[
  {apiName:'Status',label:'Status',dataType:'Text'},
  {apiName:'Amount',label:'Amount',dataType:'Currency'},
  {apiName:'Summary',label:'Summary',dataType:'Text'},
  {apiName:'Calculated',label:'Calculated',dataType:'Formula(Currency)'}
 ] as any;
 const query=pageComponentRecordQuery([
  {field:'Status',operator:'Contains',value:'active'},
  {field:'Amount',operator:'Greater Than or Equal',value:'10'},
  {field:'Summary',operator:'Is Blank',value:''}
 ],fields,{},'AND');
 assert.equal(query.blocked,false);
 assert.deepEqual(query.filters,[
  {field:'Status',operator:'contains',value:'active'},
  {field:'Amount',operator:'gte',value:'10'},
  {field:'Summary',operator:'isBlank',value:''}
 ]);
 assert.equal(query.filterLogic,'1 AND 2 AND 3');
 assert.equal(query.serverFilterable,true);

 const formula=pageComponentRecordQuery([
  {field:'Calculated',operator:'Greater Than',value:'10'}
 ],fields);
 assert.equal(formula.blocked,false);
 assert.equal(formula.filters,undefined);
 assert.equal(formula.serverFilterable,false);
});

test('picklist record filters use metadata choices and preserve Contains with AND/OR',()=>{
 const fields=[
  {apiName:'Active',label:'Active',dataType:'Picklist',picklistValues:['true','false']},
  {apiName:'Group',label:'Group',dataType:'Picklist',picklistValues:['Drink','Food']},
  {apiName:'Enabled',label:'Enabled',dataType:'Checkbox'}
 ] as any;
 const records=[
  {Active:'true',Group:'Drink',Enabled:true},
  {Active:'true',Group:'Food',Enabled:false},
  {Active:'false',Group:'Drink',Enabled:false}
 ];
 const active={field:'Active',operator:'Contains',value:'true'};
 const drink={field:'Group',operator:'Equals',value:'Drink'};
 assert.equal(examineRecordFilter(active,fields),null);
 assert.equal(examineRecordFilter({...active,value:'free text'},fields),'Choose a value from the field picklist.');
 assert.equal(examineRecordFilter({...active,value:''},fields),'Choose a value from the field picklist.');
 assert.equal(examineRecordFilter({...active,value:{source:'PageState',key:'FilterValue'}},fields),null);
 assert.equal(examineRecordFilter({field:'Enabled',operator:'Contains',value:'true'},fields),
  'This operator is not supported for the selected field type.');
 assert.equal(examineRecordFilter({field:'Enabled',operator:'Equals',value:'maybe'},fields),
  'Choose True or False.');
 assert.deepEqual(filterPageComponentRecords(records,[active,drink],fields,{},'AND'),records.slice(0,1));
 assert.deepEqual(filterPageComponentRecords(records,[active,drink],fields,{},'OR'),records);
 assert.deepEqual(pageComponentRecordQuery([active,drink],fields,{},'AND').filters,[
  {field:'Active',operator:'contains',value:'true'},
  {field:'Group',operator:'eq',value:'Drink'}
 ]);
 assert.equal(pageComponentRecordQuery([active,drink],fields,{},'OR').filterLogic,'1 OR 2');
});
test('filter editor and smart ribbon expose typed popup without narrow legacy form styles',async()=>{
 const fs=await import('node:fs');
 const read=(file:string)=>fs.readFileSync(new URL(file,import.meta.url),'utf8');
 const editor=read('../src/component-libraries/shared/primitives/RecordFilterEditor/RecordFilterEditor.tsx');
 const css=read('../src/component-libraries/shared/primitives/RecordFilterEditor/RecordFilterEditor.css');
 const ribbon=read('../src/core/builders/PageBuilder/SmartRibbon.tsx');
 const popup=read('../src/core/builders/PageBuilder/SmartRibbon.css');
 assert.match(editor,/isPicklist\(field\)/);
 assert.match(editor,/isBooleanFilterField\(field\)/);
 assert.match(editor,/onLogicChange/);
 assert.match(editor,/type=\{isNumericFilterField\(field\) \? 'number' : valueType\}/);
 assert.match(ribbon,/className="smart-formula-filter"/);
 assert.match(ribbon,/aria-haspopup="dialog"/);
 assert.match(ribbon,/onLogicChange=\{filterLogic/);
 assert.match(css,/min-height:40px/);
 assert.match(popup,/width:min\(760px,calc\(100vw - 32px\)\)/);
});

test('Metadata-only POS Flow inputs project authorised fields and parse numeric Page State',()=>{
 const pageState:{[key:string]:unknown}={cashReceived:' 15.25 ',cartItems:[
  {Id:'private-id',Product:'product-1',Quantity:2,OriginalUnitPrice:5,Secret:'not transmitted'}
 ]};
 const resolve=(value:unknown)=>typeof value==='string'&&value.startsWith('$state.')
   ?pageState[value.slice(7)]:value;
 const money=encodeInputSource('Numeric Page State','cashReceived',[]);
 const items=encodeInputSource('Record Collection','cartItems:Product,Quantity',[]);
 assert.deepEqual(decodeInputSource(money).kind,'Numeric Page State');
 assert.equal(decodeInputSource(items).kind,'Record Collection');
 assert.equal(resolveStructuredFlowInput(money as Record<string,unknown>,resolve),15.25);
 assert.deepEqual(resolveStructuredFlowInput(items as Record<string,unknown>,resolve),[
  {Product:'product-1',Quantity:2}
 ]);
 assert.equal(resolveStructuredFlowInput({source:'ToNumber',value:'bad'},()=> '£20'),undefined);
 assert.equal(resolveStructuredFlowInput({source:'ProjectRecords',value:'$state.cartItems',
  fields:['Id']},resolve),undefined);
 assert.equal(resolveStructuredFlowInput({source:'ProjectRecords',value:'$state.cartItems',
  fields:['NotPresent']},resolve),undefined);
 assert.throws(()=>encodeInputSource('Record Collection','cartItems:Id',[]),/excluding Id/);
});

test('user-authored formula compiles to server filters without an empty-category regression',()=>{
 const fields=[
  {apiName:'Active',label:'Active',dataType:'Boolean'},
  {apiName:'MenuCategory',label:'Category',dataType:'Lookup(MenuCategory)',
   relationship:{targetObject:'MenuCategory',type:'Lookup',relationshipName:'MenuCategory'}},
  {apiName:'ImageUrl',label:'Image',dataType:'Text'}
 ] as any;
 const rules=[{field:'Active',operator:'Equals',value:true},
  {field:'ImageUrl',operator:'Is Not Blank',value:''}];
 const formula='IF(ISBLANK(@ThisPage.Input.categoryId), TRUE, @MenuCategory = @ThisPage.Input.categoryId)';
 const all=pageComponentRecordQuery(rules,fields,{pageState:{}},'AND',formula);
 assert.equal(all.blocked,false,all.error);
 assert.equal(all.filters?.length,2);
 assert.equal(all.filters?.some(item=>item.field==='MenuCategory'),false);
 const selected=pageComponentRecordQuery(rules,fields,{pageState:{categoryId:'cat1'}},'AND',formula);
 assert.equal(selected.blocked,false,selected.error);
 assert.equal(selected.filters?.length,3);
 assert.equal(selected.filters?.find(item=>item.field==='MenuCategory')?.value,'cat1');
 assert.equal(selected.filterLogic,'(1 AND 2) AND (3)');
 assert.equal(pageComponentRecordQuery(rules,fields,{pageState:{categoryId:null}},'AND',formula).blocked,false);
 assert.equal(pageComponentRecordQuery(rules,fields,{pageState:{categoryId:'cat2'}},'AND',formula)
  .filters?.find(item=>item.field==='MenuCategory')?.value,'cat2');
 const incorrect=pageComponentRecordQuery(rules,fields,{pageState:{}},'AND',
  'IF(ISBLANK(@ThisPage.Input.categoryId), TRUE, @DeletedField = @ThisPage.Input.categoryId)');
 // The optional branch is not used; the editor checks all branches at save time.
 assert.equal(incorrect.blocked,false);
 const invalid=pageComponentRecordQuery(rules,fields,{},'AND',
  '@MenuCategory & "something"');
 assert.equal(invalid.blocked,true);
 assert.match(invalid.error??'',/Filter formula/);
 const required=pageComponentRecordQuery([
  ...rules,{field:'MenuCategory',operator:'Equals',value:{source:'PageState',key:'categoryId'}}
 ],fields,{pageState:{}});
 assert.equal(required.blocked,true);
});
test('server filter formula handles AND/OR and rejects unserverable expressions',async()=>{
 const {compileRecordFilterFormula,validateRecordFilterFormula}=
  await import('../src/core/pages/PageRuntime/recordFilterFormula');
 const fields=[
  {apiName:'Category',label:'Category',dataType:'Text'},
  {apiName:'Active',label:'Active',dataType:'Boolean'}
 ] as any;
 const nested='IF(ISBLANK(@ThisPage.Input.pick), TRUE, AND(@Active = TRUE, OR(@Category = @ThisPage.Input.pick, @Category = "Offers")))';
 assert.equal(validateRecordFilterFormula(nested,fields),null);
 const valid=compileRecordFilterFormula(nested,fields,{pick:'c1'});
 assert.equal(valid.blocked,false,valid.error);
 assert.equal(valid.filters.length,3);
 assert.equal(valid.filterLogic,'(1 AND (2 OR 3))');
 assert.match(validateRecordFilterFormula('IF(ISBLANK(@ThisPage.Input.pick), TRUE, @Unknown = 1)',fields)??'',/readable @Field/);
 assert.equal(compileRecordFilterFormula('@Category = @ThisPage.Input.pick',fields,{}).blocked,true);
 assert.equal(compileRecordFilterFormula('IF(ISBLANK(@ThisPage.Input.pick), FALSE, TRUE)',fields,{}).blocked,true);
});


test('Field and Formula modes select the active record query without deleting saved rules',()=>{
 const fields=[{apiName:'Status',label:'Status',dataType:'Text'}] as any;
 const saved={filters:[{field:'Status',operator:'Equals',value:'Open'}],
   filterFormula:'@Status = "Closed"'};
 const field=activePageRecordFilters({...saved,filterMode:'Field'});
 assert.equal(field.formula,undefined);
 assert.deepEqual(field.filters,saved.filters);
 assert.deepEqual(pageComponentRecordQuery(field.filters,fields,{},'AND',field.formula).filters,
   [{field:'Status',operator:'eq',value:'Open'}]);
 const formula=activePageRecordFilters({...saved,filterMode:'Formula'});
 assert.deepEqual(formula.filters,[]);
 assert.equal(formula.formula,saved.filterFormula);
 assert.deepEqual(pageComponentRecordQuery(formula.filters,fields,{},'AND',formula.formula).filters,
   [{field:'Status',operator:'eq',value:'Closed'}]);
 assert.deepEqual(activePageRecordFilters(saved),
   {filters:saved.filters,formula:saved.filterFormula},
   'legacy pages without an explicit mode retain combined rules');
 assert.equal(saved.filters.length,1);
});

test('optional blank Page State skips only the chosen rule; AND/OR retain active conditions',()=>{
 const fields=[
  {apiName:'Category',label:'Category',dataType:'Text'},
  {apiName:'Active',label:'Active',dataType:'Boolean'}
 ] as any;
 const category={field:'Category',operator:'Equals',
  value:{source:'PageState',key:'categoryId',skipWhenBlank:true}};
 const active={field:'Active',operator:'Equals',value:'true'};
 const records=[
  {Category:'cat1',Active:true},{Category:'cat2',Active:true},
  {Category:'cat2',Active:false}
 ];
 const missing={pageState:{}};
 const selected={pageState:{categoryId:'cat1'}};
 const emptyQuery=pageComponentRecordQuery([category],fields,missing);
 assert.equal(emptyQuery.blocked,false);
 assert.equal(emptyQuery.serverFilterable,true);
 assert.equal(emptyQuery.filters,undefined);
 assert.deepEqual(filterPageComponentRecords(records,[category],fields,missing),records);
 assert.deepEqual(pageComponentRecordQuery([category],fields,selected).filters,
  [{field:'Category',operator:'eq',value:'cat1'}]);
 assert.deepEqual(filterPageComponentRecords(records,[category],fields,selected),
  [records[0]]);
 const orQuery=pageComponentRecordQuery([category,active],fields,missing,'OR');
 assert.equal(orQuery.blocked,false);
 assert.deepEqual(orQuery.filters,[{field:'Active',operator:'eq',value:'true'}]);
 assert.deepEqual(filterPageComponentRecords(records,[category,active],fields,missing,'OR'),
  [records[0],records[1]],'an ignored OR clause must never match all records');
 assert.deepEqual(filterPageComponentRecords(records,[category,active],fields,missing,'AND'),
  [records[0],records[1]]);
 const two=pageComponentRecordQuery([category,active],fields,selected,'OR');
 assert.equal(two.filterLogic,'1 OR 2');
 assert.equal(two.filters?.length,2);
 assert.deepEqual(filterPageComponentRecords(records,[category,active],fields,selected,'AND'),
  [records[0]]);
 const strict={...category,value:{source:'PageState',key:'categoryId'}};
 assert.equal(pageComponentRecordQuery([strict],fields,missing).blocked,true,
  'missing required Page State must remain fail-closed');
 assert.equal(pageComponentRecordQuery([category],fields,{pageState:{categoryId:0}}).blocked,false);
 assert.equal(pageComponentRecordQuery([category],fields,{pageState:{categoryId:false}}).blocked,false);
 const invalid={...category,value:{source:'PageState',key:'',skipWhenBlank:true}};
 assert.equal(pageComponentRecordQuery([invalid],fields,missing).blocked,true,
  'optional filters with invalid metadata are not silently ignored');
});

test('optional Page State conditions can coexist with a legacy formula without widening it',()=>{
 const fields=[
  {apiName:'Category',label:'Category',dataType:'Text'},
  {apiName:'Active',label:'Active',dataType:'Boolean'}
 ] as any;
 const rules=[{field:'Category',operator:'Equals',
  value:{source:'PageState',key:'categoryId',skipWhenBlank:true}}];
 const noCategory=pageComponentRecordQuery(rules,fields,{pageState:{}},'AND','@Active = TRUE');
 assert.equal(noCategory.blocked,false,noCategory.error);
 assert.deepEqual(noCategory.filters,[{field:'Active',operator:'eq',value:'true'}]);
 const selected=pageComponentRecordQuery(rules,fields,{pageState:{categoryId:'cat1'}},'AND','@Active = TRUE');
 assert.equal(selected.blocked,false,selected.error);
 assert.equal(selected.filters?.length,2);
});

test('single effective OR lookup condition still uses complete server paging',()=>{
 const fields=[
  {apiName:'Category',label:'Category',dataType:'Lookup(Category)',
   relationship:{targetObject:'Category',type:'Lookup',relationshipName:'Category'}},
  {apiName:'Name',label:'Name',dataType:'Text'}
 ] as any;
 const chosen={field:'Category',operator:'Equals',
  value:{source:'PageState',key:'categoryId',skipWhenBlank:true}};
 const optionalName={field:'Name',operator:'Equals',
  value:{source:'PageState',key:'nameSearch',skipWhenBlank:true}};
 const one=pageComponentRecordQuery([chosen],fields,{pageState:{categoryId:'cat1'}},'OR');
 assert.equal(one.serverFilterable,true);
 assert.deepEqual(one.filters,[{field:'Category',operator:'eq',value:'cat1'}]);
 const afterSkipping=pageComponentRecordQuery([chosen,optionalName],fields,
  {pageState:{categoryId:'cat1'}},'OR');
 assert.equal(afterSkipping.serverFilterable,true);
 assert.deepEqual(afterSkipping.filters,[{field:'Category',operator:'eq',value:'cat1'}]);
 const both=pageComponentRecordQuery([chosen,optionalName],fields,
  {pageState:{categoryId:'cat1',nameSearch:'test'}},'OR');
 assert.equal(both.serverFilterable,false,
  'multiple OR terms involving lookup relationships retain conservative fallback');
});

test('visible Data ƒx can move a caption comparison to server-side wildcard record filter',async()=>{
 const {displayComparisonFilter,moveDisplayComparisonToFilter}=
  await import('../src/core/builders/PageBuilder/dataFormulaFilterTransfer');
 const {compileRecordFilterFormula}=
  await import('../src/core/pages/PageRuntime/recordFilterFormula');
 const fields=[{apiName:'Name',label:'Name',dataType:'Text'},
  {apiName:'Active',label:'Active',dataType:'Boolean'}] as any;
 assert.deepEqual(displayComparisonFilter('@Name="dess*"',fields),
  {formula:'@Name="dess*"',displayField:'@Name'});
 const properties={objectApiName:'MenuCategory',textSource:'@Name="dess*"',
  filters:[{field:'Active',operator:'Equals',value:true}],
  filterMode:'Field',label:'Menu items',tabCount:8};
 const moved=moveDisplayComparisonToFilter(properties,fields);
 assert.ok(moved);
 assert.equal(moved.textSource,'@Name');
 assert.equal(moved.filterFormula,'@Name="dess*"');
 assert.equal(moved.filterMode,undefined);
 assert.deepEqual(moved.filters,properties.filters);
 assert.equal(moved.label,'Menu items');
 assert.equal(moved.tabCount,8);
 assert.equal(properties.textSource,'@Name="dess*"','existing state remains immutable');
 const compiled=compileRecordFilterFormula(moved.filterFormula,fields);
 assert.equal(compiled.blocked,false,compiled.error);
 assert.deepEqual(compiled.filters,[{field:'Name',operator:'matches',value:'dess*'}]);
 const query=pageComponentRecordQuery(properties.filters,fields,{},'AND',moved.filterFormula);
 assert.equal(query.blocked,false,query.error);
 assert.deepEqual(query.filters,[
  {field:'Active',operator:'eq',value:'true'},
  {field:'Name',operator:'matches',value:'dess*'}
 ]);
 assert.equal(moveDisplayComparisonToFilter({...properties,filterFormula:'@Name="other*"'},fields),null,
  'do not silently overwrite an existing saved filter');
 assert.equal(displayComparisonFilter('@Name & " - price"',fields),null,
  'ordinary label formulas must not become record filters');
 assert.equal(displayComparisonFilter('@Missing="dess*"',fields),null,
  'unreadable fields must not be accepted');
});
