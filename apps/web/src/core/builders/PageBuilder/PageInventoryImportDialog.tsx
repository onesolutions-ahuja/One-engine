import {useState} from 'react';
import type {LightningPageMetadata} from '../../metadata/Definitions/metadata';
import './PageInventoryImportDialog.css';
import {pageCsvFromFile} from './pageInventoryExcel';

type Issue={row:number;pageapi?:string;component_type?:string;component_name:string;component_property:string;value?:string;remark:string};
type Preview={valid:boolean;issues:Issue[];changes:number;skipped:number;
 draftRevisions:Record<string,number>;pageCount:number;
 /** Changes in the rows that passed (applied by "Apply valid rows only" when some rows fail). */
 validChanges?:number};
type ApplyResult=Preview&{updatedPages:LightningPageMetadata[]};
type Props={
 request:<T>(path:string,init?:RequestInit)=>Promise<T>;
 onClose:()=>void;
 onApplied:(pages:LightningPageMetadata[],changes:number)=>void;
 /** App upload: only this app's pages are accepted; other pages are rejected. */
 appApiName?:string;
};
const csvEscape=(value:unknown)=>{
 const s=String(value??'');
 return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
};
function downloadErrors(issues:Issue[],name:string){
 const csv=[['row','pageapi','component_type','component_name','propertyid','value','error_remarks'],
  ...issues.map(item=>[item.row,item.pageapi,item.component_type,item.component_name,item.component_property,item.value,item.remark])]
  .map(row=>row.map(csvEscape).join(',')).join('\r\n')+'\r\n';
 const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
 const anchor=document.createElement('a');
 anchor.href=url;anchor.download=name+'_inventory_errors.csv';document.body.append(anchor);
 anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export default function PageInventoryImportDialog({request,onClose,onApplied,appApiName}:Props){
 const [fileName,setFileName]=useState('');
 const [csv,setCsv]=useState('');
 const [preview,setPreview]=useState<Preview|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const loadFile=async(file:File|undefined)=>{
  setCsv('');setFileName(file?.name??'');setPreview(null);setError('');
  if(!file)return;
  if(!/\.(xlsx|csv)$/i.test(file.name)){setError("Choose an .xlsx or .csv file.");return;}
  if(file.size>6000000){setError('Files must be smaller than 6 MB.');return;}
  try{setCsv(await pageCsvFromFile(request,file));}
  catch(failure){setError(failure instanceof Error?failure.message:'Unable to read the Excel file.');}
 };
 const validate=async()=>{
  if(!csv||busy)return;
  setBusy(true);setError('');setPreview(null);
  try{
   const result=await request<Preview>(
    '/metadata/pages/inventory/batch/validate',
    {method:'POST',body:JSON.stringify({variant:'Desktop',csv,appApi:appApiName})});
   setPreview(result);
  }catch(failure){setError(failure instanceof Error?failure.message:'Unable to validate the file.');}
  finally{setBusy(false);}
 };
 const partial=!!preview&&!preview.valid&&(preview.validChanges??0)>0;
 const apply=async()=>{
  if(!csv||!preview||busy||!(preview.valid?preview.changes:partial))return;
  setBusy(true);setError('');
  try{
   const result=await request<ApplyResult>(
    '/metadata/pages/inventory/batch/apply',
    {method:'POST',body:JSON.stringify({variant:'Desktop',csv,appApi:appApiName,partial,
     expectedDraftRevisions:preview.draftRevisions})});
   if(!result.valid&&!partial){setPreview(result);return;}
   if(!Array.isArray(result.updatedPages))throw Error('Server did not return the updated page drafts');
   onApplied(result.updatedPages,result.changes);
  }catch(failure){
   setPreview(null);
   setError(failure instanceof Error?failure.message:'Unable to apply the updates. Validate again.');
  }finally{setBusy(false);}
 };
 return <div className="modal-backdrop" role="presentation" onMouseDown={event=>{
  if(event.target===event.currentTarget&&!busy)onClose();
 }}>
  <section className="modal page-inventory-import-dialog" role="dialog" aria-modal="true"
   aria-labelledby="page-inventory-import-title">
   <div className="modal-header">
    <h2 id="page-inventory-import-title">Upload page Excel</h2>
    <button className="btn btn-small" type="button" onClick={onClose} disabled={busy}>Close</button>
   </div>
   {appApiName&&<p className="page-inventory-help"><strong>Only pages of app {appApiName} are accepted.</strong></p>}
   <p className="modal-copy">The Pages sheet's pageapi column selects each existing page automatically, including multiple pages in one upload.
    Missing pages cause a validation error and are never created. Existing component names update their properties;
    missing component names create instances of installed component types. All pages validate before any change is saved.</p>
   <div className="page-inventory-import-fields">
    <div className="page-inventory-file">
     <p className="page-inventory-help"><strong>Layout column picks Desktop, Tablet, Mobile or Custom drafts · Multiple existing pages supported</strong></p>
     <label className="form-label" htmlFor="page-inventory-csv">Choose file (.xlsx or .csv)</label>
     <input id="page-inventory-csv" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,.csv" disabled={busy}
      onChange={e=>void loadFile(e.target.files?.[0])}/>
     <p className="page-inventory-file-name">{fileName||'No file selected'}</p>
     <p className="page-inventory-help">Expected: pageapi, component_type, component_name, propertyid, value, layout (optional), ribbon_tab (optional).
      A blank or missing layout means Desktop. Ribbon Tab is a reference column and ignored during upload.</p>
     <p className="page-inventory-help">Example rows: SAMPLEAPP,smart_card_grid,mygrid,backgroundColor,#ffffff,Custom
      and SMARTTILL,smart_button,PrintBill,label,Print Bill. Every page API must already exist.
      Component types must be installed and existing names must match their current types.</p>
    </div>
   </div>
   {error&&<p className="page-inventory-error" role="alert">{error}</p>}
   {preview&&<div className="page-inventory-validation" aria-live="polite">
    <p className={preview.valid?'page-inventory-valid':'page-inventory-error'}>
     {preview.valid?'Validation passed':'Validation failed'} · {preview.pageCount} page layouts ·
     {' '}{preview.changes} changes or new components · {preview.skipped} blank rows ignored ·
     {' '}{preview.issues.length} errors
    </p>
    {preview.issues.length>0&&<>
     <div className="page-inventory-issue-heading">
      <strong>{partial?'Rows with errors are skipped if you apply the valid rows':'Errors — no changes saved'}</strong>
      <button className="btn btn-small" type="button" onClick={()=>downloadErrors(preview.issues,'multipage')}>
       Download error report CSV
      </button>
     </div>
     <div className="page-inventory-error-table">
      <table className="records-table">
       <thead><tr><th>Row</th><th>Type</th><th>Component</th><th>Property</th><th>Value</th><th>Error remarks</th></tr></thead>
       <tbody>{preview.issues.map((item,index)=><tr key={index}>
        <td>{item.row}</td><td>{item.component_type||'—'}</td><td>{item.component_name||'—'}</td>
        <td>{item.component_property||'—'}</td><td>{item.value??'—'}</td><td>{item.remark}</td>
       </tr>)}</tbody>
      </table>
     </div>
    </>}
   </div>}
   <div className="modal-actions">
    <button className="btn" type="button" onClick={onClose} disabled={busy}>Cancel</button>
    <button className="btn" type="button" onClick={()=>void validate()}
     disabled={busy||!csv}>{busy?'Checking…':'Validate'}</button>
    <button className="btn btn-brand" type="button" onClick={()=>void apply()}
     disabled={busy||!(preview?.valid?preview.changes:partial)}>
     {partial?'Apply '+preview?.validChanges+' valid change(s), skip errors':'Apply validated upsert'}</button>
   </div>
  </section>
 </div>;
}
