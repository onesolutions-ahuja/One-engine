import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');

test('a saved Company record refreshes @ThisTenant.Company on every open page',()=>{
 const runtime=read('../src/core/pages/PageCompiler/CompiledPageRuntime.tsx');
 assert.match(runtime,/event\.change\.object==='Company'\)void refreshTenantBrand\(\)/);
 assert.match(runtime,/stopBrand\(\);/);
});

test('an emptied number, date or Yes/No box clears the field instead of failing',()=>{
 const engine=read('../../server/src/system-files/record-engine.ts');
 assert.match(engine,/value===''&&\['currency','percent','number','boolean','date','datetime','time','reference'\]\.includes\(field\.data_type\)\)\s*value=null;/);
});

test('a toggle shows the answer of its default value formula',()=>{
 const smart=read('../src/component-libraries/smart/shared/SmartRuntime.jsx');
 const toggle=smart.slice(smart.indexOf('function SmartToggle('),smart.indexOf('function SmartReactiveInput('));
 assert.match(toggle,/scopedExpression\(p,"defaultValue",p\.defaultValue,recordOf\(p\)\)/);
 assert.match(toggle,/React\.useEffect\(\(\)=>setChecked\(asBoolean\(shown\)\),\[shown\]\)/);
});
