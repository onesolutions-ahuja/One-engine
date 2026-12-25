import assert from 'node:assert/strict';
import {test} from 'node:test';
import {resolveSqlComponentLibrary} from '../src/core/components/Registry/bundledRegistryClient';

test('Retired One and UNE keys never become trusted renderers',async()=>{
 const data=await resolveSqlComponentLibrary([
  {apiName:'OneShoppingCart',rendererKey:'one-bundled:OneShoppingCart'},
  {apiName:'une_button',rendererKey:'one-bundled:une_button'},
  {apiName:'smart_button',rendererKey:'tenant-library'}
 ],'/');
 assert.deepEqual(data,[]);
});
test('Only SQL-registered Smart components resolve from the published index',async()=>{
 const before=globalThis.fetch;
 const requests:string[]=[];
 globalThis.fetch=async(input:RequestInfo|URL)=>{
  requests.push(String(input));
  return new Response(JSON.stringify({components:[
   {apiName:'smart_button',label:'Smart Button',version:1,surfaces:['page','dashboard','flow']},
   {apiName:'smart_text',label:'Smart Text',version:1,surfaces:['page','dashboard','flow']}
  ]}),{status:200});
 };
 try{
  const components=await resolveSqlComponentLibrary([
   {apiName:'smart_button',rendererKey:'smart-bundled:smart_button'},
   {apiName:'smart_text',rendererKey:'smart-bundled:smart_text'},
   {apiName:'OneText',rendererKey:'one-bundled:OneText'},
   {apiName:'CustomX',rendererKey:'Other'}
  ],'/');
  assert.deepEqual(components.map(c=>c.apiName),['smart_button','smart_text']);
  assert.ok(components.every(c=>c.trustedBundled===true&&c.compiledJs===''));
  assert.deepEqual(requests,['/component-library/catalog-index.json']);
 }finally{globalThis.fetch=before;}
});
test('Unknown Smart registrations do not block a valid Smart component',async()=>{
 const before=globalThis.fetch,oldWarn=console.warn;
 const warnings:unknown[][]=[];
 globalThis.fetch=async()=>new Response(JSON.stringify({components:[
  {apiName:'smart_text',label:'Smart Text',version:1,surfaces:['page']}
 ]}),{status:200});
 console.warn=(...args:unknown[])=>{warnings.push(args);};
 try{
  const result=await resolveSqlComponentLibrary([
   {apiName:'smart_obsolete',rendererKey:'smart-bundled:smart_obsolete'},
   {apiName:'smart_text',rendererKey:'smart-bundled:smart_text'},
  ],'/');
  assert.deepEqual(result.map(item=>item.apiName),['smart_text']);
  assert.equal(warnings.length,1);
  assert.equal(warnings[0]?.[1],1);
 }finally{globalThis.fetch=before;console.warn=oldWarn;}
});
test('All shipped component descriptors use Smart names and real asset source',async()=>{
 const {readFile}=await import('node:fs/promises');
 const manifest=JSON.parse(await readFile(new URL('../src/component-libraries/manifest.json',import.meta.url),'utf8')) as {components:string[]};
 const names=manifest.components.map(name=>name.split('/')[0]);
 assert.ok(names.length>=17);
 assert.equal(new Set(names).size,names.length);
 for(const entry of manifest.components){
  const descriptor=JSON.parse(await readFile(new URL('../src/component-libraries/'+entry,import.meta.url),'utf8')) as {
   apiName:string;jsxFile:string;surfaces:string[];
  };
  assert.match(descriptor.apiName,/^smart_[a-z0-9_]+$/);
  assert.equal(descriptor.apiName,entry.split('/')[0]);
  assert.ok(descriptor.surfaces?.includes('page'));
  assert.ok((await readFile(new URL('../src/'+descriptor.jsxFile,import.meta.url),'utf8')).length>0);
 }
});
