import TenantDomains from '../TenantDomains/TenantDomains';
import TenantUsagePanel from '../TenantUsagePanel/TenantUsagePanel';
import ResponsiveDataList from '../../records/ResponsiveDataList/ResponsiveDataList';
import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Building2, ChevronLeft, ChevronRight, CircleAlert, Mail, Plus, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import './TenantManagement.css';
import {tenantCreateFieldDefinitions} from './adminTenantFieldMetadata';
import AdminPropertyControl from '../../builders/AdminPropertyControl/AdminPropertyControl';
import TenantRecoveryPanel from '../TenantRecoveryPanel/TenantRecoveryPanel';
import TenantUsersPanel from '../TenantUsersPanel/TenantUsersPanel';
import SeederManager from './SeederManager';
import {PlatformPageSlot} from '../Workspace/PlatformPageSlot';

export type TenantSummary = {
  tenantId: string;
  name: string;
  description: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  archivedAt?: string | null; retentionUntil?: string | null; legalHold?: boolean;
  createdAt: string;
  updatedAt: string;
  userCount: number;
  activeUserCount: number;
  provisioning: { status: 'READY'; version: number; completedAt: string };
  developerAccount: { email: string; activated: boolean; mailboxStatus?: 'active' | 'pending' | 'error' | 'missing' } | null;
};

type TenantCreate = {
  tenantId: string; tenantName: string; adminName: string; email: string; password: string; tenantDeveloperEmail: string;
};
type Request = <T>(path: string, init?: RequestInit) => Promise<T>;
type TenantDeveloperAvailability = { email: string; available: boolean; alternatives: string[]; developerDomain: string };
const emptyCreate: TenantCreate = { tenantId: '', tenantName: '', adminName: '', email: '', password: '', tenantDeveloperEmail: '' };
const shortDate = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '—' : date.toLocaleDateString();
};

