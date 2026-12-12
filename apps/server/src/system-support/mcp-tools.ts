import {z} from 'zod';
import type {RecordEngine} from '../system-files/record-engine.js';
import type {FlowRuntime} from '../system-files/flow-runtime.js';
import type {PageRuntime} from '../system-files/page-runtime.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import type {ObjectDefinitionService} from '../system-files/object-definition.js';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {PlatformTenantService} from '../system-files/platform-tenant-service.js';
import {execFile} from 'node:child_process';
import {createConnection} from 'node:net';
import {promisify} from 'node:util';
import {readPageComponents,updatePageComponents,type PageComponent} from './mcp-page-components.js';
import {assertMetadataPackageEditable} from './metadata-package-service.js';
import {listAppVersions} from './app-version-service.js';
import {loadTenantApps} from '../app-runtime/TenantAppLoader.js';
import {flowFormulaReferences} from '../system-files/flow-formula-runtime.js';
const execute=promisify(execFile);
export async function brokerOperation(request:{action:string;service:string;release?:string}):Promise<{output:string}>{
 const socketPath=process.env.METADRIVE_MCP_BROKER_SOCKET;
 if(!socketPath)throw Error('Operations broker is not configured');
 return await new Promise((resolve,reject)=>{
  let finished=false,buffer='';
  const sock=createConnection({path:socketPath});
  const fail=()=>{if(!finished){finished=true;sock.destroy();reject(Error('Operations broker unavailable'));}};
  sock.setTimeout(15000,fail);
  sock.on('error',fail);
  sock.on('connect',()=>sock.write(JSON.stringify(request)+'\n'));
  sock.on('data',(chunk:Buffer)=>{
   buffer+=chunk.toString('utf8');
   if(buffer.length>256*1024){fail();return;}
   const index=buffer.indexOf('\n');
   if(index<0)return;
   try{
    const answer=JSON.parse(buffer.slice(0,index));
    if(typeof answer.output!=='string')throw Error('Invalid broker response');
    if(!finished){finished=true;sock.end();resolve({output:answer.output});}
   }catch{fail();}
  });
  sock.on('close',fail);
 });
}
export type McpActor={tenant_id:string;user_id:string};
export type McpServices={records:RecordEngine;flows:FlowRuntime;pages:PageRuntime;rbac:RbacEngine;definitions:ObjectDefinitionService;db:SqlPersistence;platform:PlatformTenantService};
const identifier=z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,199}$/);
const values=z.record(z.unknown());
const layout=z.enum(['Mobile','Desktop','Tablet','Custom']);
const schemas={
 list_records:z.object({object:identifier,limit:z.number().int().min(1).max(100).default(50),offset:z.number().int().min(0).max(1000000).default(0),search:z.string().max(256).optional()}).strict(),
 get_record:z.object({object:identifier,id:z.string().uuid()}).strict(),
 create_record:z.object({object:identifier,values}).strict(),
 update_record:z.object({object:identifier,id:z.string().uuid(),values}).strict(),
 delete_record:z.object({object:identifier,id:z.string().uuid()}).strict(),
 list_objects:z.object({}).strict(),
 describe_object:z.object({object:identifier}).strict(),
 list_apps:z.object({}).strict(),
 get_app:z.object({app:identifier}).strict(),
 run_flow:z.object({flow:identifier,inputs:values.default({})}).strict(),
 create_page:z.object({page:identifier,definition:values}).strict(),
 set_page_apps:z.object({page:identifier,apps:z.array(identifier).max(20),
  formFactors:z.array(z.enum(['Desktop','Phone','Tablet','Custom'])).min(1).max(4).default(['Desktop'])}).strict(),
 get_page_layout:z.object({page:identifier,variant:layout.default('Desktop'),view:z.enum(['draft','published']).default('draft')}).strict(),
 get_flow_definition:z.object({flow:identifier}).strict(),
 create_flow_draft:z.object({flow:identifier,definition:values}).strict(),
 save_page_draft:z.object({page:identifier,variant:layout.default('Desktop'),definition:values}).strict(),
 publish_page_draft:z.object({page:identifier,variant:layout.default('Desktop'),expectedRevision:z.number().int().min(1)}).strict(),
 get_page_components:z.object({page:identifier,variant:layout.optional(),view:z.enum(['draft','published']).default('published'),
  components:z.array(z.string().min(1).max(200)).max(100).optional(),search:z.string().min(1).max(200).optional(),
  properties:z.array(z.string().min(1).max(120)).max(100).optional()}).strict(),
 update_page_components:z.object({page:identifier,
  changes:z.array(z.object({component:z.string().min(1).max(200),set:values.optional(),
   unset:z.array(z.string().min(1).max(240)).max(100).optional(),
   position:z.object({x:z.number().optional(),y:z.number().optional(),width:z.number().positive().optional(),height:z.number().positive().optional()}).strict().optional(),
   visible:z.boolean().optional(),label:z.string().max(200).optional(),remove:z.boolean().optional()}).strict()).max(100).default([]),
  add:z.array(values).max(50).optional(),publish:z.boolean().default(false)}).strict(),
 // Metadata (Object Manager): a field object is the same shape the Object Manager sends
 // ({apiName, dataType, label, relatedObject, picklistValues, length, required, unique, formula...}).
 create_object:z.object({object:identifier,label:z.string().min(1).max(200),fields:z.array(values).max(100).default([])}).strict(),
 create_field:z.object({object:identifier,field:values}).strict(),
 update_field:z.object({object:identifier,field:identifier,changes:values}).strict(),
 server_operation:z.object({action:z.enum(['status','logs','restart','activate_release','mail_diagnostic']),service:z.enum(['api','worker']).default('api'),release:z.string().regex(/^[a-f0-9]{40}$/).optional()}).strict()
};
const descriptions:Record<keyof typeof schemas,string>={
 list_records:'Read database records through tenant, record and field permissions. Paginate with offset.',
 get_record:'Read one database record through the shared record engine.',
 create_record:'Create a database record with validation and normal triggers.',
 update_record:'Edit a database record with validation and normal triggers.',
 delete_record:'Delete a database record using normal permissions and recovery behavior.',
 describe_object:'Describe readable fields on a database object before querying or editing records.',
 list_objects:'List objects the signed-in user can read.',
 list_apps:'Read-only: list the apps the App Switcher runs for this tenant, each with its latest published App Studio version and that version\'s home page (null if it has none). Use list_apps, then get_app, then the page tools (get_page_components, update_page_components) with the page apiName; edits are drafts until publish_page_draft.',
 get_app:'Read-only: list one app\'s App Studio versions (version, published, homePage, and pageList with each page apiName and whether it is a menu page), marking the live one. Fails if the app is not available to this tenant. Use list_apps, then get_app, then the page tools with a page apiName; edits are drafts until publish_page_draft.',
 run_flow:'Execute a published MetaDrive flow with the signed-in user permissions.',
 create_page:'Create a new tenant Page Builder page as a draft through the shared SQL Page Runtime. Never overwrite an existing page.',
 set_page_apps:'Set which apps an existing page belongs to (its App Default activation), the same as Page Properties > Activation. apps = app API names from list_apps; an empty list removes the page from every app. Other activation rules (Org Default, profile or record type) are kept. Does not publish layouts.',
 get_page_layout:'Read a tenant Page Builder draft or published layout through the shared SQL runtime and Page permissions.',
 get_flow_definition:'Read a tenant Flow graph through the existing versioned SQL Flow Editor and central RBAC.',
 create_flow_draft:'Create a missing Flow as a draft through the existing SQL Flow Editor; reject existing names and never activate implicitly.',
 save_page_draft:'Save a versioned tenant Page Builder draft using its existing revision, validating component contracts and preserving the published page.',
 publish_page_draft:'Publish the named Page Builder draft only if its revision still matches. Requires Page manage permission.',
 get_page_components:'Compact Page Builder read: without components or search it lists every component (id, navigator name, type, parent, position); with them it returns only the matching components and their properties. Defaults to the page\'s main device layout, published view.',
 update_page_components:'Change named components on a Page Builder page without sending the whole layout: set or unset properties (dot paths such as actionFlows.click.formula), move, show or hide, rename, remove or add components. Edits Desktop (which holds formulas and data) and every device layout the page uses, re-basing inheriting layouts; each save is a versioned draft, publish=true publishes them with the revision check.',
 create_object:'Object Manager: create a new Object (API name, label) with optional fields. Needs the right to create Objects. New fields are readable only by roles that are given them (FieldAccess).',
 create_field:'Object Manager: add one field to an Object. field = {apiName, dataType (text, number, currency, percent, boolean, date, datetime, picklist, multipicklist, reference, formula, rollup, autonumber, email, phone, url, textarea...), label, relatedObject (reference), picklistValues (picklist), length, required, unique, formula: {expression, returnType}}.',
 update_field:'Object Manager: change a field (label, picklist values, required, help text...) the same way the Object Manager does; changes = the field properties to change.',
 server_operation:'Platform administrators: inspect service status or logs, restart API/worker, or activate an already built immutable API release. Requires the installed operations helper. Does not build or fetch code.'
};
// JSON schemas are derived from the same Zod validators used for execution.
import {zodToJsonSchema} from 'zod-to-json-schema';
export const mcpTools=Object.entries(schemas).map(([name,schema])=>({name,description:descriptions[name as keyof typeof schemas],inputSchema:zodToJsonSchema(schema,{$refStrategy:'none'}),annotations:{readOnlyHint:['list_records','get_record','list_objects','describe_object','list_apps','get_app','get_page_layout','get_page_components','get_flow_definition'].includes(name),destructiveHint:!['list_records','get_record','list_objects','describe_object','list_apps','get_app','get_page_layout','get_page_components','get_flow_definition','create_record','create_page','save_page_draft','create_flow_draft','create_object','create_field'].includes(name),openWorldHint:name==='run_flow'}}));
/** Scope choices are permission alternatives, not implicit RBAC grants.
 * All tools still run under the caller's tenant, user and OneEngine rules. */
