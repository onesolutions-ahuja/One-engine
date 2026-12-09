/** The header of a till screen (Smart Till style): the page title, then till, who is signed in, online state and lock. */
import type { ReactNode } from 'react';
import { tillOf } from '../domain/context';
import { Icon } from './icons';
import { useNav } from './kit';
import { useSyncStatus, useTill } from './hooks';

export function TopBar({ title, onMenu, children }: { title?: string; onMenu?: () => void; children?: ReactNode }) {
  const ctx = useTill();
  const sync = useSyncStatus();
  const { screen, go } = useNav();
  const till = tillOf(ctx);
  return (
    <header className="topbar">
      {screen !== 'sale' && <button className="btn ghost back" onClick={() => go('sale')}><Icon name="back" size={22} /> Till</button>}
      <h1 className="topbar-title">{title ?? (till ? String(till.Name) : 'Unnamed till')}</h1>
      {children}
      <span className="spacer" />
      <span className="topbar-who"><strong>{till ? String(till.Name) : 'Unnamed till'}</strong> · {ctx.session.state.staff?.name}</span>
      <span className={'badge ' + (sync.online ? (sync.error ? 'warn' : 'ok') : 'warn')} title={sync.error || undefined}>
        {!sync.online ? 'Offline' : sync.error ? 'Sync problem' : 'Online'}
        {sync.pending ? ' · ' + sync.pending + ' to send' : ''}
      </span>
      <button className="btn lock" aria-label="Lock" title="Lock" onClick={() => { ctx.session.lock(); go('login'); }}><Icon name="lock" size={22} /></button>
      {onMenu && <button className="btn ghost" aria-label="Menu" onClick={onMenu}>☰</button>}
    </header>
  );
}

/** Catalogue, Customers and Employees are the sections of the Catalogue dock item (as on Smart Till). */
export function CatalogueSections() {
  const { screen, go } = useNav();
  const items = [['catalogue', 'Products'], ['customers', 'Customers'], ['staff', 'Employees']] as const;
  return (
    <nav className="tabs">
      {items.map(([to, label]) => <button key={to} className={'tab' + (screen === to ? ' active' : '')} onClick={() => go(to)}>{label}</button>)}
    </nav>
  );
}
