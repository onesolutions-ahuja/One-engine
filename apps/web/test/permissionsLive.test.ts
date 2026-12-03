import test from 'node:test';
import assert from 'node:assert/strict';
import {LiveFrameParser,type LiveEvent} from '../src/core/pages/PageCompiler/liveChanges';
import {fieldHidden,relatedHidden,isHiddenValue,HiddenValue,MASKED_VALUE} from '../src/core/pages/PageCompiler/hiddenFields';
import {setAuthenticatedFormulaBindingContext} from '../src/core/components/RegisteredComponent/fieldExpressionRuntime';
import {setPermissionLoader,refreshPermissions,PERMISSIONS_CHANGED_EVENT} from '../src/core/pages/PageRuntime/permissionRefresh';

const session=(fieldAccess:Record<string,{read:boolean;edit:boolean}>)=>({id:'u1',displayName:'Ann',email:'a@x.co',
 timeZone:'Europe/London',locale:'en-GB',tenantId:'t1',tenantName:'Shop',fieldAccess,customPermissions:[]});

test('the live stream passes a permissions notice on',()=>{
 const seen:Array<LiveEvent|{kind:'ready'}>=[];
 const parser=new LiveFrameParser(event=>seen.push(event));
 parser.append('event: permissions\ndata: {}\n\n');
 assert.deepEqual(seen,[{kind:'permissions'}]);
});

test('fields the user may not read are known from the session',()=>{
 setAuthenticatedFormulaBindingContext(session({'Product.Cost':{read:false,edit:false},'Product.Name':{read:true,edit:true},
  'Product.ImageUrl':{read:false,edit:false}}));
 assert.equal(fieldHidden('Product','Cost'),true);
 assert.equal(fieldHidden('Product','Name'),false);
 // Unknown fields and rows without an Object are never masked.
 assert.equal(fieldHidden('Product','Nope'),false);
 assert.equal(fieldHidden(undefined,'Cost'),false);
 // @Product.ImageUrl on a cart line (a related value).
 assert.equal(relatedHidden('CartLine.Product.ImageUrl'),true);
 assert.equal(relatedHidden('CartLine.Product.Name'),false);
 assert.equal(isHiddenValue(new HiddenValue('Cost')),true);
 assert.equal(MASKED_VALUE,'••••');
 setAuthenticatedFormulaBindingContext(null);
 assert.equal(fieldHidden('Product','Cost'),false);
});

test('a permission reload tells the screens only when this user’s access changed',async()=>{
 const events:number[]=[];
 const target=new EventTarget();
 const previous=(globalThis as {window?:unknown}).window;
 (globalThis as {window?:unknown}).window={dispatchEvent:(event:Event)=>{events.push(1);return target.dispatchEvent(event);}};
 try{
  let access={'Product.Cost':{read:true,edit:true}};
  setPermissionLoader(async()=>({user:session(access)}));
  await refreshPermissions();          // starting point: nothing to tell
  assert.equal(events.length,0);
  await refreshPermissions(true);      // a notice, but nothing changed for this user
  assert.equal(events.length,0);
  access={'Product.Cost':{read:false,edit:false}};
  await refreshPermissions(true);      // this user's access changed
  assert.equal(events.length,1);
  await refreshPermissions();          // the 5-minute check: same again
  assert.equal(events.length,1);
  assert.equal(PERMISSIONS_CHANGED_EVENT,'une:permissions-changed');
 }finally{
  setPermissionLoader(null);
  (globalThis as {window?:unknown}).window=previous;
 }
});

test('RANDBETWEEN gives whole numbers inside the range',async()=>{
 const {F}=await import('../../server/src/page-compiler/code/formulaLibrary.js');
 const seen=new Set<number>();
 for(let i=0;i<500;i++){
  const pin=F.RANDBETWEEN(1000,9999) as number;
  assert.ok(Number.isInteger(pin)&&pin>=1000&&pin<=9999);
  seen.add(pin);
 }
 assert.ok(seen.size>400);
 assert.equal(F.RANDBETWEEN(7,7),7);
 assert.throws(()=>F.RANDBETWEEN(9,1),/low <= high/);
});
