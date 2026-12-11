/**
 * The exported app's own files: a plain React + TypeScript app (Vite), with no Une
 * package to install. App.tsx routes the pages, data.ts is the one place that talks to
 * the server (plain fetch functions), and the pages sit in pages/<page>/.
 */
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {pruneUnusedFiles} from './pruneUnused.js';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';

export type AppFile={path:string;content:string};
export type AppPage={apiName:string;folder:string;title:string;navigates:boolean;
 /** The page's module from the app's root, without its extension. */
 module:string};

import {DATA_FILES} from './dataRuntime/index.js';
import {PRINT_SOURCE} from './templates/print.js';
import {simplifyCode} from './simplify.js';

const q=(value:unknown)=>JSON.stringify(value);
/** The app is the developer's own code: no file starts with a builder header. */
const HEADER='';
/**
 * An import line of the generated app. It is written as text, so it is built here instead of
 * being typed into a string: a "from './x'" inside this file would read as an import of this repo.
 */
const importedModule=(names:string,path:string)=>'import '+names+' from '+q(path)+';';
const importedFile=(path:string)=>'import '+q(path)+';';
/** The module of one page of the app, from the app's root. */
const pageModule=(page:{module:string})=>'./'+page.module;

/** pairScreens.tsx: PAIRDISPLAY(page) opens this box (the screens of /api/screens). */
const pairSource=(appApi:string):string=>`${HEADER}
import { useEffect, useState } from 'react';
import { listGuestScreens, listScreens, pairGuestScreen, pairScreen, renameScreen, unpairScreen, type PairedScreen } from ${q('./data')};

/** This app, so the screen that is paired follows it. */
const APP_API = ${q(appApi)};

/** data.ts sends this when a page runs PAIRDISPLAY(page). */
const PAIR_EVENT = 'app:pair-display';
/** data.ts sends this when a page runs PAIRGUEST(app, recordId): a table's own tablet. */
const GUEST_EVENT = 'app:pair-guest';

const when = (seen: string | null): string => {
  if (!seen) return 'not opened yet';
  const minutes = Math.round((Date.now() - Date.parse(seen)) / 60000);
  if (minutes < 2) return 'online';
  if (minutes < 60) return minutes + ' min ago';
  return new Date(seen).toLocaleString();
};

/** The screens paired to this device: pair one by its 4-digit code, rename or unpair it. */
export function PairScreens() {
  const [page, setPage] = useState('');
  // PAIRGUEST: the app and the record whose tablet is being paired.
  const [guest, setGuest] = useState<{ app: string; recordId: string } | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [screens, setScreens] = useState<PairedScreen[]>([]);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const open = (event: Event) => {
      setGuest(null);
      setPage(String((event as CustomEvent<{ page?: string }>).detail?.page ?? ''));
      setCode('');
      setName('');
      setMessage('');
      setFailed(false);
    };
    const openGuest = (event: Event) => {
      const detail = (event as CustomEvent<{ app?: string; recordId?: string }>).detail;
      setPage('');
      setGuest({ app: String(detail?.app ?? ''), recordId: String(detail?.recordId ?? '') });
      setCode('');
      setName('');
      setMessage('');
      setFailed(false);
    };
    // Leaving the screen closes the box: it belongs to the page that opened it.
    const leave = () => { setPage(''); setGuest(null); };
    window.addEventListener(PAIR_EVENT, open);
    window.addEventListener(GUEST_EVENT, openGuest);
    window.addEventListener('hashchange', leave);
    window.addEventListener('popstate', leave);
    return () => {
      window.removeEventListener(PAIR_EVENT, open);
      window.removeEventListener(GUEST_EVENT, openGuest);
      window.removeEventListener('hashchange', leave);
      window.removeEventListener('popstate', leave);
    };
  }, []);

  const running = page !== '' || guest !== null;
  const now = () => guest ? listGuestScreens(guest.recordId) : listScreens();

  useEffect(() => {
    if (!running) return;
    let live = true;
    (guest ? listGuestScreens(guest.recordId) : listScreens())
      .then(found => { if (live) setScreens(found); })
      .catch((error: unknown) => {
        if (!live) return;
        setFailed(true);
        setMessage(error instanceof Error ? error.message : 'The screens could not be read');
      });
    return () => { live = false; };
  }, [running, page, guest]);

  if (!running) return null;

  const say = (text: string, error = false) => { setMessage(text); setFailed(error); };

  const pair = async () => {
    if (!/^[0-9]{4}$/.test(code)) { say('Type the 4 digits shown on the screen', true); return; }
    try {
      if (guest) await pairGuestScreen(code, name.trim(), guest.app, guest.recordId);
      else await pairScreen(code, name.trim(), APP_API, page);
      setCode('');
      setName('');
      say('Paired. The screen opens in a moment.');
      setScreens(await now());
    } catch (error) {
      say(error instanceof Error ? error.message : 'That code did not work', true);
    }
  };

  const rename = async (screen: PairedScreen) => {
    const next = window.prompt('Name of the screen', screen.name);
    if (next === null) return;
    try {
      await renameScreen(screen.id, next.trim());
      setScreens(await now());
    } catch (error) {
      say(error instanceof Error ? error.message : 'The screen could not be renamed', true);
    }
  };

  const unpair = async (screen: PairedScreen) => {
    try {
      await unpairScreen(screen.id);
      say(screen.name + ' unpaired. It shows a new code now.');
      setScreens(await now());
    } catch (error) {
      say(error instanceof Error ? error.message : 'The screen could not be unpaired', true);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Customer displays"
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.35)',
        display: 'grid', placeItems: 'center', zIndex: 2147483000 }}>
      <div style={{ background: '#fff', borderRadius: 12, padding: 20,
        width: 'min(440px, 92vw)', font: '14px system-ui, sans-serif', color: '#111' }}>
        <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>{guest ? 'Tablets for this table' : 'Customer displays'}</h2>
        <p style={{ margin: '0 0 12px', color: '#444' }}>
          On the other screen open this site's /display page, then type the code it shows.
        </p>
        <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <input value={code} inputMode="numeric" maxLength={4} placeholder="0000"
            aria-label="4-digit code from the screen"
            onChange={event => setCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
            onKeyDown={event => { if (event.key === 'Enter') void pair(); }}
            style={{ width: 78, padding: 8 }} />
          <input value={name} maxLength={60} placeholder={guest ? 'Name, e.g. Table 3 tablet' : 'Name, e.g. Counter'}
            aria-label="Screen name (optional)"
            onChange={event => setName(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') void pair(); }}
            style={{ flex: 1, padding: 8 }} />
          <button type="button" onClick={() => void pair()}>Pair</button>
        </div>
        {message ? <p style={{ color: failed ? '#b00020' : '#00602a', margin: '0 0 8px' }}>{message}</p> : null}
        <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0' }}>
          {screens.length === 0 ? <li style={{ color: '#666' }}>{guest ? 'No tablets paired yet.' : 'No displays paired yet.'}</li> : null}
          {screens.map(screen => (
            <li key={screen.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0' }}>
              <span style={{ flex: 1 }}>{screen.name}</span>
              <span style={{ color: '#666' }}>{screen.online ? 'Online' : when(screen.lastSeenAt)}</span>
              <button type="button" onClick={() => void rename(screen)}>Rename</button>
              <button type="button" onClick={() => void unpair(screen)}>Unpair</button>
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => { setPage(''); setGuest(null); }}>Close</button>
      </div>
    </div>
  );
}
`;

