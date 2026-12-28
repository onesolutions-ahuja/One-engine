import { useEffect, useState } from 'react';
import { ApiRequestError, apiRequest } from '../../authentication/Client/authClient';
import { inMegabytes, systems, type AppDownload, type System } from './downloads';

const piece = 3 * 1024 * 1024; // small enough for every server on the way
const words = (error: unknown) => error instanceof Error ? error.message : String(error);
const wait = (time: number) => new Promise((done) => window.setTimeout(done, time));

/** Sends a file in pieces; a piece that is lost on the way is sent again. */
async function sendFile(system: System, file: File, said: (percent: number) => void): Promise<void> {
  const id = crypto.randomUUID();
  let offset = 0, lost = 0;
  for (;;) {
    try {
      const query = new URLSearchParams({ id, name: file.name, size: String(file.size), offset: String(offset) });
      const answer = await apiRequest<{ received: number; done: boolean }>(`/downloads/${system}/file?${query}`,
        { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file.slice(offset, offset + piece) });
      if (answer.done) return;
      offset = answer.received; lost = 0;
      said(Math.floor(offset * 100 / file.size));
    } catch (error) {
      if (error instanceof ApiRequestError && error.status < 500 || ++lost > 5) throw error;
      await wait(1000 * lost);
    }
  }
}

function OwnerRow({ title, accept, found, system, changed }: { title: string; accept: string; found?: AppDownload; system: System; changed: () => Promise<void> }) {
  const [link, setLink] = useState('');
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);
  const [asks, setAsks] = useState(false);
  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setSaid('');
    try { await work(); await changed(); setSaid(done); setLink(''); setAsks(false); } catch (error) { setSaid(words(error)); } finally { setBusy(false); }
  };
  const own = found?.kind === 'file' || found?.kind === 'link';
  const now = !found?.ready ? 'Nothing yet: the page says Coming soon'
    : found.kind === 'build' ? `${found.name}, put here by itself after every update`
    : `${found.name}${found.size ? `, ${inMegabytes(found.size)}` : ''}, put here by you`;
  return <section className="une-download-row" aria-label={`${title} file`}>
    <h3>{title}</h3><p>{now}</p>
    <div className="une-download-tools">
      <label className="une-button une-button-outline">Upload a file<input type="file" accept={accept} disabled={busy} onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void act(() => sendFile(system, file, (percent) => setSaid(`Uploading… ${percent}%. Keep this page open.`)), 'Uploaded. It is on the page now.');
      }} /></label>
      <form onSubmit={(event) => { event.preventDefault(); void act(() => apiRequest(`/downloads/${system}/link`, { method: 'POST', body: JSON.stringify({ link }) }), 'Saved. The page opens this link now.'); }}>
        <input type="url" required placeholder="or a store link: https://…" aria-label={`${title} store link`} value={link} onChange={(event) => setLink(event.target.value)} />
        <button type="submit" className="une-button une-button-outline" disabled={busy}>Save link</button>
      </form>
      {own && !asks && <button type="button" className="une-button une-button-outline" disabled={busy} onClick={() => setAsks(true)}>Remove</button>}
      {own && asks && <><button type="button" className="une-button une-button-dark" disabled={busy} onClick={() => void act(() => apiRequest(`/downloads/${system}`, { method: 'DELETE' }), 'Removed.')}>Yes, remove it</button>
        <button type="button" className="une-button une-button-outline" onClick={() => setAsks(false)}>Keep it</button></>}
    </div>
    <p role="status">{said}</p>
  </section>;
}

/** For platform administrators: put or change what the page offers. The server checks who it is each time. */
export default function DownloadOwner({ list, changed }: { list: AppDownload[]; changed: () => Promise<void> }) {
  const [state, setState] = useState<'asking' | 'owner' | 'other' | 'signedOut'>('asking');
  useEffect(() => {
    apiRequest<{ owner: boolean }>('/downloads/owner').then((answer) => setState(answer.owner ? 'owner' : 'other'), () => setState('signedOut'));
  }, []);
  if (state === 'asking') return <p role="status">Checking your sign-in…</p>;
  if (state === 'signedOut') return <p role="status">Sign in first, then open this page again. <a href={`${import.meta.env.BASE_URL}login`}>Sign in</a></p>;
  if (state === 'other') return <p role="status">Only a platform administrator can change these files.</p>;
  return <div className="une-download-owner"><h2>Manage files</h2>
    {systems.map(({ system, title, accept }) => <OwnerRow key={system} system={system} title={title} accept={accept} found={list.find((one) => one.system === system)} changed={changed} />)}
  </div>;
}
