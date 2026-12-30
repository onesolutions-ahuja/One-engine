import test from 'node:test';
import assert from 'node:assert/strict';
import {seedOwnerStaff,ownerStaffReceipt} from '../src/app-seeders/owner-staff.js';

const ownerRoleReceipt=(tenantId:string)=>'owner-staff-role-v2:'+tenantId;

const TENANT='11111111-1111-4111-8111-111111111111';
const USER='22222222-2222-4222-8222-222222222222';
const table='md_object_'+'a'.repeat(32);
const fields=['Name','User','Role','Active','PinSet'].map(field_api=>({table_name:table,field_api,
 column_name:null,sql_type:field_api==='Active'||field_api==='PinSet'?'boolean':'text',
 data_type:'text'}));

/** Fake database: answers the seeder's checks; records statements, receipts and value writes. */
function fakeDb(state:{receipts?:string[];native?:boolean;user?:boolean;staff?:boolean;
 ownerManagerId?:string}={}){
 const sql:string[]=[];
 const receipts=new Set(state.receipts??[]);
 const writes:Array<{sql:string;params:unknown[]}>= [];
 const client={query:async(text:string,params:unknown[]=[] )=>{
  sql.push(text);
  const has=(yes:boolean|undefined)=>({rows:yes?[{}]:[],rowCount:yes?1:0});
  if(text.includes('INSERT INTO md_system_migrations')){
   for(const param of params)if(typeof param==='string')receipts.add(param);return {rows:[],rowCount:1};
  }
  if(text.includes('FROM md_system_migrations'))return has(receipts.has(String(params[0])));
  if(text.includes('FROM md_native_objects o'))return {rows:fields,rowCount:fields.length};
  if(text.includes('FROM md_native_objects'))return has(state.native);
  if(text.includes('FROM md_users'))return has(state.user);
  if(text.includes("AND r.object_api='StaffMember'"))
   return state.ownerManagerId?{rows:[{id:state.ownerManagerId}],rowCount:1}:{rows:[],rowCount:0};
  if(text.includes("object_api='StaffMember' AND is_deleted=false"))return has(state.staff);
  if(text.includes('INSERT INTO md_records'))
   return {rows:[{id:'33333333-3333-4333-8333-333333333333'}],rowCount:1};
  if(text.startsWith('UPDATE')){writes.push({sql:text,params});return {rows:[{id:params[1]}],rowCount:1};}
  return {rows:[],rowCount:0};
 }};
 return {client:client as never,sql,receipts,writes};
}

test('Owner is seeded once, only when the tenant has no staff yet',async()=>{
 assert.equal(await seedOwnerStaff(fakeDb({receipts:[ownerStaffReceipt(TENANT),ownerRoleReceipt(TENANT)]}).client,TENANT,USER),'done');
 assert.equal(await seedOwnerStaff(fakeDb({native:false}).client,TENANT,USER),'waiting');
 assert.equal(await seedOwnerStaff(fakeDb({native:true,user:false}).client,TENANT,USER),'waiting');
 const existing=fakeDb({native:true,user:true,staff:true});
 assert.equal(await seedOwnerStaff(existing.client,TENANT,USER),'seeded');
 assert.ok(!existing.sql.some(text=>text.includes('INSERT INTO md_records')),'no Owner when staff exist');
 assert.ok(existing.receipts.has(ownerStaffReceipt(TENANT)));
 assert.ok(existing.receipts.has(ownerRoleReceipt(TENANT)));
});

test('a new shop gets staff member Owner as Admin, linked to the installing user',async()=>{
 const fresh=fakeDb({native:true,user:true,staff:false});
 assert.equal(await seedOwnerStaff(fresh.client,TENANT,USER),'seeded');
 assert.ok(fresh.sql.some(text=>text.includes("VALUES($1,'StaffMember',NULL,$2,NULL,false)")));
 const written=JSON.stringify(fresh.writes.map(write=>write.params));
 assert.ok(written.includes('"Owner"'),written);
 assert.ok(written.includes('"Admin"'),written);
 assert.ok(!written.includes('"Manager"'),written);
 assert.ok(written.includes(USER),written);
 assert.equal(ownerStaffReceipt(TENANT),'owner-staff-v1:'+TENANT);
 assert.equal(ownerRoleReceipt(TENANT),'owner-staff-role-v2:'+TENANT);
});

test('a tenant seeded with Owner as Manager is upgraded to Admin once',async()=>{
 const old=fakeDb({receipts:[ownerStaffReceipt(TENANT)],native:true,user:true,
  ownerManagerId:'44444444-4444-4444-8444-444444444444'});
 assert.equal(await seedOwnerStaff(old.client,TENANT,USER),'done');
 assert.equal(old.writes.length,1);
 assert.equal(old.writes[0].params[1],'44444444-4444-4444-8444-444444444444');
 assert.ok(JSON.stringify(old.writes[0].params).includes('"Admin"'));
 assert.ok(old.receipts.has(ownerRoleReceipt(TENANT)));
 // Second run: v2 receipt stops it, so a later tenant role change is never overridden.
 assert.equal(await seedOwnerStaff(old.client,TENANT,USER),'done');
 assert.equal(old.writes.length,1);
});
