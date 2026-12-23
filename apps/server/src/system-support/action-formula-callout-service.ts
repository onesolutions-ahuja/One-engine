import {CalloutRefused} from './named-credential-service.js';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import type {FlowRecordQuery} from '../system-files/flow-record-query.js';

/**
 * CALLOUT('Connector.Operation', 'Field', Value, ..., AS(result)).
 * The connector app already stores the Named Credential (base URL, keys) and each operation's
 * method, path, JSON body template and friendly reply names. The formula only fills blanks.
 * No URL, header, secret or JSON is ever written in a formula.
 */
type Callout=(tenantId:string,userId:string,config:Record<string,unknown>,
 variables:Record<string,string|number|boolean|null>,idempotencyKey:string)=>Promise<{status:number;body:string}>;
type Operation={method:string;path:string;headers?:string;body?:string;outputs?:Record<string,string>;
 /** Run this operation of the same connector first and feed its outputs in (e.g. Dojo intent). */
 before?:string;
 /** Normalised Result output: Paid / Failed / Pending, so one till formula fits every provider. */
 results?:Record<string,string[]>;
 /** Send the body as a form. */
 bodyFormat?:'form';
 /** Outputs whose listed values mean Failed; an empty list means any value (e.g. a decline code). */
 failedWhen?:Record<string,string[]>;
 /** A clear "no" is a reply (Result Failed, Error). unsure: codes after which it may still be running. */
 refused?:{unsure:string[]};
 /** Do not run this step while this output of the `before` step is blank (nothing to read yet). */
 skipWhenBlank?:string};
type Provider={api_name:string;properties:{operations?:Record<string,Operation>;credentialName?:string;providerType?:string}};
type Scalar=string|number|boolean|null;
const name=/^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const reference=/^([A-Za-z][A-Za-z0-9_]{0,79})\.([A-Za-z][A-Za-z0-9_]{0,79})$/;
const blank=/\{!([A-Za-z][A-Za-z0-9_]*)\}/g;

/** Pull the scalar at a friendly output path such as data.items[0].id. */
export function readCalloutPath(payload:unknown,path:string):Scalar{
 let current:unknown=payload;
 for(const token of path.match(/[A-Za-z_][A-Za-z0-9_]*|\d+/g)??[]){
  if(!current||typeof current!=='object'||!Object.hasOwn(current,token))return null;
  current=(current as Record<string,unknown>)[token];
 }
 if(current===null||current===undefined)return null;
 if(typeof current==='string')return current.slice(0,4096);
 if(typeof current==='number'||typeof current==='boolean')return current;
 return JSON.stringify(current).slice(0,4096);
}

/** Builder values plus helpers: <Name>Minor (pence) and <Name>Decimal ("12.50") for numbers,
 * CalloutKey (one idempotency key per call). Only scalar values are accepted. */
export function calloutVariables(values:unknown,key:string):Record<string,Scalar>{
 if(values===undefined||values===null)values={};
 if(typeof values!=='object'||Array.isArray(values))throw Error('CALLOUT values must be field and value pairs');
 const entries=Object.entries(values as Record<string,unknown>);
 if(entries.length>40)throw Error('CALLOUT accepts up to 40 fields');
 const variables:Record<string,Scalar>=Object.create(null);
 for(const [field,raw] of entries){
  if(!name.test(field)||field.startsWith('public_')||field==='CalloutKey')throw Error('Invalid CALLOUT field '+field);
  let value:Scalar;
  if(raw===undefined||raw===null)value=null;
  else if(typeof raw==='string')value=raw.slice(0,4096);
  else if(typeof raw==='boolean')value=raw;
  else if(typeof raw==='number'&&Number.isFinite(raw))value=raw;
  else throw Error('CALLOUT value for '+field+' must be text, a number or TRUE/FALSE');
  variables[field]=value;
  if(typeof value==='number'){
   if(!Object.hasOwn(values as object,field+'Minor'))variables[field+'Minor']=Math.round(value*100);
   if(!Object.hasOwn(values as object,field+'Decimal'))variables[field+'Decimal']=value.toFixed(2);
  }
 }
 variables.CalloutKey=key;
 return variables;
}

const needs=(operation:Operation)=>{
 const found=new Set<string>();
 for(const text of [operation.path,operation.body??'',operation.headers??''])
  for(const hit of text.matchAll(blank))found.add(hit[1]);
 return found;
};

