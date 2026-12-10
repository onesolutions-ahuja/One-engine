// A published app page (/une/apps/<APP>/pages/<page> or /home) is served by the tenant's
// STANDALONE build: this shell opens it, or shows on screen why it cannot be opened. The Une
// page runtime is never used on the live path any more (it would hide a broken build); Page
// Builder's canvas and its Preview have their own render path and still use it.
import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../authentication/Client/authClient';
import { parseAppRoute, appRoutePath, keepScreenParams, type AppRoute } from '../Navigation/appRouting';

type AppRuntimeRoute = Extract<AppRoute, { kind: 'app-page' | 'app-home' }>;
const isAppRuntimeRoute = (route: AppRoute): route is AppRuntimeRoute =>
  route.kind === 'app-page' || route.kind === 'app-home';

function DelayedLoading({ label }: { label: string }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => { const timer = window.setTimeout(() => setVisible(true), 600); return () => window.clearTimeout(timer); }, []);
  return <div className="records-page" aria-busy="true">{visible && <div className="records-loading">{label}</div>}</div>;
}

/** What the server answered about this app's build ("url", or the reason it has none). */
type Opening = { url?: string; error?: string };

export default function AppPageShell({ onLeave }: {
  /** The address left the app runtime (a record list, Setup...): the full workspace takes over. */
  onLeave: () => void;
}) {
  const [route, setRoute] = useState<AppRoute>(() => parseAppRoute(window.location.pathname, window.location.search));
  const appRoute = isAppRuntimeRoute(route) ? route : undefined;
  const appId = appRoute?.appId ?? '';
  const [opening, setOpening] = useState<Opening>({});
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  useEffect(() => { if (!appRoute) onLeave(); }, [appRoute, onLeave]);
  // Same address tidying as the Setup shell (keeps ?mirror=, ?screenSession=, ?layer=).
  useEffect(() => {
    const canonical = keepScreenParams(appRoutePath(route), window.location.search);
    if (window.location.pathname + window.location.search !== canonical) window.history.replaceState({}, '', canonical);
  }, []);
  // The build IS the app: show it in a frame at this address. The address never changes
  // to the build's hash address (/api/apps/<APP>/standalone/<hash>/index.html): that
  // address is only the frame's source, so a hard refresh fetches the newest build here
  // again, and an old hash link can never 404. The frame carries the search (?page=,
  // ?mirror=, ?screenSession=, ?tab=) and the hash (#/kds) this window opened with.
  useEffect(() => {
    if (!appId) return;
    let active = true;
    setOpening({});
    void apiRequest<{ url?: string; issues?: string[] }>('/apps/' + encodeURIComponent(appId) + '/standalone')
      .then(answer => {
        if (!active) return;
        if (answer?.url) {
          setOpening({ url: answer.url + (window.location.search || '') + (window.location.hash || '') });
          return;
        }
        const issues = Array.isArray(answer?.issues) ? answer.issues.filter(issue => typeof issue === 'string' && issue.trim()) : [];
        setOpening({ error: issues[0] ?? 'This app has no build yet: open Page Builder and publish it.' });
      })
      .catch((failure: unknown) => {
        if (active) setOpening({ error: failure instanceof Error ? failure.message : String(failure) });
      });
    return () => { active = false; };
  }, [appId]);
  // The page inside the frame is the app's page (#/kds, #/tables...): keep this window's
  // hash on it, so a hard refresh opens the same page again. Only the hash changes; the
  // address itself stays /une/apps/<APP>/home. (HashRouter moves the hash with pushState,
  // which fires no event, so the frame's hash is checked, not listened for.)
  useEffect(() => {
    if (!opening.url) return;
    const syncHash = () => {
      try {
        const hash = frameRef.current?.contentWindow?.location.hash ?? '';
        const want = window.location.pathname + window.location.search + hash;
        if (window.location.pathname + window.location.search + window.location.hash !== want)
          window.history.replaceState({}, '', want);
      } catch { /* The frame is same-origin; a failure leaves the address as it is. */ }
    };
    const timer = window.setInterval(syncHash, 1000);
    return () => window.clearInterval(timer);
  }, [opening.url]);
  useEffect(() => {
    const sync = () => setRoute(parseAppRoute(window.location.pathname, window.location.search));
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  if (!appRoute) return <DelayedLoading label="Loading workspace…" />;
  if (opening.error) {
    return <div className="records-page"><div className="records-message" role="alert">
      <strong>This app cannot open.</strong> {opening.error}
    </div></div>;
  }
  if (opening.url) {
    // Fixed to the viewport, no border and no scrollbars of its own: the build fills the
    // screen exactly as it did when the browser opened its address directly.
    return <iframe ref={frameRef} title={appId} src={opening.url}
      style={{ position: 'fixed', inset: 0, width: '100vw', height: '100vh', border: 0, display: 'block', background: '#fff' }} />;
  }
  return <DelayedLoading label="Opening the app…" />;
}
