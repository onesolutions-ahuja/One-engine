/** Small shared pieces every screen uses: buttons, popups, number pad, messages. */
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { TillMessage } from '../domain/context';
import { money } from '../lib/money';

// ---- screens -------------------------------------------------------------------------------
/** The screens of the app. Add a name here and a case in App.tsx for a new screen. */
export type ScreenName = 'login' | 'sale' | 'pay' | 'refund' | 'kitchen' | 'tables' | 'reports'
  | 'cashup' | 'catalogue' | 'customers' | 'staff' | 'settings' | 'display';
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

/** Digits pad. `value` is the typed text; decimal adds a "." key. */
export function Numpad({ value, onChange, decimal, max = 12 }: { value: string; onChange: (value: string) => void; decimal?: boolean; max?: number }) {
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
      <Numpad value={text} onChange={setText} decimal />
      <button className="btn primary block" disabled={!Number(text)} onClick={() => onDone(Number(text))}>OK</button>
    </Modal>
  );
}
