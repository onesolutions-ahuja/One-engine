import {Fragment,useEffect,useState,type ReactNode} from 'react';
import {appVersionTabs,deleteAppVersion,listAppVersions,listGoAppVersions,publishAppVersion,restoreGoAppVersion,
 type AppVersion,type GoAppVersion} from '../../builders/PageBuilder/editor/management/appVersions';
import PageInventoryImportDialog from '../../builders/PageBuilder/PageInventoryImportDialog';
import './AppVersions.css';

type Tab='ts'|'go'|'saved';
type Doing='delete'|'publish'|'restore'|'go-restore'|'go-edit';

/** Versions of one app, in three tabs:
 * - TS: the versions made live with Publish (the last 7, and the live one).
 * - GO: the versions made with Publish GO (the last 7, and the running one).
 * - Saved: the last 7 saves and the first one, published or not. Red = has broken links (cannot be published).
 * TS and Saved: Restore puts a version back in the builder as the draft (deleted pages come back), Publish makes it
 * live, Delete removes it. GO: Edit puts the pages it was made from back in the builder, nothing goes live; Restore
 * makes the GO app run that version again as it is, without converting. */
export default function AppVersions({appApiName,request,onRestore,pageLabel}:{
 appApiName:string;request:<T>(path:string,init?:RequestInit)=>Promise<T>;
 /** Given (App Studio builder): show Restore and Edit; it returns false when it did not restore. */
 onRestore?:(version:AppVersion)=>Promise<boolean>;
 pageLabel?:(apiName:string)=>string;
}){
 const [versions,setVersions]=useState<AppVersion[]|null>(null);
 const [goVersions,setGoVersions]=useState<GoAppVersion[]>([]);
 const [goError,setGoError]=useState('');
 const [chosen,setChosen]=useState<Tab|null>(null);
 const [error,setError]=useState('');
 const [busy,setBusy]=useState('');
 const [open,setOpen]=useState<{key:string;what:'errors'|'pages'}|null>(null);
 const [uploading,setUploading]=useState(false);
 const [notice,setNotice]=useState('');
 const [confirm,setConfirm]=useState<{key:string;what:Doing}|null>(null);
 useEffect(()=>{
  let active=true;
  setVersions(null);setError('');setGoError('');setChosen(null);
  const message=(failure:unknown)=>failure instanceof Error?failure.message:'Unable to load versions';
  void Promise.all([
   listAppVersions(request,appApiName).catch(failure=>{if(active)setError(message(failure));return [] as AppVersion[];}),
   listGoAppVersions(request,appApiName).catch(failure=>{if(active)setGoError(message(failure));return [] as GoAppVersion[];}),
  ]).then(([rows,go])=>{if(active){setGoVersions(go);setVersions(rows);}});
  return ()=>{active=false;};
 },[appApiName,request]);
 const run=async(key:string,action:()=>Promise<unknown>)=>{
  setBusy(key);setError('');setNotice('');setConfirm(null);
  try{await action();}
  catch(failure){setError(failure instanceof Error?failure.message:'That did not work. Try again.');}
  finally{setBusy('');}
 };
 const when=(iso:string)=>{const date=new Date(iso);return Number.isNaN(date.getTime())?'':date.toLocaleString();};
 if(versions===null)return <p className="permission-help" role="status">Loading versions…</p>;
 const {ts,saved,first}=appVersionTabs(versions,goVersions),tab=chosen??first;
 const live=versions.find(item=>item.published),running=goVersions.find(item=>item.running);
 const showing=(key:string,what:'errors'|'pages')=>open?.key===key&&open.what===what;
 const toggle=(key:string,what:'errors'|'pages')=>setOpen(showing(key,what)?null:{key,what});
 const pagesButton=(key:string,count:number)=><button type="button" className="app-version-pages" aria-expanded={showing(key,'pages')}
  onClick={()=>toggle(key,'pages')}>{count} page{count===1?'':'s'}</button>;
 const pagesRow=(list:{apiName:string;menu:boolean}[],home:string|undefined,columns:number)=>
  <tr className="app-version-errors app-version-page-list"><td colSpan={columns}>{list.length?<ol>{list.map(page=><li key={page.apiName}>
    {pageLabel?.(page.apiName)??page.apiName}{page.apiName===home?' (start page)':''}{page.menu?'':' (popup)'}</li>)}</ol>
   :<p>This version does not list its pages.</p>}</td></tr>;
 /** The buttons of a row, or the question one of them asked. */
 const actions=(key:string,questions:Partial<Record<Doing,{ask:string;yes:()=>Promise<unknown>}>>,buttons:ReactNode)=>{
  const asked=confirm?.key===key?questions[confirm.what]:undefined;
  return <div className="app-version-actions">{asked?<span className="app-version-confirm" role="group" aria-label="Confirm">
    <span>{asked.ask}</span>
    <button type="button" className={'btn btn-small'+(confirm?.what==='delete'?' btn-destructive':' btn-brand')}
     onClick={()=>void run(key,asked.yes)}>Yes</button>
    <button type="button" className="btn btn-small" onClick={()=>setConfirm(null)}>No</button>
   </span>:buttons}</div>;
 };
 const button=(key:string,label:string,title:string,disabled:boolean,onClick:()=>void,extra='')=>
  <button type="button" className={'btn btn-small'+extra} disabled={disabled||Boolean(busy)} title={title} onClick={onClick}>
   {busy===key&&(label==='Restore'||label==='Edit')?'Working…':label}</button>;
 const download=async(version:number)=>{
  const {csv}=await request<{csv:string}>('/metadata/apps/'+encodeURIComponent(appApiName)+'/versions/'+version+'/inventory');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
  const link=document.createElement('a');
  link.href=url;link.download=appApiName+'_v'+version+'.csv';
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
 };
 const savedTable=(rows:AppVersion[])=><table className="app-versions-table">
  <thead><tr><th>Version</th><th>Status</th><th>Saved</th><th>Changed</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
  <tbody>{rows.map(item=>{
   const key=tab+item.version,go=goVersions.filter(other=>other.appVersion===item.version).map(other=>'v'+other.version);
   return <Fragment key={key}>
    <tr className={item.published?'is-published':item.errorCount?'has-errors':undefined}>
     <td>v{item.version} {pagesButton(key,item.pages)}</td>
     <td>{item.published?<span className="app-version-badge published">Live</span>
      :item.errorCount?<button type="button" className="app-version-badge errors" aria-expanded={showing(key,'errors')}
        onClick={()=>toggle(key,'errors')}>{item.errorCount} broken link{item.errorCount===1?'':'s'}</button>
      :<span className="app-version-badge saved">{item.tsPublished?'Published':'Saved'}</span>}
      {go.length>0&&<small className="app-version-user">GO {go.join(', ')}</small>}</td>
     <td>{when(item.createdAt)}<small className="app-version-user">{item.createdBy||'—'}</small></td>
     <td>{when(item.modifiedAt)}<small className="app-version-user">{item.modifiedBy||'—'}</small></td>
     <td className="app-version-actions-cell">{actions(key,{
      delete:{ask:'Delete v'+item.version+'?',yes:async()=>setVersions(await deleteAppVersion(request,appApiName,item.version))},
      publish:{ask:'Make v'+item.version+' live?',yes:async()=>{
       const result=await publishAppVersion(request,appApiName,item.version);
       setVersions(result.versions);
       if(result.standalone?.error)setError('Build failed: '+result.standalone.error);}},
      restore:{ask:'Restore v'+item.version+'? Unsaved edits are lost.',yes:async()=>onRestore?.(item)},
     },<>
      {onRestore&&button(key,'Restore','Put this version back in the builder (deleted pages come back). It is not made live.',false,
       ()=>setConfirm({key,what:'restore'}))}
      {button(key,'CSV','Download every page of this version as one CSV (edit it and send it back with Upload)',false,
       ()=>void run(key,()=>download(item.version)))}
      {button(key,'Publish',item.errorCount?'Has broken links: fix them, save, then publish the new version':item.published?'Already live':'Make this version live',
       item.published||item.errorCount>0,()=>setConfirm({key,what:'publish'}))}
      {button(key,'Delete',item.published?'The live version cannot be deleted':go.length?'GO '+go.join(', ')+' was made from this version':'Delete this version',
       item.published||go.length>0,()=>setConfirm({key,what:'delete'}),' app-version-delete')}
     </>)}</td>
    </tr>
    {showing(key,'errors')&&item.errors.length>0&&<tr className="app-version-errors">
     <td colSpan={5}><ul>{item.errors.map((line,index)=><li key={index}>{line}</li>)}</ul></td></tr>}
    {showing(key,'pages')&&pagesRow(item.pageList??[],item.homePage,5)}
   </Fragment>;})}</tbody>
 </table>;
 const goTable=<table className="app-versions-table">
  <thead><tr><th>Version</th><th>Status</th><th>Published</th><th>Made from</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
  <tbody>{goVersions.map(item=>{
   const key='go'+item.version,from=versions.find(other=>other.version===item.appVersion);
   return <Fragment key={key}>
    <tr className={item.running?'is-published':undefined}>
     <td>v{item.version} {pagesButton(key,item.pageList.length)}</td>
     <td><span className={'app-version-badge '+(item.running?'published':'saved')}>{item.running?'Live':'Published'}</span></td>
     <td>{when(item.builtAt)}<small className="app-version-user">{item.builtBy||'—'}</small></td>
     <td>{item.appVersion?'Saved v'+item.appVersion:'Not known'}</td>
     <td className="app-version-actions-cell">{actions(key,{
      'go-edit':{ask:'Edit the pages of GO v'+item.version+'? Unsaved edits are lost.',yes:async()=>from&&onRestore?.(from)},
      'go-restore':{ask:'Run GO v'+item.version+' again?',yes:async()=>{
       setGoVersions(await restoreGoAppVersion(request,appApiName,item.version));
       setNotice('The GO app runs version '+item.version+' again. Tills take it like any new version.');}},
     },<>
      {onRestore&&button(key,'Edit',item.canEdit&&from?'Put the pages this version was made from in the builder. Nothing goes live.'
       :'It is not known for certain which pages this version was made from',!item.canEdit||!from,()=>setConfirm({key,what:'go-edit'}))}
      {button(key,'Restore',item.running?'Already live':'Make the GO app run this version again. Nothing is converted.',item.running,
       ()=>setConfirm({key,what:'go-restore'}))}
     </>)}</td>
    </tr>
    {showing(key,'pages')&&pagesRow(item.pageList,item.homePage,5)}
   </Fragment>;})}</tbody>
 </table>;
 const tabs:[Tab,string,number][]=[['ts','TS',ts.length],['go','GO',goVersions.length],['saved','Saved',saved.length]];
 const help=tab==='ts'?'Versions made live with Publish: the last 7, and the live one.'+(live?.tsPublished?' Users see version '+live.version+'.':'')
  :tab==='go'?'Versions made with Publish GO: the last 7, and the live one.'+(running?' The GO app runs version '+running.version+'.':'')
  :'Every Save is a version of the whole app: the last 7 and the first one, published or not.'
   +(live?'':' No version is live yet: users see what each page last published.');
 return <div className="app-versions">
  <div className="app-versions-upload">
   <button type="button" className="btn btn-small" disabled={Boolean(busy)} onClick={()=>{setNotice('');setUploading(true);}}
    title="Upload a version CSV (from the CSV button) after editing it. Only this app's pages are accepted.">Upload CSV</button>
   <small>Download a version with CSV, edit it, upload it here. Then Save the app in the builder to keep it as a new version.</small>
  </div>
  {uploading&&<PageInventoryImportDialog request={request} appApiName={appApiName} onClose={()=>setUploading(false)}
   onApplied={(pages,changes)=>{setUploading(false);setNotice(changes+' change(s) saved to '+pages.length+' page draft(s). Save the app in the builder to make a version.');}}/>}
  <div className="app-versions-tabs" role="tablist" aria-label="Versions">
   {tabs.map(([name,label,count])=><button key={name} type="button" role="tab" id={'app-versions-tab-'+name} aria-selected={tab===name}
    aria-controls="app-versions-list" onClick={()=>{setChosen(name);setConfirm(null);setOpen(null);}}>{label} <span>{count}</span></button>)}
  </div>
  {notice&&<p className="form-success" role="status">{notice}</p>}
  {error&&<p className="form-error" role="alert">{error}</p>}
  <div id="app-versions-list" role="tabpanel" aria-labelledby={'app-versions-tab-'+tab}>
   <p className="permission-help">{help}</p>
   {tab==='go'?goError?<p className="form-error" role="alert">{goError}</p>
     :goVersions.length?goTable:<p className="permission-help">This app has not been published with Publish GO.</p>
    :tab==='ts'?ts.length?savedTable(ts):<p className="permission-help">This app has not been published with Publish.</p>
    :saved.length?savedTable(saved):<p className="permission-help">No versions yet. Save the app in the builder to create one.</p>}
  </div>
 </div>;
}