/** print.tsx: PRINT(template, value) draws that page of the app in a hidden frame, then prints it. */
const printSource=(pages:AppPage[]):string=>PRINT_SOURCE.replace('__PAGES__',
 pages.map(page=>'  '+q(page.apiName)+': () => import('+q(pageModule(page))+'),').join('\n'));

export function appFiles(input:{appApi:string;title:string;pages:AppPage[];
 /** A page has more than one layout: the width picks it. */
 screenSwitcher?:boolean;
 /** A page runs PAIRDISPLAY: the pairing box is mounted in App.tsx. */
 pairScreens?:boolean;
 /** The tenant's brand as CSS variables (A's themeCss): written once as theme.css. */
 themeCss?:string;
 /** The app's start page (its api name): "/" opens it, else the first page. */
 home?:string;
 /** components/<Type>.css of the app, in the order they are written. */
 componentCss?:readonly string[]}):AppFile[]{
 const name=String(input.appApi??'').toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-+|-+$/g,'')||'app';
 // A developer's app: lint, format and a strict typecheck are part of it, not an extra.
 const packageJson=JSON.stringify({
  name,private:true,version:'0.1.0',type:'module',
  scripts:{dev:'vite',build:'tsc --noEmit && vite build',preview:'vite preview',
   typecheck:'tsc --noEmit',lint:'eslint .',format:'prettier --write .'},
  dependencies:{react:'^18.3.1','react-dom':'^18.3.1','react-router-dom':'^6.28.0'},
  devDependencies:{'@types/react':'^18.3.12','@types/react-dom':'^18.3.1','@vitejs/plugin-react':'^4.3.4',
   typescript:'^5.6.2',vite:'^5.4.11',eslint:'^9.15.0','typescript-eslint':'^8.15.0',
   'eslint-plugin-react-hooks':'^5.0.0',prettier:'^3.3.3'}
 },null,2)+'\n';
 /** The app's lint rules: TypeScript's recommended set, plus the hooks rules. */
 const eslintConfig=["import tseslint from 'typescript-eslint';",
  "import reactHooks from 'eslint-plugin-react-hooks';",'',
  'export default tseslint.config(',
  '  ...tseslint.configs.recommended,',
  '  {',
  "    files: ['**/*.{ts,tsx}'],",
  "    plugins: { 'react-hooks': reactHooks },",
  '    rules: {',
  '      ...reactHooks.configs.recommended.rules,',
  '      // A handler the page never calls is worth seeing; an unused argument is not.',
  // A page with no component values has an empty state type: `{}` is what it is.
  "      '@typescript-eslint/no-empty-object-type': ['error', { allowObjectTypes: 'always' }],",
  "      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],",
  "      '@typescript-eslint/no-explicit-any': 'off',",
  "      'no-empty': 'off',",
  '    },',
  '  },',
  "  { ignores: ['dist/**', 'build/**'] },",
  ');',''].join('\n');
 const prettierConfig=JSON.stringify({singleQuote:true,printWidth:100,semi:true,
  trailingComma:'all',arrowParens:'always'},null,2)+'\n';
 const indexHtml=['<!doctype html>','<html lang="en">','  <head>','    <meta charset="utf-8" />',
  '    <meta name="viewport" content="width=device-width, initial-scale=1" />',
  '    <title>'+input.title+'</title>','  </head>','  <body>','    <div id="root"></div>',
  '    <script type="module" src="/main.tsx"></script>','  </body>','</html>',''].join('\n');
 // No StrictMode: it runs every page-data effect twice, which doubles every read of the till.
 const main=[HEADER,'',
  "import { createRoot } from 'react-dom/client';",
  // HashRouter: the same app runs from a folder, a file server or the app link, at any path.
  "import { HashRouter } from 'react-router-dom';",
  importedModule('App','./App'),
  importedFile('./app.css'),
  ...(input.themeCss?[importedFile('./theme.css')]:[]),
  '',
  "createRoot(document.getElementById('root')!).render(",
  '  <HashRouter>',
  '    <App />',
  '  </HashRouter>,',
  ');',
  '',
  '/**',
  ' * Every page is drawn at the size it was designed (its canvas) and scaled to the screen as a',
  ' * whole, like a slide: width and height both fit, nothing moves, wraps or stretches. A popup',
  ' * fits inside its frame and is never drawn bigger than the page under it.',
  ' */',
  '/** Each page\'s design size, read once: reading styles on every tap redraws the whole till. */',
  'const designSizes = new WeakMap<HTMLElement, { width: number; height: number }>();',
  'function fitPages(): void {',
  '  for (const element of document.querySelectorAll<HTMLElement>(\'[class^="page-"], [class*=" page-"]\')) {',
  '    let size = designSizes.get(element);',
  '    if (!size) {',
  '      const style = getComputedStyle(element);',
  "      size = { width: Number(style.getPropertyValue('--design-width')),",
  "        height: Number(style.getPropertyValue('--design-height')) };",
  '      designSizes.set(element, size);',
  '    }',
  '    const { width, height } = size;',
  '    if (!(width > 0 && height > 0)) continue;',
  "    const popup = element.closest('.app-popup__frame') !== null;",
  '    const screen = Math.min(innerWidth / width, innerHeight / height);',
  '    const scale = popup ? Math.min(screen, (innerWidth * 0.96) / width, (innerHeight * 0.92) / height) : screen;',
  "    const zoom = String(Math.round(scale * 10000) / 10000);",
  '    if (element.style.zoom !== zoom) element.style.zoom = zoom;',
  '  }',
  '}',
  '// Many changes in one tap (a cart line, its totals) are fitted once, on the next frame.',
  'let fitting = 0;',
  'const fitSoon = (): void => {',
  '  if (!fitting) fitting = requestAnimationFrame(() => { fitting = 0; fitPages(); });',
  '};',
  "addEventListener('resize', fitSoon);",
  'new MutationObserver(fitSoon).observe(document.body, { childList: true, subtree: true });',
  'fitPages();',
  ''].join('\n');
 // A route per page; "/" opens the app's home page (else the first one). SCREEN(...) goes to its path.
 // Each page is its own file, loaded when it is first shown (the build splits them): the app
 // starts with only the page it opens. The rest load quietly a moment later, so a popup or a
 // dock tap never waits for its file.
 const imports=['','/** Each page\'s file: loaded the first time it shows, or once the app is idle. */',
  'const pageFiles = [',
  ...input.pages.map(page=>'  () => import('+q(pageModule(page))+'),'),
  '];',
  ...input.pages.map((_page,index)=>'const Page'+index+' = lazy(pageFiles['+index+']!);')];
 const routes:string[]=[];
 const open=input.pages.find(page=>page.apiName===input.home)??input.pages[0];
 // A page is routed by its own name (/billing), not by where its files sit.
 if(open)routes.push(`      <Route path="/" element={<Navigate to=${q('/'+open.folder)} replace />} />`);
 input.pages.forEach((page,index)=>{
  routes.push(`      <Route path=${q('/'+page.folder)} element={<Page${index} />} />`);
  // A link written the old way (/pages/billing?tab=…&recordId=…) opens the page it names and
  // keeps its query: the tab and the record must reach the page.
  routes.push(`      <Route path=${q('/pages/'+page.folder)}
        element={<LegacyPath to=${q('/'+page.folder)} />} />`);
 });
 // CONNECTED(...) is answered from the connections read once, so the app waits for them.
 const app=[HEADER,'',
  "import { lazy, Suspense, useEffect, useState } from 'react';",
  "import type { FormEvent, ReactElement } from 'react';",
  "import { Navigate, Route, Routes, useLocation } from 'react-router-dom';",
  importedModule('{ appName, closeScreen, loadSession, onLock, rowsNow, signInApp, unlockTill }','./data'),
  importedModule('{ AppDialog }','./dialog'),
  ...(input.pairScreens?[importedModule('{ PairScreens }','./pairScreens')]:[]),
  // Every component's own look first, then each page's (in its page's file): a page that
  // restyles a component always wins, whichever page or tab loads first.
  ...(input.componentCss??[]).map(path=>importedFile('./'+path)),
  ...imports,
  '',
  '/** The pages of the app, so a popup draws one over the page the person is on. */',
  'const screens: Record<string, () => ReactElement> = {',
  ...input.pages.map((page,index)=>'  '+q('/'+page.folder)+': () => <Page'+index+' />,'),
  '};',
  '',
  'export default function App() {',
  '  const [ready, setReady] = useState(false);',
  '  // A page ran LOCKSCREEN(): the till stays covered until its PIN is typed (LockScreen).',
  '  const [locked, setLocked] = useState(false);',
  '  // A page asked for the session and there is none: the app\'s own sign-in is shown.',
  '  const [signIn, setSignIn] = useState(false);',
  '  // SCREEN(page, popup): the page drawn over this one.',
  '  const [popup, setPopup] = useState(\'\');',
  '  useEffect(() => {',
  '    const ask = () => setSignIn(true);',
  '    const done = () => setSignIn(false);',
  "    window.addEventListener('app:sign-in', ask);",
  "    window.addEventListener('app:signed-in', done);",
  '    return () => {',
  "      window.removeEventListener('app:sign-in', ask);",
  "      window.removeEventListener('app:signed-in', done);",
  '    };',
  '  }, []);',
  '  useEffect(() => {',
  '    let live = true;',
  '    void loadSession()',
  '      .catch(() => {})',
  '      .finally(() => { if (live) setReady(true); });',
  '    return () => { live = false; };',
  '  }, []);',
  '  useEffect(() => onLock(() => setLocked(true)), []);',
  '  // A newer published build: the till moves to it, unless a sale is in progress.',
  '  useEffect(() => {',
  '    let stopped = false;',
  '    const build = /\\/standalone\\/([^/]+)\\//.exec(location.pathname)?.[1] ?? \'\';',
  '    const check = async () => {',
  '      if (stopped || !build || !appName) return;',
  '      const selling = Object.entries(rowsNow()).some(',
  '        ([object, rows]) => rows.length > 0 && /(cart|sale|order)/i.test(object),',
  '      );',
  '      if (selling) return;',
  '      try {',
  "        const answer = await fetch('/api/apps/' + encodeURIComponent(appName) + '/standalone', {",
  "          credentials: 'include',",
  '        });',
  '        if (!answer.ok) return;',
  '        const latest = (await answer.json()) as { hash?: unknown; url?: unknown };',
  '        if (typeof latest.hash !== \'string\' || latest.hash === build) return;',
  '        if (typeof latest.url !== \'string\' || !latest.url) return;',
  '        stopped = true;',
  '        // The page is in the hash (#/kds, #/tables...): keep it, or the move',
  '        // to the newer build drops the till onto its home page.',
  '        location.replace(latest.url + window.location.hash);',
  '      } catch {',
  '        // Offline or the server is restarting: the till keeps the build it has.',
  '      }',
  '    };',
  '    const first = window.setTimeout(() => void check(), 15000);',
  '    const timer = window.setInterval(() => void check(), 3 * 60 * 1000);',
  '    return () => { stopped = true; window.clearTimeout(first); window.clearInterval(timer); };',
  '  }, []);',
  '  // A popup draws its page over this one; closing it leaves the till exactly where it was.',
  '  useEffect(() => {',
  '    const open = (event: Event) =>',
  '      setPopup(String((event as CustomEvent<{ to?: string }>).detail?.to ?? \'\'));',
  '    const close = () => setPopup(\'\');',
  "    window.addEventListener('app:popup', open);",
  "    window.addEventListener('app:popup-closed', close);",
  '    return () => {',
  "      window.removeEventListener('app:popup', open);",
  "      window.removeEventListener('app:popup-closed', close);",
  '    };',
  '  }, []);',
  '  // Once the first page is up, the other pages\' files load in the background.',
  '  useEffect(() => {',
  '    if (!ready) return;',
  '    const timer = window.setTimeout(() => {',
  '      for (const load of pageFiles) void load().catch(() => {});',
  '    }, 1500);',
  '    return () => window.clearTimeout(timer);',
  '  }, [ready]);',
  '  if (signIn) return <SignIn />;',
  '  if (!ready) return null;',
  '  if (locked) return <LockScreen onOpen={() => setLocked(false)} />;',
  '  return (',
  '    <>',
  '      <Suspense fallback={null}>',
  '      <Routes>',
  ...routes.map(route=>'  '+route),
  '      </Routes>',
  '      </Suspense>',
  ...(input.pairScreens?['      <PairScreens />']:[]),
  '      {popup ? <Suspense fallback={null}><Popup to={popup} /></Suspense> : null}',
  '      <AppDialog />',
  '    </>',
  '  );',
  '}',
  '',
  '/** SCREEN(page, popup): the page is drawn over the current one; CLOSESCREEN() removes it. */',
  'function Popup({ to }: { to: string }) {',
  "  const [path, query] = to.split('?');",
  "  const Screen = screens[(path ?? '').replace(/^\\/pages\\//, '/')];",
  '  if (!Screen) return null;',
  "  const fullscreen = (query ?? '').includes('fullscreen=1');",
  '  return (',
  '    <div className="app-popup" role="dialog" aria-modal="true">',
  '      <div className="app-popup__frame">',
  '        {fullscreen ? null : (',
  '          <button type="button" className="app-popup__close" aria-label="Close"',
  '            onClick={() => closeScreen()}>',
  '            ×',
  '          </button>',
  '        )}',
  // The popup reads its own address (?tab=, recordId) inside the app's one router: a second
  // router inside the first stops the whole app.
  '        <Routes location={to}>',
  '          <Route path="*" element={<Screen />} />',
  '        </Routes>',
  '      </div>',
  '    </div>',
  '  );',
  '}',
  '',
  '/** The app\'s own sign-in: the till comes back to the page it was on afterwards. */',
  'function SignIn() {',
  "  const [email, setEmail] = useState('');",
  "  const [password, setPassword] = useState('');",
  "  const [error, setError] = useState('');",
  '  const [busy, setBusy] = useState(false);',
  '  const submit = async (event?: FormEvent<HTMLFormElement>) => {',
  '    event?.preventDefault();',
  '    setBusy(true);',
  "    setError('');",
  '    try {',
  '      await signInApp(email, password);',
  '      // The same address: the till comes back to the page it was on.',
  '      location.reload();',
  '    } catch (failure) {',
  "      setError(failure instanceof Error ? failure.message : 'Sign-in failed');",
  '      setBusy(false);',
  '    }',
  '  };',
  '  return (',
  '    <form className="app-signin" onSubmit={(event) => void submit(event)}>',
  '      <h1>Sign in</h1>',
  '      <label>',
  '        Email',
  '        <input type="email" autoComplete="username" value={email}',
  '          onChange={(event) => setEmail(event.target.value)} />',
  '      </label>',
  '      <label>',
  '        Password',
  '        <input type="password" autoComplete="current-password" value={password}',
  '          onChange={(event) => setPassword(event.target.value)} />',
  '      </label>',
  '      {error ? <p role="alert" className="app-signin__error">{error}</p> : null}',
  '      <button type="submit" disabled={busy}>{busy ? \'Signing in…\' : \'Sign in\'}</button>',
  '    </form>',
  '  );',
  '}',
  '',
  '/** A link written the old way (/pages/x?tab=…&recordId=…): its query reaches the page. */',
  'function LegacyPath({ to }: { to: string }) {',
  '  const { search, hash } = useLocation();',
  '  return <Navigate to={{ pathname: to, search, hash }} replace />;',
  '}',
  '',
  '/** LOCKSCREEN(): the screen is covered until the PIN of the till that locked it is typed. */',
  'function LockScreen({ onOpen }: { onOpen: () => void }) {',
  "  const [pin, setPin] = useState('');",
  "  const [error, setError] = useState('');",
  '  const unlock = async () => {',
  "    try { await unlockTill(pin); setPin(''); setError(''); onOpen(); }",
  "    catch (failure) { setError(failure instanceof Error ? failure.message : 'That PIN did not work'); }",
  '  };',
  '  return (',
  '    <div role="dialog" aria-label="Locked" style={{ position: \'fixed\', inset: 0, zIndex: 2147483000,',
  "      display: 'grid', placeItems: 'center', background: '#101828', color: '#fff' }}>",
  '      <div style={{ display: \'grid\', gap: 12, width: \'min(320px, 90vw)\' }}>',
  '        <h1 style={{ margin: 0, fontSize: 22 }}>Locked</h1>',
  '        <input type="password" inputMode="numeric" autoFocus value={pin} placeholder="Your PIN"',
  '          aria-label="Your PIN" onChange={event => setPin(event.target.value)}',
  "          onKeyDown={event => { if (event.key === 'Enter') void unlock(); }}",
  '          style={{ padding: 12, fontSize: 20 }} />',
  '        {error ? <p role="alert" style={{ margin: 0, color: \'#FDA29B\' }}>{error}</p> : null}',
  '        <button type="button" onClick={() => void unlock()} style={{ padding: 12, fontSize: 18 }}>Unlock</button>',
  '      </div>',
  '    </div>',
  '  );',
  '}',
  ''].join('\n');
 // INFOSCREEN / CONFIRMSCREEN / a failed action: the app's own dialog, over any page.
 const dialog=[HEADER,'',
  "import { useEffect, useState } from 'react';",
  importedModule('{ answerDialog }','./data'),
  '',
  "type Request = { id: string; kind: 'info' | 'confirm'; message: string };",
  '',
  '/** The app\'s own message box and question, never window.alert or window.confirm. */',
  'export function AppDialog() {',
  '  const [request, setRequest] = useState<Request | null>(null);',
  '  useEffect(() => {',
  '    const ask = (event: Event) => {',
  '      const detail = (event as CustomEvent<Request>).detail;',
  '      if (detail && detail.id) setRequest(detail);',
  '    };',
  "    window.addEventListener('app:dialog', ask);",
  "    return () => window.removeEventListener('app:dialog', ask);",
  '  }, []);',
  '  if (!request) return null;',
  '  const answer = (value: boolean) => {',
  '    const asked = request;',
  '    setRequest(null);',
  '    answerDialog(asked.id, value);',
  '  };',
  '  return (',
  '    <div className="app-dialog" role="alertdialog" aria-modal="true"',
  "      aria-label={request.kind === 'confirm' ? 'Please confirm' : 'Message'}>",
  '      <div className="app-dialog__box">',
  '        <p className="app-dialog__message">{request.message}</p>',
  '        <div className="app-dialog__actions">',
  "          {request.kind === 'confirm' ? (",
  '            <button type="button" onClick={() => answer(false)}>No</button>',
  '          ) : null}',
  '          <button type="button" autoFocus onClick={() => answer(true)}>',
  "            {request.kind === 'confirm' ? 'Yes' : 'OK'}",
  '          </button>',
  '        </div>',
  '      </div>',
  '    </div>',
  '  );',
  '}',
  ''].join('\n');
 const css=['/* This app\'s own look: the page styles build on these values. */','',
  ':root { font-family: system-ui, sans-serif; }',
  'body { margin: 0; overflow: hidden; }','#root { padding: 0; }',
  '/* An image with no source shows nothing, not a broken-image icon. */',
  'img[src=""], img:not([src]) { display: none; }',
  '/* A MultiPage\'s own tab strip (a page with no active-page formula). */',
  '.tabs { display: flex; gap: 4px; padding: 2px 0; }',
  '.tabs button { font: inherit; padding: 2px 8px; border: 1px solid #d0d5dd; border-radius: 6px;',
  '  background: #fff; cursor: pointer; }','.tabs button.active { background: #EAF0FD; border-color: #2453D6; }',
  '/* A card grid or an ID card grid: one card per record. */',
  '.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));',
  '  gap: 10px; align-content: start; overflow: auto; }',
  '.card { display: flex; flex-direction: column; gap: 2px; padding: 8px; border: 1px solid #E4E7EC;',
  '  border-radius: 8px; background: #fff; text-align: left; }',
  '.card img { width: 100%; height: 72px; object-fit: cover; border-radius: 6px; }',
  '.card-field { font-size: 12px; color: #475467; }',
  '.card-buttons { display: flex; gap: 6px; margin-top: 4px; }',
  '/* A Dock\'s items. */','.dock { display: flex; gap: 6px; flex-wrap: wrap; }',
  '/* A popup (SCREEN page popup) draws its page over the current one. */',
  '.app-popup { position: fixed; inset: 0; z-index: 2147482000; display: grid; place-items: center;',
  '  background: rgba(16, 24, 40, 0.45); }',
  '.app-popup__frame { position: relative; max-width: 96vw; max-height: 92vh;',
  '  overflow: hidden; background: #fff; border-radius: 10px; box-shadow: 0 20px 60px rgba(16, 24, 40, 0.35); }',
  '.app-popup__close { position: absolute; top: 6px; right: 6px; z-index: 1; width: 32px; height: 32px;',
  '  border: 0; border-radius: 16px; background: #F2F4F7; font-size: 20px; line-height: 1; cursor: pointer; }',
  '/* The app\'s own dialog: one message or question, over the page. */',
  '.app-dialog { position: fixed; inset: 0; z-index: 2147482500; display: grid; place-items: center;',
  '  background: rgba(16, 24, 40, 0.45); }',
  '.app-dialog__box { width: min(420px, 92vw); padding: 18px; border-radius: 10px; background: #fff;',
  '  box-shadow: 0 20px 60px rgba(16, 24, 40, 0.35); }',
  '.app-dialog__message { margin: 0 0 16px; font-size: 16px; white-space: pre-wrap; }',
  '.app-dialog__actions { display: flex; gap: 8px; justify-content: flex-end; }',
  '.app-dialog__actions button { font: inherit; padding: 8px 16px; border: 1px solid #D0D5DD;',
  '  border-radius: 6px; background: #fff; cursor: pointer; }',
  '.app-dialog__actions button:last-child { background: #2453D6; border-color: #2453D6; color: #fff; }',
  '/* The app\'s own sign-in. */',
  '.app-signin { display: grid; gap: 12px; width: min(360px, 90vw); margin: 12vh auto 0; }',
  '.app-signin h1 { margin: 0; font-size: 22px; }',
  '.app-signin label { display: grid; gap: 4px; font-size: 14px; color: #475467; }',
  '.app-signin input { padding: 10px; font: inherit; border: 1px solid #D0D5DD; border-radius: 6px; }',
  '.app-signin button { padding: 10px; font: inherit; border: 0; border-radius: 6px;',
  '  background: #2453D6; color: #fff; cursor: pointer; }',
  '.app-signin__error { margin: 0; color: #B42318; }',''].join('\n');
 const config=[HEADER,'',"import react from '@vitejs/plugin-react';","import { defineConfig } from 'vite';",'',
  '// The One-engine server this app reads from: set UNE_API_URL (e.g. http://127.0.0.1:4000).',
  'const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;',
  "const api = env?.UNE_API_URL || 'http://127.0.0.1:4000';",
  '',
  'export default defineConfig({','  plugins: [react()],',
  "  server: { host: '127.0.0.1', proxy: { '/api': { target: api, changeOrigin: true } } },",
  "  preview: { proxy: { '/api': { target: api, changeOrigin: true } } },",
  '});',''].join('\n');
 // The app is typechecked in strict mode: a page cannot read a row it was not given.
 const tsconfig=JSON.stringify({compilerOptions:{target:'ES2022',lib:['ES2022','DOM','DOM.Iterable'],
  module:'ESNext',moduleResolution:'Bundler',jsx:'react-jsx',strict:true,skipLibCheck:true,noEmit:true,
  forceConsistentCasingInFileNames:true,noFallthroughCasesInSwitch:true,noImplicitOverride:true,
  allowImportingTsExtensions:false,types:['vite/client']},include:['**/*.ts','**/*.tsx']},null,2)+'\n';
 const width=[HEADER,'',
  "import { useEffect, useState } from 'react';",'',
  '/** The window width, kept up to date when the window is resized. */',
  'export function useScreenWidth(): number {',
  '  const [width, setWidth] = useState(() => window.innerWidth);',
  '  useEffect(() => {',
  '    const onResize = () => setWidth(window.innerWidth);',
  '    window.addEventListener(\'resize\', onResize);',
  '    return () => window.removeEventListener(\'resize\', onResize);',
  '  }, []);',
  '  return width;',
  '}',''].join('\n');
 return [{path:'package.json',content:packageJson},{path:'index.html',content:indexHtml},
  {path:'main.tsx',content:main},{path:'App.tsx',content:app},
  {path:'dialog.tsx',content:dialog},...DATA_FILES,
  {path:'app.css',content:css},{path:'vite.config.ts',content:config},{path:'tsconfig.json',content:tsconfig},
  {path:'eslint.config.js',content:eslintConfig},{path:'.prettierrc.json',content:prettierConfig},
  ...(input.themeCss?[{path:'theme.css',content:input.themeCss}]:[]),
  ...(input.screenSwitcher?[{path:'useScreenWidth.ts',content:width}]:[]),
  ...(input.pairScreens?[{path:'pairScreens.tsx',content:pairSource(input.appApi)}]:[]),
  {path:'print.tsx',content:printSource(input.pages)}];
}

