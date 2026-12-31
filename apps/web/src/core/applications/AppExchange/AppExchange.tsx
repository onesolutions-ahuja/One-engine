import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, BadgeCheck, ChevronRight, Download, LockKeyhole, PackageCheck, Puzzle, Search, ShieldCheck, X } from 'lucide-react';
import type { ConnectorApp, ConnectorFlowSummary, CommunicationPage, CredentialInput } from '../../integrations/ConnectorAppWorkspace/ConnectorAppWorkspace';
const ConnectorAppWorkspace = lazy(() => import('../../integrations/ConnectorAppWorkspace/ConnectorAppWorkspace'));
import type { NamedCredentialMetadata } from '../../metadata/Definitions/metadata';
import {useModalAccessibility} from '../../accessibility/Modal/useModalAccessibility';
import {PlatformPageSlot} from '../../platform/Workspace/PlatformPageSlot';

/** Server preview of installing a published AppExchange app into this tenant. */
export type AppInstallPreview = { packaged: false } | {
  packaged: true; version: number; upToDate: boolean; canInstall: boolean;
  /** The app was edited in this workspace: store updates would replace that work. */
  locked?: boolean;
  create: Record<'objects'|'pages'|'components'|'flows'|'permissionSets', string[]>;
  reused: Array<{type: string; apiName: string}>; addedFields: string[];
  missingDependencies: Array<{type: string; apiName: string}>;
  conflicts: Array<{type: string; apiName: string; reason: string}>;
  activateFlows: string[];
  /** Connectors and HTTP callouts this app uses, found when it was published. */
  prerequisites?: AppPrerequisiteStatus[];
};
export type AppPrerequisiteStatus = {
  kind: 'connector'|'callout'; label: string; name: string; optional: boolean;
  status: 'connected'|'needs-keys'|'will-install'|'needs-licence'|'optional-missing'|'missing';
  blocking: boolean; message: string; appApi?: string;
};
const prerequisiteTone: Record<AppPrerequisiteStatus['status'], string> = {
  'connected': 'Connected', 'needs-keys': 'Keys needed', 'will-install': 'Installs with app',
  'needs-licence': 'Licence needed', 'optional-missing': 'Optional', 'missing': 'Set up first'
};
const plural = (count: number, word: string) => count + ' ' + word + (count === 1 ? '' : 's');

export type StoreEdition = 'TS' | 'GO';
/** One card: an app with a TS and a GO listing has two, with the same app key. */
export const cardKey = (app: Pick<ConnectorApp, 'AppKey__c' | 'Edition__c'>) => app.AppKey__c + (app.Edition__c ? '/' + app.Edition__c : '');

type Props = {
  credentials: NamedCredentialMetadata[];
  flows: ConnectorFlowSummary[];
  canManageCredentials: boolean;
  canView: boolean;
  canManageSecrets: boolean;
  canInstall: boolean;
  canManageFlows: boolean;
  encryptionReady: boolean | null;
  loadApps: () => Promise<ConnectorApp[]>;
  executeLifecycleFlow: (flowName: string, appKey: string) => Promise<void>;
  /** edition: which listing of the app, its TS or its GO version (an app can have both). */
  installApp: (appKey: string, edition?: StoreEdition) => Promise<unknown>;
  previewInstall?: (appKey: string, edition?: StoreEdition) => Promise<AppInstallPreview>;
  /** Opens the installed app; false when it is not live. */
  openApp?: (appKey: string, edition?: StoreEdition) => Promise<boolean>;
  uninstallApp: (appKey: string, edition?: StoreEdition) => Promise<void>;
  grantLicence: (appKey: string) => Promise<void>;
  canManageLicences: boolean;
  onSave: (value: CredentialInput) => Promise<{credential: NamedCredentialMetadata; webhookVerifyToken?: string}>;
  onDelete: (id: string) => Promise<void>;
  onTest?: (id: string, path?: string) => Promise<{connected:boolean;status?:number;message:string}>;
  registerRevolutWebhook?: (credentialId:string)=>Promise<{callbackUrl:string}>;
  loadHistory: (objectName: string, field: string, source: string, offset: number, search: string) => Promise<CommunicationPage>;
  onOpenRecord: (objectName: string, id: string) => void;
  onOpenFlow: (apiName: string) => void;
};

