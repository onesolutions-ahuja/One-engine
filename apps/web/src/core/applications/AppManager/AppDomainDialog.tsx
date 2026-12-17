import {useEffect,useState} from 'react';
import {Globe,X} from 'lucide-react';
import './AppDomainDialog.css';

type Request=<T>(path:string,init?:RequestInit)=>Promise<T>;
export type AppDomainSettings={app:string;domain:string;allowAllTenants:boolean;
 status:'none'|'pending'|'verified';verified:boolean;
 liveStatus:'none'|'not-set-up'|'waiting-dns'|'making-ssl'|'live';message:string;
 txtRecordName:string;txtRecordValue:string;cnameTarget:string;platformHost:string};
export const appDomainPath=(appApiName:string)=>'/metadata/apps/'+encodeURIComponent(appApiName)+'/domain';

/** Short DNS Name/Host value: the part before the domain itself (what GoDaddy etc. ask for). */
export const dnsHostLabel=(recordName:string,domain:string)=>
 recordName.endsWith('.'+domain)?recordName.slice(0,-domain.length-1):recordName;
/** Two-part public suffixes: the registrable domain has three labels, so
 * "abc.co.uk" is the root ("@") and "app.abc.co.uk" -> "app", not "app.abc". */
const TWO_PART_SUFFIXES=new Set(['co.uk','org.uk','ac.uk','gov.uk','me.uk','net.uk',
 'sch.uk','nhs.uk','police.uk','ltd.uk','plc.uk','com.au','net.au','org.au','co.nz',
 'org.nz','net.nz','com.br','com.cn','com.tw','co.jp','co.kr','co.in','com.sg',
 'com.hk','co.za','com.mx','com.ar','com.co','com.pl','com.tr','co.il','com.eg',
 'com.ng','com.pk','com.bd','com.vn','com.ph','com.my','co.id','co.th','com.pe',
 'com.ve','com.ua','com.ru','com.sa','com.ae','com.qa','com.kw','co.ke','com.gh']);
/** "app.abc.com" -> "app"; "abc.com"/"abc.co.uk" -> "@" (the root record name providers use). */
export const domainHostLabel=(domain:string)=>{
 const labels=domain.split('.');
 const rootLabels=TWO_PART_SUFFIXES.has(labels.slice(-2).join('.'))?3:2;
 return labels.length>rootLabels?labels.slice(0,-rootLabels).join('.'):'@';
};

function CopyValue({label,value}:{label:string;value:string}){
 const [copied,setCopied]=useState(false);
 return <span className="app-domain-copy"><code>{value}</code>
  <button type="button" className="btn btn-small" aria-label={'Copy '+label} onClick={()=>{
   void navigator.clipboard?.writeText(value).then(()=>{setCopied(true);setTimeout(()=>setCopied(false),1500);}).catch(()=>undefined);
  }}>{copied?'Copied':'Copy'}</button></span>;
}

/**
 * App Settings popup: publish this app on the tenant's own domain.
 * The tenant only sets DNS records; nothing is uploaded to their hosting.
 * This server serves the app on that domain once the TXT record verifies.
 */