export default function TenantManagement({ request, permitted }: { request: Request; permitted: boolean }) {
  const [tenants, setTenants] = useState<TenantSummary[]>([]);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<TenantSummary | null>(null);
  const [editing, setEditing] = useState({ name: '', description: '' });
  const [create, setCreate] = useState<TenantCreate>(emptyCreate);
  const [emailCheck, setEmailCheck] = useState<TenantDeveloperAvailability|null>(null);
  const [emailChecking,setEmailChecking] = useState(false);
  const [emailCheckError,setEmailCheckError] = useState('');
  const [createKey, setCreateKey] = useState(() => crypto.randomUUID());
  const [showCreate, setShowCreate] = useState(false);
  const [detailTab, setDetailTab] = useState<'details' | 'users' | 'usage' | 'domains' | 'recovery' | 'seeders'>('details');
  const [editDetails, setEditDetails] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const [retentionUntil, setRetentionUntil] = useState('');
  const [legalHold, setLegalHold] = useState(false);
  const pageSize = 25;
  const activeOnPage = tenants.filter(item => item.status === 'ACTIVE').length;
  const suspendedOnPage = tenants.filter(item => item.status === 'SUSPENDED').length;
  const archivedOnPage = tenants.filter(item => item.status === 'ARCHIVED').length;

  useEffect(()=>{
    if(!showCreate)return;
    const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;
    document.querySelector<HTMLElement>('.tenant-create-dialog input:not([disabled])')?.focus();
    return()=>previous?.focus();
  },[showCreate]);
  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedQuery(query), 250);
    return () => window.clearTimeout(id);
  }, [query]);
  useEffect(() => {
    if (!permitted) return;
    let cancelled = false;
    setLoading(true);
    request<{ tenants: TenantSummary[]; total: number }>(
      '/platform/tenants?' + new URLSearchParams({
        q: debouncedQuery, status, page: String(page), pageSize: String(pageSize)
      }).toString()
    ).then((result) => {
      if (cancelled) return;
      setTenants(result.tenants);
      setTotal(result.total);
      setError('');
    }).catch((cause: unknown) => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : 'Unable to load tenants');
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [permitted, request, debouncedQuery, status, page, revision]);

  useEffect(()=>{
    if(!showCreate||!create.tenantId||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(create.tenantId)||create.tenantId.length>54) {
      setEmailCheck(null);setEmailCheckError('');setEmailChecking(false);return;
    }
    let cancelled=false;
    setEmailChecking(true);setEmailCheck(null);setEmailCheckError('');
    const timeout=window.setTimeout(()=>{
      request<TenantDeveloperAvailability>(
        '/platform/tenants/developer-email-availability?slug='+encodeURIComponent(create.tenantId)
      ).then(value=>{
        if(cancelled)return;
        if(!value.email||!value.developerDomain||!Array.isArray(value.alternatives)){
          setEmailCheck(null);
          setEmailCheckError('Mailbox availability service returned an incomplete response.');
          return;
        }
        setEmailCheck(value);
      }).catch(cause=>{
        if(!cancelled){
          setEmailCheck(null);
          setEmailCheckError(cause instanceof Error?cause.message:'Unable to check developer mailbox availability.');
        }
      }).finally(()=>{if(!cancelled)setEmailChecking(false);});
    },250);
    return ()=>{cancelled=true;window.clearTimeout(timeout);};
  },[create.tenantId,showCreate,request]);

  const openTenant = (tenant: TenantSummary) => {
    setSelected(tenant);
    setRetentionUntil(tenant.retentionUntil?.slice(0, 10) ?? '');
    setLegalHold(tenant.legalHold ?? false);
    setEditing({ name: tenant.name, description: tenant.description });
  };
  const [openingTenant,setOpeningTenant]=useState<string|null>(null);
  const selectTenant = async (id: string) => {
    if(openingTenant)return;
    setOpeningTenant(id);
    setError(''); setNotice('');
    try {
      const result = await request<{ tenant: TenantSummary }>('/platform/tenants/' + encodeURIComponent(id));
      openTenant(result.tenant);
      document.querySelector('.tenant-console')?.scrollIntoView({ block: 'start' });
      setDetailTab('details'); setEditDetails(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to open tenant');
    } finally {
      setOpeningTenant(null);
    }
  };
  const administratorEmailMatchesDeveloper = create.email.trim().length>0
    && create.email.trim().toLowerCase()===create.tenantDeveloperEmail.trim().toLowerCase();
  const developerEmailAvailable = Boolean(emailCheck
    && emailCheck.email===create.tenantId+'@unesolutions.co.uk'
    && (create.tenantDeveloperEmail===emailCheck.email&&emailCheck.available
      || emailCheck.alternatives.includes(create.tenantDeveloperEmail)));
  const canCreateTenant = !busy&&!emailChecking&&developerEmailAvailable
    && Boolean(emailCheck?.developerDomain)&&!administratorEmailMatchesDeveloper;

  const createTenant = async (event: FormEvent) => {
    event.preventDefault();
    if (!permitted || busy) return;
    if(administratorEmailMatchesDeveloper){setError('Initial administrator and tenant developer emails must be different.');return;}
    if(!developerEmailAvailable||!emailCheck?.developerDomain){setError('Verify an available developer mailbox.');return;}
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await request<{ tenant: TenantSummary; replayed: boolean }>('/platform/tenants', {
        method: 'POST', headers: { 'Idempotency-Key': createKey },
        body: JSON.stringify(create)
      });
      setShowCreate(false); setCreate(emptyCreate); setCreateKey(crypto.randomUUID());
      openTenant(result.tenant); setDetailTab('details'); setEditDetails(false);
      setNotice(result.replayed ? 'Existing provisioning request confirmed; no duplicate tenant or account was created.' : 'Tenant provisioned and saved successfully.');
      setPage(1); setRevision((n) => n + 1);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Unable to create tenant';
      if (message.startsWith('Developer mailbox provisioning failed')) {
        // The tenant exists; open it so the mailbox can be retried from its page.
        const slug = create.tenantId;
        setShowCreate(false); setCreate(emptyCreate); setCreateKey(crypto.randomUUID());
        setRevision((n) => n + 1);
        await selectTenant(slug);
      }
      setError(message);
    } finally { setBusy(false); }
  };
  const retryMailbox = async () => {
    if (!selected || busy || !permitted) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await request<{ tenant: TenantSummary }>(
        '/platform/tenants/' + encodeURIComponent(selected.tenantId) + '/developer-mailbox',
        { method: 'POST', body: '{}' });
      openTenant(result.tenant); setRevision((n) => n + 1);
      setNotice('Developer mailbox ' + (result.tenant.developerAccount?.email ?? '') + ' is ready.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to provision developer mailbox');
    } finally { setBusy(false); }
  };
  const saveTenant = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || busy || !permitted) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await request<{ tenant: TenantSummary }>(
        '/platform/tenants/' + encodeURIComponent(selected.tenantId), {
          method: 'PATCH', body: JSON.stringify(editing)
        });
      setSelected(result.tenant); setEditing({ name: result.tenant.name, description: result.tenant.description });
      setEditDetails(false);
      setNotice('Tenant details saved.'); setRevision((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save tenant');
    } finally { setBusy(false); }
  };
  const changeStatus = async () => {
    if (!selected || busy || !permitted) return;
    const suspend = selected.status === 'ACTIVE';
    // Require the immutable tenant ID, not its editable display name, before
    // an operator can change the authentication availability of an organisation.
    // This UI safeguard complements (and never replaces) server-side platform RBAC.
    const confirmation = window.prompt(
      (suspend
        ? `Suspend ${selected.name}? All tenant sessions will be blocked and existing refresh sessions revoked.`
        : `Reactivate ${selected.name}? Users will need to sign in again.`) +
      `\n\nEnter tenant ID "${selected.tenantId}" to confirm:`
    );
    if (confirmation !== selected.tenantId) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await request<{ tenant: TenantSummary }>(
        '/platform/tenants/' + encodeURIComponent(selected.tenantId) + (suspend ? '/suspend' : '/reactivate'),
        { method: 'POST', body: '{}' }
      );
      setSelected(result.tenant);
      setNotice(suspend ? 'Tenant suspended.' : 'Tenant reactivated.');
      setRevision((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to change tenant status');
    } finally { setBusy(false); }
  };

  const changeLifecycle = async (operation: 'archive' | 'restore') => {
    if (!selected || busy || !permitted) return;
    if (window.prompt(`Enter tenant ID "${selected.tenantId}" to ${operation} this tenant:`) !== selected.tenantId) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await request<{ tenant: TenantSummary }>(
        '/platform/tenants/' + encodeURIComponent(selected.tenantId) + '/' + operation,
        { method: 'POST', body: '{}' }
      );
      setSelected(result.tenant); setRevision((n) => n + 1);
      setNotice(operation === 'archive' ? 'Tenant archived; data retained and authentication blocked.' :
        'Tenant restored to suspended. Reactivation requires a separate action.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to change lifecycle');
    } finally { setBusy(false); }
  };
  const retentionChanged = Boolean(selected && (
    retentionUntil !== (selected.retentionUntil?.slice(0,10) ?? '') ||
    legalHold !== Boolean(selected.legalHold)
  ));
  const saveRetention = async () => {
    if (!selected || busy || !permitted || !retentionChanged) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await request<{ tenant: TenantSummary }>(
        '/platform/tenants/' + encodeURIComponent(selected.tenantId) + '/retention', {
          method: 'PATCH',
          body: JSON.stringify({ retentionUntil: retentionUntil ? new Date(retentionUntil + 'T23:59:59.000Z').toISOString() : null, legalHold })
        });
      setSelected(result.tenant); setRevision((n) => n + 1);
      setNotice('Tenant retention settings saved and audited; no data deleted.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save retention settings');
    } finally { setBusy(false); }
  };

  if (!permitted) return <section className="tenant-console tenant-restricted" role="status">
    <ShieldCheck size={24} />
    <h2>Platform administration only</h2>
    <p>Only users with the platform superadministrator policy can manage tenants.</p>
  </section>;

  const statusLabel = (value: TenantSummary['status']) => value === 'ACTIVE' ? 'Active' : value === 'ARCHIVED' ? 'Archived' : 'Suspended';
  const statusPill = (value: TenantSummary['status']) =>
    <span className={value === 'ACTIVE' ? 'tenant-pill tenant-pill-active' : 'tenant-pill tenant-pill-suspended'}>{statusLabel(value)}</span>;
  const usersLabel = (item: TenantSummary) => item.activeUserCount + ' of ' + item.userCount + ' active';
  const developer = selected?.developerAccount ?? null;
  const mailboxReady = developer?.mailboxStatus === undefined || developer.mailboxStatus === 'active';
  const mailboxLabel = { active: 'Ready', pending: 'Provisioning', error: 'Failed', missing: 'Not created' } as const;
  const closeTenant = () => { setSelected(null); setEditDetails(false); setError(''); setNotice(''); };

  const tenantDetailTabs = [['details','Overview'],['users','Users'],['usage','Usage'],['domains','Domains'],['recovery','Recovery'],['seeders','Seeders']] as const;
  return <div className="tenant-console">
    {selected ? <header className="tenant-heading tenant-heading-detail">
      <div>
        <button type="button" className="tenant-back" onClick={closeTenant}><ArrowLeft size={16} /> All tenants</button>
        <div className="tenant-title-row"><h1>{selected.name}</h1>{statusPill(selected.status)}</div>
        <p><code>{selected.tenantId}</code> · {usersLabel(selected)} · Created {shortDate(selected.createdAt)}</p>
      </div>
      <div className="tenant-header-actions">
        <button type="button" className="tenant-button" onClick={() => void selectTenant(selected.tenantId)} disabled={busy}><RefreshCw size={16} /> Refresh</button>
        {selected.status !== 'ARCHIVED' && <button type="button" className={selected.status === 'ACTIVE' ? 'tenant-button tenant-button-danger' : 'tenant-button tenant-button-primary'} onClick={() => void changeStatus()} disabled={busy}>{selected.status === 'ACTIVE' ? 'Suspend tenant' : 'Reactivate tenant'}</button>}
        {selected.status === 'SUSPENDED' && <button type="button" className="tenant-button tenant-button-danger" onClick={() => void changeLifecycle('archive')} disabled={busy}>Archive</button>}
        {selected.status === 'ARCHIVED' && <button type="button" className="tenant-button" onClick={() => void changeLifecycle('restore')} disabled={busy}>Restore to suspended</button>}
      </div>
    </header> : <header className="tenant-heading">
      <div><div className="tenant-eyebrow"><Building2 size={14} /> Platform administration</div>
        <h1>Tenant Management</h1><p>Create, search and manage tenant organisations.</p></div>
      <div className="tenant-header-actions">
        <button type="button" className="tenant-button" onClick={() => setRevision((n) => n + 1)} disabled={loading || busy}><RefreshCw size={16} /> Refresh</button>
        <button type="button" className="tenant-button tenant-button-primary" onClick={() => { setCreate(emptyCreate); setCreateKey(crypto.randomUUID()); setShowCreate(true); setError(''); setNotice(''); }}><Plus size={16} /> New tenant</button>
      </div>
    </header>}
    {error && !showCreate && <div className="tenant-alert tenant-alert-error" role="alert"><CircleAlert size={17} /> {error}</div>}
    {notice && <div className="tenant-alert" role="status">{notice}</div>}
    {openingTenant && <p role="status">Loading tenant details…</p>}

    {!selected && <>
    <section className="tenant-overview" aria-label="Tenant overview"><div><strong>{total}</strong><span>Matching tenants</span></div><div><strong>{activeOnPage}</strong><span>Active on this page</span></div><div><strong>{suspendedOnPage}</strong><span>Suspended on this page</span></div><div><strong>{archivedOnPage}</strong><span>Archived on this page</span></div></section>
    <div className="tenant-columns" aria-hidden={showCreate || undefined}>
      <PlatformPageSlot slotKey="directory"><section className="tenant-panel" aria-label="Tenants">
        <div className="tenant-toolbar">
          <label className="tenant-search"><Search size={16} /><input type="search" aria-label="Search by name or tenant ID" placeholder="Search by name or tenant ID" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} /></label>
          <label className="tenant-filter">Status <select aria-label="Filter tenant status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="ALL">All</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option><option value="ARCHIVED">Archived</option></select></label>
        </div>
        <ResponsiveDataList rows={tenants} getId={item=>item.tenantId} label="Tenant organisations"
          onOpen={item=>void selectTenant(item.tenantId)} openLabel="Open tenant"
          loading={loading}
          columns={[
            {apiName:'name',label:'Organisation',phoneRole:'title',render:item=>item.name},
            {apiName:'tenantId',label:'Tenant ID',render:item=>item.tenantId},
            {apiName:'status',label:'Status',phoneRole:'badge',render:item=>statusLabel(item.status)},
            {apiName:'users',label:'Users',phoneRole:'subtitle',render:item=>usersLabel(item)},
            {apiName:'created',label:'Created',phoneRole:'trailing',render:item=>shortDate(item.createdAt)}
          ]}/>
        <div className="tenant-table-wrap md-mobile-table-replaced"><table className="tenant-table"><thead><tr><th scope="col">Organisation</th><th scope="col">Tenant ID</th><th scope="col">Status</th><th scope="col">Users</th><th scope="col">Created</th></tr></thead>
          <tbody>{tenants.map((item) => <tr key={item.tenantId} className="tenant-row-link" onClick={() => void selectTenant(item.tenantId)}>
            <td><button type="button" className="tenant-name-link" onClick={(event) => { event.stopPropagation(); void selectTenant(item.tenantId); }}>{item.name}</button></td><td title={item.tenantId}><code>{item.tenantId}</code></td>
            <td>{statusPill(item.status)}</td>
            <td>{usersLabel(item)}</td><td>{shortDate(item.createdAt)}</td></tr>)}
            {!loading && tenants.length === 0 && <tr><td colSpan={5} className="tenant-empty">No tenants match these filters. {(query || status !== 'ALL') && <button type="button" className="tenant-button"
              onClick={()=>{setQuery('');setStatus('ALL');setPage(1);}}>Clear filters</button>}</td></tr>}
            {loading && <tr><td colSpan={5} className="tenant-empty">Loading tenants…</td></tr>}
          </tbody></table></div>
        <footer className="tenant-pagination"><span>{total} tenant{total === 1 ? '' : 's'} · Page {page} of {Math.max(1, Math.ceil(total / pageSize))}</span><div>
          <button aria-label="Previous tenants" disabled={page === 1 || loading} onClick={() => setPage((n) => Math.max(1, n - 1))}><ChevronLeft size={16} /></button>
          <button aria-label="Next tenants" disabled={page * pageSize >= total || loading} onClick={() => setPage((n) => n + 1)}><ChevronRight size={16} /></button>
        </div></footer>
      </section></PlatformPageSlot>
    </div></>}

    {selected && !showCreate && <PlatformPageSlot slotKey="tenant-details"><section className="tenant-panel tenant-detail tenant-page" aria-label="Tenant details">
      {developer && !mailboxReady && <div className="tenant-alert tenant-alert-warning" role="status">
        <Mail size={17} /><span>Developer mailbox <strong>{developer.email}</strong> was not created ({mailboxLabel[developer.mailboxStatus ?? 'missing'].toLowerCase()}).</span>
        <button type="button" className="tenant-button tenant-button-primary" onClick={() => void retryMailbox()} disabled={busy}>{busy ? 'Working…' : 'Retry developer mailbox'}</button>
      </div>}
      <div className="tenant-detail-tabs" role="tablist" aria-label="Tenant details sections">
        {tenantDetailTabs.map(([id,label],index)=><button type="button" key={id} role="tab"
          id={'tenant-tab-'+id} aria-controls="tenant-detail-panel" aria-selected={detailTab===id}
          tabIndex={detailTab===id?0:-1} className={detailTab===id?'active':''}
          onClick={()=>setDetailTab(id)}
          onKeyDown={event=>{
            const count=tenantDetailTabs.length;
            const next=event.key==='ArrowRight'?(index+1)%count:event.key==='ArrowLeft'?(index+count-1)%count:
              event.key==='Home'?0:event.key==='End'?count-1:-1;
            if(next<0)return;
            event.preventDefault();
            setDetailTab(tenantDetailTabs[next][0]);
            event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
          }}>{label}</button>)}
      </div>
      <div id="tenant-detail-panel" role="tabpanel" aria-labelledby={'tenant-tab-'+detailTab}>
      {detailTab === "details" && <div className="tenant-overview-grid">
        <form className="tenant-card" onSubmit={(event) => void saveTenant(event)}>
          <div className="tenant-card-heading"><h3>Organisation</h3>{!editDetails && <button type="button" className="tenant-button tenant-button-small" onClick={() => setEditDetails(true)}>Edit</button>}</div>
          {editDetails ? <>
            <label>Organisation name<input required maxLength={120} value={editing.name} onChange={(event) => setEditing((old) => ({ ...old, name: event.target.value }))} /></label>
            <label>Description<textarea rows={3} maxLength={1000} value={editing.description} onChange={(event) => setEditing((old) => ({ ...old, description: event.target.value }))} /></label>
            <div className="tenant-actions"><button type="submit" className="tenant-button tenant-button-primary" disabled={busy || !editing.name.trim()}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="tenant-button" onClick={() => {setEditing({name:selected.name,description:selected.description});setEditDetails(false);}}>Cancel</button></div>
          </> : <dl className="tenant-facts">
            <dt>Name</dt><dd>{selected.name}</dd>
            <dt>Tenant ID</dt><dd><code>{selected.tenantId}</code></dd>
            <dt>Description</dt><dd>{selected.description || <span className="tenant-muted">Not provided</span>}</dd>
            <dt>Created</dt><dd>{shortDate(selected.createdAt)}</dd>
            <dt>Last updated</dt><dd>{shortDate(selected.updatedAt)}</dd>
          </dl>}
        </form>
        <section className="tenant-card" aria-label="Access">
          <div className="tenant-card-heading"><h3>Access</h3>{statusPill(selected.status)}</div>
          <dl className="tenant-facts">
            <dt>Users</dt><dd>{usersLabel(selected)}</dd>
            <dt>Developer</dt><dd>{developer ? <>{developer.email}<br /><span className="tenant-muted">{developer.activated ? 'Activated by tenant' : 'Awaiting activation in Company Settings'}</span></> : <span className="tenant-muted">Not seeded</span>}</dd>
            <dt>Mailbox</dt><dd>{developer ? <span className={mailboxReady ? 'tenant-pill tenant-pill-active' : 'tenant-pill tenant-pill-suspended'}>{mailboxLabel[developer.mailboxStatus ?? 'active']}</span> : '—'}</dd>
            <dt>Provisioning</dt><dd>Version {selected.provisioning.version} · {shortDate(selected.provisioning.completedAt)}</dd>
          </dl>
          <p className="tenant-help">Suspended and archived tenants cannot sign in; reactivation never restores revoked sessions. Archiving keeps all data.</p>
        </section>
        <section className="tenant-card tenant-card-wide" aria-label="Retention controls">
          <div className="tenant-card-heading"><h3>Retention and legal hold</h3></div>
          <div className="tenant-retention-row">
            <label>Retain until (optional)<input aria-describedby="tenant-retention-help" type="date" value={retentionUntil} onChange={(event) => setRetentionUntil(event.target.value)} /></label>
            <label className="tenant-checkbox"><input type="checkbox" checked={legalHold} onChange={(event) => setLegalHold(event.target.checked)} /> Legal hold</label>
            <button type="button" className="tenant-button" onClick={() => void saveRetention()} disabled={busy||!retentionChanged}>Save retention</button>
          </div>
          <p id="tenant-retention-help" className="tenant-help">Leave the date blank if no retention deadline applies. Changes are audited. Nothing is ever deleted automatically.</p>
        </section>
      </div>}
      {detailTab === "users" && <TenantUsersPanel request={request} tenantId={selected.tenantId} permitted={permitted} />}{detailTab === "usage" && <TenantUsagePanel request={request} tenantId={selected.tenantId} permitted={permitted} />}{detailTab === "domains" && <TenantDomains request={request} permitted={permitted} tenantId={selected.tenantId} />}{detailTab === "seeders" && <SeederManager request={request} tenantId={selected.tenantId} />}{detailTab === "recovery" && <PlatformPageSlot slotKey="tenant-recovery"><TenantRecoveryPanel request={request} operator permitted={permitted} tenantId={selected.tenantId} /></PlatformPageSlot>}
      </div>
    </section></PlatformPageSlot>}
    {showCreate&&<div className="tenant-create-backdrop" role="presentation">
      <section className="tenant-create-dialog" role="dialog" aria-modal="true" aria-labelledby="tenant-create-title"
        onKeyDown={event=>{
          if(event.key==='Escape'){event.preventDefault();if(!busy){setShowCreate(false);setCreate(emptyCreate);setCreateKey(crypto.randomUUID());}return;}
          if(event.key!=='Tab')return;
          const controls=Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
            'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
          ));
          if(!controls.length){event.preventDefault();return;}
          const first=controls[0],last=controls[controls.length-1];
          if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
          else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
        }}>
        <form aria-label="New tenant draft" onSubmit={(event) => void createTenant(event)}>
          <div className="tenant-detail-heading"><h2 id="tenant-create-title">New tenant</h2><button type="button" className="tenant-button" disabled={busy} onClick={() => { setShowCreate(false); setCreate(emptyCreate); setCreateKey(crypto.randomUUID()); }}>Close</button></div>
          {error&&<div className="tenant-alert tenant-alert-error" role="alert"><CircleAlert size={17} /> {error}</div>}
          <div className="tenant-create-fields">{tenantCreateFieldDefinitions.map(field=><AdminPropertyControl
            key={field.key} definition={{...field,propertyKey:field.key,kind:'TEXT'}}
            value={create[field.key]??''}
            onChange={value=>{setCreateKey(crypto.randomUUID());setCreate(old=>({...old,[field.key]:value,...(field.key==='tenantId'?{tenantDeveloperEmail:value+'@unesolutions.co.uk'}:{})}));}}/>)}</div>
          <div className="tenant-help" aria-live="polite">
            {emailCheckError?<span role="alert">Developer mailbox check failed: {emailCheckError}</span>:
              emailChecking?'Checking mailbox availability…':emailCheck?
              <><strong>{emailCheck.email}</strong> — {emailCheck.available?'Available':'Already in use'}
                {!emailCheck.available&&<div>Choose a verified alternative: {emailCheck.alternatives.map(email=>
                  <button type="button" className="tenant-button" key={email}
                    onClick={()=>{setCreateKey(crypto.randomUUID());setCreate(old=>({...old,tenantDeveloperEmail:email}));}}>{email}</button>)}</div>}
              </>:create.tenantId?'Tenant ID must contain lowercase letters, numbers or hyphens (maximum 54 characters).':'Enter a tenant ID to verify developer mailbox availability.'}
          </div>
          {administratorEmailMatchesDeveloper&&<p className="tenant-help tenant-validation-error" role="alert">Initial administrator email must differ from the tenant developer email.</p>}
          <p className="tenant-help">Login domain: <strong>{emailCheck?.developerDomain??'assigned automatically'}</strong>. Creates the administrator plus a disabled developer account with its own @unesolutions.co.uk mailbox; the tenant activates it from Company Settings. Custom domains can be added later.</p>
          <div className="setup-draft-footer"><span>Unsaved tenant draft</span><button type="button" className="tenant-button" disabled={busy} onClick={() => { setShowCreate(false); setCreate(emptyCreate); setCreateKey(crypto.randomUUID()); }}>Discard</button><button type="submit" className="tenant-button tenant-button-primary" disabled={!canCreateTenant}>{busy ? 'Creating…' : 'Create tenant'}</button></div>
        </form>
      </section>
    </div>}
  </div>;
}
