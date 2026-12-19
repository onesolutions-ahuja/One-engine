/**
 * A Print Template that a published app still prints cannot be deleted.
 *
 * "Used" means: the PRINT(...) or CREATEPDF(...) formulas of the pages in an app's PUBLISHED
 * version name it. Editing the template stays
 * allowed; only deleting (or deactivating) it is refused, with a message that names the apps.
 */
import type {PoolClient} from 'pg';
/** A transaction client (or anything shaped like one: tests give their own). */
type Query=Pick<PoolClient,'query'>;

const identifier=/^[A-Za-z][A-Za-z0-9_]{0,79}$/;
/** The apps whose published version uses the Print Template (empty when it is free to delete). */
export async function appsUsingPrintTemplate(db:Query,tenantId:string,pageApi:string):Promise<string[]>{
 if(!identifier.test(pageApi))return [];
 const kind=await db.query(`SELECT d.page_type FROM md_page_definitions p
  JOIN md_lightning_page_details d ON d.tenant_id=p.tenant_id AND d.page_id=p.id
  WHERE p.tenant_id=$1 AND p.api_name=$2`,[tenantId,pageApi]);
 if((kind.rows[0] as {page_type?:string}|undefined)?.page_type!=='Print Template')return [];
 // The name is an identifier (letters, digits, _): safe inside the pattern.
 const pattern='(PRINT|CREATEPDF)\\s*\\(\\s*["\']?'+pageApi+'["\']?\\s*[,)]';
 const builder=await db.query(`SELECT DISTINCT av.app_api
  FROM md_app_versions av
  JOIN md_app_version_pages vp ON vp.tenant_id=av.tenant_id AND vp.app_api=av.app_api AND vp.version=av.version
  JOIN md_page_definitions pd ON pd.tenant_id=vp.tenant_id AND pd.api_name=vp.page_api
  JOIN md_page_layout_version_properties pr ON pr.tenant_id=vp.tenant_id AND pr.page_id=pd.id
   AND pr.variant=vp.layout_variant AND pr.version=vp.page_version
  WHERE av.tenant_id=$1 AND av.published=true AND pd.api_name<>$2
   AND pr.value_kind='string' AND pr.value_text ~* $3`,[tenantId,pageApi,pattern]);
 return [...new Set(builder.rows.map(row=>String((row as {app_api:string}).app_api)))].sort();
}

/** Throws a clear error when a published app still uses the page and the page is a Print Template. */
export async function assertPrintTemplateUnused(db:Query,tenantId:string,pageApi:string):Promise<void>{
 const apps=await appsUsingPrintTemplate(db,tenantId,pageApi);
 if(apps.length)throw new Error('Print Template "'+pageApi+'" is used by the published version of '
  +(apps.length===1?'app ':'apps ')+apps.join(', ')+'. Change those apps and publish them first; editing the template is still allowed.');
}