export default function AppExchange(props: Props) {
  const [apps, setApps] = useState<ConnectorApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All apps');
  const [view, setView] = useState<'discover'|'installed'>('discover');
  const [selected, setSelected] = useState<string | null>(null);
  const [openedKey, setOpenedKey] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  /** The app whose Uninstall was pressed once: the box asks before it does it. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [running, setRunning] = useState('');
  /** The app just installed: the box stays open and says so. */
  const [done, setDone] = useState<{key: string; live: boolean} | null>(null);
  const busyRef = useRef(false);
  const [preview, setPreview] = useState<{key: string; value?: AppInstallPreview; error?: string} | null>(null);

  const refresh = useCallback(async () => {
    const rows = await props.loadApps();
    setApps(rows);
  }, [props.loadApps]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    void props.loadApps().then((rows) => { if (active) setApps(rows); })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : 'Cannot load AppExchange metadata'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [props.loadApps]);
  const categories = useMemo(() => ['All apps', ...Array.from(new Set(apps.map((app) => app.Category__c || 'Applications')))], [apps]);
  const visible = useMemo(() => apps.filter((app) =>
    (view === 'discover' || app.Installed__c) &&
    (category === 'All apps' || (app.Category__c || 'Applications') === category) &&
    (app.Name + ' ' + (app.Description__c || '') + ' ' + (app.Category__c || '')).toLowerCase().includes(query.trim().toLowerCase())
  ), [apps, view, category, query]);
  const installed = apps.filter((app) => app.Installed__c).length;
  const details = selected ? apps.find((app) => cardKey(app) === selected) : undefined;
  const detailFocus=useRef<HTMLElement>(null);
  // Closing the box never stops an install, so it stays open and shows the result.
  const closeDetails=useCallback(()=>{if(busyRef.current)return;setSelected(null);setDone(null);setError('');setConfirming(null);},[]);
  useModalAccessibility(Boolean(details),detailFocus,closeDetails);
  const opened = openedKey ? apps.find((app) => cardKey(app) === openedKey) : undefined;
  const previewKey = details && details.AppType__c !== 'ConnectorApp' && props.previewInstall
    && (!details.Installed__c || (details.PackageVersion__c ?? 0) > (details.InstalledPackageVersion__c ?? 0))
    ? cardKey(details) : null;
  const previewApp = previewKey ? details : undefined;
  const previewAppKey = previewApp?.AppKey__c, previewEdition = previewApp?.Edition__c;
  useEffect(() => {
    if (!previewKey || !previewAppKey || !props.previewInstall) { setPreview(null); return; }
    let active = true;
    setPreview({key: previewKey});
    props.previewInstall(previewAppKey, previewEdition).then((value) => { if (active) setPreview({key: previewKey, value}); })
      .catch((reason: unknown) => { if (active) setPreview({key: previewKey, error: reason instanceof Error ? reason.message : 'Unable to preview install'}); });
    return () => { active = false; };
  }, [previewKey, previewAppKey, previewEdition, props.previewInstall]);
  const plan = preview?.key === previewKey ? preview?.value : undefined;
  const blocked = !!plan && plan.packaged && !plan.canInstall;

  const action = async (app: ConnectorApp, operation: 'install'|'trial'|'uninstall'|'grant-install') => {
    if (busy) return;
    setBusy(true); busyRef.current = true; setConfirming(null); setRunning(operation === 'uninstall' ? 'Uninstalling…' : 'Installing…'); setError(''); setNotice(''); setDone(null);
    const installing = operation === 'install' || operation === 'grant-install';
    const report = (result: unknown) => {
      const value = result as {publishWarning?: string; flowWarnings?: string[]; skippedFields?: string[]; keptTemplates?: string[]; installedConnectors?: string[]; needsKeys?: string[]} | undefined;
      const parts: string[] = [];
      const warnings = value?.flowWarnings ?? [];
      const connectors = value?.installedConnectors ?? [];
      const keys = [...connectors, ...(value?.needsKeys ?? []).filter((name) => !connectors.includes(name))];
      if (connectors.length) parts.push('Also installed ' + connectors.join(', ') + '.');
      if (keys.length) parts.push('Enter the keys for ' + keys.join(', ') + ' to turn those features on: connectors in App Exchange, HTTP callouts in Setup → Named Credentials.');
      if (warnings.length) parts.push('Some flows stayed inactive: ' + warnings.join('; '));
      if (value?.skippedFields?.length) parts.push('Some calculated fields were left out: ' + value.skippedFields.join('; '));
      if (value?.keptTemplates?.length) parts.push('Your own print templates were kept: ' + value.keptTemplates.join(', ') + '.');
      if (value?.publishWarning) parts.push('It is not live yet. Use ' + (app.Edition__c === 'TS' ? 'Publish' : 'Publish GO') + ' in App Studio: ' + value.publishWarning);
      if (parts.length) setNotice(parts.join(' '));
      setDone({key: cardKey(app), live: app.AppType__c !== 'ConnectorApp' && !value?.publishWarning});
    };
    try {
      if (operation === 'install') {
        if (app.LicenceStatus__c !== 'ACTIVE') throw new Error('An active app licence is required before installation');
        report(await props.installApp(app.AppKey__c, app.Edition__c));
      } else if (operation === 'grant-install') {
        if (!props.canManageLicences || !props.canInstall) throw new Error('Licence management permission required');
        await props.grantLicence(app.AppKey__c);
        report(await props.installApp(app.AppKey__c, app.Edition__c));
      } else if (operation === 'uninstall') {
        await props.uninstallApp(app.AppKey__c, app.Edition__c);
      } else {
        if (!app.TrialFlow__c) throw new Error('No trial activation Flow is configured for this app');
        await props.executeLifecycleFlow(app.TrialFlow__c, app.AppKey__c);
      }
      await refresh();
      if (!installing) setSelected(null);
      if (operation === 'uninstall') { setOpenedKey(null); setNotice(app.Name + ' is uninstalled. Its objects, fields and records are kept.'); }
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'Unable to complete application lifecycle');
    } finally { setBusy(false); busyRef.current = false; }
  };

  const uninstallFromCard = (app: ConnectorApp) => {
    if (busy || !props.canInstall || !app.Installed__c || app.Own__c) return;
    // Asked in the page's own box: a browser that blocks pop-up questions would do nothing at all.
    setError(''); setDone(null); setSelected(cardKey(app)); setConfirming(cardKey(app));
  };

  if (opened) return <Suspense fallback={<div role="status">Loading connector settings…</div>}><ConnectorAppWorkspace app={opened}
    credentials={props.credentials} flows={props.flows} canManageCredentials={props.canManageCredentials}
    canView={props.canView} canManageSecrets={props.canManageSecrets}
    canInstall={props.canInstall}
    canManageFlows={props.canManageFlows} encryptionReady={props.encryptionReady}
    onSave={props.onSave} onDelete={props.onDelete} onTest={props.onTest}
    registerRevolutWebhook={props.registerRevolutWebhook}
    loadHistory={props.loadHistory} onOpenRecord={props.onOpenRecord} onOpenFlow={props.onOpenFlow}
    onLifecycle={(app, operation) => action(app, operation)}
    onBack={() => {setOpenedKey(null);void refresh().catch(()=>{});}}/></Suspense>;

  return <div className="app-exchange">
    <div className="exchange-topline">
      <div className="exchange-breadcrumb"><span>Setup</span><ChevronRight size={13}/><strong>AppExchange</strong></div>
      <span className="exchange-preview-label"><BadgeCheck size={13}/> Tenant-scoped metadata</span>
    </div>
    <PlatformPageSlot slotKey="marketplace-search"><section className="exchange-hero">
      <div className="exchange-hero-copy">
        <div className="exchange-eyebrow"><Puzzle size={13}/> APP MARKETPLACE</div>
        <h1>Discover applications and connectors</h1>
        <p>Install only the applications your tenant needs. App code remains shared; tenant metadata and installation status are stored in SQL.</p>
        <PlatformPageSlot slotKey="field-marketplaceSearch"><label className="exchange-search"><Search size={17}/>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search apps and connectors" aria-label="Search AppExchange"/>
          {query && <button onClick={() => setQuery('')} aria-label="Clear search"><X size={14}/></button>}
        </label></PlatformPageSlot>
      </div>
    </section></PlatformPageSlot>
    <div className="exchange-content">
      {error && !details && <div className="records-message" role="alert">{error}</div>}
      {notice && !details && <div className="records-message" role="status">{notice}</div>}
      <PlatformPageSlot slotKey="marketplace-filters"><div className="exchange-tabs" role="tablist" aria-label="Marketplace views">
        {(['discover','installed'] as const).map(tab=><button key={tab} type="button" role="tab"
          id={'exchange-tab-'+tab} aria-controls="exchange-panel" aria-selected={view===tab}
          tabIndex={view===tab?0:-1} className={view===tab?'active':''} onClick={()=>setView(tab)}
          onKeyDown={event=>{
            const next=event.key==='Home'?'discover':event.key==='End'?'installed':
              event.key==='ArrowLeft'||event.key==='ArrowRight'?(tab==='discover'?'installed':'discover'):null;
            if(!next)return;
            event.preventDefault();
            setView(next);
            document.getElementById('exchange-tab-'+next)?.focus();
          }}>{tab==='discover'?'Discover apps':<>Installed apps <span aria-live="polite">{loading?'Loading…':error?'Unavailable':installed}</span></>}</button>)}
      </div>
      </PlatformPageSlot>
      <div id="exchange-panel" role="tabpanel" aria-labelledby={'exchange-tab-'+view}>
      <div className="exchange-section-heading"><div><h2>{view === 'installed' ? 'Installed packages' : 'Available packages'}</h2>
        <p>Published package versions, installation status and licences come from tenant-scoped SQL metadata.</p></div>
        <div className="exchange-trust-note"><ShieldCheck size={16}/> Permission-aware setup</div>
      </div>
      <div className="exchange-category-row" aria-label="Filter by category">
        {categories.map((name) => <button type="button" key={name} aria-pressed={category===name} className={category === name ? 'active' : ''} onClick={() => setCategory(name)}>{name}</button>)}
      </div>
      {loading && <div role="status" className="records-loading">Loading app metadata…</div>}
      <PlatformPageSlot slotKey="marketplace-catalog"><div className="exchange-app-grid">
        {visible.map((app) => <article className="exchange-app-card" key={cardKey(app)}>
          <div className="exchange-card-top">
            <span className="exchange-app-mark teal"><Puzzle size={23}/></span>
            <span className={app.Installed__c ? 'exchange-installed-tag' : 'exchange-price'}>{app.Installed__c ? 'Installed' : app.AppType__c === 'ConnectorApp' ? 'Connector App' : 'Application'}</span>
          </div>
          <button type="button" className="exchange-card-info" aria-label={'View '+app.Name} onClick={() => setSelected(cardKey(app))}>
            <strong>{app.Name}</strong><span>{app.AppType__c === 'ConnectorApp' ? 'Tenant connector' : app.Edition__c === 'GO' ? 'GO version' : app.Edition__c === 'TS' ? 'TS version' : 'Tenant application'} <BadgeCheck size={12} aria-hidden="true"/></span>
            <p>{app.Description__c || 'Metadata-driven application package'}</p>
          </button>
          <div className="exchange-card-meta"><span>{app.Category__c || 'Applications'}</span>
            <span>{app.LicenceStatus__c === 'ACTIVE' ? 'Licence active' : 'Licence required'}{app.PackageVersion__c ? ' · v'+app.PackageVersion__c : ' · Version unavailable'}</span></div>
          <div className="exchange-card-footer">
            {app.Installed__c
              ? <div className="toolbar-actions">
                  <button type="button" className="btn btn-small btn-brand" aria-label={'Details for '+app.Name} disabled={busy} onClick={() => setSelected(cardKey(app))}>
                    {app.PackageVersion__c && app.PackageVersion__c > (app.InstalledPackageVersion__c ?? 0)
                      ? 'Update available' : 'Details'} <ArrowRight size={13}/></button>
                  {!app.Own__c && <button className="btn btn-small btn-danger" disabled={busy || !props.canInstall}
                    aria-label={'Uninstall ' + app.Name} title={!props.canInstall ? 'App installation permission required' : undefined}
                    onClick={() => uninstallFromCard(app)}>
                    Uninstall
                  </button>}
                </div>
              : <button type="button" className="btn btn-brand btn-small" aria-label={'Details for '+app.Name} onClick={() => setSelected(cardKey(app))}>Details <Download size={13}/></button>}
          </div>
        </article>)}
      </div>
      </PlatformPageSlot>
      {!loading && !visible.length && <div className="exchange-empty" role="status"><strong>No matching apps.</strong>
        <p>Check metadata permissions or adjust search filters.</p></div>}
      </div>
      <div className="exchange-safe-note"><LockKeyhole size={15}/> Uninstall deactivates package resources while preserving saved credentials and tenant records.</div>
    </div>
    {details && <PlatformPageSlot slotKey="marketplace-details"><div className="exchange-backdrop" role="presentation" onMouseDown={(event) => {if (event.target === event.currentTarget) closeDetails();}}>
      <section ref={detailFocus} tabIndex={-1} className="exchange-detail" role="dialog" aria-modal="true" aria-labelledby="app-detail-title">
        <button className="exchange-close" aria-label="Close" disabled={busy} onClick={closeDetails}><X size={18}/></button>
        <div className="exchange-detail-head"><span className="exchange-app-mark green"><Puzzle size={25}/></span>
          <div><div className="exchange-detail-category">{details.Category__c || 'Applications'}</div>
            <h2 id="app-detail-title">{details.Name}</h2><div className="exchange-detail-publisher">Configured through metadata and Flows</div></div></div>
        <p className="exchange-detail-description">{details.Description__c}</p>
        {done?.key === cardKey(details) && !busy && <div className="exchange-result is-done" role="status">
          <strong>{details.Name} is installed{done.live ? ' and live' : ''}.</strong>{notice && <p>{notice}</p>}</div>}
        {busy && <div className="exchange-result" role="status"><strong>{running}</strong>
          <p>Keep this page open; the result shows here.</p></div>}
        {confirming === cardKey(details) && !busy && <div className="exchange-result is-failed" role="alert">
          <strong>Uninstall {details.Name}?</strong>
          <p>It leaves the Apps menu and nobody can open it. Objects, fields and records are kept, and you can install it again.</p></div>}
        {error && <div className="exchange-result is-failed" role="alert"><strong>Not completed.</strong><p>{error}</p></div>}
        {previewKey && !busy && !done && !confirming && <div className="exchange-install-plan" aria-live="polite">
          <h3>What installing adds</h3>
          {!preview?.value && !preview?.error && <p role="status">Checking your workspace…</p>}
          {preview?.error && <p role="alert">{preview.error}</p>}
          {plan?.packaged && plan.locked && <p role="alert">Updates are locked: this app was edited in your workspace, and an update would replace your changes.</p>}
          {plan?.packaged && plan.upToDate && <p>Metadata is already up to date; this refreshes the app's navigation.</p>}
          {plan?.packaged && !plan.upToDate && <p>{[
            plan.create.pages.length > 0 && plural(plan.create.pages.length, 'page'),
            plan.create.objects.length > 0 && plural(plan.create.objects.length, 'new object'),
            plan.addedFields.length > 0 && plural(plan.addedFields.length, 'field'),
            plan.create.flows.length > 0 && plural(plan.create.flows.length, 'flow'),
            plan.create.permissionSets.length > 0 && plural(plan.create.permissionSets.length, 'permission set')
          ].filter(Boolean).join(' · ') || 'Nothing new to add'}. Your existing data is kept.</p>}
          {plan?.packaged && !plan.upToDate && <details className="exchange-plan-more"><summary>Show everything</summary><ul>
            {plan.create.objects.length > 0 && <li>New objects: {plan.create.objects.join(', ')}</li>}
            {plan.create.permissionSets.length > 0 && <li>Permission sets: {plan.create.permissionSets.join(', ')}</li>}
            {plan.activateFlows.length > 0 && <li>{plural(plan.activateFlows.length, 'flow')} switched on after install</li>}
            {plan.reused.length > 0 && <li>Already here, kept: {[...new Set(plan.reused.map((item) => item.apiName))].join(', ')}</li>}
          </ul></details>}
          {plan?.packaged && (plan.prerequisites?.length ?? 0) > 0 && <div className="exchange-prerequisites">
            <h3>Connections this app uses</h3>
            <ul>{plan.prerequisites!.map((item: AppPrerequisiteStatus) => <li key={item.kind + item.name}
              className={'exchange-prerequisite is-' + item.status} role={item.blocking ? 'alert' : undefined}>
              <strong>{item.label}</strong> <span className="exchange-prerequisite-tag">
                {prerequisiteTone[item.status]}{item.optional ? '' : ' · required'}</span>
              <div>{item.message}</div></li>)}</ul>
          </div>}
          {plan?.packaged && plan.missingDependencies.filter((item) => !(item.type === 'named-credential'
            && plan.prerequisites?.some((need: AppPrerequisiteStatus) => need.name.toLowerCase() === item.apiName.toLowerCase()))).length > 0 &&
            <div className="form-error" role="alert"><strong>Set up first:</strong><ul>
            {plan.missingDependencies.filter((item) => !(item.type === 'named-credential'
              && plan.prerequisites?.some((need: AppPrerequisiteStatus) => need.name.toLowerCase() === item.apiName.toLowerCase())))
              .map((item) => <li key={item.type + item.apiName}>{item.type === 'named-credential'
              ? 'Named Credential "' + item.apiName + '" (install the matching connector, e.g. WhatsApp Connector, and enter your own credentials)'
              : item.type + ' ' + item.apiName}</li>)}</ul></div>}
          {plan?.packaged && plan.conflicts.length > 0 && <div className="form-error" role="alert"><strong>Cannot install yet:</strong><ul>
            {plan.conflicts.map((item) => <li key={item.type + item.apiName}>{item.apiName}: {item.reason}</li>)}</ul></div>}
        </div>}
        <div className="exchange-detail-footer"><span><PackageCheck size={14}/> {details.AppType__c === 'ConnectorApp' ? 'Connector App' : 'Application'}</span>
          {confirming === cardKey(details) && !busy
            ? <><button type="button" className="btn" onClick={() => setConfirming(null)}>Cancel</button>
                <button type="button" className="btn btn-danger" disabled={!props.canInstall}
                  onClick={() => void action(details,'uninstall')}>Yes, uninstall</button></>
            : details.Installed__c
            ? <>
                {!details.Own__c && <button type="button" className="btn btn-danger" disabled={busy || !props.canInstall}
                  title={!props.canInstall ? 'App installation permission required' : undefined}
                  onClick={() => uninstallFromCard(details)}>Uninstall</button>}
                {details.PackageVersion__c && details.PackageVersion__c > (details.InstalledPackageVersion__c ?? 0) &&
                  <button className="btn btn-brand" disabled={busy || blocked || !props.canInstall || details.LicenceStatus__c !== 'ACTIVE'}
                    onClick={() => void action(details,'install')}>{busy ? 'Updating…' : 'Update package'}</button>}
                {details.AppType__c === 'ConnectorApp'
                  ? <button className="btn btn-brand" onClick={() => {setOpenedKey(cardKey(details));setSelected(null);}}>Configure connector</button>
                  : <button className="btn btn-brand" disabled={busy || !props.openApp}
                      onClick={() => void props.openApp?.(details.AppKey__c, details.Edition__c).then((opened) => {
                        if (!opened) setError('This app is not live yet. Open it in App Studio and use ' + (details.Edition__c === 'TS' ? 'Publish.' : 'Publish GO.')); })}>Open app <ArrowRight size={14}/></button>}
              </>
            : <button className="btn btn-brand" disabled={busy || blocked || (!!previewKey && !preview?.value && !preview?.error) || !props.canInstall ||
                (details.LicenceStatus__c !== 'ACTIVE' && !props.canManageLicences)}
                onClick={() => void action(details,details.LicenceStatus__c === 'ACTIVE' ? 'install' : 'grant-install')}>
                {busy ? 'Installing…' : details.LicenceStatus__c === 'ACTIVE'
                  ? (plan?.packaged && plan.prerequisites?.some((item) => item.kind === 'connector' && item.status === 'will-install') ? 'Install both' : error ? 'Try again' : 'Install')
                  : props.canManageLicences ? 'Grant licence & install' : 'Licence required'} <ArrowRight size={14}/></button>}
        </div>
      </section>
    </div></PlatformPageSlot>}
  </div>;
}

