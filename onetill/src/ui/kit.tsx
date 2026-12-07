/** Small shared pieces every screen uses: buttons, popups, number pad, messages. */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { TillMessage } from '../domain/context';
import { money } from '../lib/money';

// ---- screens -------------------------------------------------------------------------------
/** The screens of the app. Add a name here and a case in App.tsx for a new screen. */
export type ScreenName = 'login' | 'sale' | 'pay' | 'refund' | 'dashboard' | 'kds' | 'kdssettings' | 'reports'
  | 'cashup' | 'catalogue' | 'customers' | 'staff' | 'settings' | 'display' | 'stock';
export type Nav = { screen: ScreenName; params: Record<string, string>; go: (screen: ScreenName, params?: Record<string, string>) => void };
export const NavContext = createContext<Nav>({ screen: 'login', params: {}, go: () => undefined });
export const useNav = () => useContext(NavContext);

// ---- messages ------------------------------------------------------------------------------
type Notice = { text: string; kind: 'info' | 'error' };
const NoticeContext = createContext<(notice: Notice) => void>(() => undefined);

export function NoticeHost({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<Notice | null>(null);
  return (
    <NoticeContext.Provider value={setNotice}>
      {children}
      {notice && (
        <div className="modal-backdrop" onClick={() => setNotice(null)}>
          <div className={'modal notice ' + notice.kind} role="alertdialog" onClick={event => event.stopPropagation()}>
            <p>{notice.text}</p>
            <button className="btn primary" autoFocus onClick={() => setNotice(null)}>OK</button>
          </div>
        </div>
      )}
    </NoticeContext.Provider>
  );
}

/**
 * Run a till action from a button: a TillMessage is shown to the cashier, any other error too.
 * Returns [run, busy].
 */
export function useAction() {
  const show = useContext(NoticeContext);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(work: () => Promise<T> | T): Promise<T | undefined> => {
    setBusy(true);
    try { return await work(); } catch (error) {
      show({ kind: error instanceof TillMessage ? 'info' : 'error', text: error instanceof Error ? error.message : String(error) });
      return undefined;
    } finally { setBusy(false); }
  }, [show]);
  return [run, busy] as const;
}
export const useNotice = () => useContext(NoticeContext);

// ---- layout pieces -------------------------------------------------------------------------
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-label={title} onClick={event => event.stopPropagation()}>
        <header className="modal-head"><h2>{title}</h2><button className="btn ghost" onClick={onClose} aria-label="Close">✕</button></header>
        {children}
      </div>
    </div>
  );
}

export const Money = ({ value }: { value: unknown }) => <>{money(value)}</>;

/**
 * The keyboard's number keys type into a pad too (top row and number pad): digits, "." when
 * allowed, Backspace deletes, Escape clears, Enter runs `onEnter`. Keys typed into a text box are left alone.
 */
export function useDigitKeys(value: string, onChange: (value: string) => void, { max = 12, decimal = false, onEnter, active = true }:
  { max?: number; decimal?: boolean; onEnter?: () => void; active?: boolean } = {}) {
  const latest = useRef({ value, onChange, onEnter });
  latest.current = { value, onChange, onEnter };
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const { value: typed, onChange: change, onEnter: enter } = latest.current;
      if (/^[0-9]$/.test(event.key)) { if (typed.length < max) change(typed + event.key); }
      else if ((event.key === '.' || event.key === ',') && decimal) { if (!typed.includes('.') && typed.length < max) change(typed + '.'); }
      else if (event.key === 'Backspace') change(typed.slice(0, -1));
      else if (event.key === 'Escape' || event.key === 'Delete') change('');
      else if (event.key === 'Enter') { if (!enter) return; enter(); }
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, max, decimal]);
}

/** Digits pad. `value` is the typed text; decimal adds a "." key. The keyboard's number keys work too. */
export function Numpad({ value, onChange, decimal, max = 12, onEnter }: { value: string; onChange: (value: string) => void; decimal?: boolean; max?: number; onEnter?: () => void }) {
  useDigitKeys(value, onChange, { max, decimal, onEnter });
  const press = (key: string) => {
    if (key === '⌫') return onChange(value.slice(0, -1));
    if (key === 'C') return onChange('');
    if (key === '.' && value.includes('.')) return;
    if (value.length >= max) return;
    onChange(value + key);
  };
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', decimal ? '.' : 'C', '0', '⌫'];
  return (
    <div className="numpad">
      {keys.map(key => <button key={key} type="button" className="btn key" onClick={() => press(key)}>{key}</button>)}
    </div>
  );
}

/** A popup asking for an amount (typed price, misc item, discount amount…). */
export function AmountPrompt({ title, onDone, onClose, label = 'Amount' }: { title: string; label?: string; onDone: (amount: number) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  return (
    <Modal title={title} onClose={onClose}>
      <div className="amount-display" aria-label={label}>{text ? '£' + text : <span className="muted">{label}</span>}</div>
      <Numpad value={text} onChange={setText} decimal onEnter={() => { if (Number(text)) onDone(Number(text)); }} />
      <button className="btn primary block" disabled={!Number(text)} onClick={() => onDone(Number(text))}>OK</button>
    </Modal>
  );
}
