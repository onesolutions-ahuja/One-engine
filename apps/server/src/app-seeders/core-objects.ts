import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import {FRESH_CORE_OBJECTS,seedFreshCoreObjects} from './fresh-core-objects.js';
import {FRESH_STANDARD_FIELDS} from './fresh-standard-fields.js';
import {COMMUNICATION_OBJECTS,COMMUNICATION_PICKLISTS,COMMUNICATION_ACTIVITY_FIELDS,seedCommunicationObjects} from './core-communication-objects.js';
import {QUOTATION_OBJECTS,seedQuotationObjects} from './core-quotation-objects.js';
import {LOCATION_SRN_FIELDS,seedLocationSrnMetadata} from './core-location-srn.js';
import {APPOINTMENT_OBJECTS,APPOINTMENT_STATUSES,seedAppointmentObjects} from './core-appointment-objects.js';
import {CART_OBJECTS,seedCartObjects} from './cart-objects.js';
import {EPOS_OBJECTS,EPOS_PERMISSION_SETS,seedEposObjects} from './core-epos-objects.js';
import {CATALOGUE_OBJECTS,seedCatalogueObjects} from './core-catalogue-objects.js';
import {CORE_CASH_LEDGER_FIELDS,seedCoreCashLedger} from './core-cash-ledger.js';
import {NAMED_DEVICE_OBJECTS,NAMED_DEVICE_PICKLISTS,seedNamedDeviceObjects} from './core-named-devices.js';
import {TILL_NUMBERING_FIELDS,NO_DELETE_OBJECTS,STARTER_LOCATION,STARTER_TILL,seedTillNumbering} from './core-till-numbering.js';
import {PRODUCT_IMAGE_FIELD,seedFreshProductImageField} from './product-image-field.js';
import {SMART_COMPONENTS,seedFreshSmartComponents} from './smart-components.js';
import {deactivateUnavailableBundledComponents} from './bundled-components.js';
import {reconcileCoreObjectDefaults} from './core-object-defaults.js';
import {COMPANY_OBJECT,seedCompanyObject} from './core-company.js';

/** System Objects: the platform's own Objects (identity, access, metadata, devices, webhooks,
 * payments ledger, communication log). They can never be deleted (database trigger). */
export const SYSTEM_OBJECTS=['User','Tenant','Role','PermissionSet','PermissionAssignment','AppExchange',
 'FieldDefinition','ComponentDefinition','PageDefinition','FlowDefinition',
 'NamedDevice','IncomingWebhook','CashLedger','Communication','Company'] as const;
/** Standard Objects: the shared business catalogue every app uses. */
export const STANDARD_OBJECTS=['Product','ProductCategory','ProductOptionGroup','ProductOption',
 'Customer','Contact','Vendor','Invoice','InvoiceLine','Quotation','QuotationLine','Purchase','PurchaseLine',
 'Cart','CartLine','CartLineOption','Choice','Appointment','Location'] as const;

/** Mark each Core Object's kind. Only adds the flags: a System Object stays one forever. */
export async function markCoreObjectKinds(client:PoolClient,tenantId:string):Promise<void>{
 await client.query(`UPDATE md_object_definitions SET is_system=true
  WHERE tenant_id=$1 AND api_name=ANY($2::text[]) AND is_system=false AND deleted_at IS NULL`,[tenantId,[...SYSTEM_OBJECTS]]);
 await client.query(`UPDATE md_object_definitions SET is_standard=true
  WHERE tenant_id=$1 AND api_name=ANY($2::text[]) AND is_system=false AND is_standard=false`,[tenantId,[...STANDARD_OBJECTS]]);
}

/** The single CoreObjects entry point for tenant creation and existing-tenant reconciliation.
 * The imported modules are metadata catalogs, not independent startup seeders.
 * No business records, app installations, app flows, or user permissions are created here.
 */
export async function seedCoreObjects(client:PoolClient,tenantId:string):Promise<void>{
 await seedFreshCoreObjects(client,tenantId);
 await seedCommunicationObjects(client,tenantId);
 // The communication logger is a disabled, tenant-scoped service identity,
 // not a human bootstrap user.
 await client.query('SELECT md_ensure_communication_logger($1::uuid)',[tenantId]);
 await seedQuotationObjects(client,tenantId);
 await seedLocationSrnMetadata(client,tenantId);
 await seedAppointmentObjects(client,tenantId);
 await seedCartObjects(client,tenantId);
 // After Product and CartLine: shared categories and product options for every selling app.
 await seedCatalogueObjects(client,tenantId);
 await seedCoreCashLedger(client,tenantId);
 // Before the shop objects: TimeEntry.Till points at NamedDevice (a new tenant has none yet).
 await seedNamedDeviceObjects(client,tenantId);
 await seedEposObjects(client,tenantId);
 await seedFreshProductImageField(client,tenantId);
 await seedFreshSmartComponents(client,tenantId);
 // After Location, Cart, Invoice and CashLedger: adds to them, then the starter Location/Till.
 await seedTillNumbering(client,tenantId);
 // Documents nobody has set search fields for are found by their number (INV-2026-000045).
 await seedAutoNumberSearch(client,tenantId);
 // The tenant's own company details (one record): Company Settings and @ThisTenant.Company.*.
 await seedCompanyObject(client,tenantId);
 await markCoreObjectKinds(client,tenantId);
}

