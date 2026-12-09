/** Dashboard (Smart Till's Dashboard tab): today's figures, the last 7 days, payment mix and low stock. */
import type { ReactNode } from 'react';
import { dashboard, type Bar } from '../domain/reports';
import { money } from '../lib/money';
import { useTill } from '../ui/hooks';
import { TopBar } from '../ui/TopBar';
import './DashboardScreen.css';

function Tile({ title, value, sub, colour }: { title: string; value: ReactNode; sub?: string; colour: string }) {
  return (
    <div className="dash-tile">
      <div><small>{title}</small><strong>{value}</strong>{sub && <span>{sub}</span>}</div>
      <i style={{ background: colour }} />
    </div>
  );
}

/** Bars drawn with plain CSS. `vertical` draws columns (days), otherwise rows. */
export function BarChart({ title, items, vertical, format = money }: { title: string; items: Bar[]; vertical?: boolean; format?: (value: number) => string }) {
  return (
    <figure className={'dash-chart' + (vertical ? ' vertical' : '')}>
      <figcaption>{title}</figcaption>
      {!items.length && <p className="muted">Nothing yet.</p>}
      <div className="dash-bars">
        {items.map(item => (
          <div key={item.label} className="dash-bar">
            <span className="dash-bar-label">{item.label}</span>
            <span className="dash-bar-track"><span style={vertical ? { height: item.share * 100 + '%' } : { width: item.share * 100 + '%' }} /></span>
            <span className="dash-bar-value">{format(item.value)}</span>
          </div>
        ))}
      </div>
    </figure>
  );
}

export function LowStockTable({ rows }: { rows: Array<{ id: string; name: string; level: number; state: string }> }) {
  return (
    <div className="dash-table">
      <table className="grid">
        <thead><tr><th>Product</th><th className="num">Stock</th><th>Status</th></tr></thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.id}><td>{row.name}</td><td className="num">{row.level}</td>
              <td className={row.state === 'OK' ? 'ok' : 'error'}>{row.state}</td></tr>
          ))}
          {!rows.length && <tr><td colSpan={3} className="muted">No products track stock.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export default function DashboardScreen() {
  const ctx = useTill();
  const data = dashboard(ctx);
  return (
    <div className="screen">
      <TopBar title="Dashboard" />
      <div className="dash">
        <div className="dash-tiles">
          <Tile title="Gross sales · Today" value={money(data.gross)} sub={'Yesterday ' + money(data.grossYesterday)} colour="#34C759" />
          <Tile title="Transactions · Today" value={data.count} sub={'Yesterday ' + data.countYesterday} colour="#007AFF" />
          <Tile title="Average sale · Today" value={money(data.average)} colour="#AF52DE" />
          <Tile title="Held sales · Now" value={data.held} colour="#FF9500" />
        </div>
        <div className="dash-row">
          <BarChart title="Payment mix · 7 days" items={data.payMix} />
          <BarChart title="Sales · last 7 days" items={data.byDay} vertical />
          <section className="dash-low"><h2>Low stock</h2><LowStockTable rows={data.lowStock.filter(row => row.state !== 'OK')} /></section>
        </div>
      </div>
    </div>
  );
}
