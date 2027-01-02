/**
 * Many permission checks decided together must be exactly what md_rbac_decision() and
 * md_staff_allowed() decide one by one: every kind of rule, group, mute, licence and user.
 *
 * Needs METADRIVE_SQL_TEST_DATABASE_URL (throwaway); it is skipped without it.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {rbacDecisionsSql} from '../src/system-support/rbac-decisions.js';

const url=process.env.METADRIVE_SQL_TEST_DATABASE_URL;
type Check={resource:string;action:string};

test('it is a plain read: no transaction is opened for it',()=>{
 for(const staff of [true,false])assert.match(rbacDecisionsSql(staff),/^SELECT /);
});

test('the Go server decides with the same statement',()=>{
 const go=readFileSync(new URL('../../go-runtime/engine/rbacdecisions.go',import.meta.url),'utf8').replaceAll('\r\n','\n');
 const sql=(name:string)=>new RegExp('const '+name+' = `([^`]*)`').exec(go)?.[1];
 assert.equal(sql('rbacDecisionsSQL'),rbacDecisionsSql(false));
 // Go hands over the Staff Member; their set is read in the same statement, none = no extra limit.
 assert.equal(sql('rbacStaffDecisionsSQL'),rbacDecisionsSql(true)
  .replace(', staff_rules AS MATERIALIZED (',', staff_set AS MATERIALIZED (\n  SELECT md_staff_permission_set($1,$5::uuid) AS id\n ), staff_rules AS MATERIALIZED (')
  .replace('r.permission_set_id=$5::uuid','r.permission_set_id=(SELECT id FROM staff_set)')
  .replace(' AND s.allowed AS allow_granted',' AND ((SELECT id FROM staff_set) IS NULL OR s.allowed) AS allow_granted'));
});

test('checks decided together are decided as one by one',{skip:!url,timeout:600_000},async t=>{
 const {Pool}=await import('pg');
 const {SqlPersistence}=await import('../src/system-files/sql-persistence.js');
 const {RbacEngine}=await import('../src/system-files/rbac-engine.js');
 const {applySystemMigrations}=await import('../src/system-support/system-migrations.js');
 const {setAuditStaff,withAuditContext}=await import('../src/system-support/audit-context.js');
 const schema='rbac_together_'+Date.now();
 const setup=new Pool({connectionString:url});
 await setup.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
 await setup.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
 await setup.query('CREATE SCHEMA '+schema);
 const extensions=(await setup.query("SELECT DISTINCT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace"
  +" WHERE e.extname IN ('pgcrypto','pg_trgm')")).rows.map(row=>String(row.nspname));
 const isolated=new URL(url!);
 isolated.searchParams.set('options','-c search_path='+[schema,...new Set([...extensions,'public'])].join(','));
 const db=new SqlPersistence(isolated.toString());
 // The same numbers every run.
 let seed=20261224;
 const random=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
 const pick=<T>(list:readonly T[])=>list[Math.floor(random()*list.length)]!;
 try{
  await db.query(readFileSync(new URL('../src/system-files/schema.sql',import.meta.url),'utf8'));
  await applySystemMigrations(db);
  const one=async(sql:string,params:unknown[])=>(await db.query<{id:string}>(sql+' RETURNING id',params)).rows[0]!.id;
  const tenant=await one("INSERT INTO md_tenants(slug,name) VALUES('shop','Shop')",[]);
  for(const object of ['Product','Cart','Invoice','Old'])
   await db.query('INSERT INTO md_object_definitions(tenant_id,api_name,label) VALUES($1,$2,$2)',[tenant,object]);
  await db.query("UPDATE md_object_definitions SET deleted_at=now() WHERE tenant_id=$1 AND api_name='Old'",[tenant]);
  for(const field of ['Name','Price','Cost'])await db.query(
   "INSERT INTO md_field_definitions(tenant_id,object_api,api_name,data_type) VALUES($1,'Product',$2,'text')",[tenant,field]);
  const resources=['*','Product','Product.Name','Product.Price','Product.Cost','Cart','Cart.Total','Invoice','Old','Old.Name','Flow','Flow:Pay',
   'App:shop','App:other','Tab:till','CustomPermission:Till.Refund','CustomPermission:Till_Refund','CustomPermission:Void','SystemPermission:X',
   'Security','Tenant','Licence','PlatformOperations','ObjectDefinition','PageDefinition','FlowDefinition','RecordType:Product.master','Record:1','Unknown','Unknown.Field'];
  const actions=['read','create','edit','delete','manage','execute','viewAll','*'];
  const checks:Check[]=resources.flatMap(resource=>actions.map(action=>({resource,action})));
  const rule=(set:string,resource:string,action:string,effect:string)=>db.query(
   'INSERT INTO md_permission_rules(tenant_id,permission_set_id,resource,action,effect) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',
   [tenant,set,resource,action,effect]);
  const sets:string[]=[];
  for(let i=0;i<14;i++){
   const set=await one('INSERT INTO md_permission_sets(tenant_id,api_name,navigation_default_access) VALUES($1,$2,$3)',
    [tenant,'set'+i,i%4===0?'Allow':'Deny']);
   sets.push(set);
   if(i===1)await rule(set,'*','*','allow');
   for(let n=0;n<Math.floor(random()*14);n++)await rule(set,pick(resources),pick(actions),random()<.25?'deny':'allow');
  }
  // One set needs a licence nobody has; one an expired one.
  const entitlement=(key:string,expired:boolean)=>one(
   `INSERT INTO md_license_entitlements(tenant_id,license_key,label,kind,expires_at) VALUES($1,$2,$2,'PermissionSet',${expired?"now()-interval '1 day'":'NULL'})`,[tenant,key]);
  const unowned=await entitlement('Extra',false),expired=await entitlement('Ended',true);
  for(const [set,need] of [[sets[2],unowned],[sets[3],expired]])await db.query(
   'INSERT INTO md_permission_set_license_requirements(tenant_id,permission_set_id,entitlement_id) VALUES($1,$2,$3)',[tenant,set,need]);
  const groups:string[]=[];
  for(let i=0;i<4;i++){
   const group=await one('INSERT INTO md_permission_set_groups(tenant_id,api_name,label) VALUES($1,$2,$2)',[tenant,'group'+i]);
   groups.push(group);
   for(const set of new Set([pick(sets),pick(sets),pick(sets)]))await db.query(
    'INSERT INTO md_permission_group_sets(tenant_id,group_id,permission_set_id) VALUES($1,$2,$3)',[tenant,group,set]);
   for(let n=0;n<4;n++)await db.query('INSERT INTO md_permission_group_mutes(tenant_id,group_id,resource,action) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
    [tenant,group,pick(resources),pick(actions)]);
  }
  const people:string[]=[];
  for(let i=0;i<12;i++){
   const user=await one('INSERT INTO md_users(tenant_id,email,password_hash,user_type,enabled) VALUES($1,$2,$3,$4,$5)',
    [tenant,'p'+i+'@shop.test','x',i===5||i===6?'external':'internal',i!==7]);
   people.push(user);
   for(const set of new Set(i===6?[sets[1]!]:[pick(sets),...(i%3===0?[sets[1]!]:[]),...(random()<.5?[pick(sets)]:[])]))await db.query(
    'INSERT INTO md_permission_assignments(tenant_id,user_id,permission_set_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[tenant,user,set]);
   if(i%2)await db.query('INSERT INTO md_user_permission_groups(tenant_id,user_id,group_id) VALUES($1,$2,$3)',[tenant,user,pick(groups)]);
   if(i===9)await db.query('INSERT INTO md_user_license_assignments(tenant_id,user_id,entitlement_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[tenant,user,expired]);
  }
  // One user with no user licence at all: nothing is allowed.
  await db.query(`DELETE FROM md_user_license_assignments a USING md_license_entitlements e WHERE e.tenant_id=a.tenant_id AND e.id=a.entitlement_id
   AND e.kind='User' AND a.tenant_id=$1 AND a.user_id=$2`,[tenant,people[10]]);
  const params=(list:readonly Check[])=>[list.map(check=>check.resource),list.map(check=>check.action)];
  let allowed=0,asked=0,narrowed=0;
  for(const user of [...people,'00000000-0000-4000-8000-0000000000aa'])for(const staff of ['',sets[4]!,sets[8]!,sets[11]!,'00000000-0000-0000-0000-000000000000']){
   const truth=(await db.query<{a:boolean;d:boolean}>(`SELECT d.allow_granted${staff?' AND md_staff_allowed($1,$5::uuid,q.resource,q.action)':''} AS a,d.deny_granted AS d
    FROM unnest($3::text[],$4::text[]) WITH ORDINALITY AS q(resource,action,ordinal) CROSS JOIN LATERAL md_rbac_decision($1,$2,q.resource,q.action) d
    ORDER BY q.ordinal`,[tenant,user,...params(checks),...(staff?[staff]:[])])).rows;
   const together=(await db.query<{ordinal:number;allow_granted:boolean;deny_granted:boolean}>(rbacDecisionsSql(Boolean(staff)),
    [tenant,user,...params(checks),...(staff?[staff]:[])])).rows;
   assert.equal(together.length,checks.length);
   checks.forEach((check,index)=>{
    const row=together[index]!;
    assert.equal(row.ordinal,index+1);
    assert.deepEqual([row.allow_granted,row.deny_granted],[truth[index]!.a,truth[index]!.d],JSON.stringify({user:people.indexOf(user),staff:sets.indexOf(staff),...check}));
    asked++;if(truth[index]!.a)allowed++;
   });
   // The engine: many at once is what it says one at a time (dotted custom permissions too).
   const engine=new RbacEngine(db);
   await withAuditContext({},async()=>{
    setAuditStaff(tenant,user,staff||null);
    const some=checks.filter(()=>random()<.12);
    const many=await engine.allowedMany(tenant,user,some);
    for(const [index,check] of some.entries()){
     const alone=await withAuditContext({},async()=>{setAuditStaff(tenant,user,staff||null);return engine.allowed(tenant,user,check.resource,check.action);});
     assert.equal(many[index],alone,JSON.stringify(check));
     if(!alone)narrowed++;
    }
   });
  }
  assert.ok(allowed>asked*.05&&allowed<asked*.8&&narrowed>50,'the comparison saw both answers: '+allowed+' of '+asked);
  t.diagnostic(asked+' checks compared, '+allowed+' allowed');
 }finally{
  await db.close();
  await setup.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE').catch(()=>undefined);
  await setup.end();
 }
});
