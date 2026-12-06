/** The bar on top of every till screen: till, who is signed in, online state, lock, menu. */
import { useEffect, useState } from 'react';
import { tillName } from '../domain/context';
import { useNav } from './kit';
import { useSyncStatus, useTill } from './hooks';

export function TopBar({ title, onMenu }: { title?: string; onMenu?: () => void }) {
  const ctx = useTill();
  const sync = useSyncStatus();
  const { screen, go } = useNav();
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setClock(new Date()), 30_000); return () => clearInterval(timer); }, []);
  return (
    <header className="topbar">
      {screen !== 'sale' && <button className="btn ghost" onClick={() => go('sale')}>‹ Till</button>}
      <strong className="topbar-title">{title ?? tillName(ctx)}</strong>
      <span className="muted">{ctx.session.state.staff?.name}</span>
      <span className={'badge ' + (sync.online ? (sync.error ? 'warn' : 'ok') : 'warn')} title={sync.error || undefined}>
        {!sync.online ? 'Offline' : sync.error ? 'Sync problem' : 'Online'}
        {sync.pending ? ' · ' + sync.pending + ' to send' : ''}
      </span>
      <span className="clock">{clock.toTimeString().slice(0, 5)}</span>
      <button className="btn ghost" aria-label="Lock" onClick={() => { ctx.session.lock(); go('login'); }}>🔒</button>
      {onMenu && <button className="btn ghost" aria-label="Menu" onClick={onMenu}>☰</button>}
    </header>
  );
}