/* ---------------- the clean output ---------------- */

/** The address the platform serves an app from: it keeps the name it already has. */
/** A comment that talks about the builder: where the file came from, not what it does. */
const BUILDER_NOTE=/\bGENERATED\b|\bGenerated by\b|\bUne\b|\bune[-.:@]|\bbuilder\b/i;

/**
 * The builder's words in code (not in a comment, not the platform's own page address).
 *
 * The converter may not write them: `Une`, an `une-` class, an `une.` or `@une/` import.
 * A file's own words - "June." in a label, "tune-up" in a heading - are its words and are
 * NOT matched: the name needs a boundary before it, so `June.` (J|une.) and `tune-up`
 * (t|une-) are left alone.
 */
const BUILDER_WORD=/\bUne\b|\bune[-.:@][A-Za-z@/]|@une\//;

/** Every place a file still says the builder's name: `path:line: the line`. */
export function builderWordsIn(files:readonly AppFile[]):string[]{
 const found:string[]=[];
 for(const file of files??[]){
  const text=String(file.content??'').split(PLATFORM).join('');
  text.split('\n').forEach((line,index)=>{
   // A comment was already removed; a line that still says it is code or text.
   if(BUILDER_WORD.test(line))found.push(file.path+':'+(index+1)+': '+line.trim().slice(0,160));
  });
 }
 return found;
}

