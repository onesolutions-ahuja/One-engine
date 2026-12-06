/**
 * OneTill: which screen shows. No router: a till has one screen at a time, and the
 * address bar is hidden in the installed app anyway.
 */
import { lazy, Suspense, useState, type ComponentType } from 'react';
import { NavContext, NoticeHost, type Nav, type ScreenName } from './ui/kit';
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
  kitchen: lazy(() => import('./screens/KitchenScreen')),
  tables: lazy(() => import('./screens/TablesScreen')),
  cashup: lazy(() => import('./screens/CashupScreen')),
  reports: lazy(() => import('./screens/ReportsScreen')),
  catalogue: lazy(() => import('./screens/CatalogueScreen')),
  customers: lazy(() => import('./screens/CustomersScreen')),
  staff: lazy(() => import('./screens/StaffScreen')),
  settings: lazy(() => import('./screens/SettingsScreen')),
  display: lazy(() => import('./screens/DisplayScreen')),
};

export default function App() {
  const ctx = useTill();
  const [where, setWhere] = useState<{ screen: ScreenName; params: Record<string, string> }>({ screen: 'sale', params: {} });
  const signedIn = !!ctx.session.state.staff && !ctx.session.state.locked;
  // The customer display needs no sign-in on its own screen (/#display).
  const screen: ScreenName = location.hash === '#display' ? 'display' : signedIn ? where.screen : 'login';
  const nav: Nav = { screen, params: where.params, go: (next, params = {}) => setWhere({ screen: next, params }) };
  const Screen = SCREENS[screen] ?? SaleScreen;
  return (
    <NavContext.Provider value={nav}>
      <NoticeHost>
        <Suspense fallback={<div className="screen center muted">Loading…</div>}>
          <Screen />
        </Suspense>
      </NoticeHost>
    </NavContext.Provider>
  );
}