async function findProvider(deps:{db:SqlPersistence;query:FlowRecordQuery},tenantId:string,userId:string,connector:string):Promise<Provider>{
 const lower=connector.toLowerCase();
 // 'Card' = the connector of the default (or only) active card reader in Named Devices;
 // 'QR' = the installed QR payment connector. Till formulas then work with any provider.
 if(lower==='card'){
  const devices=await deps.query.find(tenantId,userId,'NamedDevice',[
   {field:'DeviceType',operator:'Equals',value:'Card Reader'},
   {field:'Active',operator:'Equals',value:true}],undefined,{limit:20}) as Record<string,unknown>[];
  const chosen=devices.find(device=>device.IsDefault===true)??(devices.length===1?devices[0]:undefined);
  if(!chosen||typeof chosen.Connector!=='string'||!chosen.Connector)
   throw Error('Set a default card reader in Company Settings → Payments');
  connector=chosen.Connector;
 }
 const {rows}=await deps.db.query<Provider>(lower==='qr'?`
  SELECT api_name,properties FROM md_system_definitions
  WHERE tenant_id=$1 AND kind='connector-providers' AND enabled=true
    AND properties->>'providerType'='QR Payment' ORDER BY api_name LIMIT 1`:`
  SELECT api_name,properties FROM md_system_definitions
  WHERE tenant_id=$1 AND kind='connector-providers' AND enabled=true
    AND lower(api_name)=ANY($2::text[])
  ORDER BY length(api_name) LIMIT 1`,
  lower==='qr'?[tenantId]:[tenantId,[connector.toLowerCase(),(connector+'Connector').toLowerCase()]]);
 if(!rows[0])throw Error((lower==='qr'?'A QR payment connector':'Connector '+connector)+' is not installed. Install it from AppExchange.');
 return rows[0];
}

export async function runActionCallout(
 deps:{db:SqlPersistence;rbac:RbacEngine;query:FlowRecordQuery;callout:Callout},
 tenantId:string,userId:string,operationRef:unknown,values:unknown,key:string
):Promise<Record<string,Scalar>>{
 if(typeof operationRef!=='string'||!reference.test(operationRef))
  throw Error("CALLOUT needs 'Connector.Operation', for example 'SumUp.StartPayment'");
 const [,connector,operationName]=reference.exec(operationRef)!;
 await deps.rbac.require(tenantId,userId,'HTTPCallout','execute');
 const provider=await findProvider(deps,tenantId,userId,connector);
 const label=provider.api_name.replace(/Connector$/,'');
 const operations=provider.properties?.operations??{};
 const operation=operations[operationName];
 if(!operation||typeof operation.path!=='string')
  throw Error('Connector '+label+' has no operation '+operationName);
 const {rows:credentials}=await deps.db.query<{id:string}>(`
  SELECT id FROM md_named_credentials WHERE tenant_id=$1 AND name=$2 AND enabled=true`,
  [tenantId,provider.properties.credentialName]);
 if(!credentials[0])throw Error('The '+label+' Named Credential is missing or switched off');
 // Every card machine, whoever makes it: a clear "no" to a payment or refund is an answer, and a refund is named
 // by its record's Id, so asked again the provider answers about the first one instead of paying out twice.
 const cardMachine=provider.properties.providerType==='Card Terminal';
 const refused=operation.refused??(cardMachine&&['StartPayment','Refund'].includes(operationName)?{unsure:[]}:undefined);
 if(cardMachine&&operationName==='Refund'){
  const same=(values as Record<string,unknown>|undefined)?.Reference;
  if(typeof same!=='string'||!/^[A-Za-z0-9-]{8,40}$/.test(same))
   throw Error('CALLOUT '+label+'.'+operationName+' needs the refund record Id in Reference');
  key='r-'+same;
 }
 const variables=calloutVariables(values,key);
 const output:Record<string,Scalar>=Object.create(null);
 const chain=operation.before&&operations[operation.before]?[operations[operation.before],operation]:[operation];
 for(const [index,step] of chain.entries()){
  if(index>0&&step.skipWhenBlank&&!variables[step.skipWhenBlank])break;
  const required=needs(step);
  // The card reader / terminal comes from Named Devices when the formula does not name one:
  // the default Active device for this connector, or the only Active one.
  if(required.has('DeviceId')&&(variables.DeviceId===undefined||variables.DeviceId===null||variables.DeviceId==='')){
   const devices=await deps.query.find(tenantId,userId,'NamedDevice',[
    {field:'Connector',operator:'Equals',value:provider.api_name},
    {field:'Active',operator:'Equals',value:true}],undefined,{limit:20}) as Record<string,unknown>[];
   const chosen=devices.find(device=>device.IsDefault===true)??(devices.length===1?devices[0]:undefined);
   if(!chosen||typeof chosen.DeviceId!=='string'||!chosen.DeviceId)
    throw Error('Set a default '+label+' device in Setup → Named Devices');
   variables.DeviceId=chosen.DeviceId;
  }
  for(const blankName of required){
   if(blankName.startsWith('public_'))continue;
   if(!Object.hasOwn(variables,blankName))throw Error('CALLOUT '+label+'.'+operationName+' needs the field '+blankName);
  }
  let result:{status:number;body:string};
  try{result=await deps.callout(tenantId,userId,{
   namedCredentialId:credentials[0].id,method:step.method,path:step.path,
   headers:step.headers??'',connectorOperation:true,...(step.body?{body:step.body}:{}),
   ...(step.bodyFormat?{bodyFormat:step.bodyFormat}:{})
  },variables,index===chain.length-1?key:key+'-'+index);}
  catch(error){
   if(!(error instanceof CalloutRefused))throw error;
   // Only a sure "no" may be answered: after a timeout, a clash or a busy provider the payment can still be running.
   const sure=error.status>=400&&error.status<500&&![408,409,425,429].includes(error.status);
   if(!refused||!sure||refused.unsure.includes(error.code))throw Error(label+': '+error.message);
   for(const name of Object.keys(operation.outputs??{}))output[name]=null;
   output.HttpStatus=error.status;output.Result='Failed';output.Error=error.message;
   if(variables.DeviceId)output.DeviceId=variables.DeviceId;
   return output;
  }
  let payload:unknown=null;
  try{payload=result.body?JSON.parse(result.body):null;}catch{payload=null;}
  output.HttpStatus=result.status;
  for(const [name,path] of Object.entries(step.outputs??{})){
   const value=readCalloutPath(payload,path);
   output[name]=value;
   // Outputs of the first step (e.g. IntentId, OrderId) fill the blanks of the next.
   if(index<chain.length-1&&!Object.hasOwn(variables,name))variables[name]=value;
  }
 }
 if(operation.results){
  const status=String(output.Status??'').toUpperCase();
  output.Result=Object.entries(operation.results).find(([,list])=>list.some(item=>item.toUpperCase()===status))?.[0]??'Pending';
  if(output.Result==='Pending'&&Object.entries(operation.failedWhen??{}).some(([name,list])=>{
   const value=String(output[name]??'').toUpperCase();
   return Boolean(value)&&(!list.length||list.some(item=>item.toUpperCase()===value));
  }))output.Result='Failed';
 }
 if(variables.DeviceId&&output.DeviceId===undefined)output.DeviceId=variables.DeviceId;
 return output;
}

