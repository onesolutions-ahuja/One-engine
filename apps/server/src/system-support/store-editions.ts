import type {SqlPersistence} from '../system-files/sql-persistence.js';

/**
 * One app can have two listings on AppExchange, each with its own versions:
 *   TS  the version live with Publish; installing it builds the company's TS app (/<app>)
 *   GO  the version its running GO app was made from; installing it makes the company's GO app (/<app>_go)
 * It stays one app: one licence, one set of pages. Each installed listing has its own saved App Studio
 * version, so one never changes what the other runs. Store version numbers are shared, never used twice.
 */
export type StoreEdition='TS'|'GO';
/** What the caller asked for; nothing asked is the TS listing. */
export function storeEdition(value:unknown):StoreEdition{
 if(value===undefined||value===null||value===''||value==='TS')return 'TS';
 if(value==='GO')return 'GO';
 throw new Error('Invalid store listing: choose TS or GO');
}
export const otherEdition=(edition:StoreEdition):StoreEdition=>edition==='GO'?'TS':'GO';

/** Upgrade-safe (idempotent): run from system-migrations.ts after the store tables. */
export const STORE_EDITION_DDL=`
ALTER TABLE md_app_package_versions ADD COLUMN IF NOT EXISTS edition text NOT NULL DEFAULT 'TS';
ALTER TABLE md_app_publications ADD COLUMN IF NOT EXISTS go_listed boolean NOT NULL DEFAULT true;
ALTER TABLE md_app_publications ADD COLUMN IF NOT EXISTS go_removed_at timestamptz;
-- Every app installed from the store so far was made live as its GO app: those copies are the GO listing's.
ALTER TABLE md_app_store_copies ADD COLUMN IF NOT EXISTS edition text NOT NULL DEFAULT 'GO';
ALTER TABLE md_app_store_copies ALTER COLUMN edition DROP DEFAULT;
-- Uninstalled: the row stays (it says what the store last wrote), but the listing is not installed.
ALTER TABLE md_app_store_copies ADD COLUMN IF NOT EXISTS installed boolean NOT NULL DEFAULT true;
DO $$ BEGIN
 IF (SELECT count(*) FROM information_schema.key_column_usage k JOIN information_schema.table_constraints c
   ON c.constraint_schema=k.constraint_schema AND c.constraint_name=k.constraint_name
  WHERE c.table_schema=current_schema() AND c.table_name='md_app_store_copies' AND c.constraint_type='PRIMARY KEY'
   AND k.column_name='edition')=0 THEN
  ALTER TABLE md_app_store_copies DROP CONSTRAINT IF EXISTS md_app_store_copies_pkey;
  ALTER TABLE md_app_store_copies ADD PRIMARY KEY(tenant_id,app_id,edition);
 END IF;
END $$;
`;

/** True when this listing of the app is installed in the company. */
export async function editionInstalled(db:Pick<SqlPersistence,'query'>,tenant:string,appId:string,edition:StoreEdition):Promise<boolean>{
 return Boolean((await db.query(`SELECT 1 FROM md_app_store_copies c
  JOIN md_app_installations i ON i.tenant_id=c.tenant_id AND i.app_id=c.app_id
  WHERE c.tenant_id=$1 AND c.app_id=$2 AND c.edition=$3 AND c.installed`,[tenant,appId,edition])).rowCount);
}
