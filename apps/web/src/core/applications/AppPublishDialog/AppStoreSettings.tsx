import { useCallback, useEffect, useState } from 'react';
import { Eye, EyeOff, Store, Trash2 } from 'lucide-react';
import AppPublishDialog, { type Discovery, type StoreEdition } from './AppPublishDialog';

type Request = <T>(path: string, init?: RequestInit) => Promise<T>;

/** App Settings → AppExchange (OneEngine only). An app can have two listings, each published by itself:
 * its TS version (Publish) and its GO version (Publish GO). */
export default function AppStoreSettings(props: { appApiName: string; request: Request }) {
  return <><StoreListing {...props} edition="TS"/><StoreListing {...props} edition="GO"/></>;
}

/** One listing: put it on the store, hide it, or delete it from the store. Tenants that installed it
 * keep their copy whatever is done here. */
function StoreListing({ appApiName, edition, request }: { appApiName: string; edition: StoreEdition; request: Request }) {
  const base = '/platform/apps/' + encodeURIComponent(appApiName) + '/publish';
  const query = '?edition=' + edition;
  const [store, setStore] = useState<Discovery['published'] | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(() => request<Discovery>(base + query).then(found => { setStore(found.published); setError(''); })
    .catch((cause: unknown) => { setStore(undefined); setError(cause instanceof Error ? cause.message : 'Store details could not be loaded'); }),
  [base, query, request]);
  useEffect(() => { void load(); }, [load]);
  const run = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await work(); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Something went wrong. Try again.'); }
    finally { setBusy(false); setConfirming(false); }
  };
  // An app installed from the store is not this tenant's to publish.
  if (error.startsWith('App not found')) return null;
  return <div className="app-store-settings" aria-label={'AppExchange, ' + edition + ' version'}>
    <p className="permission-help" role="status"><strong>{edition} version</strong> · {store === undefined ? (error ? '' : 'Checking AppExchange…')
      : store === null ? 'Not on AppExchange.'
        : (store.listed ? 'On AppExchange' : 'Hidden from AppExchange') + ' · version ' + store.latestVersion
          + ' · installed by ' + store.installs + (store.installs === 1 ? ' tenant' : ' tenants')}</p>
    {store !== undefined && <div className="toolbar-actions">
      <button className="btn" type="button" disabled={busy} onClick={() => setOpen(true)}>
        <Store size={14}/> {store ? 'Publish new version' : 'List on AppExchange'}</button>
      {store && <button className="btn" type="button" disabled={busy}
        onClick={() => void run(() => request(base + '/listing' + query, { method: 'PUT', body: JSON.stringify({ listed: !store.listed }) }))}>
        {store.listed ? <><EyeOff size={14}/> Hide</> : <><Eye size={14}/> Show</>}</button>}
      {store && (confirming
        ? <><button className="btn btn-destructive" type="button" disabled={busy}
            onClick={() => void run(() => request(base + query, { method: 'DELETE' }))}>Yes, delete from store</button>
          <button className="btn" type="button" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button></>
        : <button className="btn" type="button" disabled={busy} onClick={() => setConfirming(true)}>
            <Trash2 size={14}/> Delete from store</button>)}
    </div>}
    {confirming && <p className="permission-help">Tenants that installed it keep their copy.</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {open && <AppPublishDialog appApiName={appApiName} edition={edition} request={request} onClose={() => setOpen(false)} onPublished={() => void load()}/>}
  </div>;
}
