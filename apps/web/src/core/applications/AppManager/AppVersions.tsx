import {Fragment,useEffect,useState} from 'react';
import {deleteAppVersion,listAppVersions,publishAppVersion,type AppVersion} from '../../builders/PageBuilder/editor/management/appVersions';
import PageInventoryImportDialog from '../../builders/PageBuilder/PageInventoryImportDialog';
import './AppVersions.css';

/** Versions of one app: every Save is a version of the whole app (the last 7 are kept, and always
 * the first one, the live one and the running GO app's). Green = Live. Red = has broken links (cannot be published).
 * - Restore: puts that version back in the builder as the draft (deleted pages come back). Not live.
 * - Publish: makes that version live (only when it has no broken links).
 * - Delete: removes a version; the live one and the running GO app's cannot be deleted. */
export default function AppVersions({appApiName,request,onRestore,pageLabel}:{
 appApiName:string;request:<T>(path:string,init?:RequestInit)=>Promise<T>;
 /** Given (App Studio builder): show Restore; it returns false when it did not restore. */
 onRestore?:(version:AppVersion)=>Promise<boolean>;
 pageLabel?:(apiName:string)=>string;
}){
 const [versions,setVersions]=useState<AppVersion[]|null>(null);
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(0);
 const [open,setOpen]=useState<{version:number;what:'errors'|'pages'}|null>(null);
 const [uploading,setUploading]=useState(false);
 const [notice,setNotice]=useState('');
 const [confirm,setConfirm]=useState<{version:number;what:'delete'|'publish'|'restore'}|null>(null);
 useEffect(()=>{
  let active=true;
  setVersions(null);setError('');
  listAppVersions(request,appApiName).then(rows=>{if(active)setVersions(rows);})
   .catch(failure=>{if(active){setVersions([]);setError(failure instanceof Error?failure.message:'Unable to load versions');}});
  return ()=>{active=false;};
 },[appApiName,request]);
 const run=async(version:number,action:()=>Promise<AppVersion[]|void>)=>{
  setBusy(version);setError('');setConfirm(null);
  try{const next=await action();if(next)setVersions(next);}
  catch(failure){setError(failure instanceof Error?failure.message:'That did not work. Try again.');}
  finally{setBusy(0);}
 };
 const when=(iso:string)=>{const date=new Date(iso);return Number.isNaN(date.getTime())?'':date.toLocaleString();};
 const toggle=(version:number,what:'errors'|'pages')=>
  setOpen(current=>current?.version===version&&current.what===what?null:{version,what});
 if(versions===null)return <p className="permission-help" role="status">Loading versions…</p>;
 const live=versions.find(item=>item.published);
 return <div className="app-versions">
  <p className="permission-help">Every Save is a version of the whole app. The last 7 are kept, and always the first one, the live one and the one the running GO app was made from.
   {live?' Users see version '+live.version+'.':' No version is live yet: users see what each page last published.'}</p>
  <div className="app-versions-upload">
   <button type="button" className="btn btn-small" disabled={busy>0} onClick={()=>{setNotice('');setUploading(true);}}
    title="Upload a version CSV (from the CSV button) after editing it. Only this app's pages are accepted.">Upload CSV</button>
   <small>Download a version with CSV, edit it, upload it here. Then Save the app in the builder to keep it as a new version.</small>
  </div>
  {uploading&&<PageInventoryImportDialog request={request} appApiName={appApiName} onClose={()=>setUploading(false)}
   onApplied={(pages,changes)=>{setUploading(false);setNotice(changes+' change(s) saved to '+pages.length+' page draft(s). Save the app in the builder to make a version.');}}/>}
  {notice&&<p className="form-success" role="status">{notice}</p>}
  {error&&<p className="form-error" role="alert">{error}</p>}
  {!versions.length?<p className="permission-help">No versions yet. Save the app in the builder to create one.</p>:
  <table className="app-versions-table">
   <thead><tr><th>Version</th><th>Status</th><th>Saved</th><th>Changed</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
   <tbody>{versions.map(item=><Fragment key={item.version}>
    <tr className={item.published?'is-published':item.errorCount?'has-errors':undefined}>
     <td>v{item.version} <button type="button" className="app-version-pages" aria-expanded={open?.version===item.version&&open.what==='pages'}
      onClick={()=>toggle(item.version,'pages')}>{item.pages} page{item.pages===1?'':'s'}</button></td>
     <td>{item.published?<span className="app-version-badge published">Live</span>
      :item.errorCount?<button type="button" className="app-version-badge errors" aria-expanded={open?.version===item.version&&open.what==='errors'}
        onClick={()=>toggle(item.version,'errors')}>
        {item.errorCount} broken link{item.errorCount===1?'':'s'}</button>
      :<span className="app-version-badge saved">Saved</span>}</td>
     <td>{when(item.createdAt)}<small className="app-version-user">{item.createdBy||'—'}</small></td>
     <td>{when(item.modifiedAt)}<small className="app-version-user">{item.modifiedBy||'—'}</small></td>
     <td className="app-version-actions-cell"><div className="app-version-actions">
      {confirm?.version===item.version?<span className="app-version-confirm" role="group" aria-label="Confirm">
        <span>{confirm.what==='delete'?'Delete v'+item.version+'?':confirm.what==='publish'?'Make v'+item.version+' live?'
          :'Restore v'+item.version+'? Unsaved edits are lost.'}</span>
        <button type="button" className={'btn btn-small'+(confirm.what==='delete'?' btn-destructive':' btn-brand')}
         onClick={()=>void run(item.version,confirm.what==='delete'?()=>deleteAppVersion(request,appApiName,item.version)
          :confirm.what==='publish'?async()=>{const result=await publishAppVersion(request,appApiName,item.version);
           if(result.standalone?.error)setError('Build failed: '+result.standalone.error);
           return result.versions;}
          :async()=>{await onRestore?.(item);})}>Yes</button>
        <button type="button" className="btn btn-small" onClick={()=>setConfirm(null)}>No</button>
       </span>:<>
       {onRestore&&<button type="button" className="btn btn-small" disabled={busy>0}
        title="Put this version back in the builder (deleted pages come back). It is not made live."
        onClick={()=>setConfirm({version:item.version,what:'restore'})}>{busy===item.version?'Working…':'Restore'}</button>}
       <button type="button" className="btn btn-small" disabled={busy>0}
        title="Download every page of this version as one CSV (edit it and send it back with Upload)"
        onClick={()=>void run(item.version,async()=>{
         const {csv}=await request<{csv:string}>('/metadata/apps/'+encodeURIComponent(appApiName)+'/versions/'+item.version+'/inventory');
         const url=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
         const link=document.createElement('a');
         link.href=url;link.download=appApiName+'_v'+item.version+'.csv';
         document.body.append(link);link.click();link.remove();
         setTimeout(()=>URL.revokeObjectURL(url),1000);
        })}>CSV</button>
       <button type="button" className="btn btn-small" disabled={item.published||item.errorCount>0||busy>0}
        title={item.errorCount?'Has broken links: fix them, save, then publish the new version':item.published?'Already live':'Make this version live'}
        onClick={()=>setConfirm({version:item.version,what:'publish'})}>Publish</button>
       <button type="button" className="btn btn-small app-version-delete" disabled={item.published||busy>0}
        title={item.published?'The live version cannot be deleted':'Delete this version'}
        onClick={()=>setConfirm({version:item.version,what:'delete'})}>Delete</button>
      </>}
     </div></td>
    </tr>
    {open?.version===item.version&&open.what==='errors'&&item.errors.length>0&&<tr className="app-version-errors">
     <td colSpan={5}><ul>{item.errors.map((line,index)=><li key={index}>{line}</li>)}</ul></td></tr>}
    {open?.version===item.version&&open.what==='pages'&&<tr className="app-version-errors app-version-page-list">
     <td colSpan={5}>{item.pageList?.length?<ol>{item.pageList.map(page=><li key={page.apiName}>
       {pageLabel?.(page.apiName)??page.apiName}{page.apiName===item.homePage?' (start page)':''}{page.menu?'':' (popup)'}</li>)}</ol>
      :<p>This version does not list its pages.</p>}</td></tr>}
   </Fragment>)}</tbody>
  </table>}
 </div>;
}
