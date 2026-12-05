import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { FileJson, FolderDown, Pencil, Plus, Settings2, Trash2, X } from 'lucide-react';
import type { LightningAppMetadata, LightningPageMetadata } from '../../metadata/Definitions/metadata';
import { generateMetadataApiName, suggestMetadataApiName } from '../../metadata/Definitions/metadataApiNames';
import { appPagesOf } from '../../builders/PageBuilder/editor/canvas/AppPageBar';
import { listAppVersions } from '../../builders/PageBuilder/editor/management/appVersions';
import './AppStudio.css';

type Request = <T>(path: string, init?: RequestInit) => Promise<T>;

/** Save a downloaded file (the code JSON, or the plain-app .zip). */
function saveFile(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = fileName;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
type Dialog = { kind: 'new' } | { kind: 'rename'; app: LightningAppMetadata } | { kind: 'delete'; app: LightningAppMetadata } | null;

/**
 * App Studio: every app the tenant builds. Create an app (it starts with a Home page and opens in
 * the builder), open it, rename it, change its settings or delete it. Pages are designed inside
 * the app in the builder; Save makes a version of the whole app and Publish makes one version live.
 */
export default function AppStudio({ apps, pages, request, onOpen, onCreate, onRename, onDelete, onSettings }: {
  apps: readonly LightningAppMetadata[];
  pages: readonly LightningPageMetadata[];
  request: Request;
  onOpen: (app: LightningAppMetadata) => void | Promise<void>;
  onCreate: (label: string, apiName: string) => Promise<LightningAppMetadata | undefined>;
  onRename: (app: LightningAppMetadata, label: string) => Promise<void>;
  onDelete: (app: LightningAppMetadata) => Promise<void>;
  onSettings: (app: LightningAppMetadata) => void;
}) {
  const studioApps = useMemo(() => apps
    .filter(app => (app as { appType?: string }).appType !== 'ConnectorApp')
    .slice().sort((a, b) => a.label.localeCompare(b.label)), [apps]);
  const [live, setLive] = useState<Record<string, number | null>>({});
  const [dialog, setDialog] = useState<Dialog>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Which app is downloading itself as a plain React app.
  const [exporting, setExporting] = useState('');
  const downloadApp = async (app: LightningAppMetadata) => {
    if (exporting) return;
    setExporting(app.apiName); setError('');
    try {
      // The zip route answers JSON in the browser (its token travels in a header).
      const answer = await request<{ fileName: string; base64: string; issues?: string[] }>(
        '/metadata/apps/' + encodeURIComponent(app.apiName) + '/code-export/zip?format=base64',
        { method: 'POST' });
      const bytes = Uint8Array.from(atob(answer.base64), character => character.charCodeAt(0));
      saveFile(new Blob([bytes], { type: 'application/zip' }), answer.fileName);
      if (answer.issues?.length)
        setError('Downloaded with ' + answer.issues.length + ' issue(s): see issues.json in the zip.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The app could not be downloaded');
    } finally { setExporting(''); }
  };

  // Which version of each app is live (null: never published).
  useEffect(() => {
    let active = true;
    for (const app of studioApps) {
      if (app.apiName in live) continue;
      listAppVersions(request, app.apiName)
        .then(rows => { if (active) setLive(current => ({ ...current, [app.apiName]: rows.find(row => row.published)?.version ?? null })); })
        .catch(() => { if (active) setLive(current => ({ ...current, [app.apiName]: null })); });
    }
    return () => { active = false; };
  }, [studioApps, request]); // eslint-disable-line react-hooks/exhaustive-deps

  const newApiName = suggestMetadataApiName(generateMetadataApiName(name), apps.map(app => app.apiName));
  const open = (next: Dialog) => {
    setError(''); setDialog(next);
    setName(next?.kind === 'rename' ? next.app.label : '');
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!dialog || busy) return;
    const label = name.trim();
    setBusy(true); setError('');
    try {
      if (dialog.kind === 'new') {
        if (!label || !newApiName) { setError('Give the app a name that starts with a letter'); return; }
        const created = await onCreate(label, newApiName);
        setDialog(null);
        if (created) await onOpen(created);
      } else if (dialog.kind === 'rename') {
        if (!label) { setError('Give the app a name'); return; }
        if (label !== dialog.app.label) await onRename(dialog.app, label);
        setDialog(null);
      } else {
        if (label !== dialog.app.label) { setError('Type the app name exactly to delete it'); return; }
        await onDelete(dialog.app);
        setDialog(null);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Something went wrong. Try again.');
    } finally { setBusy(false); }
  };

  /** Download this tenant's published page code of the app as one JSON file (to check converter output). */
  const downloadCode = async (app: LightningAppMetadata) => {
    try {
      // { rows, printTemplates, missingPrintTemplates }: the templates the app PRINTs travel with it.
      const answer = await request<{ rows?: unknown[]; missingPrintTemplates?: string[] }>(
        '/metadata/apps/' + encodeURIComponent(app.apiName) + '/code-export');
      const rows = Array.isArray(answer) ? answer : answer.rows ?? [];
      if (!rows.length) { window.alert('No published code for ' + app.label + ' yet. Publish the app first.'); return; }
      const url = URL.createObjectURL(new Blob([JSON.stringify(answer, null, 1)], { type: 'application/json' }));
      const link = Object.assign(document.createElement('a'), { href: url, download: app.apiName + '-code.json' });
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Download failed');
    }
  };
  return <section className="app-studio" aria-labelledby="app-studio-title">
    <header className="app-studio-head">
      <div>
        <h1 id="app-studio-title">App Studio</h1>
        <p>Design every page of an app in one place. Save keeps a version of the whole app; Publish makes it live.</p>
      </div>
      <button type="button" className="app-studio-new" onClick={() => open({ kind: 'new' })}><Plus size={16} aria-hidden="true" />New app</button>
    </header>

    {error && !dialog && <p className="form-error" role="alert" style={{ padding: '0 24px' }}>{error}</p>}

    {!studioApps.length ? <div className="app-studio-empty">
      <h2>No apps yet</h2>
      <p>Create your first app. It starts with a Home page and opens straight in the builder.</p>
      <button type="button" className="app-studio-new" onClick={() => open({ kind: 'new' })}><Plus size={16} aria-hidden="true" />New app</button>
    </div> : <ul className="app-studio-grid">
      {studioApps.map(app => {
        const appPages = appPagesOf(app, pages);
        const start = app.homePageApiName || app.navigationPageApiNames?.[0] || '';
        const shown = appPages.slice(0, 10);
        const version = live[app.apiName];
        return <li key={app.apiName} className="app-studio-app" style={{ ['--app-colour' as string]: app.brandColor || '#2453d6' }}>
          <button type="button" className="app-studio-open" onClick={() => void onOpen(app)}
            aria-label={'Open ' + app.label + ' in the builder'}>
            <span className="app-studio-name">{app.label}</span>
            <span className="app-studio-pages" aria-hidden="true">
              {shown.map(item => <span key={item.apiName} title={item.label}
                className={'app-studio-page' + (item.apiName === start ? ' is-start' : '') + (item.pageType === 'In-Screen Page' ? ' is-popup' : '')} />)}
              {appPages.length > shown.length && <span className="app-studio-more">+{appPages.length - shown.length}</span>}
            </span>
            <span className="app-studio-facts">
              <span>{appPages.length} {appPages.length === 1 ? 'page' : 'pages'}</span>
              <span className={'app-studio-state' + (version ? ' is-live' : '')}>
                {version === undefined ? 'Checking…' : version ? 'Live: version ' + version : 'Not published'}</span>
            </span>
          </button>
          <div className="app-studio-tools">
            <button type="button" onClick={() => void downloadApp(app)} disabled={Boolean(exporting)}
              aria-label={'Download the app as a plain React app: ' + app.label}
              title="Download the app as a plain React + TypeScript app (.zip)"><FolderDown size={15} /></button>
            <button type="button" onClick={() => open({ kind: 'rename', app })} aria-label={'Rename ' + app.label} title="Rename"><Pencil size={15} /></button>
            <button type="button" onClick={() => void downloadCode(app)} aria-label={'Download code of ' + app.label} title="Download code (JSON)"><FileJson size={15} /></button>
            <button type="button" onClick={() => onSettings(app)} aria-label={'Settings of ' + app.label} title="Settings (menu, colours, lock screen)"><Settings2 size={15} /></button>
            <button type="button" className="is-danger" onClick={() => open({ kind: 'delete', app })} aria-label={'Delete ' + app.label} title="Delete"><Trash2 size={15} /></button>
          </div>
        </li>;
      })}
    </ul>}

    {dialog && <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setDialog(null); }}>
      <form className="modal app-studio-dialog" role="dialog" aria-modal="true" aria-labelledby="app-studio-dialog-title" onSubmit={submit}>
        <button type="button" className="app-studio-dialog-close" aria-label="Close" onClick={() => setDialog(null)} disabled={busy}><X size={16} /></button>
        <h2 id="app-studio-dialog-title">{dialog.kind === 'new' ? 'New app' : dialog.kind === 'rename' ? 'Rename app' : 'Delete ' + dialog.app.label + '?'}</h2>
        {dialog.kind === 'delete'
          ? <p>The app and its pages are removed from use. Users can no longer open it. Type <strong>{dialog.app.label}</strong> to confirm.</p>
          : dialog.kind === 'rename'
            ? <p>Only the name changes. The app keeps its API name <code>{dialog.app.apiName}</code>, so links keep working.</p>
            : <p>It starts with a Home page and opens in the builder.</p>}
        <label className="app-studio-field">
          <span>{dialog.kind === 'delete' ? 'App name' : 'Name'}</span>
          <input autoFocus required maxLength={200} value={name} onChange={event => setName(event.target.value)}
            placeholder={dialog.kind === 'new' ? 'e.g. Smart Till' : ''} />
        </label>
        {dialog.kind === 'new' && name.trim() && <small className="app-studio-api">API name: <code>{newApiName || '—'}</code></small>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="app-studio-dialog-actions">
          <button type="button" className="btn" onClick={() => setDialog(null)} disabled={busy}>Cancel</button>
          <button type="submit" className={'btn ' + (dialog.kind === 'delete' ? 'btn-destructive' : 'btn-brand')}
            disabled={busy || (dialog.kind === 'delete' && name.trim() !== dialog.app.label)}>
            {busy ? 'Working…' : dialog.kind === 'new' ? 'Create and open' : dialog.kind === 'rename' ? 'Rename' : 'Delete app'}</button>
        </div>
      </form>
    </div>}
  </section>;
}
