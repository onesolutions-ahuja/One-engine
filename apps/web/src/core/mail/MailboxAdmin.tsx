import ResponsiveDataList from '../records/ResponsiveDataList/ResponsiveDataList';
import React,{useCallback,useEffect,useState} from 'react';
import {createPortal} from 'react-dom';
import {apiRequest} from '../authentication/Client/authClient';
import './MailboxAdmin.css';

type Domain={id:string;name:string;isEnabled:boolean;verificationToken?:string|null};
type Mailbox={id:string;emailAddress:string;name:string;domainId:string;description:string;
 status:'active'|'suspended'|'unfinished';quotaMb:number;forwardTo:string|null;aliases:string[];createdAt:string|null};
type DnsRecord={purpose:'receive'|'spf'|'dkim'|'dmarc';type:string;host:string;value:string;priority?:number;state:'ok'|'missing'|'change'|'unknown'|'unavailable';note?:string};
type Props={onLogout:()=>void};
type MailSettings={tenantMailEnabled:boolean;forcedByServer:boolean;canManageAllTenants:boolean;currentTenant:string};
type TenantOption={tenantId:string;name:string;status:string};
type PlatformDomain={id:string;name:string;tenant:string;tenantName:string};
const panel:React.CSSProperties={background:'#fff',color:'#172b3f',border:'1px solid #d9e0e7',borderRadius:12,padding:20};
const field:React.CSSProperties={display:'grid',gap:6,marginBottom:14};
const input:React.CSSProperties={width:'100%',boxSizing:'border-box',padding:'10px 12px',border:'1px solid #94a3b8',borderRadius:8,font:'inherit',background:'#fff',color:'#172b3f',colorScheme:'light'};
const button:React.CSSProperties={padding:'9px 13px',border:'1px solid #94a3b8',borderRadius:8,background:'#fff',color:'#172b3f',cursor:'pointer',font:'inherit'};
const primary:React.CSSProperties={...button,background:'#163a5f',borderColor:'#163a5f',color:'#fff'};
const dialogBackdrop:React.CSSProperties={position:'fixed',inset:0,zIndex:1000,display:'grid',placeItems:'center',padding:16,background:'rgba(15,23,42,.58)'};
const dialogPanel:React.CSSProperties={...panel,boxSizing:'border-box',width:'min(560px,100%)',maxHeight:'calc(100vh - 32px)',overflowY:'auto'};
const fmtBytes=(raw:number)=>{const n=Number(raw)||0;if(n<1024)return n+' B';if(n<1048576)return (n/1024).toFixed(1)+' KB';if(n<1073741824)return (n/1048576).toFixed(1)+' MB';return (n/1073741824).toFixed(2)+' GB';};

const dnsPurpose={receive:'Receive mail',spf:'Allow our server to send for you',dkim:'Sign your mail',dmarc:'Tell others how to treat fake mail'};
const dnsState={ok:'Found',missing:'Not added yet',change:'Needs a change',unknown:'Could not check',unavailable:'Not set up yet'};
const storageText=(used:number|undefined,limitMb:number)=>(used===undefined?'—':fmtBytes(used))+(limitMb?' of '+fmtBytes(limitMb*1048576):'');

