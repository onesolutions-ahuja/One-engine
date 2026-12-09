/**
 * The dock bars (as on Smart Till): the till's own dock, and the KDS dock.
 * A docked screen is drawn at 1920 x 1080: the screen on top, the dock along the bottom.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Fit } from './Fit';
import { Icon } from './icons';
import { useNav, type ScreenName } from './kit';
import { useTill } from './hooks';

export type DockItem = { label: string; icon: string; screen: ScreenName; params?: Record<string, string> };

/** The till's dock. Kitchen and Tables live behind KDS. */
export const TILL_DOCK: DockItem[] = [
  { label: 'Till', icon: 'till', screen: 'sale' },
  { label: 'Dashboard', icon: 'dashboard', screen: 'dashboard' },
  { label: 'Catalogue', icon: 'catalogue', screen: 'catalogue' },
  { label: 'Reports', icon: 'reports', screen: 'reports' },
  { label: 'Stock', icon: 'stock', screen: 'stock' },
  { label: 'KDS', icon: 'kitchen', screen: 'kds', params: { tab: 'Kitchen' } },
  { label: 'Settings', icon: 'settings', screen: 'settings' },
  { label: 'Cash count', icon: 'cash', screen: 'cashup' },
];

/** The KDS page's dock: Kitchen, Dashboard and Tables are tabs of one page; Settings is its own page. */
export const KDS_DOCK: DockItem[] = [
  { label: 'Kitchen', icon: 'kitchen', screen: 'kds', params: { tab: 'Kitchen' } },
  { label: 'Dashboard', icon: 'dashboard', screen: 'kds', params: { tab: 'Dashboard' } },
  { label: 'Tables', icon: 'tables', screen: 'kds', params: { tab: 'Tables' } },
  { label: 'Settings', icon: 'settings', screen: 'kdssettings' },
];

/** Screens the till dock covers (Customers and Staff sit under Catalogue). */
const DOCK_OF: Partial<Record<ScreenName, ScreenName>> = { customers: 'catalogue', staff: 'catalogue' };

export function DockBar({ items }: { items: DockItem[] }) {
  const { screen, params, go } = useNav();
  const here = DOCK_OF[screen] ?? screen;
  const width = Math.max(420, items.length * 160);
  return (
    <nav className="dock" aria-label="Navigation" style={{ left: (1920 - width) / 2, width }}>
      {items.map(item => {
        const active = item.screen === here && (!item.params?.tab || item.params.tab === (params.tab ?? 'Kitchen'));
        return (
          <button key={item.label} type="button" className={'dock-item' + (active ? ' active' : '')} onClick={() => go(item.screen, item.params)}>
            <Icon name={item.icon} />
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 15_000); return () => clearInterval(timer); }, []);
  return <div className="dock-clock">{now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}  {now.toTimeString().slice(0, 5)}</div>;
}

/** A screen with a dock under it: the shop logo bottom left, the dock in the middle, the clock bottom right. */
export function Docked({ dock, children }: { dock: DockItem[]; children: ReactNode }) {
  const ctx = useTill();
  const logo = String(ctx.session.state.company.Logo ?? '');
  const shop = String(ctx.session.state.company.Name ?? ctx.session.state.company.CompanyName ?? '');
  return (
    <Fit className="docked">
      <div className="docked-body">{children}</div>
      <div className="dock-logo">{logo ? <img src={logo} alt={shop} /> : <strong>{shop}</strong>}</div>
      <DockBar items={dock} />
      <Clock />
    </Fit>
  );
}
