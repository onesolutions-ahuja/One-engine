import type {Express} from 'express';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import type {RecordEngine} from '../system-files/record-engine.js';
import type {FlowRuntime} from '../system-files/flow-runtime.js';
import {authenticated,wrap,api} from './ApiAuthenticationGuard.js';
import {PageRuntime} from '../system-files/page-runtime.js';
import {pageLayoutVariant} from '../system-files/page-layout-version-runtime.js';
import {shareWiringWithDesktop as shareDeviceWiring} from '../system-support/page-wiring-share.js';
import {assertMetadataPackageEditable} from '../system-support/metadata-package-service.js';
import {registerPageDetailsController} from './PageDetailsController.js';
import {inventoryWorkbook,inventoryCsvFromWorkbook} from '../system-support/page-inventory-xlsx.js';
import {applyInventoryCsv,exportInventoryCsv,inventoryDefinitions,inventoryRequestedTypes,inventoryCsvPageGroups,originalInventoryIssue,withoutInventoryRows,type InventoryPage,type InventoryCsvPageGroup,type InventoryIssue} from '../system-support/page-inventory-csv.js';
import {appPackagePageApis,resolveAppId} from '../page-compiler/source/appPackage.js';
import {validateExplicitComponentNames} from '../system-support/page-component-names.js';
import {requirePagePropertyContract} from '../system-support/page-property-contract.js';
import {validatePageComponentContracts} from '../system-support/component-contract-store.js';
import {loadPageLayoutSummaries} from '../system-support/page-layout-summary.js';
import {deletePagePermanently} from '../system-support/page-permanent-delete.js';
import {assertPrintTemplateUnused} from '../system-support/print-template-lock.js';
import {listPageCodeVersions,readPageCodeFile} from '../page-compiler/source/pageCodeVersionStore.js';
import {saveEditedPageCode,restorePageCodeVersion} from '../page-compiler/source/editedPageCode.js';
import {hasPlatformOneEngine} from '../system-files/platform-tenant-service.js';
export function registerPageApiController(app:Express,db:SqlPersistence,rbac:RbacEngine){
  const pages=new PageRuntime(db);
  /**
   * Page code files are a server PROGRAM, not page metadata: a tenant's PageDefinition manage is
   * not enough to write or read one back. Only a platform operator (OneEngine) may, and saving
   * never runs the code (it is bundled and checked).
   */
  const requireCodeOperator=async(actor:{tenant_id:string;user_id:string})=>{
    if(!await hasPlatformOneEngine(db,actor.tenant_id,actor.user_id))
      throw new Error('Page code files are a platform operator action');
  };
  const shareWiringWithDesktop=async(tenant:string,pageapi:string,
    variant:ReturnType<typeof pageLayoutVariant>,edited:InventoryPage,actor:string)=>
    await shareDeviceWiring(db,pages,tenant,pageapi,variant,edited,actor) as InventoryPage|null;
  const preflightInventory=async(tenant:string,variant:ReturnType<typeof pageLayoutVariant>,
    result:ReturnType<typeof applyInventoryCsv>)=>{
    if(!result.valid||!result.changes)return result;
    try{validateExplicitComponentNames(result.page.components);}
    catch(error){result.issues.push({row:1,component_name:'',component_property:'component_name',remark:error instanceof Error?error.message:'Duplicate component name'});result.valid=false;return result;}
    for(const block of result.page.components){
      try{requirePagePropertyContract(block.type,block.properties);}
      catch(error){
        result.issues.push({row:1,component_name:block.id,component_property:'pagePropertyContract',
          remark:error instanceof Error?error.message:'Invalid Page property contract'});
      }
    }
    if(result.issues.length){result.valid=false;return result;}
    try{await validatePageComponentContracts(db,tenant,result.page.components,variant);}
    catch(error){
      result.issues.push({row:1,component_name:'',component_property:'',
        remark:error instanceof Error?error.message:'Invalid component metadata'});
      result.valid=false;
    }
    return result;
  };
  app.get('/api/metadata/pages/:apiName/layouts/:variant/versions/:version',wrap(async(req,res)=>{
    const actor=authenticated(req),name=req.params.apiName;
    if(!api.test(name))throw new Error('Invalid Page API name');
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','read');
    const version=Number(req.params.version);
    if(!Number.isSafeInteger(version)||version<1)throw new Error('Invalid page revision');
    res.setHeader('Cache-Control','private, no-store');
    res.json({page:await pages.version(actor.tenant_id,name,pageLayoutVariant(req.params.variant),version)});
  }));
  app.post('/api/metadata/pages/:apiName/layouts/:variant/versions/:version/copy',wrap(async(req,res)=>{
    const actor=authenticated(req),name=req.params.apiName;
    if(!api.test(name))throw new Error('Invalid Page API name');
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
    await assertMetadataPackageEditable(db,actor.tenant_id,'page',name);
    const version=Number(req.params.version);
    if(!Number.isSafeInteger(version)||version<1)throw new Error('Invalid page revision');
    res.setHeader('Cache-Control','private, no-store');
    res.json({page:await pages.copyLayoutVersion(actor.tenant_id,name,
      pageLayoutVariant(req.params.variant),version,actor.user_id)});
  }));
  app.patch('/api/metadata/pages/:apiName/layouts/:variant/versions/:version/archive',wrap(async(req,res)=>{
    const actor=authenticated(req),name=req.params.apiName;
    if(!api.test(name))throw new Error('Invalid Page API name');
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
    await assertMetadataPackageEditable(db,actor.tenant_id,'page',name);
    const version=Number(req.params.version),archived=req.body?.archived;
    if(!Number.isSafeInteger(version)||version<1||typeof archived!=='boolean')
      throw new Error('Invalid Page version archive request');
    const versions=await pages.archiveLayout(actor.tenant_id,name,pageLayoutVariant(req.params.variant),
      version,archived,actor.user_id);
    res.setHeader('Cache-Control','private, no-store');
    res.json({versions});
  }));
  app.get('/api/metadata/pages/:apiName/component-name-history',wrap(async(req,res)=>{
    const actor=authenticated(req),name=req.params.apiName;
    if(!api.test(name))throw Error('Invalid Page API name');
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','read');
    const stem=String(req.query.stem??'');
    if(!/^[a-z][a-z0-9]{0,63}$/.test(stem))throw Error('Invalid component name prefix');
    const result=await db.query<{last:string}>(`
      SELECT COALESCE(MAX(SUBSTRING(LOWER(v.value_text) FROM LENGTH($3::text)+1)::bigint),0)::text AS last
      FROM md_page_layout_version_properties v
      JOIN md_page_definitions p ON p.tenant_id=v.tenant_id AND p.id=v.page_id
      WHERE p.tenant_id=$1 AND p.api_name=$2 AND p.enabled=true
        AND v.property_path='/props/navigatorName'
        AND LOWER(v.value_text) ~ ('^'||$3||'[0-9]{1,9}$')`,
      [actor.tenant_id,name,stem]);
    res.setHeader('Cache-Control','private, no-store');
    res.json({last:Number(result.rows[0]?.last??0)});
  }));
  /** Which device layouts each page has designed, and the one it opens in.
   * Read-only, tenant-scoped; pages the tenant does not have are omitted. */
  app.get('/api/metadata/page-layout-summaries',wrap(async(req,res)=>{
    const actor=authenticated(req);
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','read');
    const names=String(req.query.pages??'').split(',').map(name=>name.trim()).filter(Boolean);
    if(names.length>500)throw Error('Request at most 500 pages');
    if(names.some(name=>!api.test(name)))throw Error('Invalid Page API name');
    res.setHeader('Cache-Control','private, no-store');
    res.json({pages:await loadPageLayoutSummaries(db,actor.tenant_id,names)});
  }));
  // Read saved draft component metadata, never a browser-local or published runtime approximation.
  /** Page CSV <-> one Excel workbook (Pages + Guide + Sample). Validate/apply stay CSV-based. */
  app.post('/api/metadata/pages/inventory/xlsx/write',wrap(async(req,res)=>{
    const actor=authenticated(req);
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','read');
    const csv=typeof req.body?.csv==='string'?req.body.csv:'';
    if(!csv||csv.length>9000000)throw new Error('Page data is empty or too large');
    res.setHeader('Cache-Control','private, no-store');
    res.json({base64:inventoryWorkbook(csv).toString('base64')});
  }));
  app.post('/api/metadata/pages/inventory/xlsx/read',wrap(async(req,res)=>{
    const actor=authenticated(req);
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','read');
    const base64=typeof req.body?.base64==='string'?req.body.base64:'';
    if(!base64||base64.length>8000000)throw new Error('Excel file is empty or larger than 6 MB');
    res.setHeader('Cache-Control','private, no-store');
    res.json({csv:inventoryCsvFromWorkbook(Buffer.from(base64,'base64'))});
  }));
  app.get('/api/metadata/pages/:apiName/inventory',wrap(async(req,res)=>{
    const actor=authenticated(req),name=req.params.apiName;
    if(!api.test(name))throw new Error('Invalid Page API name');
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','read');
    const variant=pageLayoutVariant(req.query.variant??'Desktop');
    // ?version=N: the CSV of one saved version (Page properties > Versions). No version = current draft.
    const version=req.query.version===undefined?undefined:Number(req.query.version);
    if(version!==undefined&&(!Number.isSafeInteger(version)||version<1))throw new Error('Invalid page revision');
    const page=(version?await pages.version(actor.tenant_id,name,variant,version)
      :await pages.editor(actor.tenant_id,name,variant)) as unknown as InventoryPage;
    const definitions=await inventoryDefinitions(db,actor.tenant_id,page.components,variant);
    res.setHeader('Cache-Control','private, no-store');
    // ?only=formulas: the rows "Download all formulas" needs (upload upserts them back).
    // Dock item rows show a chosen Flow by name: =FLOW(Name).
    const flowNames=page.components.some(c=>c.type.endsWith('smart_dock'))
      ?new Map((await db.query<{id:string;api_name:string}>(
        'SELECT DISTINCT id::text AS id,api_name FROM md_flow_definitions WHERE tenant_id=$1',[actor.tenant_id])).rows
        .map(row=>[row.id,row.api_name] as [string,string])):undefined;
    res.json({csv:exportInventoryCsv(page,definitions,variant,{formulasOnly:req.query.only==='formulas',flowNames}),
     variant,draftRevision:page.draftRevision??0});
  }));
  /**
   * Multi-page CSV upsert: pageapi is the sole page locator. Existing page drafts
   * only; no page creation, hidden page fallback or cross-tenant lookup.
   * All groups are preflighted before an outer transaction writes any page.
   */
  const prepareInventoryBatch=async(tenant:string,csv:string,
    defaultVariant:ReturnType<typeof pageLayoutVariant>='Desktop',appApi='')=>{
    // The CSV Layout column selects each page's layout draft; blank cells use the default.
    // Rows without a Layout cell go to each page's default layout, not always Desktop.
    const names=[...new Set(inventoryCsvPageGroups(csv,defaultVariant).groups.map(group=>group.pageapi))];
    const primary=new Map((names.length?await loadPageLayoutSummaries(db,tenant,names):[])
      .map(summary=>[summary.apiName.toLowerCase(),summary.primary]));
    const {groups,issues}=inventoryCsvPageGroups(csv,pageapi=>primary.get(pageapi.toLowerCase())??defaultVariant);
    const draftRevisions:Record<string,number>={};
    type Prepared={group:InventoryCsvPageGroup;page:InventoryPage;result:ReturnType<typeof applyInventoryCsv>};
    const prepared:Prepared[]=[];
    /** Pages that pass once their failing rows are left out (applied only when asked: partial). */
    const partial:Prepared[]=[];
    let changes=0,skipped=0;
    if(!groups.length&&!issues.length)issues.push({
      row:1,component_name:'',component_property:'pageapi',remark:'CSV has no page rows'});
    // Bad rows (no page, bad layout) are reported; the other pages still validate (partial upload).
    if(!groups.length)return {groups,prepared,partial,issues,changes,skipped,draftRevisions,validChanges:0};
    // App upload: only this app's pages are accepted.
    const appPages=appApi?await (async()=>{
      if(!api.test(appApi))throw new Error('Invalid App API name');
      const appId=await resolveAppId(db,tenant,appApi);
      if(!appId)throw new Error('App not found: '+appApi);
      return new Set(await appPackagePageApis(db,tenant,appId,appApi));
    })():null;
    const existing=await db.query<{api_name:string}>(`
      SELECT p.api_name FROM md_page_definitions p
      JOIN md_lightning_page_details d ON d.tenant_id=p.tenant_id AND d.page_id=p.id
      WHERE p.tenant_id=$1 AND p.enabled=true AND p.api_name=ANY($2::text[])`,
      [tenant,groups.map(group=>group.pageapi)]);
    const found=new Set(existing.rows.map(row=>row.api_name));
    for(const group of groups){
      if(!found.has(group.pageapi)){
        issues.push({row:group.firstRow,pageapi:group.pageapi,component_name:'',
          component_property:'pageapi',remark:'Page API not found: '+group.pageapi});
        continue;
      }
      if(appPages&&!appPages.has(group.pageapi)){
        issues.push({row:group.firstRow,pageapi:group.pageapi,component_name:'',
          component_property:'pageapi',remark:'Page '+group.pageapi+' is not a page of app '+appApi});
        continue;
      }
      try{
        await assertMetadataPackageEditable(db,tenant,'page',group.pageapi);
        const page=await pages.editor(tenant,group.pageapi,group.variant) as unknown as InventoryPage;
        const definitions=await inventoryDefinitions(db,tenant,page.components,group.variant,
          inventoryRequestedTypes(group.csv));
        const result=await preflightInventory(tenant,group.variant,
          applyInventoryCsv(page,group.csv,definitions,group.variant));
        draftRevisions[group.key]=page.draftRevision??0;
        changes+=result.changes;skipped+=result.skipped;
        for(const issue of result.issues)issues.push(originalInventoryIssue(group,issue));
        if(result.valid){prepared.push({group,page,result});continue;}
        // Partial upload: the same page without its failing rows (repeat while new rows fail).
        let rest:InventoryCsvPageGroup|null=group,last=result;
        for(let attempt=0;attempt<5&&rest&&!last.valid;attempt++){
          rest=withoutInventoryRows(rest,last.issues);
          if(!rest)break;
          const partDefinitions=await inventoryDefinitions(db,tenant,page.components,group.variant,
            inventoryRequestedTypes(rest.csv));
          last=await preflightInventory(tenant,group.variant,applyInventoryCsv(page,rest.csv,partDefinitions,group.variant));
          if(!last.valid)for(const issue of last.issues)issues.push(originalInventoryIssue(rest,issue));
        }
        if(rest&&last.valid&&last.changes)partial.push({group:rest,page,result:last});
      }catch(error){
        issues.push({row:group.firstRow,pageapi:group.pageapi,component_name:'',
          component_property:'pageapi',
          remark:error instanceof Error?error.message:'Page could not be validated'});
      }
    }
    // Issues of one row are reported once.
    const seen=new Set<string>();
    const unique=issues.filter(issue=>{const key=JSON.stringify(issue);if(seen.has(key))return false;seen.add(key);return true;});
    const validChanges=[...prepared,...partial].reduce((sum,item)=>sum+item.result.changes,0);
    return {groups,prepared,partial,issues:unique,changes,skipped,draftRevisions,validChanges};
  };
  app.post('/api/metadata/pages/inventory/batch/validate',wrap(async(req,res)=>{
    const actor=authenticated(req);
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
    const variant=pageLayoutVariant(req.body?.variant??'Desktop');
    const csv=typeof req.body?.csv==='string'?req.body.csv:'';
    const appApi=typeof req.body?.appApi==='string'?req.body.appApi:'';
    const batch=await prepareInventoryBatch(actor.tenant_id,csv,variant,appApi);
    res.setHeader('Cache-Control','private, no-store');
    res.json({valid:batch.issues.length===0,issues:batch.issues,changes:batch.changes,
      skipped:batch.skipped,draftRevisions:batch.draftRevisions,
      pageCount:batch.groups.length,validChanges:batch.validChanges});
  }));
  app.post('/api/metadata/pages/inventory/batch/apply',wrap(async(req,res)=>{
    const actor=authenticated(req);
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
    const variant=pageLayoutVariant(req.body?.variant??'Desktop');
    const csv=typeof req.body?.csv==='string'?req.body.csv:'';
    const appApi=typeof req.body?.appApi==='string'?req.body.appApi:'';
    // partial: apply the rows that pass and skip the rows with errors.
    const partialUpload=req.body?.partial===true;
    const batch=await prepareInventoryBatch(actor.tenant_id,csv,variant,appApi);
    res.setHeader('Cache-Control','private, no-store');
    if(batch.issues.length&&(!partialUpload||!batch.validChanges)){
      res.json({valid:false,issues:batch.issues,changes:0,skipped:batch.skipped,
        draftRevisions:batch.draftRevisions,pageCount:batch.groups.length});
      return;
    }
    const expected=req.body?.expectedDraftRevisions;
    if(!expected||typeof expected!=='object'||Array.isArray(expected))
      throw Error('Validate the CSV before applying changes');
    const toApply=partialUpload?[...batch.prepared,...batch.partial]:batch.prepared;
    for(const {group} of toApply){
      const number=(expected as Record<string,unknown>)[group.key];
      if(!Number.isSafeInteger(number)||number!==batch.draftRevisions[group.key])
        throw Error('Page layout '+group.pageapi+' ('+group.variant+') changed since CSV validation. Validate again.');
    }
    const updatedPages:InventoryPage[]=[];
    // SqlPersistence uses one ambient transaction across nested saveLayoutDraft
    // calls. Any failed revision/permission/contract write rolls back ALL pages.
    await db.transaction(async()=>{
      for(const {group,page,result} of toApply){
        const latest=await pages.editor(actor.tenant_id,group.pageapi,group.variant) as unknown as InventoryPage;
        if((latest.draftRevision??0)!==page.draftRevision)
          throw Error('Page layout '+group.pageapi+' changed during import. Validate again.');
        if(!result.changes)continue;
        const saved=await pages.saveLayoutDraft(actor.tenant_id,group.pageapi,group.variant,
          result.page,actor.user_id) as unknown as InventoryPage;
        updatedPages.push(saved);
        const desktop=await shareWiringWithDesktop(actor.tenant_id,group.pageapi,group.variant,
          result.page,actor.user_id);
        if(desktop)updatedPages.push(desktop);
      }
    });
    res.json({valid:true,issues:partialUpload?batch.issues:[] as InventoryIssue[],
      changes:partialUpload?batch.validChanges:batch.changes,
      skipped:batch.skipped,pageCount:batch.groups.length,updatedPages,
      draftRevisions:batch.draftRevisions});
  }));
  // Validate every row before touching SQL. The same checks are repeated on apply.
  app.post('/api/metadata/pages/:apiName/inventory/validate',wrap(async(req,res)=>{
    const actor=authenticated(req),name=req.params.apiName;
    if(!api.test(name))throw new Error('Invalid Page API name');
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
    await assertMetadataPackageEditable(db,actor.tenant_id,'page',name);
    const variant=pageLayoutVariant(req.body?.variant??'Desktop');
    const csv=typeof req.body?.csv==='string'?req.body.csv:'';
    const page=await pages.editor(actor.tenant_id,name,variant) as unknown as InventoryPage;
    const definitions=await inventoryDefinitions(db,actor.tenant_id,page.components,variant,inventoryRequestedTypes(csv));
    const result=await preflightInventory(actor.tenant_id,variant,
      applyInventoryCsv(page,csv,definitions,variant));
    res.setHeader('Cache-Control','private, no-store');
    res.json({valid:result.valid,issues:result.issues,changes:result.changes,skipped:result.skipped,
      draftRevision:page.draftRevision??0});
  }));
  app.post('/api/metadata/pages/:apiName/inventory/apply',wrap(async(req,res)=>{
    const actor=authenticated(req),name=req.params.apiName;
    if(!api.test(name))throw new Error('Invalid Page API name');
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
    await assertMetadataPackageEditable(db,actor.tenant_id,'page',name);
    const variant=pageLayoutVariant(req.body?.variant??'Desktop');
    const expected=req.body?.expectedDraftRevision;
    if(!Number.isSafeInteger(expected)||expected<0)throw new Error('Invalid expected draft revision');
    const page=await pages.editor(actor.tenant_id,name,variant) as unknown as InventoryPage;
    if((page.draftRevision??0)!==expected)throw new Error('Page layout changed since CSV validation. Validate the file again.');
    const csv=typeof req.body?.csv==='string'?req.body.csv:'';
    const definitions=await inventoryDefinitions(db,actor.tenant_id,page.components,variant,inventoryRequestedTypes(csv));
    const result=await preflightInventory(actor.tenant_id,variant,
      applyInventoryCsv(page,csv,definitions,variant));
    res.setHeader('Cache-Control','private, no-store');
    if(!result.valid){res.json({valid:false,issues:result.issues,changes:0,skipped:result.skipped});return;}
    if(!result.changes){res.json({valid:true,issues:[],changes:0,skipped:result.skipped,page});return;}
    // saveLayoutDraft is transactional, audits the user and checks draftRevision under a lock.
    // A rejected property or concurrent edit leaves the existing saved page unchanged.
    const saved=await db.transaction(async()=>{
      const page=await pages.saveLayoutDraft(actor.tenant_id,name,variant,result.page,actor.user_id);
      const desktop=await shareWiringWithDesktop(actor.tenant_id,name,variant,result.page,actor.user_id);
      return {page,desktop};
    });
    res.json({valid:true,issues:[],changes:result.changes,skipped:result.skipped,page:saved.page,
      ...(saved.desktop?{desktopPage:saved.desktop}:{})});
  }));
  registerPageDetailsController(app,db,rbac);

  // Deactivation is not a draft save: it takes a published page out of routing
  // without deleting either its draft or its published per-device snapshots.
  app.post('/api/metadata/pages/:apiName/deactivate',wrap(async(req,res)=>{
    const actor=authenticated(req),name=req.params.apiName;
    if(!api.test(name))throw new Error('Invalid Page API name');
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
    await db.transaction(async client=>{
      const found=await client.query<{id:string,status:string}>(`
        SELECT p.id,d.status FROM md_page_definitions p
        JOIN md_lightning_page_details d ON d.tenant_id=p.tenant_id AND d.page_id=p.id
        WHERE p.tenant_id=$1 AND p.api_name=$2 AND p.enabled=true
        FOR UPDATE OF p,d`,[actor.tenant_id,name]);
      const current=found.rows[0];
      if(!current)throw new Error('Page not found');
      const managed=await client.query('SELECT 1 FROM md_app_seed_pages WHERE tenant_id=$1 AND page_id=$2',
        [actor.tenant_id,current.id]);
      if(managed.rowCount)throw new Error('App-owned Page must be managed through AppExchange');
      const appHome=await client.query('SELECT 1 FROM md_app_home_pages WHERE tenant_id=$1 AND page_id=$2',
        [actor.tenant_id,current.id]);
      if(appHome.rowCount)throw new Error('Reassign the App Home Page before deactivating it');
      const kind=await client.query<{target_object:string;record_mode:string}>(`
        SELECT target_object,record_mode FROM md_lightning_page_details
        WHERE tenant_id=$1 AND page_id=$2 AND page_type='Record Page'`,
        [actor.tenant_id,current.id]);
      if(kind.rows[0]&&current.status==='Active'){
        const replacement=await client.query<{available:boolean}>(`
          SELECT EXISTS(SELECT 1 FROM md_lightning_page_details d
          JOIN md_page_definitions p ON p.tenant_id=d.tenant_id AND p.id=d.page_id
          WHERE d.tenant_id=$1 AND d.page_id<>$2 AND d.page_type='Record Page'
            AND d.target_object=$3 AND d.record_mode=$4
            AND d.status='Active' AND p.enabled=true) AS available`,
          [actor.tenant_id,current.id,kind.rows[0].target_object,kind.rows[0].record_mode]);
        if(!replacement.rows[0]?.available)
          throw new Error('Publish a replacement Record '+kind.rows[0].record_mode+' Page before deactivating this one');
      }
      await client.query(`UPDATE md_lightning_page_details
        SET status='Draft',revision=revision+1,updated_at=now()
        WHERE tenant_id=$1 AND page_id=$2`,[actor.tenant_id,current.id]);
      // Preserve md_page_layout_heads and all immutable versions for reactivation.
    });
    res.status(204).end();
  }));
  app.delete('/api/metadata/pages/:apiName',wrap(async(req,res)=>{
    const actor=authenticated(req),name=req.params.apiName;
    if(!api.test(name))throw new Error('Invalid Page API name');
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
    await db.transaction(async client=>{
      const {rows}=await client.query<{id:string;enabled:boolean}>(`
        SELECT id,enabled FROM md_page_definitions
        WHERE tenant_id=$1 AND api_name=$2 FOR UPDATE`,[actor.tenant_id,name]);
      const page=rows[0];
      if(!page)throw new Error('Page not found');
      const appOwned=await client.query(`
        SELECT 1 FROM md_app_seed_pages WHERE tenant_id=$1 AND page_id=$2 LIMIT 1`,
        [actor.tenant_id,page.id]);
      if(appOwned.rowCount)throw new Error('App-owned Page must be managed through AppExchange');
      const appHome=await client.query(`
        SELECT 1 FROM md_app_home_pages WHERE tenant_id=$1 AND page_id=$2 LIMIT 1`,
        [actor.tenant_id,page.id]);
      if(appHome.rowCount)throw new Error('App Home Page must be reassigned before removal');
      // Every Object retains an editable default View and Edit Page. A replacement
      // of the same mode must be published before the last page can be archived.
      const activeRecord=await client.query<{target_object:string;record_mode:string}>(`
        SELECT target_object,record_mode FROM md_lightning_page_details
        WHERE tenant_id=$1 AND page_id=$2 AND page_type='Record Page'`,
        [actor.tenant_id,page.id]);
      if(activeRecord.rows[0]){
        const {rows:replacement}=await client.query<{available:boolean}>(`
          SELECT EXISTS(SELECT 1 FROM md_lightning_page_details d
          JOIN md_page_definitions p ON p.tenant_id=d.tenant_id AND p.id=d.page_id
          WHERE d.tenant_id=$1 AND d.page_id<>$2 AND d.page_type='Record Page'
            AND d.target_object=$3 AND d.record_mode=$4
            AND d.status='Active' AND p.enabled=true) AS available`,
          [actor.tenant_id,page.id,activeRecord.rows[0].target_object,
            activeRecord.rows[0].record_mode]);
        if(!replacement[0]?.available)throw new Error(
          'Publish a replacement Record '+activeRecord.rows[0].record_mode+' Page before archiving this one');
      }
      // A Print Template that a published app still prints stays (deleting and deactivating both break PRINT).
      await assertPrintTemplateUnused(client,actor.tenant_id,name);
      // ?permanent=1 (Page Builder's red X): the page, its layouts, versions and history are
      // removed for good. Business records are never touched.
      if(req.query.permanent==='1'){
        await deletePagePermanently(client,actor.tenant_id,page.id,name);
        return;
      }
      // Soft-deactivate only; preserve layouts, history, component properties and business records.
      await client.query(`
        UPDATE md_page_definitions SET enabled=false WHERE tenant_id=$1 AND id=$2`,
        [actor.tenant_id,page.id]);
      await client.query(`
        UPDATE md_lightning_page_details SET status='Draft' WHERE tenant_id=$1 AND page_id=$2`,
        [actor.tenant_id,page.id]);
    });
    res.status(204).end();
  }));

  // Publish to code: generated code files of each published layout (last 10 versions).
  app.get('/api/metadata/pages/:apiName/code-versions',wrap(async(req,res)=>{
    const actor=authenticated(req),name=req.params.apiName;
    if(!api.test(name))throw new Error('Invalid Page API name');
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','read');
    await requireCodeOperator(actor);
    const variant=pageLayoutVariant(req.query.variant??'Desktop');
    res.setHeader('Cache-Control','private, no-store');
    res.json({versions:await listPageCodeVersions(db,actor.tenant_id,name,variant)});
  }));
  app.get('/api/metadata/pages/:apiName/code-versions/:version/file',wrap(async(req,res)=>{
    const actor=authenticated(req),name=req.params.apiName;
    if(!api.test(name))throw new Error('Invalid Page API name');
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','read');
    await requireCodeOperator(actor);
    const variant=pageLayoutVariant(req.query.variant??'Desktop');
    if(!/^[1-9][0-9]{0,9}$/.test(req.params.version))throw new Error('Invalid code version');
    const path=typeof req.query.path==='string'?req.query.path:'';
    if(!/^[A-Za-z0-9_.-]{1,120}$/.test(path))throw new Error('Invalid file path');
    const content=await readPageCodeFile(db,actor.tenant_id,name,variant,Number(req.params.version),path);
    res.setHeader('Cache-Control','private, no-store');
    if(content===null){res.status(404).type('text/plain; charset=utf-8').send('Not found');return;}
    // ?format=json: {path, content} for the app (its API client reads JSON); otherwise the file as text.
    if(req.query.format==='json'){res.json({path,content});return;}
    res.type('text/plain; charset=utf-8').send(content);
  }));
  // A developer's edited code files become the newest version; the app runs them at once.
  // Publishing from Page Builder later replaces them (the last 10 versions are kept).
  app.post('/api/metadata/pages/:apiName/code-versions',wrap(async(req,res)=>{
    const actor=authenticated(req),name=req.params.apiName;
    if(!api.test(name))throw new Error('Invalid Page API name');
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
    await requireCodeOperator(actor);
    const variant=pageLayoutVariant(req.body?.variant??'Desktop');
    const result=await saveEditedPageCode(db,pages,{tenantId:actor.tenant_id,pageApi:name,variant,actor:actor.user_id,
      baseVersion:Number(req.body?.baseVersion),files:req.body?.files,operator:true});
    res.setHeader('Cache-Control','private, no-store');
    res.status(result.ok?200:422).json(result);
  }));
  // Go back to an older version (its files become the newest version again).
  app.post('/api/metadata/pages/:apiName/code-versions/:version/restore',wrap(async(req,res)=>{
    const actor=authenticated(req),name=req.params.apiName;
    if(!api.test(name))throw new Error('Invalid Page API name');
    if(!/^[1-9][0-9]{0,9}$/.test(req.params.version))throw new Error('Invalid code version');
    await rbac.require(actor.tenant_id,actor.user_id,'PageDefinition','manage');
    await requireCodeOperator(actor);
    const variant=pageLayoutVariant(req.query.variant??req.body?.variant??'Desktop');
    const result=await restorePageCodeVersion(db,pages,{tenantId:actor.tenant_id,pageApi:name,variant,actor:actor.user_id,
      version:Number(req.params.version),operator:true});
    res.setHeader('Cache-Control','private, no-store');
    res.status(result.ok?200:422).json(result);
  }));

}