export function mcpToolScopes(name:string):readonly string[]{
 if(['list_records','get_record'].includes(name))return ['records:read'];
 if(['create_record','update_record','delete_record'].includes(name))return ['records:write'];
 if(['list_objects','describe_object'].includes(name))return ['metadata:read','objects:read','fields:read'];
 if(name==='get_page_layout'||name==='get_page_components'||name==='list_apps'||name==='get_app')return ['metadata:read','pages:read'];
 if(name==='get_flow_definition')return ['metadata:read','flows:read'];
 if(name==='create_page'||name==='set_page_apps'||name==='save_page_draft'||name==='publish_page_draft'||name==='update_page_components')return ['metadata:write','pages:manage'];
 if(name==='create_flow_draft')return ['metadata:write','flows:manage'];
 if(name==='create_object'||name==='create_field'||name==='update_field')return ['metadata:write'];
 if(name==='run_flow')return ['flows:execute'];
 if(name==='server_operation')return ['operations:manage','operations:read'];
 throw Error('Unknown MCP tool');
}
/** Retain the legacy mapping contract for callers relying on the original scope. */
export function mcpToolScope(name:string):string{return mcpToolScopes(name)[0];}
export function mcpToolAllowed(name:string,scopes:ReadonlySet<string>,input?:unknown):boolean{
 if(!mcpToolScopes(name).some(scope=>scopes.has(scope)))return false;
 if(name==='server_operation'&&!scopes.has('operations:manage')){
  const action=input&&typeof input==='object'&&!Array.isArray(input)
   ?(input as Record<string,unknown>).action:undefined;
  return ['status','logs','mail_diagnostic'].includes(String(action));
 }
 return true;
}

