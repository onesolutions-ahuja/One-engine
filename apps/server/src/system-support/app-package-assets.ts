import {createHash} from 'node:crypto';
import type {SqlPersistence} from '../system-files/sql-persistence.js';

/**
 * The pictures and files an app's design uses (a logo, a background, a promo picture), stored with
 * the app in AppExchange and written into each company that installs it.
 *
 * Only what the design itself names is taken: pages, their layouts, flows, components, field
 * defaults. A picture on a record (a product, a user) is named by that record, and records are never
 * packaged, so those always stay with their own company.
 */
type Db=Pick<SqlPersistence,'query'>;
const UUID='[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
export const APP_PACKAGE_ASSETS_DDL=`CREATE TABLE IF NOT EXISTS md_app_package_assets(
 app_id uuid NOT NULL REFERENCES md_apps(id) ON DELETE CASCADE, asset_id uuid NOT NULL,
 name text NOT NULL, content_type text NOT NULL, byte_size integer NOT NULL, checksum text NOT NULL,
 content bytea NOT NULL, PRIMARY KEY(app_id,asset_id))`;

/** Ids a design names as asset:<id>, or as a bare id that is a whole value. */
export function designAssetIds(design:unknown):string[]{
 const text=JSON.stringify(design)??'';
 return [...new Set([...text.matchAll(new RegExp('asset:('+UUID+')|"('+UUID+')"','gi'))]
  .map(match=>(match[1]??match[2]).toLowerCase()))].sort();
}

/** Publish: keep the design's pictures with the app. Those of older versions stay: a company may still run one. */
export async function storeAppAssets(db:Db,appId:string,tenant:string,design:unknown):Promise<number>{
 const ids=designAssetIds(design);
 return (await db.query(`INSERT INTO md_app_package_assets(app_id,asset_id,name,content_type,byte_size,checksum,content)
  SELECT $1,id,name,content_type,byte_size,checksum,content FROM md_tenant_media_assets
  WHERE tenant_id=$2 AND id=ANY($3::uuid[]) ON CONFLICT(app_id,asset_id) DO NOTHING`,[appId,tenant,ids])).rowCount??0;
}

/** Once: the pictures of every app version listed before they were stored with the app. */
export async function backfillAppAssets(db:Pick<SqlPersistence,'transaction'>):Promise<number>{
 return db.transaction(async client=>{
  const receipt='app-package-assets-v1';
  if((await client.query('SELECT 1 FROM md_system_migrations WHERE version=$1',[receipt])).rowCount)return 0;
  const {rows}=await client.query<{app_id:string;tenant:string;version:number}>(`SELECT p.app_id,p.source_tenant_id AS tenant,m.version
   FROM md_app_publications p JOIN md_app_package_manifests m ON m.app_id=p.app_id ORDER BY 1,3`);
  let stored=0;
  for(const row of rows){
   const {rows:[found]}=await client.query<{design:unknown}>("SELECT metadata_package->'contents' AS design FROM md_app_package_manifests WHERE app_id=$1 AND version=$2",[row.app_id,row.version]);
   stored+=await storeAppAssets(client as never,row.app_id,row.tenant,found.design);
  }
  await client.query("INSERT INTO md_system_migrations(version,checksum) VALUES($1,'platform') ON CONFLICT(version) DO NOTHING",[receipt]);
  return stored;
 });
}

/** One picture has one id per company, the same on every install and update of the app. */
export function tenantAssetId(tenant:string,asset:string):string{
 const hex=createHash('sha256').update('app-asset:'+tenant.toLowerCase()+':'+asset.toLowerCase()).digest('hex');
 return [hex.slice(0,8),hex.slice(8,12),'8'+hex.slice(13,16),'a'+hex.slice(17,20),hex.slice(20,32)].join('-');
}

/** The app's pictures. One listed before they were stored with it still has them at its publisher. */
const APP_ASSETS=`SELECT s.asset_id,s.name,s.content_type,s.byte_size,s.checksum,s.content
  FROM md_app_package_assets s WHERE s.app_id=$1 AND s.asset_id=ANY($2::uuid[])
 UNION ALL SELECT m.id,m.name,m.content_type,m.byte_size,m.checksum,m.content
  FROM md_tenant_media_assets m JOIN md_app_publications p ON p.source_tenant_id=m.tenant_id AND p.app_id=$1
  WHERE m.id=ANY($2::uuid[]) AND NOT EXISTS(SELECT 1 FROM md_app_package_assets s WHERE s.app_id=$1 AND s.asset_id=m.id)`;

/** The design with each picture's id in this company, and which pictures those are. */
export async function withTenantAssets<T>(db:Db,appId:string,tenant:string,design:T):
 Promise<{design:T;assets:string[]}>{
 const ids=designAssetIds(design);
 if(!ids.length)return {design,assets:[]};
 const assets=(await db.query<{asset_id:string}>(`SELECT asset_id FROM (${APP_ASSETS}) a ORDER BY asset_id`,[appId,ids]))
  .rows.map(row=>row.asset_id);
 if(!assets.length)return {design,assets};
 const mine=new Map(assets.map(id=>[id,tenantAssetId(tenant,id)]));
 const text=JSON.stringify(design).replace(new RegExp(assets.join('|'),'gi'),id=>mine.get(id.toLowerCase())!);
 return {design:JSON.parse(text) as T,assets};
}

/** Install: write them into the company's media library. One already there is left as it is. */
export async function installAppAssets(db:Db,appId:string,actor:{tenant_id:string;user_id:string},
 assets:readonly string[]):Promise<number>{
 if(!assets.length)return 0;
 return (await db.query(`INSERT INTO md_tenant_media_assets(id,tenant_id,name,content_type,byte_size,checksum,content,created_by)
  SELECT own.id,$3,a.name,a.content_type,a.byte_size,a.checksum,a.content,$4 FROM (${APP_ASSETS}) a
  JOIN unnest($2::uuid[],$5::uuid[]) own(asset_id,id) ON own.asset_id=a.asset_id
  ON CONFLICT(id) DO NOTHING`,[appId,assets,actor.tenant_id,actor.user_id,
  assets.map(id=>tenantAssetId(actor.tenant_id,id))])).rowCount??0;
}

/**
 * Pages show a logo as @ThisTenant.Company.Logo: the company's own, which a new company does not have
 * yet. Until it uploads one in Company Settings it gets the logo the app was designed with (the
 * publisher's). A logo the company has is never replaced.
 */
export async function seedAppLogo(db:Db,appId:string,tenant:string,design:unknown):Promise<boolean>{
 if(!/@ThisTenant\.Company\.Logo/i.test(JSON.stringify(design)??''))return false;
 return Boolean((await db.query(`INSERT INTO md_tenant_settings(tenant_id,setting_key,properties)
  SELECT $2,'company-profile',jsonb_build_object('logoUrl',s.properties->>'logoUrl') FROM md_app_publications p
   JOIN md_tenant_settings s ON s.tenant_id=p.source_tenant_id AND s.setting_key='company-profile'
   WHERE p.app_id=$1 AND p.source_tenant_id<>$2 AND COALESCE(s.properties->>'logoUrl','')<>''
  ON CONFLICT(tenant_id,setting_key) DO UPDATE SET properties=md_tenant_settings.properties||EXCLUDED.properties,
   revision=md_tenant_settings.revision+1,updated_at=now()
   WHERE COALESCE(md_tenant_settings.properties->>'logoUrl','')=''`,[appId,tenant])).rowCount);
}
