// GO Publish: published GO versions sit beside the current app in the Apps
// menu as "<App> (GO)" and open at /<app>_go/ on this same domain.
import * as React from 'react';

export type GoApp = { apiName: string; version: number; tenantId: string };

const GO_PREFIX = 'go:';

let cache: Promise<GoApp[]> | undefined;
const menus = new Set<() => void>();

function loadGoApps(request: <T>(path: string) => Promise<T>): Promise<GoApp[]> {
  if (!cache) {
    cache = request<{ apps: GoApp[]; tenantId?: string }>('/go-publish/apps')
      .then((body) => {
        const apps = Array.isArray(body?.apps) ? body.apps : [];
        // /<app>_go/ typed by hand opens this company's app, also after signing in to another one.
        if (body?.tenantId) rememberGoTenant(body.tenantId);
        openAskedGoApp(apps);
        return apps;
      })
      .catch(() => {
        cache = undefined; // try again next time the menu renders
        return [];
      });
  }
  return cache;
}

export function useGoApps(request: <T>(path: string) => Promise<T>): GoApp[] {
  const [apps, setApps] = React.useState<GoApp[]>([]);
  React.useEffect(() => {
    let alive = true;
    const load = () => { void loadGoApps(request).then((list) => { if (alive) setApps(list); }); };
    load();
    menus.add(load);
    return () => { alive = false; menus.delete(load); };
  }, [request]);
  return apps;
}

function rememberGoTenant(tenantId: string): void {
  if (typeof document === 'undefined') return;
  document.cookie = `go_tenant=${encodeURIComponent(tenantId)}; path=/; SameSite=Lax`
    + (location.protocol === 'https:' ? '; Secure' : '');
}

/** A GO app's address was opened while signed out (findapp.go): open it now that somebody signed in. */
function openAskedGoApp(apps: readonly GoApp[]): void {
  try {
    const asked = window.sessionStorage.getItem('md_open_go');
    if (!asked) return;
    window.sessionStorage.removeItem('md_open_go');
    const app = apps.find((item) => item.apiName.toLowerCase() === asked.toLowerCase());
    if (app) openGoAppValue(goAppValue(app));
  } catch { /* storage is blocked: the person opens it from the menu */ }
}

/** Menu value for a GO app; read back by openGoAppValue. */
export const goAppValue = (app: GoApp) => `${GO_PREFIX}${app.tenantId}:${app.apiName}`;

/** True (and navigates) when the chosen menu value is a GO app. */
export function openGoAppValue(value: string): boolean {
  if (!value.startsWith(GO_PREFIX)) return false;
  const [tenantId, apiName] = value.slice(GO_PREFIX.length).split(':');
  if (!tenantId || !apiName) return false;
  // The Go server serves this tenant's build at /<app>_go/; the cookie only
  // picks the build (code, no data). Data calls use the user's own session.
  rememberGoTenant(tenantId);
  window.location.assign(`/${apiName.toLowerCase()}_go/`);
  return true;
}

/** An app just published as GO is not in the list read earlier: read it again. */
export function forgetGoApps(): void { cache = undefined; }
/** After an install or uninstall: the open Apps menu shows the change at once. */
export function refreshGoApps(): void { forgetGoApps(); menus.forEach((load) => load()); }
/** Open the GO app by its name. False when this tenant has none live. */
export async function openGoApp(request: <T>(path: string) => Promise<T>, apiName: string): Promise<boolean> {
  forgetGoApps();
  const app = (await loadGoApps(request)).find((item) => item.apiName.toLowerCase() === apiName.toLowerCase());
  return app ? openGoAppValue(goAppValue(app)) : false;
}

export function goAppLabel(app: GoApp, apps: readonly { apiName: string; label: string }[]): string {
  const current = apps.find((item) => item.apiName === app.apiName);
  return `${current?.label || app.apiName} (GO)`;
}
