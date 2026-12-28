import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Apple, ArrowRight, Check, Download, Link2, Monitor, Smartphone, Terminal } from 'lucide-react';
import '../MarketingSite/marketing.css';
import './downloadPage.css';
import { UneBrandLogo } from '../../branding/UneBrandLogo';
import { fileAddress, inMegabytes, loadDownloads, ownSystem, shareAddress, systems, type AppDownload, type System } from './downloads';

const prefix = import.meta.env.BASE_URL;
const icons = { windows: Monitor, linux: Terminal, android: Smartphone, apple: Apple };
const DownloadOwner = lazy(() => import('./DownloadOwner'));

function CopyLink({ system }: { system: System }) {
  const [copied, setCopied] = useState(false);
  const address = shareAddress(system);
  const copy = async () => {
    try { await navigator.clipboard.writeText(address); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { /* the link is there to read */ }
  };
  return <div className="une-download-link">
    <span>{address.replace(/^https?:\/\//, '')}</span>
    <button type="button" onClick={() => void copy()} aria-label={`Copy the ${system} link`}>{copied ? <><Check size={15} /> Copied</> : <><Link2 size={15} /> Copy</>}</button>
  </div>;
}

/** Public page /download: the app of each system. /download/windows starts that one at once. */
export default function DownloadPage() {
  const [list, setList] = useState<AppDownload[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [owner, setOwner] = useState(false);
  const load = useCallback(async () => {
    try { setList(await loadDownloads()); setFailed(false); } catch { setFailed(true); }
  }, []);
  useEffect(() => { document.title = 'Download the apps | Une Solutions'; void load(); }, [load]);
  const wanted = systems.find((one) => window.location.pathname.replace(/\/$/, '').endsWith('/' + one.system))?.system;
  const starts = Boolean(wanted && list?.find((one) => one.system === wanted)?.ready);
  useEffect(() => { if (wanted && starts) window.location.assign(fileAddress(wanted)); }, [wanted, starts]);
  const first = wanted ?? ownSystem(navigator.userAgent, navigator.maxTouchPoints);
  const shown = [...systems].sort((a, b) => Number(b.system === first) - Number(a.system === first));

  return <div className="une-marketing une-privacy-page">
    <header className="une-privacy-header"><div className="une-container une-privacy-header-inner">
      <a href={prefix} aria-label="Une Solutions home"><UneBrandLogo className="une-marketing-logo" /></a>
      <a href={prefix}>Back to website <ArrowRight size={16} aria-hidden="true" /></a>
    </div></header>
    <main id="main-content" className="une-container une-download-main">
      <h1>Download the Quidtill app</h1>
      <p className="une-download-lead">Choose your device. The app keeps selling when the internet is off.</p>
      {starts && <p role="status" className="une-download-note">Your download is starting. If it does not, press Download below.</p>}
      {failed && <p role="alert" className="une-download-note">The apps could not be loaded. <button type="button" onClick={() => void load()}>Try again</button></p>}
      <div className="une-download-grid">{shown.map(({ system, title, devices, how }) => {
        const Icon = icons[system];
        const found = list?.find((one) => one.system === system);
        const about = [found?.version && `Version ${found.version}`, found?.size && inMegabytes(found.size),
          found?.updatedAt && new Date(found.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })].filter(Boolean).join(' · ');
        return <article key={system} className="une-download-card" aria-label={title}>
          <div className="une-download-title"><Icon size={26} aria-hidden="true" /><div><h2>{title}</h2><p>{devices}</p></div></div>
          {found?.ready
            ? <>
              <a className="une-button une-button-primary" href={fileAddress(system)}><Download size={17} aria-hidden="true" /> {found.kind === 'link' ? 'Open the store' : 'Download'}</a>
              <p className="une-download-about">{about}</p>
              {found.kind !== 'link' && <p>{how}</p>}
              <CopyLink system={system} />
            </>
            : <p className="une-download-soon">{list ? 'Coming soon' : failed ? 'Not available now' : 'Loading…'}</p>}
        </article>;
      })}</div>
      {owner
        ? <Suspense fallback={<p>Loading…</p>}><DownloadOwner list={list ?? []} changed={load} /></Suspense>
        : <button type="button" className="une-download-manage" onClick={() => setOwner(true)}>Manage files</button>}
    </main>
    <footer className="une-privacy-footer"><div className="une-container">© {new Date().getFullYear()} UNE Solutions · <a href="mailto:support@unesolutions.co.uk">Contact support</a></div></footer>
  </div>;
}
