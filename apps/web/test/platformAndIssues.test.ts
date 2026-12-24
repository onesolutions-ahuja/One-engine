import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fieldNameErrors} from '../../server/src/page-compiler/code/checkPageFormulas';
import {findNamedDevice,clearDeviceCache} from '../../server/src/expression-engine/ActionDevices';

const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');
const objects=[{apiName:'Cart',fields:[{apiName:'Status'},{apiName:'Total'}]},
 {apiName:'CartLine',fields:[{apiName:'Quantity'},{apiName:'Cart'},{apiName:'Product'}]}];

test('Save/Publish: a bad field name is an error at once (not when the button runs)',()=>{
 assert.deepEqual(fieldNameErrors('=ACTIONS(UPDATERECORD(Cart, "x", Nme, 1, Status, "a"), CREATERECORD(CartLine, Qty, SUMIFS(CartLine, Quantity, Cart, "x")))',objects),
  ['Unknown field Nme on Cart in UPDATERECORD','Unknown field Qty on CartLine in CREATERECORD']);
 // Lookup paths, system fields and AS(x) steps are fine.
 assert.deepEqual(fieldNameErrors('=FOREACH(CartLine, Cart, "x", AS(l), UPDATERECORD(CartLine, l.Id, Quantity, 0)), GETRECORD(CartLine, Product.Name, "a", CreatedDate, "b", AS(z))',objects),[]);
 assert.deepEqual(fieldNameErrors('=COUNTIFS(Basket, Status, "Open")',objects),['Unknown object Basket in COUNTIFS']);
});

test('Devices: the one chosen is used, by Id or name; blank, unknown and doubled names say so',async()=>{
 const id='11111111-1111-4111-8111-111111111111',asked:string[]=[];
 let records:unknown[]=[{Id:id,Name:'Front printer'}];
 const request=async(path:string)=>{asked.push(decodeURIComponent(path));return {records} as never;};
 clearDeviceCache();
 assert.equal((await findNamedDevice(request as never,id)).Name,'Front printer');
 assert.match(asked[0],/"field":"Id"/);
 assert.equal((await findNamedDevice(request as never,{Id:id})).Name,'Front printer','a lookup may arrive as its record');
 assert.equal(asked.length,1,'read once');
 await findNamedDevice(request as never,'Front printer');
 assert.match(asked[1],/"field":"Name"/);
 await assert.rejects(findNamedDevice(request as never,''),/No device chosen/);
 records=[];
 await assert.rejects(findNamedDevice(request as never,'Receipt Printer'),/was not found/,'a device type is no longer a shortcut');
 records=[{Name:'A'},{Name:'A'}];
 await assert.rejects(findNamedDevice(request as never,'A'),/Several Named Devices/);
});

test('Network printer: a template receipt is queued as the PNG (it printed blank), the drawer gets its kick',()=>{
 const routes=read('../../server/src/system-support/cloudprnt-routes.ts');
 assert.match(routes,/png\?image:command==='PRINT'\?text\+'\\n\\n':'\\n',png\?'image\/png':'text\/plain',command==='OPEN'/);
 assert.match(routes,/X-Star-CashDrawer','start'/);
 assert.match(routes,/ADD COLUMN IF NOT EXISTS drawer boolean/);
});

test('Owner issues: cart header radius, tabs focus ring, sheet popups, message box sizes, cannot hold a value',()=>{
 assert.match(read('../src/component-libraries/smart_cart/SmartCart.jsx'),/borderRadius:n\(p\.headerRadius,12,0,600\)/);
 const tabs=read('../src/component-libraries/smart/shared/SmartRuntime.jsx');
 assert.doesNotMatch(tabs,/selectedTabRef/);
 assert.match(read('../src/component-libraries/smart/shared/smart.css'),/\.smart-tabs-shell \.smart-tabs>button:focus-visible/);
 const dialog=read('../src/core/pages/PageRuntime/FormulaScreenDialog.tsx');
 assert.match(dialog,/<SheetCloseButton/);
 assert.match(dialog,/useSwipeToClose/);
 assert.doesNotMatch(dialog,/>×</);
 for(const file of ['tillPickerScreen.ts','displayPairingScreen.ts'])
  assert.match(read('../src/core/pages/PageRuntime/'+file),/createSheetCloseButton[\s\S]*attachSwipeToClose|attachSwipeToClose[\s\S]*createSheetCloseButton/);
 const sheet=read('../src/core/pages/PageRuntime/sheetChrome.ts');
 assert.match(sheet,/\.une-message-screen/,'the Yes/No box is never given an X or swipe');
 assert.match(read('../src/main.tsx'),/installSheetChrome\(\)/);
 const box=read('../src/core/pages/PageRuntime/messageScreen.ts');
 assert.match(box,/is-small\{width:min\(320px/);
 assert.match(box,/is-large\{width:min\(520px/);
 assert.match(box,/is-large button\{font-size:17px;min-height:52px\}/);
 assert.match(box,/is-danger button\.is-primary\{color:#fff;background:#ff3b30\}/);
 assert.match(read('../src/core/pages/PageCompiler/CompiledPageRuntime.tsx'),/cannot hold a value/);
});

test('Totals: a failed read shows an error, never 0',()=>{
 const runtime=read('../src/core/pages/PageCompiler/pageCodeRuntime.ts');
 assert.match(runtime,/class TotalFailed/);
 assert.doesNotMatch(runtime,/catch\{items\.forEach\(\(\[key,item\]\)=>\{aggregates\.set\(key,emptyTotal/);
 assert.match(read('../../server/src/system-support/page-code-runtime.ts'),/values\[(member\.)?index\]=\{error:/);
});