/** Fail the conversion when any file still names the builder (the gate's check). */
export function assertCleanOutput(files:readonly AppFile[]):void{
 const found=builderWordsIn(files);
 if(found.length)throw new Error('The output still names the builder:\n'+found.join('\n'));
}

const PLATFORM='/une/apps/';

/**
 * A generated file, with nothing of the builder left in it: no "generated" header, no
 * builder vocabulary, no `data-library-component-id`, no `une-` class prefix. The pass runs
 * over every file of the app - the page's, the component's and the server's - so the app reads
 * as if a developer wrote it.
 */
export function cleanGeneratedFile(path:string,content:string):string{
 let text=String(content??'');
 // The platform's own address is part of the app API: it is put back untouched.
 const kept='\u0000platform\u0000';
 text=text.split(PLATFORM).join(kept);
   // A comment that says where the file came from, rather than what it does, goes. Only a
  // comment: a line of the app's own (a label, a formula) is never matched by this.
  text=text.replace(/^[ \t]*\/\*[\s\S]*?\*\/\n?/gm,(block:string)=>
   BUILDER_NOTE.test(block)?'':block);
  text=text.replace(/^[ \t]*\/\/[^\n]*\n?/gm,(line:string)=>
   BUILDER_NOTE.test(line)?'':line);
  // The builder's own id attribute and what it points at: nothing of it may print.
  text=text.replace(/\s+data-library-component-id(?:=(?:"[^"]*"|\{[^}]*\}))?/g,'');
  text=text.replace(/data-library-component-id/g,'');
 text=text.split(kept).join(PLATFORM);
 // text(text(x)), String(String(x)), Number(Number(x)): one wrapper is enough.
 if(/\.(?:ts|tsx)$/.test(path)&&!path.startsWith('data/')&&path!=='lib/formulas.ts')text=simplifyCode(text);
 // Generous spacing, no trailing spaces, one newline at the end.
 text=text.replace(/[ \t]+$/gm,'').replace(/\n{3,}/g,'\n\n').replace(/^\n+/,'');
 return text.endsWith('\n')?text:text+'\n';
}

/**
 * The file as the app ships it: through the app's own Prettier settings, so what is written is
 * what `prettier --check` accepts, not something the reader reformats first. Only a file that is
 * being split is formatted here; a Prettier that cannot be run leaves the text as it was.
 */
const PRETTIER=join(dirname(fileURLToPath(import.meta.url)),'..','..','..','..','..','node_modules','prettier','bin','prettier.cjs');
const FORMATTED=new Set(['.ts','.tsx','.css','.json','.html']);
/** Every file of the app through the app's own Prettier settings, in one Prettier run. */
function formatted(files:AppFile[]):AppFile[]{
 const dir=mkdtempSync(join(tmpdir(),'app-format-'));
 try{
  const config=files.find(file=>file.path==='.prettierrc.json');
  writeFileSync(join(dir,'.prettierrc.json'),config?config.content:'{}','utf8');
  const wanted=files.filter(file=>FORMATTED.has(file.path.slice(file.path.lastIndexOf('.')))
   &&file.path!=='package.json');
  for(const file of wanted){
   const target=join(dir,file.path);
   mkdirSync(dirname(target),{recursive:true});
   writeFileSync(target,file.content,'utf8');
  }
  execFileSync(process.execPath,[PRETTIER,'--write','--log-level','silent','--no-error-on-unmatched-pattern',dir],
   {timeout:240000,stdio:'ignore'});
  const done=new Map(wanted.map(file=>[file.path,readFileSync(join(dir,file.path),'utf8')]));
  return files.map(file=>({path:file.path,content:done.get(file.path)??file.content}));
 }catch{return files;}
 finally{rmSync(dir,{recursive:true,force:true});}
}

/** Every file of the app, cleaned (see cleanGeneratedFile). */
export function cleanGeneratedFiles(files:readonly AppFile[]):AppFile[]{
 return formatted(pruneUnusedFiles(files.map(file=>({path:file.path,content:cleanGeneratedFile(file.path,file.content)}))));
}
