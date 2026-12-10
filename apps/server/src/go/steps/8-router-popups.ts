import type { GoMenuItem, GoPage } from '../types.js';

const clean = (text: string): string => {
  const ascii = text.replace(/[^A-Za-z0-9]+/g, ' ').trim();
  if (!ascii) return 'Page';
  return ascii.split(/\s+/).map(word => word[0]!.toUpperCase() + word.slice(1)).join('');
};

/** The component name a page gets in the generated app. */
export const pageComponentName = (pageApi: string): string => clean(pageApi) + 'Page';

/** The URL path of a page: /login, /sale, /smart_till_billing_mp. */
export const pagePath = (pageApi: string): string => '/' + pageApi;

/** True for the pages the design marks as popups (In-Screen Page). */
export const isPopup = (page: GoPage): boolean => page.pageType === 'In-Screen Page';

/** The page the app opens first: the first App Page of the design that has components,
 *  else the first App Page, else the first page. Never an empty page: with the pages in
 *  name order the old rule took kds first, which has no components, so the app opened
 *  blank white. (The app's chosen home page, when the design sets one, wins over this.) */
export function entryPage(pages: readonly GoPage[]): string {
  const withContent = pages.find(page => !isPopup(page) && (page.components?.length ?? 0) > 0);
  const app = withContent ?? pages.find(page => !isPopup(page));
  return (app ?? pages[0])?.pageApi ?? 'home';
}

/**
 * The radius of an In-Screen Page's box: the radius of its full-canvas background card
 * (a smart_container that covers the whole canvas), else the plain 12px. The design saves
 * no radius on the page itself; the card is what the builder draws as the popup's box.
 * (SmartTill: 12px on the age-check and customer-edit popups, 28px on the confirm popup.)
 */
export function popupRadius(page: GoPage): number {
  const cards = page.components.filter(component =>
    component.library === 'smart_container'
    && component.position.x === 0 && component.position.y === 0
    && component.position.width === page.canvasWidth && component.position.height === page.canvasHeight);
  const radii = cards.map(component => Number(component.properties.radius) || 0).filter(radius => radius > 0);
  return radii.length ? Math.max(...radii) : 12;
}

/**
 * Step 8: the tiny router. A "current page" state with the URL kept in step
 * (/s/APP/v3/login), so Back works; In-Screen Pages open as a layer on top, dimming what is
 * behind them. No close button is added: the design's own buttons close a popup, or a tap
 * on the dim does. The menu of the app comes from its Settings.
 */
export function routerSource(pages: readonly GoPage[], menu: readonly GoMenuItem[] = []): string {
  const unique = new Map<string, GoPage>();
  for (const page of pages) if (!unique.has(page.pageApi)) unique.set(page.pageApi, page);
  const list = [...unique.values()];
  const routes = list.filter(page => !isPopup(page));
  const popups = list.filter(isPopup);
  const entry = entryPage(list);
  const imports = list.map(page => `import ${pageComponentName(page.pageApi)} from '${''}./pages/${pageComponentName(page.pageApi)}';`).join('\n');
  return `${imports}
import { AppShell } from '${''}./lib/AppShell';

/** Pages of the app, by page name. Each is a plain React component. */
export const PAGES: Record<string, React.ComponentType> = {
${routes.map(page => `  ${JSON.stringify(page.pageApi)}: ${pageComponentName(page.pageApi)}`).join(',\n')}
};

/** In-Screen Pages: they open on top of a page, never as a page of their own. */
export const POPUPS: Record<string, React.ComponentType> = {
${popups.map(page => `  ${JSON.stringify(page.pageApi)}: ${pageComponentName(page.pageApi)}`).join(',\n')}
};

/** The page the app opens first. */
export const ENTRY = ${JSON.stringify(entry)};

/** The canvas of each In-Screen Page: its size in the file. The popup box is drawn at it. */
export const POPUP_SIZES: Record<string, { width: number; height: number; fill: string; radius: number }> = {
${popups.map(page => '  ' + JSON.stringify(page.pageApi) + ': { width: ' + page.canvasWidth
    + ', height: ' + page.canvasHeight + ', fill: ' + JSON.stringify(page.canvasFillColor || '#FFFFFF')
    + ', radius: ' + popupRadius(page) + ' }')
    .join(',\n')}
};

/** The app menu, in the order the Settings give it: only pages of this app are in it. */
export const MENU = [
${menu.filter(item => list.some(page => page.pageApi === item.apiName))
    .map((item) => {
      const page = list.find(candidate => candidate.pageApi === item.apiName)!;
      return `  { apiName: ${JSON.stringify(item.apiName)}, label: ${JSON.stringify(page.label)} }`;
    }).join(',\n')}
];

export { AppShell };
`;
}

