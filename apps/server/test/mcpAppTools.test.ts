import test from 'node:test';
import assert from 'node:assert/strict';
import {callMcpTool,mcpTools,mcpToolScopes,type McpServices} from '../src/system-support/mcp-tools.js';

test('list_apps and get_app are listed as read-only page metadata tools', ()=>{
 const byName=new Map(mcpTools.map(tool=>[tool.name,tool]));
 for(const name of ['list_apps','get_app']){
  const tool=byName.get(name);
  assert.ok(tool,'tool is listed: '+name);
  assert.equal(tool.annotations.readOnlyHint,true,name+' is read-only');
  assert.equal(tool.annotations.destructiveHint,false,name+' is not destructive');
  assert.deepEqual(mcpToolScopes(name),['metadata:read','pages:read']);
 }
});

test('list_apps takes no input and reads apps and their published version', async()=>{
 const inputs:string[]=[];
 const services={
  db:{query:async(sql:string)=>{inputs.push(sql);return {rows:[],rowCount:0};}},
  rbac:{require:async()=>{},allowed:async()=>true}
 } as unknown as McpServices;
 const actor={tenant_id:'t',user_id:'u'};
 assert.deepEqual(await callMcpTool(services,actor,'list_apps',{}),[]);
 assert.equal(inputs.length,1,'only the installed-apps query runs when the tenant has none');
 await assert.rejects(callMcpTool(services,actor,'list_apps',{apps:true}),/Unrecognized key|unrecognized/i);
});

test('list_apps hides an app the user cannot read', async()=>{
 const required:string[][]=[],checked:string[]=[];
 const installed=(apiName:string,label:string)=>({id:apiName,api_name:apiName,label,description:null,revision:null,
  lock_enabled:null,lock_idle_minutes:null,guest_enabled:null,guest_page:null,guest_profile:null,guest_object:null,
  run_published_code:false});
 const services={
  db:{query:async(sql:string)=>({rows:sql.includes('md_app_installations')
   ?[installed('Shop','Shop'),installed('Ops','Ops')]:[],rowCount:0})},
  rbac:{require:async(...args:string[])=>{required.push(args);},
   allowed:async(_t:string,_u:string,resource:string)=>{checked.push(resource);return resource==='App:Shop';}}
 } as unknown as McpServices;
 const apps=await callMcpTool(services,{tenant_id:'t',user_id:'u'},'list_apps',{});
 assert.deepEqual(apps,[{apiName:'Shop',label:'Shop',description:'',publishedVersion:null,homePage:null}]);
 assert.deepEqual(checked,['App:Shop','App:Ops']);
 assert.deepEqual(required,[['t','u','PageDefinition','read']]);
});

test('get_app refuses an app the tenant does not have', async()=>{
 const required:string[][]=[];
 const services={
  db:{query:async()=>({rows:[],rowCount:0})},
  rbac:{require:async(...args:string[])=>{required.push(args);},allowed:async()=>true}
 } as unknown as McpServices;
 await assert.rejects(callMcpTool(services,{tenant_id:'t',user_id:'u'},'get_app',{app:'Missing'}),
  /App Missing is not available to this tenant/);
 assert.deepEqual(required,[['t','u','PageDefinition','read']],'no App check for an unknown app');
});

test('set_page_apps changes only the App Default activation and needs Page manage', async()=>{
 const tool=mcpTools.find(item=>item.name==='set_page_apps');
 assert.ok(tool,'set_page_apps is listed');
 assert.equal(tool.annotations.readOnlyHint,false);
 assert.deepEqual(mcpToolScopes('set_page_apps'),['metadata:write','pages:manage']);
 const required:string[][]=[],calls:unknown[][]=[];
 const services={
  rbac:{require:async(...args:string[])=>{required.push(args);},allowed:async()=>true},
  pages:{setAppActivation:async(...args:unknown[])=>{calls.push(args);return {apiName:'smart_staff'};}}
 } as unknown as McpServices;
 const actor={tenant_id:'t',user_id:'u'};
 await callMcpTool(services,actor,'set_page_apps',{page:'smart_staff',apps:['SMARTTILL']});
 assert.deepEqual(required,[['t','u','PageDefinition','manage']]);
 assert.deepEqual(calls,[['t','smart_staff',['SMARTTILL'],['Desktop']]]);
 await assert.rejects(callMcpTool(services,actor,'set_page_apps',{page:'smart_staff',apps:['SMARTTILL'],formFactors:[]}));
});
