// A published app page (/une/apps/<APP>/pages/<page> or /home) is served by the tenant's
// STANDALONE build: this shell opens it, or shows on screen why it cannot be opened. The Une
// page runtime is never used on the live path any more (it would hide a broken build); Page
// Builder's canvas and its Preview have their own render path and still use it.
import { useEffect, useState } from 'react';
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
  useEffect(() => { if (!appRoute) onLeave(); }, [appRoute, onLeave]);
  // Same address tidying as the Setup shell (keeps ?mirror=, ?screenSession=, ?layer=).
  useEffect(() => {
    const canonical = keepScreenParams(appRoutePath(route), window.location.search);
    if (window.location.pathname + window.location.search !== canonical) window.history.replaceState({}, '', canonical);
  }, []);
  // The build IS the app: open it. When the build cannot be made, the server says why and that
  // reason is shown here instead of quietly drawing the old runtime.
  useEffect(() => {
    if (!appId) return;
    let active = true;
    setOpening({});
    void apiRequest<{ url?: string; issues?: string[] }>('/apps/' + encodeURIComponent(appId) + '/standalone')
      .then(answer => {
        if (!active) return;
        // The page asked for is in the hash (#/login): keep the query AND the hash.
        if (answer?.url) {
          window.location.replace(answer.url + (window.location.search || '') + (window.location.hash || ''));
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
  return <DelayedLoading label="Opening the app…" />;
}
