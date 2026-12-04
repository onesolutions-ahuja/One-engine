import test from 'node:test';
import assert from 'node:assert/strict';
import {generateModuleSource,readModuleSource} from '../../server/src/page-compiler/source/moduleSource';
import {mirroredPageApplier} from '../src/core/pages/PageRuntime/pageRemote';
import {F,O} from '../../server/src/page-compiler/code/formulaLibrary';

const code=['Public Sub OpenTill(qty)','  @ThisPage.Box.Value = qty','  SCREEN(Till)','End Sub','',
 'Public Function WithVat(amount)','  WithVat = amount * 1.2','End Function','',
 'Private Sub Helper()','  SCREEN(Home)','End Sub'].join('\n');

test('Publish to code: modules/<Name>.ts holds the module as written and each Sub as a real function',()=>{
 const text=generateModuleSource({name:'Payments',code},[{name:'Payments',code}]);
 assert.equal(readModuleSource(text),code);
 assert.match(text,/^export async function OpenTill\(\$: PageCode, qty: unknown\) \{$/m);
 assert.match(text,/^export async function WithVat\(\$: PageCode, amount: unknown\) \{$/m);
 // Private: in the file, not exported.
 assert.match(text,/^async function Helper\(\$: PageCode\) \{$/m);
 assert.doesNotMatch(text,/Not converted/);
 // The same code the pages run: setValue / ui steps, and a Function returns its answer.
 assert.match(text,/\$\.setValue\("Box", v\["qty"\]\);/);
 assert.match(text,/return v\["WithVat"\];/);
 // A module that cannot be read back is refused (the folder keeps the last good one).
 assert.equal(readModuleSource('export const source = 12;'),null);
});

test('the converted Function runs: inputs in, answer out',async()=>{
 const text=generateModuleSource({name:'Payments',code},[{name:'Payments',code}]);
 const js=/export async function WithVat\(\$: PageCode, amount: unknown\) \{\n  return \(([\s\S]*?)\)\(withInputs/.exec(text)![1];
 const run=new Function('F','O','return '+js)(F,O) as (scope:unknown)=>Promise<unknown>;
 assert.equal(await run({carried:()=>({amount:10})}),12);
});

test('a paired display applies each value once, and runs a Sub when its number changes',()=>{
 const values:string[]=[];const runs:string[]=[];
 const apply=mirroredPageApplier('CustomerDisplay',message=>values.push(message.component+'.'+message.property+'='+String(message.value)),
  sub=>runs.push(sub));
 apply({'customerdisplay|cart|value':5,'other|box|value':1},{'customerdisplay|playloop':1});
 apply({'customerdisplay|cart|value':5},{'customerdisplay|playloop':1});
 apply({'customerdisplay|cart|value':6},{'customerdisplay|playloop':2});
 assert.deepEqual(values,['cart.value=5','cart.value=6']);
 assert.deepEqual(runs,['playloop','playloop']);
});
