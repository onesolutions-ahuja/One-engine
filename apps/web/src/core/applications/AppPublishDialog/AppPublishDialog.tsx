import { useEffect, useState } from 'react';
import { CircleAlert, Store, X } from 'lucide-react';
import './AppPublishDialog.css';

type Request = <T>(path: string, init?: RequestInit) => Promise<T>;
export type StoreEdition = 'TS' | 'GO';
type Item = { apiName: string; label: string; suggested: boolean };
type Category = 'objects' | 'objectConfigurations' | 'pages' | 'components' | 'flows' | 'permissionSets';
export type Discovery = {
  app: { apiName: string; label: string; description: string };
  published: { appExchangeApiName: string; latestVersion: number; listed: boolean; installs: number } | null;
  /** The saved App Studio version it takes (TS: live with Publish; GO: what the GO app runs), and what goes with it. */
  edition?: StoreEdition;
  liveVersion: number | null;
  /** GO listing: the number of the running GO app. */
  goVersion?: number | null;
  included: { pages: string[]; templates: string[]; missingTemplates: string[] };
  nextVersion: number;
  navigation: Array<{ type: string; apiName: string }>;
  available: Record<Category, Item[]>;
};
const CATEGORIES: Array<[Category, string, string]> = [
  ['objects', 'Objects and fields', 'Installing tenants reuse objects they already have and gain only missing fields.'],
  ['objectConfigurations', 'Page layouts and record types', 'Skipped in tenants that already have the object.'],
  ['components', 'Custom components', ''],
  ['flows', 'Flows', 'Callouts use each tenant\'s own Named Credential (for example from the WhatsApp Connector). Flows active here are activated after install.'],
  ['permissionSets', 'Permission sets', '']
];

/** Publish a tenant-built app to AppExchange so any licensed tenant can install it. */
export default function AppPublishDialog({ appApiName, edition = 'TS', request, onClose, onPublished }: {
  appApiName: string; edition?: StoreEdition; request: Request; onClose: () => void; onPublished?: () => void;
}) {
  const base = '/platform/apps/' + encodeURIComponent(appApiName) + '/publish?edition=' + edition;
  const go = edition === 'GO';
  const [data, setData] = useState<Discovery | null>(null);
  const [selected, setSelected] = useState<Record<Category, string[]>>({
    objects: [], objectConfigurations: [], pages: [], components: [], flows: [], permissionSets: [] });
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');

  useEffect(() => {
    let cancelled = false;
    request<Discovery>(base).then((found) => {
      if (cancelled) return;
      setData(found);
      setDescription(found.app.description);
      setSelected(Object.fromEntries(CATEGORIES.map(([key]) =>
        [key, found.available[key].filter((item) => item.suggested).map((item) => item.apiName)])) as Record<Category, string[]>);
    }).catch((cause: unknown) => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Unable to load app'); });
    return () => { cancelled = true; };
  }, [base, request]);

  const toggle = (key: Category, apiName: string) => setSelected((current) => ({
    ...current, [key]: current[key].includes(apiName) ? current[key].filter((x) => x !== apiName) : [...current[key], apiName] }));
  const publish = async () => {
    if (!data || busy) return;
    setBusy(true); setError(''); setResult('');
    try {
      const published = await request<{ appExchangeApiName: string; version: number; activateFlows: string[] }>(base, {
        method: 'POST', body: JSON.stringify({ version: data.nextVersion, description, ...selected, pages: [] }) });
      setResult(data.app.label + (go ? ' GO' : '') + ' version ' + published.version + ' is now on AppExchange as "' + published.appExchangeApiName
        + '". Licensed tenants can install it from Setup → AppExchange.');
      onPublished?.();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Publishing failed'); }
    finally { setBusy(false); }
  };

  return <div className="app-publish-backdrop" role="presentation">
    <section className="app-publish-dialog" role="dialog" aria-modal="true" aria-label={'Publish ' + appApiName + (go ? ' GO' : '') + ' to AppExchange'}>
      <header><h2><Store size={18} /> Publish to AppExchange</h2>
        <button type="button" className="btn btn-small" aria-label="Close" onClick={onClose}><X size={14} /></button></header>
      {!data && !error && <p role="status">Loading app metadata…</p>}
      {error && <p className="form-error" role="alert"><CircleAlert size={14} /> {error}</p>}
      {result ? <><p className="form-success" role="status">{result}</p>
        <div className="app-publish-actions"><button type="button" className="btn btn-brand" onClick={onClose}>Done</button></div></>
      : data && <>
        <p><strong>{data.app.label}{go ? ' GO' : ''}</strong> · version {data.nextVersion}
          {data.published ? ' (currently v' + data.published.latestVersion + ')' : ' (first release)'}</p>
        <p className="app-publish-help">Metadata only: credentials, records and users are never published. Installing tenants keep
          anything they already have; existing objects only gain missing fields.</p>
        <label className="form-label">Description shown in AppExchange
          <textarea className="form-control" rows={2} maxLength={4000} value={description}
            onChange={(event) => setDescription(event.target.value)} /></label>
        {data.liveVersion === null
          ? <p className="form-error" role="alert"><CircleAlert size={14} /> {go ? 'Press Publish GO in App Studio first.' : 'Publish the app in App Studio first.'}</p>
          : <p>{go ? 'Takes the GO app that runs now: GO version ' + (data.goVersion ?? data.liveVersion) + (data.goVersion && data.goVersion !== data.liveVersion
              ? ' (made from App Studio version ' + data.liveVersion + ')' : '')
            : 'Takes App Studio version ' + data.liveVersion + ' (live with Publish)'}, complete: {data.included.pages.length} pages
            and {data.included.templates.length} print templates.</p>}
        {data.included.missingTemplates.length > 0 && <p className="form-error" role="alert"><CircleAlert size={14} />
          {' '}Printed by this app but not found: {data.included.missingTemplates.join(', ')}</p>}
        <details><summary>Optional extras (nothing to tick for the app itself)</summary>
        <p className="app-publish-help">Its pages, print templates, flows and the fields they use always go along. Tick more only for something no page uses.</p>
        {CATEGORIES.map(([key, label, help]) => data.available[key].length > 0 && <fieldset key={key} className="app-publish-group">
          <legend>{label} <span>({selected[key].length} of {data.available[key].length})</span></legend>
          {help && <p className="app-publish-help">{help}</p>}
          <div className="app-publish-items">{data.available[key].map((item) => <label key={item.apiName}>
            <input type="checkbox" checked={selected[key].includes(item.apiName)} onChange={() => toggle(key, item.apiName)} />
            {item.label}{item.label !== item.apiName && <code>{item.apiName}</code>}
          </label>)}</div>
        </fieldset>)}
        </details>
        <div className="app-publish-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-brand" onClick={() => void publish()} disabled={busy || data.liveVersion === null}>
            {busy ? 'Publishing…' : 'Publish version ' + data.nextVersion}</button>
        </div>
      </>}
    </section>
  </div>;
}
