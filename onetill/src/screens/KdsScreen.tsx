/**
 * The KDS page: Kitchen, Dashboard and Tables are tabs of one page (a MultiPage with its tab bar off);
 * the KDS dock switches between them. Settings is a page of its own (KdsSettingsScreen).
 */
import { lazy, useState } from 'react';
import { useNav } from '../ui/kit';
import { useTill } from '../ui/hooks';
import { TopBar } from '../ui/TopBar';
import { BarChart, LowStockTable } from './DashboardScreen';
import { dashboard } from '../domain/reports';
import KitchenScreen from './KitchenScreen';
import './DashboardScreen.css';

const TablesScreen = lazy(() => import('./TablesScreen'));

export const KDS_TABS = ['Kitchen', 'Dashboard', 'Tables'] as const;

/** Kitchen dashboard (Smart Till's): stock running low, and what is ordered and not made yet. */
function KitchenDashboard() {
  const ctx = useTill();
  const [tab, setTab] = useState<'Low stock' | 'Items ordered'>('Low stock');
  const waiting = new Map<string, number>();
  for (const line of ctx.store.list('OrderLine'))
    if (line.KitchenStatus !== 'Completed' && line.KitchenStatus !== 'Done' && line.KitchenStatus !== 'Void' && line.Order)
      waiting.set(String(line.Name ?? ''), (waiting.get(String(line.Name ?? '')) ?? 0) + Number(line.Quantity ?? 1));
  const top = Math.max(0, ...waiting.values());
  const ordered = [...waiting].map(([label, value]) => ({ label, value, share: top ? value / top : 0 })).sort((a, b) => b.value - a.value);
  return (
    <div className="screen">
      <TopBar title="Kitchen dashboard">
        <nav className="tabs">
          {(['Low stock', 'Items ordered'] as const).map(name => <button key={name} className={'tab' + (tab === name ? ' active' : '')} onClick={() => setTab(name)}>{name}</button>)}
        </nav>
      </TopBar>
      <div className="dash">
        {tab === 'Low stock'
          ? <div className="dash-low" style={{ gridRow: '1 / -1' }}><LowStockTable rows={dashboard(ctx).lowStock} /></div>
          : <div style={{ gridRow: '1 / -1', display: 'grid' }}><BarChart title="Items ordered" items={ordered} format={String} /></div>}
      </div>
    </div>
  );
}

export default function KdsScreen() {
  const { params } = useNav();
  const tab = KDS_TABS.includes(params.tab as (typeof KDS_TABS)[number]) ? params.tab : 'Kitchen';
  if (tab === 'Dashboard') return <KitchenDashboard />;
  if (tab === 'Tables') return <TablesScreen />;
  return <KitchenScreen />;
}
