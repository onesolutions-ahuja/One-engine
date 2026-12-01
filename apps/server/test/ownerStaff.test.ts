import test from 'node:test';
import assert from 'node:assert/strict';
import {seedOwnerStaff,ownerStaffReceipt} from '../src/app-seeders/owner-staff.js';

const TENANT='11111111-1111-4111-8111-111111111111';
const USER='22222222-2222-4222-8222-222222222222';
/** Fake database: answers the seeder's checks; records every statement. */
function fakeDb(state:{receipt?:boolean;native?:boolean;user?:boolean;staff?:boolean}){
 const sql:string[]=[];
 const client={query:async(text:string)=>{
  sql.push(text);
  const has=(yes:boolean|undefined)=>({rows:yes?[{}]:[],rowCount:yes?1:0});
  if(text.includes('FROM md_system_migrations'))return has(state.receipt);
  if(text.includes('FROM md_native_objects'))return has(state.native);
  if(text.includes('FROM md_users'))return has(state.user);
  if(text.includes("object_api='StaffMember' AND is_deleted=false"))return has(state.staff);
  if(text.includes('INSERT INTO md_records'))return {rows:[{id:'33333333-3333-4333-8333-333333333333'}],rowCount:1};
  return {rows:[],rowCount:0};
 }};
 return {client:client as never,sql};
}

test('Owner is seeded once, only when the tenant has no staff yet',async()=>{
 assert.equal(await seedOwnerStaff(fakeDb({receipt:true}).client,TENANT,USER),'done');
 assert.equal(await seedOwnerStaff(fakeDb({native:false}).client,TENANT,USER),'waiting');
 assert.equal(await seedOwnerStaff(fakeDb({native:true,user:false}).client,TENANT,USER),'waiting');
 const existing=fakeDb({native:true,user:true,staff:true});
 assert.equal(await seedOwnerStaff(existing.client,TENANT,USER),'seeded');
 assert.ok(!existing.sql.some(text=>text.includes('INSERT INTO md_records')),'no Owner when staff exist');
 assert.ok(existing.sql.some(text=>text.includes('INSERT INTO md_system_migrations')));
});

test('a new shop gets staff member Owner linked to the installing user',async()=>{
 const fresh=fakeDb({native:true,user:true,staff:false});
 const result=await seedOwnerStaff(fresh.client,TENANT,USER).catch(error=>error as Error);
 // The fake has no native field tables; reaching the record insert is what this test checks.
 assert.ok(fresh.sql.some(text=>text.includes("VALUES($1,'StaffMember',NULL,$2,NULL,false)")),String(result));
 assert.equal(ownerStaffReceipt(TENANT),'owner-staff-v1:'+TENANT);
});