/** src/lib/AppShell.tsx — the "current page" state, the popup layer, the lock and the toast. */
export function appShellSource(): string {
  return `import { useEffect, useState } from 'react';
import { APP_LABEL, closePopup, unlockApp, useApp } from '${''}./app';
import { startPage } from '${''}./settings';
import { PairScreens } from '${''}./PairScreens';
import { PAGES, POPUPS, ENTRY, POPUP_SIZES } from '${''}../router';

/** The size of the window, so a popup keeps the ratio of its own canvas on any screen. */
function useScreen(): { width: number; height: number } {
  const [screen, setScreen] = useState(() => ({
    width: typeof window === 'undefined' ? 1440 : window.innerWidth,
    height: typeof window === 'undefined' ? 900 : window.innerHeight
  }));
  useEffect(() => {
    const onResize = () => setScreen({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return screen;
}

/**
 * The app window: one page at a time, a popup layer on top, the lock screen of the design and
 * a toast for messages. A popup is drawn at the canvas size of its own page, scaled to fit the
 * window, so its design is the size the builder gives it.
 */
export function AppShell() {
  const app = useApp();
  const screen = useScreen();
  // A page the app does not have opens the home page of the app, never the login page.
  const home = startPage(screen.width) || ENTRY;
  const Page = PAGES[app.page] ?? PAGES[home];
  const Popup = app.popup ? POPUPS[app.popup.name] : undefined;
  const popupSize = app.popup ? POPUP_SIZES[app.popup.name] : undefined;
  const popupScale = popupSize
    ? Math.min((screen.width * 0.92) / popupSize.width, (screen.height * 0.92) / popupSize.height, 1)
    : 1;
  useEffect(() => {
    document.title = APP_LABEL || app.page;
  }, [app.page]);
  return (
    <div className="go-shell">
      <div className="go-body">
        {Page ? <Page /> : <p className="go-missing">Page {app.page} is not in this app.</p>}
        {Popup && popupSize ? (
          <div className="go-dim" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) closePopup(); }}>
            <div className="go-popup" role="dialog" aria-modal="true" aria-label={app.popup?.name}
              style={{
                width: popupSize.width * popupScale, height: popupSize.height * popupScale,
                background: popupSize.fill, borderRadius: popupSize.radius
              }}>
              <div className="go-canvas" style={{
                width: popupSize.width, height: popupSize.height, background: popupSize.fill,
                transform: 'scale(' + popupScale + ')'
              }}>
                <Popup />
              </div>
            </div>
          </div>
        ) : null}
        {app.locked ? (
          <div className="go-lock" role="dialog" aria-modal="true" aria-label="Lock screen">
            <span className="go-lock-title">{APP_LABEL}</span>
            <span className="go-lock-hint">This app locks after a time of no use. Sign in to continue.</span>
            {/* TODO: Une checks the password on its server; this plain app has no sign-in of its own. */}
            <button type="button" className="go-lock-button" onClick={unlockApp}>Sign in</button>
          </div>
        ) : null}
        <PairScreens />
        {app.toast ? <div className="go-toast" role="status">{app.toast}</div> : null}
      </div>
    </div>
  );
}
`;
}