/** Row menu drawn over the page, so a table can never cut it off. Closes on a choice, a click elsewhere, Escape or scrolling. */
function RowMenu({label,items}:{label:string;items:Array<{text:string;danger?:boolean;disabled?:boolean;run:()=>void}>}){
 const [place,setPlace]=useState<{left:number;top:number}|null>(null);
 const trigger=React.useRef<HTMLButtonElement>(null),menu=React.useRef<HTMLDivElement>(null);
 const open=place!==null;
 const show=()=>{
  if(open){setPlace(null);return;}
  const box=trigger.current!.getBoundingClientRect(),height=items.length*44+12,width=190;
  setPlace({left:Math.max(8,Math.min(box.right-width,window.innerWidth-width-8)),
   top:box.bottom+4+height>window.innerHeight&&box.top>height?box.top-height-4:box.bottom+4});
 };
 useEffect(()=>{
  if(!open)return;
  menu.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus({preventScroll:true});
  const away=(event:Event)=>{if(!menu.current?.contains(event.target as Node)&&!trigger.current?.contains(event.target as Node))setPlace(null);};
  const start=trigger.current?.getBoundingClientRect(),close=()=>setPlace(null);
  // Only when the row really moved: a late scroll event from before the click must not close it.
  const scrolled=()=>{const now=trigger.current?.getBoundingClientRect();if(!now||!start||Math.abs(now.top-start.top)+Math.abs(now.left-start.left)>4)setPlace(null);};
  document.addEventListener('pointerdown',away);window.addEventListener('scroll',scrolled,true);window.addEventListener('resize',close);
  return()=>{document.removeEventListener('pointerdown',away);window.removeEventListener('scroll',scrolled,true);window.removeEventListener('resize',close);};
 },[open]);
 const onKeyDown=(event:React.KeyboardEvent)=>{
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setPlace(null);trigger.current?.focus();return;}
  if(event.key==='Tab'){setPlace(null);return;}
  const step=event.key==='ArrowDown'?1:event.key==='ArrowUp'?-1:0;
  if(!step)return;
  event.preventDefault();
  const all=Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])')??[]);
  all[(all.indexOf(document.activeElement as HTMLButtonElement)+step+all.length)%all.length]?.focus();
 };
 return <>
  <button ref={trigger} type="button" className="md-mail-admin-more" aria-haspopup="menu" aria-expanded={open} aria-label={'More actions for '+label} onClick={show}>More actions</button>
  {place&&createPortal(<div ref={menu} role="menu" aria-label={'Actions for '+label} className="md-mail-admin-menu" style={place} onKeyDown={onKeyDown}>
   {items.map(item=><button key={item.text} type="button" role="menuitem" className={item.danger?'danger':undefined} disabled={item.disabled}
    onClick={()=>{setPlace(null);trigger.current?.focus();item.run();}}>{item.text}</button>)}
  </div>,document.body)}
 </>;
}

function ActionDialog({title,onClose,error,children}:{title:string;onClose:()=>void;error?:string;children:React.ReactNode}){
 const dialog=React.useRef<HTMLElement>(null);
 useEffect(()=>{
  const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;
  const first=dialog.current?.querySelector<HTMLElement>('input:not([disabled]),select:not([disabled]),textarea:not([disabled]),button:not([disabled])');
  (first??dialog.current)?.focus();
  return()=>previous?.focus();
 },[]);
 const onKeyDown=(event:React.KeyboardEvent<HTMLElement>)=>{
  if(event.key==='Escape'){event.preventDefault();onClose();return;}
  if(event.key!=='Tab')return;
  const controls=Array.from(dialog.current?.querySelectorAll<HTMLElement>(
   'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
  )??[]);
  if(!controls.length){event.preventDefault();return;}
  const first=controls[0],last=controls[controls.length-1];
  if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
  else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
 };
 return <div style={dialogBackdrop} onMouseDown={event=>{if(event.target===event.currentTarget)onClose();}}>
  <section ref={dialog} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
   onKeyDown={onKeyDown} style={dialogPanel}>
   <header style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,marginBottom:16}}>
    <h2 style={{margin:0,fontSize:20}}>{title}</h2>
    <button type="button" aria-label={'Close '+title} style={button} onClick={onClose}>✕</button>
   </header>
   {children}
   {error&&<p role="alert" className="md-mail-admin-dialog-error">{error}</p>}
  </section>
 </div>;
}

