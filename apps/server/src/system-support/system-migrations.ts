import {applySpaceMap} from './smart-spacemap.js';
import {PAGE_SESSION_VALUES_DDL} from './page-session-values.js';
import {applySmartTicketBoard} from './smart-ticket-board.js';
import {applySmartMultiPage} from './smart-multipage.js';
import {applySmartNumpadRound} from './smart-numpad-round.js';
import {applySmartSavedPropertyDefaults} from './smart-saved-property-defaults.js';
import {APP_PACKAGE_ASSETS_DDL} from './app-package-assets.js';
import {NATIVE_OBJECT_DDL,applyNativeObjectStorage} from './native-object-storage.js';
import {RECORD_ACCESS_FAST_DDL} from './record-access-fast.js';
import {STAFF_PERMISSIONS_DDL} from './staff-permissions.js';
import {createHash} from 'node:crypto';
import {REVOLUT_PAYMENT_DDL,LEGACY_REVOLUT_PAYMENT_COPY} from './revolut-payment-legacy-migration.js';
import {PAYMENT_ORDER_DDL} from './payment-order-service.js';
import {readdirSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import {applySmartIosKeyboardDock} from './smart-ios-keyboard-dock.js';
import {TILL_DEVICE_DDL} from './till-device-service.js';
import {SCREEN_PAIRING_DDL} from './screen-pairing-service.js';
import {GUEST_ACCESS_DDL} from './guest-access-service.js';
import {LIVE_CHANGES_DDL} from './live-changes.js';
import {PAGE_CODE_VERSION_DDL} from '../page-compiler/source/pageCodeVersionDdl.js';
import {APP_CODE_MODULE_DDL} from './app-code-modules.js';
import {REPORT_DDL} from './report-definition.js';
import {REPORT_ACCESS_DDL} from './report-access.js';
import {TILL_LOGIN_DDL} from './till-login-service.js';
import {APP_SIGN_IN_DDL} from './app-sign-in-service.js';
import {APP_DOMAIN_DDL} from './app-domain-service.js';
import {APP_PACKAGE_DDL} from '../page-compiler/source/appPackageDdl.js';
import {STANDALONE_DDL} from '../page-compiler/standalone/standaloneDdl.js';
import {APP_VERSION_DDL} from './app-version-ddl.js';
import {STORE_EDITION_DDL} from './store-editions.js';
import {MONITOR_HOURS_DDL} from './security-monitor-service.js';
import {applyPagePropertyStorage} from './page-property-storage.js';
import {GO_PACKAGE_DDL} from './go-package-ddl.js';
import {APP_FIELD_LOCK_DDL} from './app-required-fields.js';
import {OBJECT_KIND_DDL} from '../system-files/object-schema-lifecycle.js';
import {OBJECT_WRITE_LOCK_DDL} from '../system-files/object-save-setup.js';
import {AUTO_NUMBER_SCOPE_DDL} from '../field-engine/types/AutoNumberScope.js';
import {DEVICE_JOB_DDL} from './cloudprnt-routes.js';
import {PAGE_ERROR_DDL} from './page-error-log.js';
import {applySmartChart} from './smart-chart.js';
import {applySmartSearch} from './smart-search.js';
import {applySmartQr} from './smart-qr.js';
import {applySmartScanner} from './smart-scanner.js';
import {applySmartVideo} from './smart-video.js';
import {applySmartLineItems} from './smart-line-items.js';
import {applySmartTableRowButtons} from './smart-table-row-buttons.js';
import {applySmartSelectorMulti} from './smart-selector-multi.js';
import {applySmartVisibleFormula} from './smart-visible-formula.js';
import {applySmartDisabledFormula,applySmartNumpadDateMode,applySmartCartSummaryVisible,applySmartTextKeypad,applySmartInputFieldRules,applySmartTableColumns,applySmartChartDays,applySmartTableFooterVisible,applySmartTableShowWhen} from './smart-disabled-formula.js';
import {applySmartIdCard} from './smart-id-card.js';
import {applySmartProfileGrid} from './smart-profile-grid.js';
import {applySmartCardOverlay} from './smart-card-overlay.js';
import {applySmartPairedScreens} from './smart-paired-screens.js';
import {applySmartReportBuilder} from './smart-report-builder.js';
import {applySmartBuilderPropertyParity} from './smart-builder-property-parity.js';
import {applySupportedRibbonProperties} from './smart-ribbon-supported-properties.js';
import {applyquidtillLook} from './smart-till-look.js';
import {applyQuidtillRename} from './quidtill-rename.js';
import {TS_PUBLISHED_FILL} from './app-version-ddl.js';

/** Recover original migration files from the immutable SQL baseline.
 * The old runner accepted any subset of known versions and ran missing files
 * in filename order. We preserve that behaviour while verifying every receipt
 * against the exact embedded original SQL before permitting a transition.
 */
export function planLegacyMigrationTransition(
 source:string,receipts:ReadonlyArray<{version:string;checksum:string}>
):Array<{name:string;sql:string}> {
 const sections=[...source.matchAll(/^-- BEGIN ORIGINAL MIGRATION ([0-9a-z-]+\.sql)\n([\s\S]*?)^-- END ORIGINAL MIGRATION \1$/gm)]
  .map(match=>({name:match[1],sql:match[2]}));
 const names=sections.map(item=>item.name);
 const beginCount=[...source.matchAll(/^-- BEGIN ORIGINAL MIGRATION /gm)].length;
 const endCount=[...source.matchAll(/^-- END ORIGINAL MIGRATION /gm)].length;
 if(sections.length!==279||beginCount!==279||endCount!==279||
    new Set(names).size!==279||names.some((n,i)=>i>0&&names[i-1]>=n))
  throw Error('Core SQL baseline does not contain exactly 279 ordered, paired original migrations');
 const original=new Map(sections.map(m=>[m.name,m.sql]));
 const applied=new Set<string>();
 // An OCI production receipt from a previously shipped ribbon-normalisation step
 // is not among the 279 archived originals. It is already applied to the DB;
 // preserve its receipt without replaying unknown SQL or removing the checksum.
 // This exception is deliberately exact, not a general ignore-unknown bypass.
 const externalAppliedReceipt='20270123-normalize-builder-ribbon-properties.sql';
 for(const receipt of receipts){
  if(applied.has(receipt.version))throw Error('Duplicate legacy SQL migration receipt: '+receipt.version);
  const sql=original.get(receipt.version);
  if(sql===undefined){
   if(receipt.version!==externalAppliedReceipt||!/^[a-f0-9]{64}$/.test(receipt.checksum))
    throw Error('Unknown legacy SQL migration receipt: '+receipt.version);
   // The original SQL was not archived: unlike the 279 originals, its receipt
   // can only be shape-checked here. Never pretend its source was reverified.
   applied.add(receipt.version);
   continue;
  }
  if(createHash('sha256').update(sql).digest('hex')!==receipt.checksum)
   throw Error('SQL system migration changed after application: '+receipt.version);
  applied.add(receipt.version);
 }
 return sections.filter(m=>!applied.has(m.name));
}

/** Versioned, additive SQL system migrations; existing business records are untouched. */
export async function applySystemMigrations(db:SqlPersistence) {
 const folder=fileURLToPath(new URL('./migrations/',import.meta.url));
 const files=readdirSync(folder).filter(name=>/^(?:\d{3}|\d{8})-[a-z0-9-]+\.sql$/.test(name)).sort();
 if(files.length!==1||files[0]!=='20261107-core-baseline.sql')
  throw Error('Exactly one approved Core SQL baseline version is required');
 for(let attempt=0;attempt<4;attempt++){
  try {
   await db.transaction(async client=>{
    let appliedNewMigration=false;
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['metadrive:system:migrations']);
  await client.query(`CREATE TABLE IF NOT EXISTS md_system_migrations (
   version text PRIMARY KEY,
   checksum text NOT NULL,
   applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  // The immutable historical baseline needs its former value table on first replay.
  // This temporary definition is stored in migration history only.
  const baselineReceipt=await client.query(
   'SELECT 1 FROM md_system_migrations WHERE version=$1',['20261107-core-baseline.sql']);
  if(!baselineReceipt.rowCount)
   await client.query(readFileSync(new URL('./migrations/native-storage-compat.sql',import.meta.url),'utf8'));
  for(const name of files){
   const source=readFileSync(new URL('./migrations/'+name,import.meta.url),'utf8');
   const checksum=createHash('sha256').update(source).digest('hex');
   // Existing production databases can have fewer than 279 receipts: older
   // releases had not shipped every migration. Replay only missing originals
   // in their historic order, retaining their receipts for safe API rollback.
   // Unknown/modified receipts abort before making any SQL changes.
   const prior=await client.query<{version:string;checksum:string}>(
    "SELECT version,checksum FROM md_system_migrations WHERE version LIKE '%.sql'");
   const old=prior.rows.filter(row=>row.version!==name);
   if(old.length){
    const baselineReceipt=prior.rows.find(row=>row.version===name);
    if(baselineReceipt){
     // The complete immutable baseline is already applied. Additional receipts
     // may come from later releases and cannot be classified as legacy input.
     // Verify the baseline checksum, preserve every receipt, and never replay
     // historic DDL on an already-baselined production database.
     if(baselineReceipt.checksum!==checksum)
      throw Error('SQL system migration changed after application: '+name);
     continue;
    }
    // First adoption still strictly validates every legacy receipt and
    // replays only migrations missing from the original baseline archive.
    const missing=planLegacyMigrationTransition(source,old);
    for(const migration of missing){
     await client.query(migration.sql);
     appliedNewMigration=true;
     await client.query('INSERT INTO md_system_migrations(version,checksum) VALUES($1,$2)',
      [migration.name,createHash('sha256').update(migration.sql).digest('hex')]);
    }
    // Keep old migration receipts for rollback compatibility. If a later
    // deployment step fails, the previous API has individual migration files
    // and must not replay them against the upgraded database. The baseline
    // receipt is written last, inside the same SQL transaction.
    await client.query('INSERT INTO md_system_migrations(version,checksum) VALUES($1,$2)',[name,checksum]);
    continue;
   }

   const existing=await client.query<{checksum:string}>(
    'SELECT checksum FROM md_system_migrations WHERE version=$1',[name]);
   if(existing.rows[0]) {
    if(existing.rows[0].checksum!==checksum)
     throw new Error('SQL system migration changed after application: '+name);
    continue;
   }
   await client.query(source);
   appliedNewMigration=true;
   await client.query('INSERT INTO md_system_migrations(version,checksum) VALUES($1,$2)',[name,checksum]);
  }
  // Auto Number "number separately for each <field>" and "records can't be deleted"
  // (idempotent; the SQL baseline is immutable).
  await client.query(AUTO_NUMBER_SCOPE_DDL);
  // Upgrade-safe shared-till saved sign-ins (idempotent; the SQL baseline is immutable).
  await client.query(TILL_DEVICE_DDL);
  // Paired screens (customer displays...) for any app (idempotent).
  await client.query(SCREEN_PAIRING_DDL);
  await client.query(GUEST_ACCESS_DDL);
  // Live changes: saved records and paired-screen moves are announced at commit (idempotent).
  await client.query(LIVE_CHANGES_DDL);
  // Publish to code: last 10 generated code versions per page layout (idempotent).
  await client.query(PAGE_CODE_VERSION_DDL);
  await client.query(APP_CODE_MODULE_DDL);
  // Reports of an app (Smart Report Builder, @Reports.<app>.<Name>): plain rows (idempotent).
  await client.query(REPORT_DDL);
  // Report owners, folders and shares (idempotent).
  await client.query(REPORT_ACCESS_DDL);
  // App sign-in: sessions tagged with their app, and each app's "Sign-in expires after" (idempotent).
  await client.query(APP_SIGN_IN_DDL);
  // Publish on domain: domain -> owner tenant + app + who may sign in there (idempotent).
  await client.query(APP_DOMAIN_DDL);
  // One live login per till (idempotent).
  await client.query(TILL_LOGIN_DDL);
  // The landing page switch is gone.
  await client.query('DROP TABLE IF EXISTS md_app_landing_gates');
  // Run app from published code: per-tenant switch + the one-file app package (idempotent).
  await client.query(APP_PACKAGE_DDL);
  // The app's own standalone build, per tenant (see standaloneStore.ts).
  await client.query(STANDALONE_DDL);
  await client.query('ALTER TABLE md_app_standalone DROP COLUMN IF EXISTS landing');
  // App versions: the first and the last 7 saves of each app, and those published (idempotent).
  await client.query(APP_VERSION_DDL);
  // PublishGO packages in SQL: converted package + assets per version, last 10 kept (idempotent).
  await client.query(GO_PACKAGE_DDL);
  // Standard Object flag and the trigger that keeps System Objects from ever being deleted.
  await client.query(OBJECT_KIND_DDL);
  // Object write lock in one round trip (idempotent).
  await client.query(OBJECT_WRITE_LOCK_DDL);
  await client.query(DEVICE_JOB_DDL);
  // Page runtime errors (server actions and browser reports), one row per distinct error.
  await client.query(PAGE_ERROR_DDL);
  // Preserve old receipts for rollback while moving checkout onto a shared order store.
  await client.query(REVOLUT_PAYMENT_DDL);
  await client.query(PAYMENT_ORDER_DDL);
  await client.query(LEGACY_REVOLUT_PAYMENT_COPY);
  // Upgrade-safe AppExchange publishing tables (idempotent; the SQL baseline is immutable).
  await client.query(`-- AppExchange publishing: a catalogue app published from a tenant-authored app.
CREATE TABLE IF NOT EXISTS md_app_publications (
 app_id uuid PRIMARY KEY REFERENCES md_apps(id),
 source_tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 source_app_id uuid NOT NULL REFERENCES md_apps(id),
 package_api text NOT NULL CHECK(package_api ~ '^[A-Za-z][A-Za-z0-9_]{0,127}$'),
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(source_tenant_id,source_app_id)
);
-- Portable metadata package (objects, fields, pages, components, flows, layouts,
-- permission sets) for each published version. Never contains credentials.
CREATE TABLE IF NOT EXISTS md_app_package_manifests (
 app_id uuid NOT NULL,
 version integer NOT NULL,
 metadata_package jsonb NOT NULL CHECK(jsonb_typeof(metadata_package)='object'),
 activate_flows text[] NOT NULL DEFAULT '{}',
 home_pages jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(home_pages)='array'),
 published_by uuid,
 published_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(app_id,version),
 FOREIGN KEY(app_id,version) REFERENCES md_app_package_versions(app_id,version) ON DELETE CASCADE
);
`);
  // AppExchange: the publisher may hide an app from the store or delete it from the store.
  // Tenants that installed it keep their copy either way.
  await client.query(`ALTER TABLE md_app_publications
    ADD COLUMN IF NOT EXISTS listed boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS removed_at timestamptz`);
  // Which App Studio version the store last wrote in a tenant (a later version means: edited).
  await client.query(`CREATE TABLE IF NOT EXISTS md_app_store_copies(
    tenant_id uuid NOT NULL REFERENCES md_tenants(id), app_id uuid NOT NULL REFERENCES md_apps(id),
    store_version integer NOT NULL, app_version integer NOT NULL, written_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(tenant_id,app_id))`);
  // Print templates the company made its own: no store update writes over them.
  await client.query(`ALTER TABLE md_app_store_copies ADD COLUMN IF NOT EXISTS own_templates text[] NOT NULL DEFAULT '{}'`);
  // Two listings per app: its TS version and its GO version.
  await client.query(STORE_EDITION_DDL);
  // Which saved versions of an app were ever published as its TS app.
  await client.query(TS_PUBLISHED_FILL);
  // App prerequisites (connectors / tenant callouts) detected at publish time.
  await client.query(`ALTER TABLE md_app_package_manifests
    ADD COLUMN IF NOT EXISTS prerequisites jsonb NOT NULL DEFAULT '[]'::jsonb`);
  // The pictures an AppExchange app's design uses.
  await client.query(APP_PACKAGE_ASSETS_DDL);
  // App field seeder: fields each AppExchange app needs, locked while it is installed.
  await client.query(APP_FIELD_LOCK_DDL);
  // Staff Members: PIN hashes, and who is working on a signed-in device (per session family).
  await client.query(`CREATE TABLE IF NOT EXISTS md_staff_pins(tenant_id uuid NOT NULL REFERENCES md_tenants(id), staff_member_id uuid NOT NULL,
 pin_hash text NOT NULL, failures integer NOT NULL DEFAULT 0, locked_until timestamptz, PRIMARY KEY(tenant_id,staff_member_id));
CREATE TABLE IF NOT EXISTS md_session_staff(tenant_id uuid NOT NULL REFERENCES md_tenants(id), family_id uuid NOT NULL,
 staff_member_id uuid NOT NULL, staff_name text NOT NULL DEFAULT '', signed_in_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,family_id));`);
  // Page values page code writes, kept on the server per sign-in (page-session-values.ts).
  await client.query(PAGE_SESSION_VALUES_DDL);
  // OneTill Forgot PIN: one-time codes (hash only) for a staff member's new PIN.
  await client.query(`CREATE TABLE IF NOT EXISTS md_staff_pin_resets(tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 staff_member_id uuid NOT NULL, code_salt text NOT NULL, code_hash text NOT NULL, expires_at timestamptz NOT NULL,
 tries integer NOT NULL DEFAULT 0, sent_in_hour integer NOT NULL DEFAULT 1, hour_start timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,staff_member_id));`);
  // Offline tills resend a batch whose answer was lost: its id makes the second send a no-op.
  await client.query(`CREATE TABLE IF NOT EXISTS md_record_batches(tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 batch_id text NOT NULL, ids jsonb NOT NULL, saved_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tenant_id,batch_id));`);
  // App lock screen (any app): lock after idle minutes on that app's pages only.
  await client.query(`ALTER TABLE md_tenant_app_metadata
    ADD COLUMN IF NOT EXISTS lock_enabled boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS lock_idle_minutes integer NOT NULL DEFAULT 5 CHECK(lock_idle_minutes BETWEEN 0 AND 240)`);
  // App guest access (any app): /guest/<code> links and guest tablets, set in App Manager.
  await client.query(`ALTER TABLE md_tenant_app_metadata
    ADD COLUMN IF NOT EXISTS guest_enabled boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS guest_page text,
    ADD COLUMN IF NOT EXISTS guest_profile text,
    ADD COLUMN IF NOT EXISTS guest_object text`);
  // Values of custom fields on the User object (RefundLimit, DiscountLimit …): defined in
  // Object Manager, kept with the user row (the User object is a view of md_users).
  await client.query(`ALTER TABLE md_users
    ADD COLUMN IF NOT EXISTS custom_fields jsonb NOT NULL DEFAULT '{}'::jsonb`);
  // Connected Apps: last 4 characters of a client secret (the secret itself is only ever hashed).
  await client.query(`ALTER TABLE md_oauth_clients ADD COLUMN IF NOT EXISTS secret_last4 text
    CHECK(secret_last4 IS NULL OR length(secret_last4)=4)`);
  // Personal access keys: a script or agent calls /api/mcp with "Bearer une_pat_..."
  // instead of the browser OAuth sign-in. Only the sha256 hash is stored (idempotent).
  await client.query(`CREATE TABLE IF NOT EXISTS md_personal_access_tokens(
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES md_tenants(id),
    user_id uuid NOT NULL,
    label text NOT NULL CHECK(length(label) BETWEEN 1 AND 100),
    token_hash text NOT NULL UNIQUE,
    last4 text NOT NULL CHECK(length(last4)=4),
    created_at timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz,
    revoked_at timestamptz,
    UNIQUE(tenant_id,id),
    FOREIGN KEY(tenant_id,user_id) REFERENCES md_users(tenant_id,id) ON DELETE CASCADE)`);
  // Upgrade-safe account recovery additions (idempotent; the SQL baseline is immutable).
  // platform_default: the platform tenant offers its SMS/WhatsApp callout to all tenants.
  // delivery_channel 'admin': audited set-password links issued by an admin or platform support.
  await client.query(`ALTER TABLE md_password_recovery_channel_actions
    ADD COLUMN IF NOT EXISTS platform_default boolean NOT NULL DEFAULT false`);
  await client.query(`DO $$ DECLARE r record; BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='md_password_reset_challenges_delivery_channel_v2') THEN
      -- Drop the original column CHECK whatever it was named.
      FOR r IN SELECT conname FROM pg_constraint WHERE conrelid='md_password_reset_challenges'::regclass
        AND contype='c' AND pg_get_constraintdef(oid) LIKE '%delivery_channel%' LOOP
        EXECUTE format('ALTER TABLE md_password_reset_challenges DROP CONSTRAINT %I',r.conname);
      END LOOP;
      ALTER TABLE md_password_reset_challenges ADD CONSTRAINT md_password_reset_challenges_delivery_channel_v2
        CHECK(delivery_channel IN('email','sms','whatsapp','admin'));
    END IF;
  END $$`);
  // Upgrade-safe global ribbon metadata. Reapplying these idempotent inserts
  // works with the immutable single SQL baseline and already-created tenants.
  // Smart Cart gets an independent left/right table inset, plus column-specific
  // design controls. Definitions stay in the shared property inventory so the
  // ribbon can keep unsupported controls visible but disabled for other parts.
  await client.query(`
    INSERT INTO md_builder_shared_properties
     (property_key,label,tab,section_group,control_kind,sort_order,default_value,
      choices,scope,min_value,max_value,field_select,design_row,design_order,
      design_width,design_height,design_caption_width,design_display)
    SELECT 'tableSidePadding','Table side padding','Design2','Table','number',
      COALESCE(MAX(sort_order),0)+1,'6'::jsonb,'[]'::jsonb,'component',0,80,false,2,4,58,26,0,'buttons'
    FROM md_builder_shared_properties
    ON CONFLICT(property_key) DO NOTHING;
    INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
    VALUES('smart_cart','tableSidePadding',true)
    ON CONFLICT(component_api,property_key) DO UPDATE SET enabled=true;
    INSERT INTO md_builder_design2_slots
     (area,area_order,slot_key,row_no,order_no,width_px,height_px,property_key,fallback_key)
    VALUES('Table',8,'extra_tableSidePadding',3,6,58,26,'tableSidePadding','radius')
    ON CONFLICT(area,slot_key) DO UPDATE SET
      area_order=EXCLUDED.area_order,row_no=EXCLUDED.row_no,order_no=EXCLUDED.order_no,
      width_px=EXCLUDED.width_px,height_px=EXCLUDED.height_px,
      property_key=EXCLUDED.property_key,fallback_key=EXCLUDED.fallback_key;
    INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
    VALUES('smart_cart','Table','extra_tableSidePadding','tableSidePadding')
    ON CONFLICT(component_api,area,slot_key) DO UPDATE SET property_key=EXCLUDED.property_key;
  `);
  // Smart Numpad "Keyboard without tap": the keyboard types into this numpad without tapping it
  // first (e.g. a sign-in PIN pad). Header section, next to Mask value.
  await client.query(`
    INSERT INTO md_builder_shared_properties
     (property_key,label,tab,section_group,control_kind,sort_order,default_value,
      choices,scope,min_value,max_value,field_select,design_row,design_order,
      design_width,design_height,design_caption_width,design_display)
    SELECT 'numpadKeyboardAlways','Keyboard without tap','Design2','Header','boolean',
      COALESCE(MAX(sort_order),0)+1,'false'::jsonb,'[]'::jsonb,'component',NULL,NULL,false,2,1,28,26,0,'buttons'
    FROM md_builder_shared_properties
    ON CONFLICT(property_key) DO NOTHING;
    INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
    VALUES('smart_numpad','numpadKeyboardAlways',true)
    ON CONFLICT(component_api,property_key) DO UPDATE SET enabled=true;
    INSERT INTO md_builder_design2_slots
     (area,area_order,slot_key,row_no,order_no,width_px,height_px,property_key,fallback_key)
    SELECT 'Header',MIN(area_order),'extra_numpadKeyboardAlways',1,38,40,26,'numpadKeyboardAlways','numpadKeyboardAlways'
    FROM md_builder_design2_slots WHERE area='Header'
    ON CONFLICT(area,slot_key) DO NOTHING;
    INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
    VALUES('smart_numpad','Header','extra_numpadKeyboardAlways','numpadKeyboardAlways')
    ON CONFLICT(component_api,area,slot_key) DO UPDATE SET property_key=EXCLUDED.property_key;
  `);
  // Smart Tabs: Tab Index -1 means no tab is selected when the page opens
  // (e.g. a product grid shows every category until a tab is picked).
  await client.query(`UPDATE md_builder_shared_properties SET min_value=-1
    WHERE property_key='tabIndex' AND COALESCE(min_value,0)<>-1`);
  // Keep the repeated card fill and the background visible between cards as
  // separate Smart Card Grid surfaces.
  await client.query(`
    INSERT INTO md_builder_shared_properties
     (property_key,label,tab,section_group,control_kind,sort_order,default_value,
      choices,scope,min_value,max_value,field_select,design_row,design_order,
      design_width,design_height,design_caption_width,design_display)
    SELECT 'gridBackgroundColor','Grid background','Design2','Grid','color',
      COALESCE(MAX(sort_order),0)+1,NULL::jsonb,'[]'::jsonb,'component',NULL,NULL,false,2,1,40,26,0,'buttons'
    FROM md_builder_shared_properties
    ON CONFLICT(property_key) DO NOTHING;
    INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
    VALUES('smart_card_grid','gridBackgroundColor',true)
    ON CONFLICT(component_api,property_key) DO UPDATE SET enabled=true;
    INSERT INTO md_builder_design2_slots
     (area,area_order,slot_key,row_no,order_no,width_px,height_px,property_key,fallback_key)
    VALUES('Grid',9,'fill',2,1,40,26,'gridBackgroundColor','backgroundColor')
    ON CONFLICT(area,slot_key) DO UPDATE SET
      area_order=EXCLUDED.area_order,row_no=EXCLUDED.row_no,order_no=EXCLUDED.order_no,
      width_px=EXCLUDED.width_px,height_px=EXCLUDED.height_px,
      property_key=EXCLUDED.property_key,fallback_key=EXCLUDED.fallback_key;
    INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
    VALUES('smart_card_grid','Grid','fill','gridBackgroundColor')
    ON CONFLICT(component_api,area,slot_key) DO UPDATE SET property_key=EXCLUDED.property_key;
  `);
  await client.query(`
    WITH styles(suffix,label,control_kind,min_value,max_value,choices,display_order) AS (
      VALUES
       ('Width','Width','number',24,1200,'[]'::jsonb,1),
       ('HeaderFill','Header fill','color',NULL::integer,NULL::integer,'[]'::jsonb,2),
       ('HeaderTextColor','Header text','color',NULL::integer,NULL::integer,'[]'::jsonb,3),
       ('CellFill','Cell fill','color',NULL::integer,NULL::integer,'[]'::jsonb,4),
       ('CellTextColor','Cell text','color',NULL::integer,NULL::integer,'[]'::jsonb,5),
       ('TextSize','Text size','number',8,96,'[]'::jsonb,6),
       ('Bold','Bold','boolean',NULL::integer,NULL::integer,'[]'::jsonb,7),
       ('Alignment','Alignment','align',NULL::integer,NULL::integer,'["left","center","right"]'::jsonb,8)
    ), columns AS (SELECT generate_series(1,5) AS n), properties AS (
      SELECT 'cartColumn'||columns.n||styles.suffix AS property_key,
       'Column '||columns.n||' '||styles.label AS label,styles.control_kind,
       styles.min_value,styles.max_value,styles.choices,
       columns.n AS column_number,styles.display_order
      FROM columns CROSS JOIN styles
    ), existing AS (SELECT COALESCE(MAX(sort_order),0) AS n FROM md_builder_shared_properties)
    INSERT INTO md_builder_shared_properties
     (property_key,label,tab,section_group,control_kind,sort_order,default_value,
      choices,scope,min_value,max_value,field_select,design_row,design_order,
      design_width,design_height,design_caption_width,design_display)
    SELECT p.property_key,p.label,'Design2','Cart columns',p.control_kind,
     e.n+ROW_NUMBER() OVER(ORDER BY p.column_number,p.display_order),NULL::jsonb,
     p.choices,'component',p.min_value,p.max_value,false,2,p.display_order,
     CASE WHEN p.control_kind='number' THEN 58 ELSE 40 END,26,0,
     CASE WHEN p.control_kind='align' THEN 'dropdown' ELSE 'buttons' END
    FROM properties p CROSS JOIN existing e
    ON CONFLICT(property_key) DO NOTHING;
    WITH keys AS (
      SELECT 'cartColumn'||column_number||suffix AS property_key,
       'extra_cartColumn'||column_number||suffix AS slot_key,column_number,display_order
      FROM generate_series(1,5) AS c(column_number)
      CROSS JOIN (VALUES ('Width',1),('HeaderFill',2),('HeaderTextColor',3),
       ('CellFill',4),('CellTextColor',5),('TextSize',6),('Bold',7),('Alignment',8)) v(suffix,display_order)
    )
    INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
    SELECT 'smart_cart',keys.property_key,true FROM keys
    JOIN md_builder_shared_properties p ON p.property_key=keys.property_key
    ON CONFLICT(component_api,property_key) DO UPDATE SET enabled=true;
    WITH keys AS (
      SELECT 'cartColumn'||column_number||suffix AS property_key,
       'extra_cartColumn'||column_number||suffix AS slot_key,column_number,display_order
      FROM generate_series(1,5) AS c(column_number)
      CROSS JOIN (VALUES ('Width',1),('HeaderFill',2),('HeaderTextColor',3),
       ('CellFill',4),('CellTextColor',5),('TextSize',6),('Bold',7),('Alignment',8)) v(suffix,display_order)
    )
    INSERT INTO md_builder_design2_slots
     (area,area_order,slot_key,row_no,order_no,width_px,height_px,property_key,fallback_key)
    SELECT 'Cart columns',COALESCE((SELECT MAX(area_order) FROM md_builder_design2_slots),0)+1,
     keys.slot_key,2,(keys.column_number-1)*8+keys.display_order,
     CASE WHEN keys.property_key LIKE '%Width' OR keys.property_key LIKE '%TextSize' THEN 58 ELSE 40 END,
     26,keys.property_key,'radius'
    FROM keys
    ON CONFLICT(area,slot_key) DO UPDATE SET
     area_order=EXCLUDED.area_order,row_no=EXCLUDED.row_no,order_no=EXCLUDED.order_no,
     width_px=EXCLUDED.width_px,height_px=EXCLUDED.height_px,
     property_key=EXCLUDED.property_key,fallback_key=EXCLUDED.fallback_key;
    INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
    SELECT 'smart_cart','Cart columns',slot_key,property_key
    FROM md_builder_design2_slots WHERE area='Cart columns'
    ON CONFLICT(component_api,area,slot_key) DO UPDATE SET property_key=EXCLUDED.property_key;
  `);
  await client.query(`
    INSERT INTO md_builder_shared_properties
     (property_key,label,tab,section_group,control_kind,sort_order,
      default_value,min_value,max_value,choices,scope)
    SELECT 'inputRows','Rows','Design2','Others','number',
      COALESCE(MAX(sort_order),0)+1,'1'::jsonb,1,12,'[]'::jsonb,'component'
    FROM md_builder_shared_properties
    ON CONFLICT(property_key) DO NOTHING
  `);
  await client.query(`
    INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
    VALUES('smart_text','inputRows',true)
    ON CONFLICT(component_api,property_key) DO NOTHING
  `);
  await client.query(`
    INSERT INTO md_builder_design2_slots
     (area,area_order,slot_key,row_no,order_no,width_px,height_px,property_key,fallback_key)
    SELECT 'Others',COALESCE(MAX(area_order),0)+1,'extra_inputRows',
      2,1,58,26,'inputRows','inputRows'
    FROM md_builder_design2_slots
    ON CONFLICT(area,slot_key) DO NOTHING
  `);
  await client.query(`
    INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
    VALUES('smart_text','Others','extra_inputRows','inputRows')
    ON CONFLICT(component_api,area,slot_key) DO NOTHING
  `);
  // Smart Text "Upload image": the field still stores only a URL; an uploaded
  // file is saved as a tenant media asset and its asset: URL fills the field.
  await client.query(`
    INSERT INTO md_builder_shared_properties
     (property_key,label,tab,section_group,control_kind,sort_order,
      default_value,min_value,max_value,choices,scope)
    SELECT 'allowImageUpload','Upload image','Design2','Others','boolean',
      COALESCE(MAX(sort_order),0)+1,'false'::jsonb,NULL,NULL,'[]'::jsonb,'component'
    FROM md_builder_shared_properties
    ON CONFLICT(property_key) DO NOTHING
  `);
  await client.query(`
    INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
    VALUES('smart_text','allowImageUpload',true)
    ON CONFLICT(component_api,property_key) DO NOTHING
  `);
  await client.query(`
    INSERT INTO md_builder_design2_slots
     (area,area_order,slot_key,row_no,order_no,width_px,height_px,property_key,fallback_key)
    SELECT 'Others',COALESCE(MAX(area_order),0)+1,'extra_allowImageUpload',
      2,2,58,26,'allowImageUpload','allowImageUpload'
    FROM md_builder_design2_slots
    ON CONFLICT(area,slot_key) DO NOTHING
  `);
  await client.query(`
    INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
    VALUES('smart_text','Others','extra_allowImageUpload','allowImageUpload')
    ON CONFLICT(component_api,area,slot_key) DO NOTHING
  `);
  // Smart Text "Hide typing": a PIN or password field shows dots (••••) instead of
  // what is typed. The stored value is unchanged.
  await client.query(`
    INSERT INTO md_builder_shared_properties
     (property_key,label,tab,section_group,control_kind,sort_order,
      default_value,min_value,max_value,choices,scope)
    SELECT 'maskInput','Hide typing','Design2','Others','boolean',
      COALESCE(MAX(sort_order),0)+1,'false'::jsonb,NULL,NULL,'[]'::jsonb,'component'
    FROM md_builder_shared_properties
    ON CONFLICT(property_key) DO NOTHING
  `);
  await client.query(`
    INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
    VALUES('smart_text','maskInput',true)
    ON CONFLICT(component_api,property_key) DO NOTHING
  `);
  await client.query(`
    INSERT INTO md_builder_design2_slots
     (area,area_order,slot_key,row_no,order_no,width_px,height_px,property_key,fallback_key)
    SELECT 'Others',COALESCE(MAX(area_order),0)+1,'extra_maskInput',
      2,3,58,26,'maskInput','maskInput'
    FROM md_builder_design2_slots
    ON CONFLICT(area,slot_key) DO NOTHING
  `);
  await client.query(`
    INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
    VALUES('smart_text','Others','extra_maskInput','maskInput')
    ON CONFLICT(component_api,area,slot_key) DO NOTHING
  `);
  // Usage targets include storage_bytes, which routinely exceed the original
  // 1,000,000,000 ceiling (1 GB). Widen once to the API's own limit; idempotent.
  await client.query(`
    DO $$
    BEGIN
     IF EXISTS (SELECT 1 FROM pg_constraint
       WHERE conrelid='md_tenant_usage_targets'::regclass
         AND conname='md_tenant_usage_targets_target_value_check'
         AND pg_get_constraintdef(oid) LIKE '%1000000000)%') THEN
      ALTER TABLE md_tenant_usage_targets DROP CONSTRAINT md_tenant_usage_targets_target_value_check;
      ALTER TABLE md_tenant_usage_targets ADD CONSTRAINT md_tenant_usage_targets_target_value_check
       CHECK (target_value BETWEEN 1 AND 9007199254740991);
     END IF;
    END $$;
  `);
  // Platform-wide switches managed by platform administrators (relational, audited
  // via md_security_events). Additive and idempotent on every start.
  await client.query(`
    CREATE TABLE IF NOT EXISTS md_platform_feature_flags (
     flag text PRIMARY KEY CHECK (flag IN ('tenant_mail')),
     enabled boolean NOT NULL DEFAULT false,
     updated_by_tenant_id uuid REFERENCES md_tenants(id),
     updated_by_user_id uuid,
     updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  // Smart Toggle's legacy defaultCheck ribbon setting was retired. Reuse the
  // existing, already-published defaultValue expression instead so Page Builder
  // inventory CSV can set the starting ON/OFF state without a new property.
  // Preserve all tenant instances and do not revive defaultCheck.
  await client.query(`
    INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
    SELECT 'smart_toggle','defaultValue',true
    WHERE EXISTS(SELECT 1 FROM md_builder_shared_properties WHERE property_key='defaultValue')
    ON CONFLICT(component_api,property_key) DO UPDATE SET enabled=true
  `);

  // New generic Smart Selector; shared properties stay SQL-owned, and this
  // upgrade is safe for databases that already applied the immutable baseline.
  await client.query(`
    INSERT INTO md_builder_ribbon_components(component_api)
    VALUES ('smart_selector') ON CONFLICT(component_api) DO NOTHING
  `);
  await client.query(`
    INSERT INTO md_component_definitions(tenant_id,api_name,renderer_key,enabled)
    SELECT id,'smart_selector','one-bundled:smart_selector',true FROM md_tenants
    ON CONFLICT(tenant_id,api_name) DO NOTHING
  `);
  await client.query(`
    WITH specs(property_key,label,tab_name,group_name,kind,default_json,choices,min_value,max_value,ordinal) AS (
     VALUES
     ('selectorOptionsFormula','Options formula','Data','Values','expression',
      NULL::jsonb,'[]'::jsonb,NULL::integer,NULL::integer,1),
     ('selectorPicklistField','Picklist field (Object.Field)','Data','Values','expression',
      NULL::jsonb,'[]'::jsonb,NULL::integer,NULL::integer,1),
     ('calendarView','View','Design2','Body','choice',
      '"month"'::jsonb,'["month","week","day"]'::jsonb,NULL::integer,NULL::integer,2),
     ('calendarShowEvents','Show events','Design2','Body','boolean',
      'true'::jsonb,'[]'::jsonb,NULL::integer,NULL::integer,3),
     ('calendarShowHeader','Show header','Design2','Header','boolean',
      'true'::jsonb,'[]'::jsonb,NULL::integer,NULL::integer,4),
     ('calendarShowDateStrip','Date strip','Design2','Header','boolean',
      'true'::jsonb,'[]'::jsonb,NULL::integer,NULL::integer,5),
     ('calendarEventColor','Event color','Design2','Focused','color',
      '"#2563eb"'::jsonb,'[]'::jsonb,NULL::integer,NULL::integer,6),
     ('calendarBlockedColor','Blocked color','Design2','Focused','color',
      '"#64748b"'::jsonb,'[]'::jsonb,NULL::integer,NULL::integer,7),
     ('calendarFreeColor','Unbooked color','Design2','Focused','color',
      '"#f8fbff"'::jsonb,'[]'::jsonb,NULL::integer,NULL::integer,8),
     ('calendarStartHour','Start hour','Design2','Others','number',
      '8'::jsonb,'[]'::jsonb,0,23,9),
     ('calendarEndHour','End hour','Design2','Others','number',
      '18'::jsonb,'[]'::jsonb,1,24,10),
     ('calendarSlotMinutes','Slot minutes','Design2','Others','choice',
      '"30"'::jsonb,'["15","30","60"]'::jsonb,NULL::integer,NULL::integer,11),
     ('calendarTimeZone','Time zone','Design2','Others','expression',
      NULL::jsonb,'[]'::jsonb,NULL::integer,NULL::integer,12),
     ('calendarStartSource','Start date/time','Data','Values','expression',
      NULL::jsonb,'[]'::jsonb,NULL::integer,NULL::integer,13),
     ('calendarEndSource','End date/time','Data','Values','expression',
      NULL::jsonb,'[]'::jsonb,NULL::integer,NULL::integer,14),
     ('calendarTitleSource','Event title','Data','Values','expression',
      NULL::jsonb,'[]'::jsonb,NULL::integer,NULL::integer,15),
     ('calendarStatusSource','Event status','Data','Values','expression',
      NULL::jsonb,'[]'::jsonb,NULL::integer,NULL::integer,16)
    ), missing AS (
      SELECT specs.* FROM specs WHERE NOT EXISTS(
        SELECT 1 FROM md_builder_shared_properties p WHERE p.property_key=specs.property_key
      )
    ), last_order AS (
      SELECT COALESCE(MAX(sort_order),0) AS sort_order FROM md_builder_shared_properties
    )
    INSERT INTO md_builder_shared_properties
     (property_key,label,tab,section_group,control_kind,sort_order,default_value,
      choices,min_value,max_value,field_select,scope)
    SELECT missing.property_key,missing.label,missing.tab_name,missing.group_name,
     missing.kind,last_order.sort_order+ROW_NUMBER() OVER(ORDER BY missing.ordinal),
     missing.default_json,missing.choices,missing.min_value,missing.max_value,
     missing.tab_name='Data','component'
    FROM missing CROSS JOIN last_order
    ON CONFLICT(property_key) DO NOTHING
  `);
  // Match the Smart Text Body/Data/position property contract, without its
  // multiline-only setting. This does not fork any common property definition.
  await client.query(`
    INSERT INTO md_builder_ribbon_component_rules
      (component_api,property_key,enabled,control_kind_override,value_key,
       default_value_override,choices_override,enabled_when_override)
    SELECT 'smart_selector',r.property_key,r.enabled,r.control_kind_override,r.value_key,
      r.default_value_override,r.choices_override,r.enabled_when_override
    FROM md_builder_ribbon_component_rules r
    WHERE r.component_api='smart_text' AND r.property_key<>'inputRows'
    ON CONFLICT(component_api,property_key) DO NOTHING
  `);
  await client.query(`
    INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
    SELECT 'smart_selector',r.area,r.slot_key,r.property_key
    FROM md_builder_design2_slot_rules r
    WHERE r.component_api='smart_text' AND r.area='Body'
    ON CONFLICT(component_api,area,slot_key) DO NOTHING
  `);
  await client.query(`
    INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
    SELECT v.component_api,v.property_key,true FROM (VALUES
     ('smart_selector','selectorOptionsFormula'),('smart_selector','selectorPicklistField'),
     ('smart_calendar','calendarView'),('smart_calendar','calendarShowEvents'),
     ('smart_calendar','calendarShowHeader'),('smart_calendar','calendarShowDateStrip'),
     ('smart_calendar','calendarEventColor'),('smart_calendar','calendarBlockedColor'),
     ('smart_calendar','calendarFreeColor'),('smart_calendar','calendarStartHour'),
     ('smart_calendar','calendarEndHour'),('smart_calendar','calendarSlotMinutes'),
     ('smart_calendar','calendarTimeZone'),('smart_calendar','calendarStartSource'),
     ('smart_calendar','calendarEndSource'),('smart_calendar','calendarTitleSource'),
     ('smart_calendar','calendarStatusSource'),
     ('smart_calendar','headerBodyColor'),('smart_calendar','headerTextColor'),
     ('smart_calendar','headerTextSize'),('smart_calendar','headerBorderColor')
    ) AS v(component_api,property_key)
    JOIN md_builder_shared_properties p ON p.property_key=v.property_key
    ON CONFLICT(component_api,property_key) DO NOTHING
  `);
  // Reuse the existing Header and Focused semantic targets for the calendar.
  // Its native 16-control scaffold is untouched, including disabled cells.
  await client.query(`
    INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
    SELECT 'smart_calendar',v.area,v.slot_key,v.property_key FROM (VALUES
     ('Header','fill','headerBodyColor'),('Header','text','headerTextColor'),
     ('Header','size','headerTextSize'),('Header','border','headerBorderColor'),
     ('Focused','fill','defaultValueColor')
    ) AS v(area,slot_key,property_key)
    JOIN md_builder_design2_slots s ON s.area=v.area AND s.slot_key=v.slot_key
    JOIN md_builder_ribbon_component_rules r ON r.component_api='smart_calendar'
      AND r.property_key=v.property_key AND r.enabled=true
    ON CONFLICT(component_api,area,slot_key) DO NOTHING
  `);
  // Stable supplemental rows in existing Body, Header, Focused and Others
  // sections. All selectors render these rows; SQL rules alone enable editors.
  await client.query(`
    WITH specs(area,property_key,ordinal) AS (VALUES
     ('Body','calendarView',1),('Body','calendarShowEvents',2),
     ('Header','calendarShowHeader',3),('Header','calendarShowDateStrip',4),
     ('Focused','calendarEventColor',5),('Focused','calendarBlockedColor',6),
     ('Focused','calendarFreeColor',7),
     ('Others','calendarStartHour',8),('Others','calendarEndHour',9),
     ('Others','calendarSlotMinutes',10),('Others','calendarTimeZone',11),
     ('Others','showDays',12),('Others','firstDay',13)
    )
    INSERT INTO md_builder_design2_slots
      (area,area_order,slot_key,row_no,order_no,width_px,height_px,property_key,fallback_key)
    SELECT spec.area,MIN(slot.area_order),'extra_calendar'||spec.property_key,
      2,100+spec.ordinal,
      CASE WHEN property.control_kind='choice' THEN 110
           WHEN property.control_kind='expression' THEN 160
           WHEN property.control_kind='number' THEN 58 ELSE 40 END,
      26,spec.property_key,spec.property_key
    FROM specs spec JOIN md_builder_design2_slots slot ON slot.area=spec.area
      JOIN md_builder_shared_properties property ON property.property_key=spec.property_key
    GROUP BY spec.area,spec.property_key,spec.ordinal,property.control_kind
    ON CONFLICT(area,slot_key) DO NOTHING
  `);
  await client.query(`
    INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
    SELECT 'smart_calendar',area,slot_key,property_key FROM md_builder_design2_slots
    WHERE slot_key LIKE 'extra_calendar%'
    ON CONFLICT(component_api,area,slot_key) DO NOTHING
  `);
  // Design 2 click-to-style: switch on icons for parts the components already draw.
  // 1) Missing properties, copied from an existing property of the same kind
  //    (same control, limits and icon size). Bold has no default so existing
  //    buttons keep their current weight until a builder picks one.
  await client.query(`
    WITH specs(property_key,label,section_group,template_key,keep_default,ordinal) AS (VALUES
     ('rowBackgroundColor','Row fill','Row','summaryBackgroundColor',false,1),
     ('rowWrapText','Row wrap','Row','footerWrapText',true,2),
     ('summaryWrapText','Summary wrap','Summary','footerWrapText',true,3),
     ('qtyIncreaseTextSize','Plus text size','Button 4','customButton1TextSize',true,4),
     ('qtyIncreaseAlignment','Plus alignment','Button 4','customButton1Alignment',true,5),
     ('qtyIncreaseBold','Plus bold','Button 4','customButton3Bold',false,6),
     ('qtyDecreaseTextSize','Minus text size','Button 5','customButton1TextSize',true,7),
     ('qtyDecreaseAlignment','Minus alignment','Button 5','customButton1Alignment',true,8),
     ('qtyDecreaseBold','Minus bold','Button 5','customButton3Bold',false,9),
     ('customButton1Bold','Custom 1 bold','Button','customButton3Bold',false,10),
     ('customButton2Bold','Custom 2 bold','Button 2','customButton3Bold',false,11),
     ('supportingRadius','Supporting radius','Header Supporting','rowSupportingRadius',true,12),
     ('headerRadius','Header radius','Header','rowSupportingRadius',true,13),
     ('footerWidth','Footer width','Footer','footerHeight',false,14),
     ('headerBoxWidth','Header width','Header','footerHeight',false,15),
     ('badgeWidth','Badge width','Badge','footerHeight',false,16),
     ('badgeHeight','Badge height','Badge','footerHeight',false,17),
     ('cardButtonWidth','Card button width','Button 3','footerHeight',false,18),
     ('cardButtonHeight','Card button height','Button 3','footerHeight',false,19),
     ('customButton1Width','Button width','Button','footerHeight',false,20),
     ('customButton1Height','Button height','Button','footerHeight',false,21),
     ('customButton2Width','Button 2 width','Button 2','footerHeight',false,22),
     ('customButton2Height','Button 2 height','Button 2','footerHeight',false,23)
    ), missing AS (
      SELECT specs.* FROM specs WHERE NOT EXISTS(
        SELECT 1 FROM md_builder_shared_properties p WHERE p.property_key=specs.property_key)
    ), last_order AS (
      SELECT COALESCE(MAX(sort_order),0) AS sort_order FROM md_builder_shared_properties
    )
    INSERT INTO md_builder_shared_properties
     (property_key,label,tab,section_group,control_kind,sort_order,default_value,min_value,max_value,
      field_select,choices,scope,design_row,design_width,design_height,design_order,design_caption,
      design_caption_width,design_display,enabled_when)
    SELECT m.property_key,m.label,'Design2',m.section_group,t.control_kind,
     last_order.sort_order+ROW_NUMBER() OVER(ORDER BY m.ordinal),
     CASE WHEN m.keep_default THEN t.default_value ELSE NULL END,t.min_value,t.max_value,
     t.field_select,t.choices,t.scope,t.design_row,t.design_width,t.design_height,t.design_order,
     t.design_caption,t.design_caption_width,t.design_display,t.enabled_when
    FROM missing m JOIN md_builder_shared_properties t ON t.property_key=m.template_key
     CROSS JOIN last_order
    ON CONFLICT(property_key) DO NOTHING
  `);
  // 2) Which component uses which property, and on which icon of which area.
  //    Cart/Card Grid/Numpad button areas follow the existing SQL mapping:
  //    Cart Button=Custom 1, Button 2=Custom 2, Button 4=plus, Button 5=minus;
  //    Card Grid Button 3=card button. Only parts the renderer draws are listed.
  await client.query(`
    WITH specs(component_api,area,slot_key,property_key) AS (VALUES
     ('smart_cart','Row','fill','rowBackgroundColor'),('smart_cart','Row','wrap','rowWrapText'),
     ('smart_cart','Summary','wrap','summaryWrapText'),('smart_cart','Header','radius','headerRadius'),
     ('smart_cart','Button','bold','customButton1Bold'),
     ('smart_cart','Button 2','alignment','customButton2Alignment'),('smart_cart','Button 2','size','customButton2TextSize'),
     ('smart_cart','Button 2','bold','customButton2Bold'),
     ('smart_cart','Button 4','alignment','qtyIncreaseAlignment'),('smart_cart','Button 4','size','qtyIncreaseTextSize'),
     ('smart_cart','Button 4','bold','qtyIncreaseBold'),
     ('smart_cart','Button 5','alignment','qtyDecreaseAlignment'),('smart_cart','Button 5','size','qtyDecreaseTextSize'),
     ('smart_cart','Button 5','bold','qtyDecreaseBold'),
     ('smart_cart','Image','border','imageBorderColor'),('smart_cart','Image','fill','imageBackgroundColor'),
     ('smart_table','Row','fill','rowBackgroundColor'),('smart_table','Row','wrap','rowWrapText'),
     ('smart_card_grid','Header','width','headerBoxWidth'),
     ('smart_card_grid','Badge','width','badgeWidth'),('smart_card_grid','Badge','height','badgeHeight'),
     ('smart_card_grid','Button','width','customButton1Width'),('smart_card_grid','Button','height','customButton1Height'),
     ('smart_card_grid','Button 2','width','customButton2Width'),('smart_card_grid','Button 2','height','customButton2Height'),
     ('smart_card_grid','Button 3','width','cardButtonWidth'),('smart_card_grid','Button 3','height','cardButtonHeight'),
     ('smart_card_grid','Button','bold','customButton1Bold'),
     ('smart_card_grid','Button 2','alignment','customButton2Alignment'),('smart_card_grid','Button 2','size','customButton2TextSize'),
     ('smart_card_grid','Button 2','bold','customButton2Bold'),
     ('smart_card_grid','Button 3','alignment','cardButtonAlignment'),('smart_card_grid','Button 3','size','cardButtonTextSize'),
     ('smart_card_grid','Button 3','bold','cardButtonBold'),
     ('smart_card_grid','Header Supporting','fill','supportingBackgroundColor'),
     ('smart_card_grid','Header Supporting','border','supportingBorderColor'),
     ('smart_card_grid','Footer','fill','footerBackgroundColor'),('smart_card_grid','Footer','border','footerBorderColor'),
     ('smart_card_grid','Footer','height','footerHeight'),('smart_card_grid','Footer','width','footerWidth'),
     ('smart_card_grid','Footer','alignment','footerAlignment'),
     ('smart_numpad','Button 2','bold','customButton1Bold'),('smart_numpad','Button 3','bold','customButton2Bold'),
     ('smart_textbox','Header Supporting','fill','supportingBackgroundColor'),
     ('smart_textbox','Header Supporting','height','supportingBoxHeight'),
     ('smart_textbox','Header Supporting','size','supportingTextSize'),
     ('smart_textbox','Header Supporting','radius','supportingRadius'),
     ('smart_textbox','Header','radius','headerRadius'),
     ('smart_image','Header','fill','headerBodyColor'),('smart_image','Header','text','headerTextColor'),
     ('smart_image','Header','bold','headerBold'),('smart_image','Header','size','headerTextSize'),
     ('smart_image','Image','border','imageBorderColor'),
     ('smart_navigation','Image','border','imageBorderColor'),('smart_navigation','Image','height','imageHeight'),
     ('smart_navigation','Image','width','imageWidth')
    ), usable AS (
      SELECT v.* FROM specs v
      -- The panel draws all 16 icon positions for every area, so no slot row is needed.
      JOIN md_builder_shared_properties p ON p.property_key=v.property_key
      JOIN md_builder_ribbon_components c ON c.component_api=v.component_api
    ), enabled AS (
      INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
      SELECT DISTINCT component_api,property_key,true FROM usable
      ON CONFLICT(component_api,property_key) DO UPDATE SET enabled=true
      RETURNING 1
    )
    INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
    SELECT component_api,area,slot_key,property_key FROM usable
    ON CONFLICT(component_api,area,slot_key) DO NOTHING
  `);
  // Navigation icons are 22px; the shared imageHeight default (220) is for cards.
  await client.query(`
    UPDATE md_builder_ribbon_component_rules SET default_value_override='22'::jsonb
    WHERE component_api='smart_navigation' AND property_key IN ('imageHeight','imageWidth')
      AND default_value_override IS NULL
  `);
  // 3) Row fill/wrap and Summary wrap were already mapped to icons, but their
  //    properties did not exist; enable them for the components now that they do.
  await client.query(`
    INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
    SELECT DISTINCT r.component_api,r.property_key,true
    FROM md_builder_design2_slot_rules r
    JOIN md_builder_shared_properties p ON p.property_key=r.property_key
    WHERE r.property_key IN ('rowBackgroundColor','rowWrapText','summaryWrapText')
    ON CONFLICT(component_api,property_key) DO NOTHING
  `);
  // 4) Drag-to-place: which side card buttons, cart row buttons and cart +/-
  //    sit on. Same icon control as imagePlacement, limited to left/right, in
  //    each button area's existing 'placement' icon. Defaults equal the order
  //    the renderer already draws, so existing pages do not move.
  await client.query(`
    WITH specs(property_key,label,section_group,default_side,ordinal) AS (VALUES
     ('cardButtonPlacement','Card button side','Button 3','right',1),
     ('customButton1Placement','Custom 1 side','Button','right',2),
     ('customButton2Placement','Custom 2 side','Button 2','right',3),
     ('qtyIncreasePlacement','Plus side','Button 4','right',4),
     ('qtyDecreasePlacement','Minus side','Button 5','left',5)
    ), missing AS (
      SELECT specs.* FROM specs WHERE NOT EXISTS(
        SELECT 1 FROM md_builder_shared_properties p WHERE p.property_key=specs.property_key)
    ), last_order AS (
      SELECT COALESCE(MAX(sort_order),0) AS sort_order FROM md_builder_shared_properties
    )
    INSERT INTO md_builder_shared_properties
     (property_key,label,tab,section_group,control_kind,sort_order,default_value,min_value,max_value,
      field_select,choices,scope,design_row,design_width,design_height,design_order,design_caption,
      design_caption_width,design_display,enabled_when)
    SELECT m.property_key,m.label,'Design2',m.section_group,t.control_kind,
     last_order.sort_order+ROW_NUMBER() OVER(ORDER BY m.ordinal),
     to_jsonb(m.default_side),t.min_value,t.max_value,
     t.field_select,'["left","right"]'::jsonb,t.scope,t.design_row,t.design_width,t.design_height,
     t.design_order,'Side',t.design_caption_width,t.design_display,NULL
    FROM missing m JOIN md_builder_shared_properties t ON t.property_key='imagePlacement'
     CROSS JOIN last_order
    ON CONFLICT(property_key) DO NOTHING
  `);
  await client.query(`
    WITH specs(component_api,area,slot_key,property_key) AS (VALUES
     ('smart_card_grid','Button','placement','customButton1Placement'),
     ('smart_card_grid','Button 2','placement','customButton2Placement'),
     ('smart_card_grid','Button 3','placement','cardButtonPlacement'),
     ('smart_cart','Button','placement','customButton1Placement'),
     ('smart_cart','Button 2','placement','customButton2Placement'),
     ('smart_cart','Button 4','placement','qtyIncreasePlacement'),
     ('smart_cart','Button 5','placement','qtyDecreasePlacement'),
     ('smart_table','Button','placement','customButton1Placement'),
     ('smart_table','Button 2','placement','customButton2Placement')
    ), usable AS (
      SELECT v.* FROM specs v
      JOIN md_builder_shared_properties p ON p.property_key=v.property_key
      JOIN md_builder_ribbon_components c ON c.component_api=v.component_api
    ), enabled AS (
      INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
      SELECT DISTINCT component_api,property_key,true FROM usable
      ON CONFLICT(component_api,property_key) DO UPDATE SET enabled=true
      RETURNING 1
    )
    INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
    SELECT component_api,area,slot_key,property_key FROM usable
    ON CONFLICT(component_api,area,slot_key) DO NOTHING
  `);
  // Cart custom buttons are drawn left to right in the expanded row today.
  await client.query(`
    UPDATE md_builder_ribbon_component_rules SET default_value_override='"left"'::jsonb
    WHERE component_api='smart_cart'
      AND property_key IN ('customButton1Placement','customButton2Placement')
      AND default_value_override IS NULL
  `);
  // 5) Wrap Text where a label could only show on one line ("Check …").
  //    Smart Button reuses wrapText (off by default: buttons stay one line until
  //    switched on); Card Grid's card button reuses cardButtonWrapText; Card Grid
  //    and Cart custom buttons get their own wrap properties (blank = as today).
  await client.query(`
    WITH specs(property_key,label,section_group,ordinal) AS (VALUES
     ('customButton1WrapText','Custom 1 wrap','Button',1),
     ('customButton2WrapText','Custom 2 wrap','Button 2',2)
    ), missing AS (
      SELECT specs.* FROM specs WHERE NOT EXISTS(
        SELECT 1 FROM md_builder_shared_properties p WHERE p.property_key=specs.property_key)
    ), last_order AS (
      SELECT COALESCE(MAX(sort_order),0) AS sort_order FROM md_builder_shared_properties
    )
    INSERT INTO md_builder_shared_properties
     (property_key,label,tab,section_group,control_kind,sort_order,default_value,min_value,max_value,
      field_select,choices,scope,design_row,design_width,design_height,design_order,design_caption,
      design_caption_width,design_display,enabled_when)
    SELECT m.property_key,m.label,'Design2',m.section_group,t.control_kind,
     last_order.sort_order+ROW_NUMBER() OVER(ORDER BY m.ordinal),NULL,t.min_value,t.max_value,
     t.field_select,t.choices,t.scope,t.design_row,t.design_width,t.design_height,t.design_order,
     t.design_caption,t.design_caption_width,t.design_display,t.enabled_when
    FROM missing m JOIN md_builder_shared_properties t ON t.property_key='cardButtonWrapText'
     CROSS JOIN last_order
    ON CONFLICT(property_key) DO NOTHING
  `);
  await client.query(`
    WITH specs(component_api,area,slot_key,property_key) AS (VALUES
     ('smart_button','Body','wrap','wrapText'),
     ('smart_tabs','Body','wrap','wrapText'),
     ('smart_navigation','Body','wrap','wrapText'),
     ('smart_card_grid','Button 3','wrap','cardButtonWrapText'),
     ('smart_card_grid','Button','wrap','customButton1WrapText'),
     ('smart_card_grid','Button 2','wrap','customButton2WrapText'),
     ('smart_cart','Button','wrap','customButton1WrapText'),
     ('smart_cart','Button 2','wrap','customButton2WrapText')
    ), usable AS (
      SELECT v.* FROM specs v
      JOIN md_builder_shared_properties p ON p.property_key=v.property_key
      JOIN md_builder_ribbon_components c ON c.component_api=v.component_api
    ), enabled AS (
      INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
      SELECT DISTINCT component_api,property_key,true FROM usable
      ON CONFLICT(component_api,property_key) DO UPDATE SET enabled=true
      RETURNING 1
    )
    INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
    SELECT component_api,area,slot_key,property_key FROM usable
    ON CONFLICT(component_api,area,slot_key) DO NOTHING
  `);
  // Navigation items use Tab width as their width when Wrap Text is on.
  await client.query(`
    INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
    SELECT 'smart_navigation','tabWidth',true
    WHERE EXISTS(SELECT 1 FROM md_builder_shared_properties WHERE property_key='tabWidth')
    ON CONFLICT(component_api,property_key) DO UPDATE SET enabled=true
  `);
  // Existing buttons are single-line; show Wrap Text as off for them.
  await client.query(`
    UPDATE md_builder_ribbon_component_rules SET default_value_override='false'::jsonb
    WHERE component_api IN('smart_button','smart_tabs','smart_navigation') AND property_key='wrapText'
      AND default_value_override IS NULL
  `);
  // Smart iOS Style, Smart Keyboard and Smart Dock (additive, idempotent).
  await applySmartIosKeyboardDock(client);
  await applySmartChart(client);
  await applySmartSearch(client);
  await applySmartQr(client);
  await applySmartScanner(client);
  await applySmartVideo(client);
  await applySmartLineItems(client);
  await applySmartTableRowButtons(client);
  await applySmartSelectorMulti(client);
  await applySmartVisibleFormula(client);
  await client.query(`CREATE TABLE IF NOT EXISTS md_custom_permission_definitions(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),name text NOT NULL,PRIMARY KEY(tenant_id,name));
INSERT INTO md_system_permission_catalogue(permission_key,label,description,resource,action)
 VALUES('users:manage','Manage Users','Manage user permission assignments','SystemPermission:ManageUsers','read')
 ON CONFLICT DO NOTHING;`);
  await applySpaceMap(client);
  await applySmartTicketBoard(client);
  await applySmartMultiPage(client);
  await applySmartNumpadRound(client);
  await applySmartDisabledFormula(client);
  await applySmartNumpadDateMode(client);
  await applySmartCartSummaryVisible(client);
  await applySmartTextKeypad(client);
  await applySmartInputFieldRules(client);
  await applySmartTableColumns(client);
  await applySmartChartDays(client);
  await applySmartTableFooterVisible(client);
  await applySmartTableShowWhen(client);
  // Smart ID Card reuses the Card Grid rules, so it runs after every Card Grid step.
  await applySmartIdCard(client);
  // Card Grid Overlay settings: after the ID card (which does not use them), before the
  // Profile Grid, which copies them.
  await applySmartCardOverlay(client);
  // Smart Profile Grid reuses the Card Grid rules too (after the ID card, before the parity pass).
  await applySmartProfileGrid(client);
  await applySmartPairedScreens(client);
  await applySmartReportBuilder(client);
  // Button icon side + underline, cart row buttons 3-4 and quantity box (before the parity pass).
  await applyquidtillLook(client);
  // quidtill: rename the old quidtill app (ID, label, every app_api reference).
  await applyQuidtillRename(client);
  // Last writer: reconcile the visible Design 2 cells with the real rendered parts.
  await applySmartBuilderPropertyParity(client);
  // After the parity pass: the 20 properties missing from the catalog and the defaults the code always used.
  await applySmartSavedPropertyDefaults(client);
  // Retire the duplicate Key Gap control. Existing page JSON keeps numpadGap
  // until authored again; all three renderers and the ribbon read that legacy
  // value only when the new shared gap property has not been set.
  // Reuse the existing Card Gap (gap) slot rather than making another editor.
  await client.query(`
    INSERT INTO md_builder_ribbon_component_rules
      (component_api,property_key,enabled,default_value_override)
    SELECT spec.api,'gap',true,spec.default_gap::jsonb
    FROM (VALUES
      ('smart_numpad','8'),
      ('smart_keyboard','6'),
      ('smart_dock','6'),
      -- Panel blank-box fixes (Dec 2026 audit): the Size & spacing Gap box
      -- reads the shared gap key, so these components need the rule too.
      -- NULL default means "use the shared gap default"; nothing rendered
      -- changes for components that never set a gap.
      ('smart_button',NULL),('smart_cart',NULL),('smart_container',NULL),
      ('smart_icon',NULL),('smart_label',NULL),('smart_lookup',NULL),
      ('smart_multipage',NULL),('smart_qr',NULL),('smart_scanner',NULL),
      ('smart_search',NULL),('smart_selector',NULL),('smart_spacemap',NULL),
      ('smart_table',NULL),('smart_tabs',NULL),('smart_text',NULL),
      ('smart_textbox',NULL),('smart_toggle',NULL)
    ) AS spec(api,default_gap)
    JOIN md_builder_ribbon_components c ON c.component_api=spec.api
    JOIN md_builder_shared_properties p ON p.property_key='gap'
    ON CONFLICT(component_api,property_key) DO UPDATE SET
      enabled=true,
      default_value_override=COALESCE(
        md_builder_ribbon_component_rules.default_value_override,
        EXCLUDED.default_value_override)
  `);
  await client.query(`
    INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
    SELECT spec.api,s.area,s.slot_key,'gap'
    FROM (VALUES ('smart_numpad'),('smart_keyboard'),('smart_dock')) AS spec(api)
    JOIN md_builder_design2_slots s ON s.area='Extras'
      AND s.slot_key='extra_cardGap' AND s.property_key='gap'
    ON CONFLICT(component_api,area,slot_key) DO UPDATE SET property_key='gap'
  `);
  await client.query(`
    DELETE FROM md_builder_design2_slot_rules
    WHERE property_key='numpadGap'
       OR (area,slot_key) IN (
         SELECT area,slot_key FROM md_builder_design2_slots
         WHERE slot_key='extra_numpadGap'
            OR property_key='numpadGap' OR fallback_key='numpadGap')
  `);
  await client.query(`
    DELETE FROM md_builder_design2_slots
    WHERE slot_key='extra_numpadGap'
       OR property_key='numpadGap' OR fallback_key='numpadGap'
  `);
  await client.query(`
    UPDATE md_builder_ribbon_component_rules SET enabled=false
    WHERE property_key='numpadGap'
  `);
  // Tenant developer mailboxes live on the platform-owned mail domain but
  // belong to the new tenant. The baseline's (tenant_id,domain) foreign key
  // made every such insert fail, leaving new tenants suspended without a
  // mailbox. Keep domain integrity with a domain-only key; the tenant mail
  // admin API still only creates mailboxes on domains the caller owns.
  await client.query(`
    DO $$
    DECLARE legacy text;
    BEGIN
     FOR legacy IN
      SELECT c.conname FROM pg_constraint c
      WHERE c.conrelid='md_mail_accounts'::regclass AND c.contype='f'
        AND c.confrelid='md_mail_domains'::regclass AND cardinality(c.conkey)=2
     LOOP
      EXECUTE format('ALTER TABLE md_mail_accounts DROP CONSTRAINT %I',legacy);
     END LOOP;
     IF NOT EXISTS(SELECT 1 FROM pg_constraint
       WHERE conrelid='md_mail_accounts'::regclass AND conname='md_mail_accounts_domain_fkey') THEN
      ALTER TABLE md_mail_accounts ADD CONSTRAINT md_mail_accounts_domain_fkey
       FOREIGN KEY(domain) REFERENCES md_mail_domains(domain);
     END IF;
    END $$;
  `);
  // The mail domain's owner may open any mailbox on it, including a tenant developer
  // mailbox, so a session's tenant can differ from the mailbox's tenant.
  await client.query(`
    DO $$
    DECLARE legacy text;
    BEGIN
     FOR legacy IN
      SELECT c.conname FROM pg_constraint c
      WHERE c.conrelid='md_mail_admin_sessions'::regclass AND c.contype='f'
        AND c.confrelid='md_mail_accounts'::regclass AND cardinality(c.conkey)=2
     LOOP
      EXECUTE format('ALTER TABLE md_mail_admin_sessions DROP CONSTRAINT %I',legacy);
     END LOOP;
     IF NOT EXISTS(SELECT 1 FROM pg_constraint
       WHERE conrelid='md_mail_admin_sessions'::regclass AND conname='md_mail_admin_sessions_mailbox_fkey') THEN
      ALTER TABLE md_mail_admin_sessions ADD CONSTRAINT md_mail_admin_sessions_mailbox_fkey
       FOREIGN KEY(mailbox_email) REFERENCES md_mail_accounts(email) ON DELETE CASCADE;
     END IF;
    END $$;
  `);
  // Mailbox settings applied on the mail server and shown in Mail admin.
  await client.query(`ALTER TABLE md_mail_accounts
    ADD COLUMN IF NOT EXISTS quota_mb integer NOT NULL DEFAULT 0 CHECK(quota_mb>=0),
    ADD COLUMN IF NOT EXISTS suspended boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS forward_to text,
    ADD COLUMN IF NOT EXISTS aliases text[] NOT NULL DEFAULT '{}'`);
  await client.query(NATIVE_OBJECT_DDL);
  await client.query(RECORD_ACCESS_FAST_DDL);
  await client.query(STAFF_PERMISSIONS_DDL);
  // Cover setup tables introduced by later migrations in the same transaction.
  // Last ribbon writer: switch on properties the component code already supports.
  await applySupportedRibbonProperties(client);
  if(appliedNewMigration)await client.query('SELECT md_install_setup_audit()');
  await client.query(MONITOR_HOURS_DDL);
  // Page settings in compact rows; md_page_layout_version_properties stays as a view (idempotent).
  // After the audit: saved versions are never edited, so their settings write no audit row each.
  await applyPagePropertyStorage(client);
   });
   await applyNativeObjectStorage(db);
   // Task H: retire the old table only after every live Object has a native table.
   await db.transaction(async client=>{
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['metadrive:native:cutover']);
    const missing=await client.query<{tenant_id:string;api_name:string}>(`
     SELECT o.tenant_id,o.api_name FROM md_object_definitions o
     LEFT JOIN md_native_objects n ON n.tenant_id=o.tenant_id AND n.object_api=o.api_name
     WHERE o.deleted_at IS NULL AND
      (n.table_name IS NULL OR to_regclass(quote_ident(n.table_name)) IS NULL)
     LIMIT 1`);
    if(missing.rows.length)throw Error('Native storage cutover blocked: '+missing.rows[0].api_name+
     ' has no native table');
    await client.query(readFileSync(new URL('./migrations/native-storage-cutover.sql',import.meta.url),'utf8'));
   });
   return;
  } catch(error) {
   // A rolling deploy may overlap with the old instance's SQL work.
   // Retry the entire atomic migration transaction only for PG deadlocks.
   if((error as {code?:string})?.code!=='40P01'||attempt===3)throw error;
   await new Promise(resolve=>setTimeout(resolve,250*(attempt+1)));
  }
 }

}