/** Formula editor list: every installed connector operation as 'Connector.Operation',
 * with the blanks the builder fills and the reply names it can read. No secrets or URLs. */
export async function listActionCallouts(db:SqlPersistence,rbac:RbacEngine,tenantId:string,userId:string){
 await rbac.require(tenantId,userId,'HTTPCallout','execute');
 const {rows}=await db.query<{api_name:string;label:string;properties:{operations?:Record<string,Operation&{label?:string}>}}>(`
  SELECT api_name,label,properties FROM md_system_definitions
  WHERE tenant_id=$1 AND kind='connector-providers' AND enabled=true ORDER BY api_name`,[tenantId]);
 const helper=/^(.*)(Minor|Decimal)$/;
 const list=rows.flatMap(row=>{
  const connector=row.api_name.replace(/Connector$/,'');
  return Object.entries(row.properties?.operations??{}).map(([operation,definition])=>{
   const fields=new Set<string>();
   for(const blankName of needs(definition)){
    if(blankName.startsWith('public_')||blankName==='CalloutKey')continue;
    const base=helper.exec(blankName)?.[1];
    fields.add(base||blankName);
   }
   const before=definition.before?row.properties?.operations?.[definition.before]:undefined;
   if(before)for(const blankName of needs(before))
    if(!blankName.startsWith('public_')&&blankName!=='CalloutKey')fields.add(helper.exec(blankName)?.[1]||blankName);
   return {apiName:connector+'.'+operation,label:row.label+': '+(definition.label??operation),
    fields:[...fields],outputs:[...Object.keys(definition.outputs??{}),...(definition.results||definition.refused?['Result']:[]),...(definition.refused?['Error']:[])]};
  });
 });
 // Provider-neutral names for any app: Card.* uses the default card reader's connector,
 // QR.* the installed QR payment connector.
 const generic=[
  ['Card.StartPayment','Card reader: start payment',['Amount','Reference'],['PaymentId','OrderId','Status']],
  ['Card.CheckStatus','Card reader: check payment',['PaymentId','OrderId'],['Status','Result']],
  ['Card.Cancel','Card reader: cancel payment',['PaymentId','OrderId'],['Status']],
  ['QR.CreateOrder','QR payment: create order',['Amount','Reference'],['Id','Status','QrLink']],
  ['QR.GetOrder','QR payment: check order',['OrderId'],['Status','Result']],
  ['QR.CaptureOrder','QR payment: capture order',['OrderId'],['Status','Result','CaptureId']]
 ].map(([apiName,label,fields,outputs])=>({apiName:apiName as string,label:label as string,
  fields:fields as string[],outputs:outputs as string[]}));
 return [...generic,...list];
}