export default function MailboxAdmin({onLogout}:Props){
 const [domains,setDomains]=useState<Domain[]>([]);
 const [tenantMailEnabled,setTenantMailEnabled]=useState(true);
 const [settings,setSettings]=useState<MailSettings|null>(null);
 const [tenants,setTenants]=useState<TenantOption[]>([]);
 const [platformDomains,setPlatformDomains]=useState<PlatformDomain[]>([]);
 const [target,setTarget]=useState('');
 const crossTenant=Boolean(settings&&target&&target!==settings.currentTenant);
 // Same API for every tenant; ?tenant= is honoured server-side for platform administrators only.
 const mailPath=useCallback((path:string)=>crossTenant?path+(path.includes('?')?'&':'?')+'tenant='+encodeURIComponent(target):path,[crossTenant,target]);
 useEffect(()=>{
  let cancelled=false;
  apiRequest<MailSettings>('/mail/settings').then(value=>{
   if(cancelled)return;
   setSettings(value);setTarget(current=>current||value.currentTenant);
   if(value.canManageAllTenants)apiRequest<{domains:PlatformDomain[]}>('/mail/platform-domains')
    .then(result=>{if(!cancelled)setPlatformDomains(result.domains);}).catch(()=>{});
   if(value.canManageAllTenants)apiRequest<{tenants:TenantOption[]}>('/platform/tenants?pageSize=100&status=ALL')
    .then(result=>{if(!cancelled)setTenants(result.tenants.filter(t=>t.status!=='ARCHIVED'));}).catch(()=>{});
  }).catch(()=>{});
  return()=>{cancelled=true;};
 },[]);
 const toggleTenantMail=async(enabled:boolean)=>{
  if(enabled&&!window.confirm('Allow tenants to add their own mail domains and mailboxes on the shared mail server? This is audited.'))return;
  setBusy(true);setError('');setNotice('');
  try{
   const value=await apiRequest<{tenantMailEnabled:boolean}>('/mail/settings',{method:'PUT',body:JSON.stringify({tenantMailEnabled:enabled})});
   setSettings(current=>current?{...current,tenantMailEnabled:value.tenantMailEnabled}:current);
   setTenantMailEnabled(value.tenantMailEnabled);
   setNotice(value.tenantMailEnabled?'Tenant mail turned on.':'Tenant mail turned off.');
  }catch(e){setError(e instanceof Error?e.message:'Unable to change tenant mail');}
  finally{setBusy(false);}
 };
 const [newDomain,setNewDomain]=useState('');
 const [mailboxes,setMailboxes]=useState<Mailbox[]>([]);
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [showDomainCreate,setShowDomainCreate]=useState(false);
 const [showCreate,setShowCreate]=useState(false);
 const [name,setName]=useState('');
 const [domainId,setDomainId]=useState('');
 const [password,setPassword]=useState('');
 const [description,setDescription]=useState('');
 const [resetId,setResetId]=useState('');
 const [resetPassword,setResetPassword]=useState('');
 const [usage,setUsage]=useState<Record<string,number>>({});
 const [edit,setEdit]=useState<{box:Mailbox;description:string;limit:string;suspended:boolean;forwardTo:string;aliases:string}|null>(null);
 const [removing,setRemoving]=useState<{kind:'mailbox'|'domain';id:string;name:string}|null>(null);
 const [dns,setDns]=useState<{id:string;name:string;records:DnsRecord[]|null}|null>(null);
 // While a popup is open its errors belong in it, not on the page behind it.
 const popup=showCreate||showDomainCreate||Boolean(resetId||edit||removing||dns);
 const closeCreate=()=>{if(busy)return;setShowCreate(false);setName('');setPassword('');setDescription('');setError('');};
 const closeDomainCreate=()=>{if(busy)return;setShowDomainCreate(false);setNewDomain('');setError('');};
 
 
 const refresh=useCallback(async()=>{
  setLoading(true);setError('');
  try{
   const [d,m]=await Promise.all([
    apiRequest<{domains:Domain[];tenantMailEnabled?:boolean}>(mailPath('/mail/domains')),
    apiRequest<{mailboxes:Mailbox[]}>(mailPath('/mail/mailboxes'))
   ]);
   setDomains(d.domains);setMailboxes(m.mailboxes);setTenantMailEnabled(d.tenantMailEnabled!==false);
   apiRequest<{usage:Record<string,number>}>(mailPath('/mail/usage')).then(r=>setUsage(r.usage)).catch(()=>setUsage({}));
   setDomainId(current=>d.domains.some(x=>x.id===current&&x.isEnabled)?current:d.domains.find(x=>x.isEnabled)?.id||'');
   apiRequest<{domains:PlatformDomain[]}>('/mail/platform-domains').then(r=>setPlatformDomains(r.domains)).catch(()=>{});
  }catch(e){setError(e instanceof Error?e.message:'Unable to load mailboxes');}
  finally{setLoading(false);}
 },[mailPath]);
 useEffect(()=>{void refresh();},[refresh]);
 const registerDomain=async(event:React.FormEvent)=>{
  event.preventDefault();setBusy(true);setError('');
  try{
   await apiRequest(mailPath('/mail/domains'),{method:'POST',body:JSON.stringify({domain:newDomain.trim().toLowerCase()})});
   setNewDomain('');setShowDomainCreate(false);setNotice('Mail domain registered. Add the TXT record below.');await refresh();
  }catch(e){setError(e instanceof Error?e.message:'Could not add domain');}
  finally{setBusy(false);}
 };
 const verifyDomain=async(id:string)=>{
  setBusy(true);setError('');
  try{
   await apiRequest(mailPath('/mail/domains/'+encodeURIComponent(id)+'/verify'),{method:'POST'});
   await refresh();setNotice('Domain verified. Now add the DNS records shown.');
   void openDns(id,domains.find(d=>d.id===id)?.name??'');
  }catch(e){setError(e instanceof Error?e.message:'Verification failed');}
  finally{setBusy(false);}
 };
 const create=async(event:React.FormEvent)=>{
  event.preventDefault();setBusy(true);setError('');setNotice('');
  try{
   // Platform administrators pick a domain from any tenant; the mailbox is created in that tenant.
   const chosen=platformDomains.find(d=>d.id===domainId);
   const path=chosen&&settings&&chosen.tenant!==settings.currentTenant
    ?'/mail/mailboxes?tenant='+encodeURIComponent(chosen.tenant):chosen?'/mail/mailboxes':mailPath('/mail/mailboxes');
   await apiRequest(path,{method:'POST',body:JSON.stringify({name,domainId,password,description})});
   setName('');setPassword('');setDescription('');setShowCreate(false);
   setNotice('Mailbox '+name+'@'+(chosen?.name??domains.find(d=>d.id===domainId)?.name??'')+' created.');
   if(chosen&&chosen.tenant!==target)setTarget(chosen.tenant);else await refresh();
  }catch(e){setError(e instanceof Error?e.message:'Mailbox creation failed');}
  finally{setBusy(false);}
 };
 const openDns=async(id:string,name:string,make=false)=>{
  setError('');setDns(current=>({id,name,records:current?.id===id?current.records:null}));
  if(make)setBusy(true);
  try{
   const value=await apiRequest<{records:DnsRecord[]}>(mailPath('/mail/domains/'+encodeURIComponent(id)+(make?'/dkim':'/dns')),make?{method:'POST'}:{});
   setDns(current=>current?.id===id?{...current,records:value.records}:current);
  }catch(e){setError(e instanceof Error?e.message:'Could not load the DNS records');}
  finally{if(make)setBusy(false);}
 };
 const openEdit=(m:Mailbox)=>{setError('');setEdit({box:m,description:m.description,limit:m.quotaMb?String(m.quotaMb/1024):'',suspended:m.status==='suspended',forwardTo:m.forwardTo??'',aliases:m.aliases.join('\n')});};
 const retry=(m:Mailbox)=>{setError('');setName(m.name);setDomainId(m.domainId);setDescription(m.description);setPassword('');setShowCreate(true);};
 const saveEdit=async(event:React.FormEvent)=>{
  event.preventDefault();if(!edit)return;
  setBusy(true);setError('');setNotice('');
  try{
   const domain=edit.box.emailAddress.split('@')[1];
   const aliases=[...new Set(edit.aliases.split(/[\s,;]+/).filter(Boolean).map(x=>x.toLowerCase()).map(x=>x.includes('@')?x:x+'@'+domain))];
   await apiRequest(mailPath('/mail/mailboxes/'+encodeURIComponent(edit.box.id)),{method:'PATCH',body:JSON.stringify({
    description:edit.description,quotaMb:Math.round(Number(edit.limit||0)*1024),suspended:edit.suspended,forwardTo:edit.forwardTo||null,aliases})});
   setEdit(null);await refresh();setNotice('Mailbox updated.');
  }catch(e){const message=e instanceof Error?e.message:'Mailbox update failed';await refresh();setError(message);}
  finally{setBusy(false);}
 };
 const reset=async(event:React.FormEvent)=>{
  event.preventDefault();setBusy(true);setError('');setNotice('');
  try{
   await apiRequest(mailPath('/mail/mailboxes/'+encodeURIComponent(resetId)+'/reset-password'),{method:'POST',body:JSON.stringify({password:resetPassword})});
   setResetId('');setResetPassword('');setNotice('Password reset completed.');await refresh();
  }catch(e){setError(e instanceof Error?e.message:'Password reset failed');}
  finally{setBusy(false);}
 };
 const openMailbox=async(mailbox:Mailbox)=>{
  const tab=window.open('about:blank','_blank');
  if(!tab){setError('Allow popups for this site to open the mailbox.');return;}
  tab.opener=null;
  setBusy(true);setError('');setNotice('');
  try{
   const {ticket}=await apiRequest<{ticket:string}>(mailPath('/mail/mailboxes/'+encodeURIComponent(mailbox.id)+'/open'),{method:'POST'});
   if(tab.closed)throw new Error('Mailbox tab was closed');
   tab.location.replace(window.location.origin+'/mail#admin='+encodeURIComponent(ticket));
  }catch(e){
   if(!tab.closed)tab.close();
   setError(e instanceof Error?e.message:'Unable to open mailbox');
  }finally{setBusy(false);}
 };
 const remove=async()=>{
  if(!removing)return;
  setBusy(true);setError('');setNotice('');
  try{
   await apiRequest(mailPath((removing.kind==='mailbox'?'/mail/mailboxes/':'/mail/domains/')+encodeURIComponent(removing.id)),{method:'DELETE'});
   setRemoving(null);await refresh();setNotice(removing.kind==='mailbox'?'Mailbox deleted.':'Domain removed.');
  }catch(e){setError(e instanceof Error?e.message:'Could not delete');}
  finally{setBusy(false);}
 };
 const rowActions=(m:Mailbox)=><div className="md-mail-admin-row-actions">
  {m.status==='unfinished'?<button type="button" style={{...primary,minHeight:32,whiteSpace:'nowrap'}} disabled={busy} onClick={()=>retry(m)}>Try again</button>
   :!crossTenant&&<button type="button" style={{...primary,minHeight:32}} disabled={busy} onClick={()=>void openMailbox(m)}>Open</button>}
  <RowMenu label={m.emailAddress||m.name} items={[
   ...(m.status==='unfinished'?[]:[{text:'Settings',disabled:busy,run:()=>openEdit(m)},
    {text:'Reset password',disabled:busy,run:()=>{setError('');setResetId(m.id);setResetPassword('');}}]),
   {text:'Delete',danger:true,disabled:busy,run:()=>{setError('');setRemoving({kind:'mailbox',id:m.id,name:m.emailAddress});}}]}/>
 </div>;
 const badge=(m:Mailbox)=>m.status==='active'?null:<span className={'md-mail-admin-badge is-'+m.status}>{m.status==='suspended'?'Suspended':'Not finished'}</span>;
 const extras=(m:Mailbox)=>[m.aliases.length?'Also '+m.aliases.join(', '):'',m.forwardTo?'Copies to '+m.forwardTo:''].filter(Boolean).join(' · ');
 return <main className="md-mail-admin" style={{minHeight:'100vh',background:'#f4f7fb',color:'#172b3f',colorScheme:'light',fontFamily:'Inter,system-ui,sans-serif',padding:'28px clamp(16px,4vw,56px)',boxSizing:'border-box'}}>
  <header style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:16,flexWrap:'wrap',marginBottom:24}}>
   <div><p style={{margin:'0 0 5px',color:'#52677b',fontSize:12,fontWeight:700,letterSpacing:1.2}}>METADRIVE · ADMINISTRATION</p>
    <h1 style={{margin:0,fontSize:30}}>Mailboxes</h1><p style={{margin:'8px 0 0',color:'#52677b'}}>Manage tenant mail accounts, access and mailbox settings.</p></div>
   <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button style={button} onClick={()=>window.location.assign('/une/setup/home')}>Back to workspace</button><button style={button} onClick={onLogout}>Sign out</button></div>
  </header>
  {settings?.canManageAllTenants&&<section style={{...panel,marginBottom:18,display:'flex',gap:18,flexWrap:'wrap',alignItems:'end',justifyContent:'space-between'}} aria-label="Platform mail administration">
   <div style={{...field,marginBottom:0,minWidth:260}}><label htmlFor="mail-tenant">Tenant</label>
    <select id="mail-tenant" style={input} value={target} disabled={busy} onChange={e=>{setTarget(e.target.value);setNotice('');setError('');setShowCreate(false);}}>
     {!tenants.some(t=>t.tenantId===settings.currentTenant)&&<option value={settings.currentTenant}>{settings.currentTenant} (your tenant)</option>}
     {tenants.map(t=><option key={t.tenantId} value={t.tenantId}>{t.name} ({t.tenantId}){t.tenantId===settings.currentTenant?' — your tenant':''}</option>)}
    </select></div>
   <label style={{display:'flex',gap:8,alignItems:'center'}}>
    <input type="checkbox" checked={settings.tenantMailEnabled} disabled={busy||settings.forcedByServer}
     onChange={e=>void toggleTenantMail(e.target.checked)}/>
    Tenant mail enabled for all tenants{settings.forcedByServer?' (forced on by server setting)':''}
   </label>
   {crossTenant&&<p style={{margin:0,color:'#52677b',fontSize:13,flexBasis:'100%'}}>You are managing another tenant's mail as a platform administrator. Changes are audited; opening its mailboxes is not available.</p>}
  </section>}
  {error&&!popup&&<div role="alert" style={{...panel,borderColor:'#d97777',color:'#9b1c1c',marginBottom:16}}>{error}</div>}
  {notice&&<div role="status" style={{...panel,borderColor:'#7cb99a',marginBottom:16}}>{notice}</div>}
  <section style={{...panel,marginBottom:18}}>
   <h2 style={{fontSize:18,marginTop:0}}>Tenant mail domains</h2>
   <p style={{color:'#52677b'}}>Verify each domain before creating mailboxes, then add its DNS records so mail can arrive and be sent.</p>
   {domains.map(domain=><div key={domain.id} style={{padding:'12px 0',borderBottom:'1px solid #e4e9ef'}}>
    <div className="md-mail-admin-domain"><span><strong>{domain.name}</strong> · {domain.isEnabled?'Verified':'Pending verification'}</span>
     <span className="md-mail-admin-row-actions">
      {domain.isEnabled&&<button type="button" style={button} disabled={busy} onClick={()=>void openDns(domain.id,domain.name)}>DNS records</button>}
      <button type="button" style={{...button,color:'#a32222'}} disabled={busy} aria-label={'Remove '+domain.name} onClick={()=>{setError('');setRemoving({kind:'domain',id:domain.id,name:domain.name});}}>Remove</button>
     </span></div>
    {!domain.isEnabled&&domain.verificationToken&&<div style={{paddingTop:8}}>
     <p>TXT record name: <code>{'_metadrive-mail.'+domain.name}</code> (at GoDaddy and most DNS providers enter only <code>_metadrive-mail</code> as the Name)</p>
     <p>TXT record value: <code>{'metadrive='+domain.verificationToken}</code></p>
     <button type="button" style={button} disabled={busy} onClick={()=>void verifyDomain(domain.id)}>Verify domain</button>
    </div>}
   </div>)}
   {!tenantMailEnabled&&<p style={{color:'#9b1c1c',fontSize:14}}>Tenant mail is turned off. {settings?.canManageAllTenants?'Turn on "Tenant mail enabled" above to allow adding tenant domains.':'A platform administrator must turn on tenant mail before you can add your domain.'}</p>}
   <button type="button" style={button} disabled={busy||!tenantMailEnabled} onClick={()=>{setError('');setShowDomainCreate(true);}}>＋ Add domain</button>
  </section>
  <section style={{...panel,marginBottom:18}}>
   <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap'}}>
    <div><h2 style={{margin:'0 0 4px',fontSize:18}}>Mailbox accounts</h2><p style={{margin:0,color:'#52677b',fontSize:14}}>Every mailbox on the mail domains this tenant owns.</p></div>
    <div style={{display:'flex',gap:8}}><button style={button} onClick={()=>void refresh()} disabled={loading||busy}>Refresh</button><button style={primary} onClick={()=>{setError('');setShowCreate(true);if(platformDomains.length&&!platformDomains.some(d=>d.id===domainId))
     setDomainId((platformDomains.find(d=>d.tenant===target)??platformDomains[0]).id);}} disabled={busy||!(domains.some(d=>d.isEnabled)||platformDomains.length)}>＋ Create mailbox</button></div>
   </div>
   {!domains.some(domain=>domain.isEnabled)&&<p style={{margin:'12px 0 0',color:'#52677b'}}>Verify a mail domain before creating a mailbox.</p>}
   {showCreate&&<ActionDialog title="Create mailbox" error={error} onClose={closeCreate}>
    <form onSubmit={create}>
     <div style={field}><label htmlFor="mail-name">Mailbox name</label><input id="mail-name" name="mailbox-local-part" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={64} required value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. accounts" title="Enter only the mailbox name, without @domain" style={input} pattern="[A-Za-z0-9](?:[A-Za-z0-9._+\-]{0,62}[A-Za-z0-9])?" /></div>
     <div style={field}><label htmlFor="mail-domain">Domain</label><select id="mail-domain" required value={domainId} onChange={e=>setDomainId(e.target.value)} style={input}>{platformDomains.length
      ?platformDomains.map(d=><option key={d.id} value={d.id}>{d.name} — {d.tenantName}</option>)
      :domains.filter(d=>d.isEnabled).map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
     <div style={field}><label htmlFor="mail-password">Initial password (minimum 12 characters)</label><input id="mail-password" type="password" autoComplete="new-password" required minLength={12} maxLength={256} value={password} onChange={e=>setPassword(e.target.value)} style={input}/></div>
     <div style={field}><label htmlFor="mail-description">Description (optional)</label><input id="mail-description" value={description} maxLength={500} onChange={e=>setDescription(e.target.value)} style={input}/></div>
     <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button style={primary} disabled={busy}>{busy?'Creating…':'Create mailbox'}</button><button type="button" style={button} disabled={busy} onClick={closeCreate}>Cancel</button></div>
    </form>
   </ActionDialog>}
  </section>
  {resetId&&<ActionDialog title="Reset mailbox password" error={error} onClose={()=>{if(!busy){setResetId('');setResetPassword('');setError('');}}}>
   <form onSubmit={reset}>
    <p style={{color:'#52677b'}}>Use a new password of at least 12 characters. The old one stops working at once.</p>
    <div style={field}><label htmlFor="reset-password">New password</label><input id="reset-password" type="password" autoComplete="new-password" required minLength={12} maxLength={256} value={resetPassword} onChange={e=>setResetPassword(e.target.value)} style={input}/></div>
    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button style={primary} disabled={busy}>{busy?'Saving…':'Reset password'}</button><button type="button" style={button} disabled={busy} onClick={()=>{setResetId('');setResetPassword('');setError('');}}>Cancel</button></div>
   </form>
  </ActionDialog>}
  {edit&&<ActionDialog title={'Settings for '+edit.box.emailAddress} error={error} onClose={()=>{if(!busy){setEdit(null);setError('');}}}>
   <form onSubmit={saveEdit}>
    <div style={field}><label htmlFor="edit-description">Description</label><input id="edit-description" value={edit.description} maxLength={500} onChange={e=>setEdit({...edit,description:e.target.value})} style={input}/></div>
    <div style={field}><label htmlFor="edit-limit">Size limit in GB (empty means no limit)</label><input id="edit-limit" type="number" min={0} max={1024} step="any" value={edit.limit} onChange={e=>setEdit({...edit,limit:e.target.value})} style={input}/></div>
    <div style={field}><label htmlFor="edit-forward">Send a copy of new mail to</label><select id="edit-forward" value={edit.forwardTo} onChange={e=>setEdit({...edit,forwardTo:e.target.value})} style={input}>
     <option value="">Nobody</option>{mailboxes.filter(m=>m.id!==edit.box.id&&(m.status!=='unfinished'||m.id===edit.forwardTo)).map(m=><option key={m.id} value={m.id}>{m.emailAddress}</option>)}</select>
     <small>Only to your own mailboxes here. The mail also stays in this mailbox.</small></div>
    <div style={field}><label htmlFor="edit-aliases">Extra addresses that arrive in this mailbox (one per line)</label><textarea id="edit-aliases" rows={3} autoCapitalize="none" spellCheck={false} value={edit.aliases} onChange={e=>setEdit({...edit,aliases:e.target.value})} placeholder={'info@'+edit.box.emailAddress.split('@')[1]} style={input}/></div>
    <label style={{display:'flex',gap:8,alignItems:'flex-start',marginBottom:14}}><input type="checkbox" checked={edit.suspended} onChange={e=>setEdit({...edit,suspended:e.target.checked})}/>
     <span>Suspend this mailbox<br/><small>It cannot send, receive or sign in to webmail. Its mail is kept. A phone mail app can still read old mail until you reset the password.</small></span></label>
    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button style={primary} disabled={busy}>{busy?'Saving…':'Save changes'}</button><button type="button" style={button} disabled={busy} onClick={()=>{setEdit(null);setError('');}}>Cancel</button></div>
   </form>
  </ActionDialog>}
  {removing&&<ActionDialog title={removing.kind==='mailbox'?'Delete mailbox':'Remove domain'} error={error} onClose={()=>{if(!busy){setRemoving(null);setError('');}}}>
   <p>{removing.kind==='mailbox'?<>Delete <strong>{removing.name}</strong> and all its mail? This cannot be undone.</>
    :<>Remove <strong>{removing.name}</strong> from this mail server? You can add it again later.</>}</p>
   <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button type="button" style={{...primary,background:'#a32222',borderColor:'#a32222'}} disabled={busy} onClick={()=>void remove()}>{busy?'Working…':removing.kind==='mailbox'?'Delete mailbox':'Remove domain'}</button>
    <button type="button" style={button} disabled={busy} onClick={()=>{setRemoving(null);setError('');}}>Cancel</button></div>
  </ActionDialog>}
  {dns&&<ActionDialog title={'DNS records for '+dns.name} error={error} onClose={()=>{setDns(null);setError('');}}>
   <p style={{color:'#52677b',marginTop:0}}>Add these where you manage {dns.name} (GoDaddy, Cloudflare…). Changes can take up to an hour to show here.</p>
   {!dns.records?!error&&<p role="status">Checking…</p>:dns.records.map(record=><div key={record.purpose} className="md-mail-admin-dns">
    <div className="md-mail-admin-domain"><strong>{dnsPurpose[record.purpose]}</strong><span className={'md-mail-admin-badge is-'+record.state}>{dnsState[record.state]}</span></div>
    {record.state==='unavailable'?<button type="button" style={button} disabled={busy} onClick={()=>void openDns(dns.id,dns.name,true)}>{busy?'Setting up…':'Set up'}</button>
     :<dl><dt>Type</dt><dd>{record.type}</dd><dt>Name</dt><dd><code>{record.host}</code></dd><dt>Value</dt><dd><code>{record.value}</code></dd>
      {record.priority!==undefined&&<><dt>Priority</dt><dd>{record.priority}</dd></>}</dl>}
    {record.note&&<p className="md-mail-admin-note">{record.note}</p>}
   </div>)}
   <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:14}}><button type="button" style={primary} disabled={busy} onClick={()=>{setDns({...dns,records:null});void openDns(dns.id,dns.name);}}>Check again</button><button type="button" style={button} onClick={()=>{setDns(null);setError('');}}>Close</button></div>
  </ActionDialog>}
  {showDomainCreate&&<ActionDialog title="Add mail domain" error={error} onClose={closeDomainCreate}>
   <form onSubmit={registerDomain}>
    <div style={field}><label htmlFor="new-mail-domain">Domain</label><input id="new-mail-domain" autoComplete="off" autoCapitalize="none" spellCheck={false} style={input} required value={newDomain} onChange={e=>setNewDomain(e.target.value)} placeholder="example.com"/></div>
    <p style={{color:'#52677b'}}>You’ll need to add the verification TXT record before creating mailboxes.</p>
    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button style={primary} disabled={busy}>{busy?'Adding…':'Add domain'}</button><button type="button" style={button} disabled={busy} onClick={closeDomainCreate}>Cancel</button></div>
   </form>
  </ActionDialog>}
  <section style={panel}>
   {loading?<p role="status">Loading mailboxes…</p>:mailboxes.length===0?<div style={{padding:'24px 8px',textAlign:'center'}}><h3 style={{margin:'0 0 8px'}}>No mailboxes yet</h3><p style={{margin:0,color:'#52677b'}}>Create a mailbox to get started, once a domain is configured for this integration.</p></div>:
   <><ResponsiveDataList rows={mailboxes} includeTablet getId={m=>m.id} label="Mailboxes"
     columns={[
       {apiName:'email',label:'Email address',phoneRole:'title',render:m=><>{m.emailAddress||m.name} {badge(m)}</>},
       {apiName:'description',label:'Description',phoneRole:'subtitle',render:m=>[m.description,extras(m)].filter(Boolean).join(' · ')||'—'},
       {apiName:'used',label:'Storage used',phoneRole:'badge',render:m=>storageText(usage[m.id],m.quotaMb)},
       {apiName:'created',label:'Created',phoneRole:'trailing',render:m=>m.createdAt?new Date(m.createdAt).toLocaleDateString():'—'},
       {apiName:'actions',label:'Actions',render:rowActions}
     ]}/>
   <div className="md-mobile-table-replaced md-tablet-table-replaced md-mail-admin-table-wrap" style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse',textAlign:'left',tableLayout:'fixed'}}>
    <thead><tr>{['Email address','Description','Storage used','Created','Actions'].map(x=><th key={x} style={{padding:'12px 10px',borderBottom:'1px solid #dce3ea',color:'#52677b',fontSize:12,textTransform:'uppercase',letterSpacing:.5}}>{x}</th>)}</tr></thead>
    <tbody>{mailboxes.map(m=><tr key={m.id}>
     <td style={{padding:'14px 10px',borderBottom:'1px solid #edf1f5',fontWeight:650,overflowWrap:'anywhere'}}>{m.emailAddress||m.name} {badge(m)}</td>
     <td style={{padding:'14px 10px',borderBottom:'1px solid #edf1f5',color:'#52677b',overflowWrap:'anywhere'}}>{m.description||(extras(m)?'':'—')}{extras(m)&&<small style={{display:'block'}}>{extras(m)}</small>}</td>
     <td style={{padding:'14px 10px',borderBottom:'1px solid #edf1f5'}}>{storageText(usage[m.id],m.quotaMb)}</td>
     <td style={{padding:'14px 10px',borderBottom:'1px solid #edf1f5',color:'#52677b'}}>{m.createdAt?new Date(m.createdAt).toLocaleDateString():'—'}</td>
     <td style={{padding:'14px 10px',borderBottom:'1px solid #edf1f5'}}>{rowActions(m)}</td>
    </tr>)}</tbody>
   </table></div></>}
  </section>
  <p style={{fontSize:12,color:'#617589',marginTop:16}}>Mail server credentials are kept server-side. This screen never receives the private mail administration API key.</p>
 </main>;
}