export default function AppDomainDialog({appApiName,appLabel,request,onClose}:{
 appApiName:string;appLabel:string;request:Request;onClose:()=>void;
}){
 const [saved,setSaved]=useState<AppDomainSettings|null>(null);
 const [domain,setDomain]=useState('');
 const [allowAll,setAllowAll]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [message,setMessage]=useState('');
 const [confirmRemove,setConfirmRemove]=useState(false);
 const apply=(result:AppDomainSettings)=>{setSaved(result);setDomain(result.domain);setAllowAll(result.allowAllTenants);};
 useEffect(()=>{
  let active=true;
  request<AppDomainSettings>(appDomainPath(appApiName))
   .then(result=>{if(active)apply(result);})
   .catch(failure=>{if(active)setError(failure instanceof Error?failure.message:'Could not load the domain settings.');});
  return ()=>{active=false;};
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[appApiName,request]);
 useEffect(()=>{
  const onKey=(event:KeyboardEvent)=>{if(event.key==='Escape')onClose();};
  window.addEventListener('keydown',onKey);
  return ()=>window.removeEventListener('keydown',onKey);
 },[onClose]);
 const run=async(action:()=>Promise<AppDomainSettings>,done:string)=>{
  setBusy(true);setError('');setMessage('');
  try{const result=await action();apply(result);setMessage(result.message||done);setConfirmRemove(false);}
  catch(failure){setError(failure instanceof Error?failure.message:'Something went wrong. Try again.');}
  finally{setBusy(false);}
 };
 const save=()=>run(()=>request<AppDomainSettings>(appDomainPath(appApiName),
  {method:'PUT',body:JSON.stringify({domain,allowAllTenants:allowAll})}),
  'Saved. Now add the DNS records below at your domain provider, then press Verify.');
 const verify=()=>run(()=>request<AppDomainSettings>(appDomainPath(appApiName)+'/verify',{method:'POST',body:'{}'}),
  'Verified. Your app now opens on your domain automatically. Nothing else to upload.');
 const remove=()=>run(()=>request<AppDomainSettings>(appDomainPath(appApiName),{method:'DELETE'}),
  'Removed. This app no longer opens on that domain.');
 const dirty=Boolean(saved&&(domain.trim().toLowerCase()!==saved.domain||allowAll!==saved.allowAllTenants));
 const hostLabel=saved?.domain?domainHostLabel(saved.domain):'@';
 const isRoot=hostLabel==='@';
 return <div className="app-domain-backdrop" role="presentation" onClick={event=>{if(event.target===event.currentTarget)onClose();}}>
  <section className="app-domain-dialog" role="dialog" aria-modal="true" aria-label={'Publish '+appLabel+' on your domain'}>
   <header><h2><Globe size={18}/> Publish on domain</h2>
    <button type="button" className="btn btn-small" aria-label="Close" onClick={onClose}><X size={14}/></button></header>
   <p className="app-domain-help">Open <strong>{appLabel}</strong> on your own domain, for example <code>abc.com</code> or
    <code> app.abc.com</code>. The same published app runs there and on the platform address.
    You do <strong>not</strong> upload any file or index page to your hosting — we serve everything from our server.
    You only add the DNS records below.</p>
   {!saved&&!error&&<p role="status">Loading…</p>}
   {error&&<p className="form-error" role="alert">{error}</p>}
   {message&&<p className="form-success" role="status">{message}</p>}
   {saved&&<>
    <label className="form-label" htmlFor="app-domain-name">Your domain
     <input id="app-domain-name" className="form-control" placeholder="abc.com or app.abc.com" autoComplete="off"
      value={domain} disabled={busy} onChange={event=>{setDomain(event.target.value);setMessage('');}}/>
    </label>
    <p className="app-domain-help">Type the exact address people will open. <code>abc.com</code> and <code>www.abc.com</code> are
     different addresses — pick the one you will give people.</p>
    <label className="form-label app-settings-check"><input type="checkbox" checked={allowAll} disabled={busy}
      onChange={event=>setAllowAll(event.target.checked)}/> Allow all tenants to sign in on this domain</label>
    <p className="app-domain-help">{allowAll
     ?'Anyone with an account on this platform can sign in on your domain and use this app with their own company data.'
     :'Off (recommended): only your company\'s users can sign in on this domain. Other companies are refused.'}</p>
    <p className="app-domain-status" role="status">Status: {saved.liveStatus==='live'
     ?<strong className="app-domain-ok">Live on {saved.domain}</strong>
     :saved.liveStatus==='making-ssl'
      ?<strong>DNS found — making your SSL certificate, not live yet</strong>
      :saved.liveStatus==='waiting-dns'
       ?<strong>Waiting for DNS — not live yet</strong>
       :saved.liveStatus==='not-set-up'
        ?<strong>Saved — not live yet</strong>
        :<strong>No domain saved yet</strong>}
     {saved.message&&saved.liveStatus!=='live'&&<><br/><span className="app-domain-help">{saved.message}</span></>}</p>

    <ol className="app-domain-steps">
     <li><strong>Step 1 — Save.</strong> Type your domain above, choose the checkbox, press <strong>Save</strong>.
      Your personal DNS values appear below.</li>
     <li><strong>Step 2 — Prove the domain is yours (TXT record).</strong> At your domain provider
      (GoDaddy, Cloudflare, Namecheap…) open DNS settings and add:
      {saved.txtRecordName?<>
       <br/>Type: <code>TXT</code>
       <br/>Name/Host: <CopyValue label="TXT record name" value={dnsHostLabel(saved.txtRecordName,saved.domain)}/>
       <span className="app-domain-help"> (full name: <code>{saved.txtRecordName}</code>)</span>
       <br/>Value: <CopyValue label="TXT record value" value={saved.txtRecordValue}/>
      </>:<><br/><span className="app-domain-help">Press Save first and your TXT name and value will show here.</span></>}
     </li>
     <li><strong>Step 3 — Point the domain to us.</strong> In the same DNS settings add:
      {isRoot?<>
       <br/>Type: <code>ALIAS</code> or <code>ANAME</code> (Cloudflare calls it <code>CNAME</code> with flattening)
       <br/>Name/Host: <code>@</code>
       <br/>Value/Target: <CopyValue label="pointing target" value={saved.cnameTarget}/>
       <br/><span className="app-domain-help">If your provider has no ALIAS/ANAME for the root domain, use a
        subdomain instead — save <code>app.{saved.domain||'abc.com'}</code> above and follow the CNAME steps for it —
        or ask your provider to redirect the root to <code>www</code> and save the www address here.</span>
      </>:<>
       <br/>Type: <code>CNAME</code>
       <br/>Name/Host: <CopyValue label="CNAME host" value={hostLabel}/>
       <br/>Value/Target: <CopyValue label="CNAME target" value={saved.cnameTarget}/>
      </>}
      <br/><span className="app-domain-help">This points your domain to us through Cloudflare, who make the SSL
       certificate (padlock) for you automatically. Delete any old A/CNAME record with the same Name/Host first,
       or the domain will point to the old place. Do not change your email (MX) records.</span>
     </li>
     <li><strong>Step 4 — Wait, then Verify.</strong> DNS can take a few minutes, sometimes up to an hour.
      Then press <strong>Verify</strong> below. Status above shows waiting for DNS, then making SSL, then live.
      The SSL certificate (the padlock) is made automatically — you do nothing for SSL,
      and there is nothing to upload.</li>
     <li><strong>Done.</strong> After Verify succeeds, your app opens on your domain automatically.
      Publishing a new version here updates it there too. Nothing else to upload, ever.</li>
    </ol>

    <div className="app-domain-actions">
     {saved.domain&&!confirmRemove&&<button type="button" className="btn app-domain-remove" disabled={busy}
       onClick={()=>setConfirmRemove(true)}>Remove domain</button>}
     {confirmRemove&&<>
      <span className="app-domain-help">Remove {saved.domain} from this app?</span>
      <button type="button" className="btn" disabled={busy} onClick={()=>setConfirmRemove(false)}>Keep it</button>
      <button type="button" className="btn btn-danger" disabled={busy} onClick={()=>void remove()}>Yes, remove</button>
     </>}
     <span className="app-domain-spacer"/>
     <button type="button" className="btn" disabled={busy} onClick={onClose}>Close</button>
     <button type="button" className="btn" disabled={busy||!saved.domain||dirty}
       title={dirty?'Save your changes first':undefined} onClick={()=>void verify()}>
      {busy?'Working…':'Verify'}</button>
     <button type="button" className="btn btn-brand" disabled={busy||!domain.trim()} onClick={()=>void save()}>
      {busy?'Saving…':'Save'}</button>
    </div>
    {dirty&&saved.domain&&<p className="app-domain-help">You changed something — press Save before Verify.</p>}
   </>}
  </section>
 </div>;
}
