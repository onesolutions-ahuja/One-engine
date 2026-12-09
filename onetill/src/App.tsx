/**
 * OneTill: which screen shows. No router: a till has one screen at a time, and the
 * address bar is hidden in the installed app anyway.
 * Screens are drawn at Smart Till's size (1920 x 1080) and scaled to the window. The till's screens
 * have the till dock under them; the KDS page has its own dock (Kitchen, Dashboard, Tables, Settings).
 */
import { lazy, Suspense, useState, type ComponentType } from 'react';
import { NavContext, NoticeHost, type Nav, type ScreenName } from './ui/kit';
import { Docked, KDS_DOCK, TILL_DOCK, type DockItem } from './ui/Dock';
import { Fit } from './ui/Fit';
import { useTill } from './ui/hooks';
import LoginScreen from './screens/LoginScreen';
import SaleScreen from './screens/SaleScreen';
import PayScreen from './screens/PayScreen';

/** Screens used less often load when first opened. */
const SCREENS: Partial<Record<ScreenName, ComponentType>> = {
  login: LoginScreen,
  sale: SaleScreen,
  pay: PayScreen,
  refund: lazy(() => import('./screens/RefundScreen')),
  dashboard: lazy(() => import('./screens/DashboardScreen')),
  kds: lazy(() => import('./screens/KdsScreen')),
  kdssettings: lazy(() => import('./screens/KdsSettingsScreen')),
  cashup: lazy(() => import('./screens/CashupScreen')),
  reports: lazy(() => import('./screens/ReportsScreen')),
  catalogue: lazy(() => import('./screens/CatalogueScreen')),
  customers: lazy(() => import('./screens/CustomersScreen')),
  staff: lazy(() => import('./screens/StaffScreen')),
  settings: lazy(() => import('./screens/SettingsScreen')),
  display: lazy(() => import('./screens/DisplayScreen')),
  stock: lazy(() => import('./screens/StockScreen')),
};

/** Which dock a screen has (none: drawn on its own). The sale and login screens draw their own frame. */
const DOCK: Partial<Record<ScreenName, DockItem[]>> = {
  dashboard: TILL_DOCK, catalogue: TILL_DOCK, customers: TILL_DOCK, staff: TILL_DOCK, reports: TILL_DOCK,
  settings: TILL_DOCK, cashup: TILL_DOCK, stock: TILL_DOCK, kds: KDS_DOCK, kdssettings: KDS_DOCK,
};
const OWN_FRAME: ScreenName[] = ['sale', 'login', 'display'];

export default function App() {
  const ctx = useTill();
  const [where, setWhere] = useState<{ screen: ScreenName; params: Record<string, string> }>({ screen: 'sale', params: {} });
  const signedIn = !!ctx.session.state.staff && !ctx.session.state.locked;
  // The customer display needs no sign-in on its own screen (/#display).
  const screen: ScreenName = location.hash === '#display' ? 'display' : signedIn ? where.screen : 'login';
  const nav: Nav = { screen, params: where.params, go: (next, params = {}) => setWhere({ screen: next, params }) };
  const Screen = SCREENS[screen] ?? SaleScreen;
  const page = <Suspense fallback={<div className="screen center muted">Loading…</div>}><Screen /></Suspense>;
  const dock = DOCK[screen];
  return (
    <NavContext.Provider value={nav}>
      <NoticeHost>
        {OWN_FRAME.includes(screen) ? page : dock ? <Docked dock={dock}>{page}</Docked> : <Fit>{page}</Fit>}
      </NoticeHost>
    </NavContext.Provider>
  );
}