// Bump this whenever any catalog below changes (for example a new Smart
// component in SMART_COMPONENTS). A changed catalog under an old version stops
// API startup on purpose. v3: smart_keyboard, smart_dock, smart_chart. v4: smart_search.
// v5: smart_qr, NamedDevice and IncomingWebhook objects. v6: Cart payment hand-off fields.
// v7: Till, Auto Number invoice/order numbers per Location, TillId/UserId on sales documents.
// v8-v11: Cart/CartLine device fields, Till.CustomerDisplayKey. v12: smart_video.
// v13: one global catalogue (ProductCategory, ProductOptionGroup, ProductOption, CartLineOption,
// Choice, Product.Category and channel flags); Appointment check-in fields and ServiceProduct; Till becomes NamedDevice type POS Terminal (records
// migrated once, TillId repointed); Order, ProductLine, Account, Lead and Case retired from Core;
// System Objects (never deletable) and Standard Objects marked. v14: smart_line_items. v15: smart_id_card.
// v16: smart_paired_screens (screens paired with a device, for any app's settings page).
// v17: Company (one record per tenant: company details, receipts; read as @ThisTenant.Company.*).
// v18: NamedDevice.AttachedTill (a drawer/printer fixed to a Till; apps find the Till from it).
// v21: Order/OrderLine created; Customer duplicate ledger balance fields retired (AccountBalance kept).
// v24: smart_ticket_board. v25: KitchenSection (+ Product/ProductCategory.KitchenSection),
// OrderLine.MadeQty and Short/Completed, Order.OrderNumber, kitchen status history tracking.
// v29: StaffMember (PIN), TimeEntry, table lock / merge, Customer names, Product VAT rate and deposit,
// InvoiceLine.VatRate, Order.SlotTime, OrderLine.KitchenSection, Company.AutoCloseTime.
// v30: smart_profile_grid. v31: ObjectAccess / FieldAccess (a role's rights as editable rows). v33: smart_scanner.
// v34: smart_report_builder (reports per app: @Reports.<app>.<Name>).
// v35: StaffMember.PermissionSet (narrows the sign-in for that person), CustomPermission.App.
export const CORE_OBJECTS_BOOTSTRAP_VERSION='core-objects-unified-v35';
const metadata=[
 FRESH_CORE_OBJECTS,FRESH_STANDARD_FIELDS,COMMUNICATION_OBJECTS,
 COMMUNICATION_PICKLISTS,COMMUNICATION_ACTIVITY_FIELDS,QUOTATION_OBJECTS,
 LOCATION_SRN_FIELDS,APPOINTMENT_OBJECTS,APPOINTMENT_STATUSES,CART_OBJECTS,CATALOGUE_OBJECTS,EPOS_OBJECTS,EPOS_PERMISSION_SETS,
 CORE_CASH_LEDGER_FIELDS,PRODUCT_IMAGE_FIELD,SMART_COMPONENTS,NAMED_DEVICE_OBJECTS,NAMED_DEVICE_PICKLISTS,
 TILL_NUMBERING_FIELDS,NO_DELETE_OBJECTS,STARTER_LOCATION,STARTER_TILL,SYSTEM_OBJECTS,STANDARD_OBJECTS,COMPANY_OBJECT
];

/** One upgrade-safe reconciliation for all shared Core metadata. Existing
 * tenant choices are retained by the catalogs' conflict-safe inserts.
 */
/** Checksum of the Core metadata above. Any change to it needs a new
 * CORE_OBJECTS_BOOTSTRAP_VERSION, or the server refuses to start (test: coreObjectsVersion). */
export const coreObjectsChecksum=()=>createHash('sha256').update(JSON.stringify(metadata)).digest('hex');
export async function reconcileCoreObjects(db:SqlPersistence):Promise<number>{
 const checksum=coreObjectsChecksum();
 const count=await db.transaction(async client=>{
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['metadrive:system:migrations']);
  const applied=await client.query<{checksum:string}>(
   'SELECT checksum FROM md_system_migrations WHERE version=$1',[CORE_OBJECTS_BOOTSTRAP_VERSION]);
  if(applied.rows[0]&&applied.rows[0].checksum!==checksum)
   throw Error('Unified CoreObjects metadata changed; create a new version');
  const {rows}=await client.query<{id:string}>('SELECT id FROM md_tenants ORDER BY id');
  for(const {id} of rows){
   await seedCoreObjects(client,id);
   // Retire only unreferenced system renderers; never remove tenant or app components.
   await deactivateUnavailableBundledComponents(client,id);
  }
  if(!applied.rows[0])await client.query(
   'INSERT INTO md_system_migrations(version,checksum) VALUES($1,$2)',
   [CORE_OBJECTS_BOOTSTRAP_VERSION,checksum]);
  return rows.length;
 });
 await reconcileCoreObjectDefaults(db);
 return count;
}

/** An Object with no searchable fields cannot be searched at all. Give such
 * Objects their Auto Number fields (document numbers) as searchable fields.
 * Additive and once per tenant: an Object whose search fields a tenant has set,
 * or later clears on purpose, is left alone. */
export async function seedAutoNumberSearch(client:PoolClient,tenantId:string){
 const marker='autonumber-search-defaults-v1:'+tenantId;
 const done=await client.query('SELECT 1 FROM md_system_migrations WHERE version=$1',[marker]);
 if(done.rowCount)return;
 await client.query(`INSERT INTO md_search_layout_fields(tenant_id,object_api,field_api,weight)
  SELECT f.tenant_id,f.object_api,f.api_name,'A' FROM md_field_definitions f
  WHERE f.tenant_id=$1 AND lower(f.data_type)='autonumber'
   AND NOT EXISTS(SELECT 1 FROM md_search_layout_fields s WHERE s.tenant_id=f.tenant_id AND s.object_api=f.object_api)
  ON CONFLICT DO NOTHING`,[tenantId]);
 await client.query('INSERT INTO md_system_migrations(version,checksum) VALUES($1,$2) ON CONFLICT DO NOTHING',[marker,'1']);
}