/** A formula field may only name fields its creator can read (same rule as the Object Manager). */
async function authorizeFieldFormula(rbac:RbacEngine,tenant:string,user:string,field:Record<string,unknown>){
 const formula=field.formula as {expression?:unknown}|undefined;
 const expression=formula&&typeof formula==='object'&&typeof formula.expression==='string'?formula.expression
  :typeof field.formulaExpression==='string'?field.formulaExpression:'';
 if(!expression)return;
 for(const reference of flowFormulaReferences(expression)){
  const match=/^([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)$/.exec(reference);
  if(!match)throw Error('Formula references must use Object.Field names');
  await rbac.require(tenant,user,match[1],'read');
  await rbac.require(tenant,user,match[1]+'.'+match[2],'read');
 }
}
/** The Object as describe_object shows it, after a metadata change. */
async function describeCreated(s:McpServices,tenant:string,user:string,object:string){
 const definition=await s.definitions.get(tenant,object);
 const fields=[];
 for(const field of definition.fields)if(await s.rbac.allowed(tenant,user,object+'.'+field.apiName,'read'))
  fields.push({apiName:field.apiName,label:field.label,dataType:field.dataType,required:field.required});
 return {apiName:definition.apiName,label:definition.label,fields};
}
export async function callMcpTool(s:McpServices,a:McpActor,name:string,input:unknown){
 const t=a.tenant_id,u=a.user_id;
 if(name==='list_records'){const p=schemas.list_records.parse(input);return s.records.list(t,u,p.object,p.limit,p.offset,{search:p.search});}
 if(name==='get_record'){const p=schemas.get_record.parse(input);return s.records.get(t,u,p.object,p.id);}
 if(name==='create_record'){const p=schemas.create_record.parse(input);return {id:await s.records.create(t,u,p.object,p.values)};}
 if(name==='update_record'){const p=schemas.update_record.parse(input);await s.records.update(t,u,p.object,p.id,p.values);return {updated:true};}
 if(name==='delete_record'){const p=schemas.delete_record.parse(input);await s.records.remove(t,u,p.object,p.id);return {deleted:true};}
 if(name==='list_objects'){
  schemas.list_objects.parse(input);await s.rbac.require(t,u,'ObjectDefinition','read');
  const result=[];for(const object of await s.definitions.list(t))if(await s.rbac.allowed(t,u,object.apiName,'read'))result.push({apiName:object.apiName,label:object.label});return result;
 }
 if(name==='describe_object'){
  const p=schemas.describe_object.parse(input);
  await s.rbac.require(t,u,'ObjectDefinition','read');await s.rbac.require(t,u,p.object,'read');
  const object=await s.definitions.get(t,p.object);const fields=[];
  for(const f of object.fields)if(await s.rbac.allowed(t,u,p.object+'.'+f.apiName,'read'))fields.push({apiName:f.apiName,label:f.label,dataType:f.dataType,required:f.required});
  return {apiName:object.apiName,label:object.label,fields};
 }
 if(name==='list_apps'){
  schemas.list_apps.parse(input);await s.rbac.require(t,u,'PageDefinition','read');
  const result=[];
  for(const app of await loadTenantApps(s.db,t)){
   if(!await s.rbac.allowed(t,u,'App:'+app.api_name,'read'))continue;
   const live=(await listAppVersions(s.db,t,app.api_name)).find(version=>version.published);
   result.push({apiName:app.api_name,label:app.label,description:app.description??'',
    publishedVersion:live?.version??null,homePage:live?.homePage||null});
  }
  return result;
 }
 if(name==='get_app'){
  const p=schemas.get_app.parse(input);
  await s.rbac.require(t,u,'PageDefinition','read');
  const app=(await loadTenantApps(s.db,t)).find(row=>row.api_name===p.app);
  if(!app)throw Error('App '+p.app+' is not available to this tenant');
  await s.rbac.require(t,u,'App:'+app.api_name,'read');
  const versions=await listAppVersions(s.db,t,app.api_name);
  return {apiName:app.api_name,label:app.label,description:app.description??'',
   publishedVersion:versions.find(version=>version.published)?.version??null,
   versions:versions.map(v=>({version:v.version,published:v.published,homePage:v.homePage||null,pageList:v.pageList}))};
 }
 if(name==='run_flow'){const p=schemas.run_flow.parse(input);return s.flows.execute(t,p.flow,u,p.inputs);}
 if(name==='get_flow_definition'){
  const p=schemas.get_flow_definition.parse(input);
  await s.rbac.require(t,u,'FlowDefinition','read');
  return s.flows.loadEditor(t,p.flow);
 }
 if(name==='create_flow_draft'){
  const p=schemas.create_flow_draft.parse(input);
  await s.rbac.require(t,u,'FlowDefinition','manage');
  if(p.definition.apiName!==p.flow||p.definition.status!=='Draft')
   throw Error('New Flows must be named draft definitions');
  return s.flows.saveEditor(t,u,p.flow,p.definition,true);
 }
 if(name==='create_page'){
  const p=schemas.create_page.parse(input);
  await s.rbac.require(t,u,'PageDefinition','manage');
  // A new Page must always begin as a draft, with no existing name overwritten.
  if(p.definition.apiName!==p.page||p.definition.status!=='Draft')
   throw Error('New Pages must be named draft definitions');
  return s.pages.save(t,p.page,p.definition,true);
 }
 if(name==='set_page_apps'){
  const p=schemas.set_page_apps.parse(input);
  await s.rbac.require(t,u,'PageDefinition','manage');
  // Only the App Default rules change; components, layouts and other rules are untouched.
  return s.pages.setAppActivation(t,p.page,p.apps,p.formFactors);
 }
 if(name==='get_page_layout'){
  const p=schemas.get_page_layout.parse(input);
  await s.rbac.require(t,u,'PageDefinition','read');
  return p.view==='draft'?s.pages.editor(t,p.page,p.variant):s.pages.metadata(t,p.page,p.variant);
 }
 if(name==='save_page_draft'){
  const p=schemas.save_page_draft.parse(input);
  await s.rbac.require(t,u,'PageDefinition','manage');
  // Never accept an unversioned blind overwrite of tenant-authored content.
  if(typeof p.definition.draftRevision!=='number'||!Number.isInteger(p.definition.draftRevision)||p.definition.draftRevision<0)
   throw Error('A current draftRevision is required');
  return s.pages.saveLayoutDraft(t,p.page,p.variant,p.definition,u);
 }
 if(name==='get_page_components'){
  const p=schemas.get_page_components.parse(input);
  await s.rbac.require(t,u,'PageDefinition','read');
  return readPageComponents(s.pages,t,p);
 }
 if(name==='update_page_components'){
  const p=schemas.update_page_components.parse(input);
  await s.rbac.require(t,u,'PageDefinition','manage');
  if(!p.changes.length&&!p.add?.length)throw Error('Nothing to change');
  return updatePageComponents(s.pages,t,u,{...p,add:p.add as PageComponent[]|undefined});
 }
 if(name==='publish_page_draft'){
  const p=schemas.publish_page_draft.parse(input);
  await s.rbac.require(t,u,'PageDefinition','manage');
  return s.pages.publishLayoutChecked(t,p.page,p.variant,p.expectedRevision,u);
 }
 if(name==='create_object'){
  const p=schemas.create_object.parse(input);
  await s.rbac.require(t,u,'ObjectDefinition','create');
  for(const field of p.fields)await authorizeFieldFormula(s.rbac,t,u,field);
  await s.definitions.create(t,p.object,p.label,p.fields);
  return describeCreated(s,t,u,p.object);
 }
 if(name==='create_field'){
  const p=schemas.create_field.parse(input);
  await assertMetadataPackageEditable(s.db,t,'object',p.object);
  await s.rbac.require(t,u,'FieldDefinition','create');
  const field=p.field;
  if(typeof field.apiName!=='string'||typeof field.dataType!=='string')throw Error('field needs apiName and dataType');
  const related=field.relatedObject??(field.relationship as {targetObject?:unknown}|undefined)?.targetObject;
  if(related!==undefined&&typeof related!=='string')throw Error('relatedObject must be an Object API name');
  await authorizeFieldFormula(s.rbac,t,u,field);
  await s.definitions.addField(t,p.object,field.apiName,field.dataType,related as string|undefined,
   typeof field.label==='string'?field.label:undefined,field);
  return describeCreated(s,t,u,p.object);
 }
 if(name==='update_field'){
  const p=schemas.update_field.parse(input);
  await assertMetadataPackageEditable(s.db,t,'object',p.object);
  await s.rbac.require(t,u,'FieldDefinition','manage');
  await s.rbac.require(t,u,p.object,'edit');
  await authorizeFieldFormula(s.rbac,t,u,p.changes);
  await s.definitions.updateField(t,p.object,p.field,p.changes,u);
  return describeCreated(s,t,u,p.object);
 }
 if(name==='server_operation'){
  const p=schemas.server_operation.parse(input);
  if((p.action==='activate_release')!==!!p.release)throw Error('Release SHA is required only for activate_release');
  if(p.action==='activate_release'&&p.service!=='api')throw Error('Release activation supports the API service only');
  await s.platform.requirePlatform(t,u);
  await s.rbac.require(t,u,'PlatformOperations',p.action==='status'||p.action==='logs'||p.action==='mail_diagnostic'?'read':'manage');
  if(process.env.METADRIVE_MCP_OPERATIONS!=='enabled')throw Error('Server operations are not installed/enabled');
  // Record the attempt before starting a privileged operation; fail closed if auditing fails.
  await s.db.query('INSERT INTO md_security_events(tenant_id,actor_user_id,action,details) VALUES($1,$2,$3,$4::jsonb)',[t,u,'McpServerOperationRequested',JSON.stringify(p)]);
  try{
   const result=process.env.METADRIVE_MCP_BROKER_SOCKET
    ? await brokerOperation(p)
    : {output:(await execute('/usr/bin/sudo',['-n','/usr/local/sbin/metadrive-mcp-operations',p.action,p.service,...(p.release?[p.release]:[])],{timeout:15000,maxBuffer:256*1024,env:{PATH:'/usr/sbin:/usr/bin:/sbin:/bin',LANG:'C.UTF-8'}})).stdout};
   await s.db.query('INSERT INTO md_security_events(tenant_id,actor_user_id,action,details) VALUES($1,$2,$3,$4::jsonb)',[t,u,'McpServerOperationAccepted',JSON.stringify(p)]);
   return {output:result.output};
  }catch{
   await s.db.query('INSERT INTO md_security_events(tenant_id,actor_user_id,action,details) VALUES($1,$2,$3,$4::jsonb)',[t,u,'McpServerOperationFailed',JSON.stringify(p)]);
   throw Error('Server operation failed; inspect the system journal on the VM');
  }
 }
 throw Error('Unknown MCP tool');
}
