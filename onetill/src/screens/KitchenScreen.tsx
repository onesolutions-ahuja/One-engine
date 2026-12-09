/**
 * The kitchen (KDS page, Kitchen tab): one ticket per order. Tap a line to tick it, hold a line to say how many were made,
 * "Complete" bumps the ticket (for the chosen kitchen section), "Recall last" brings it back.
 */
import { useRef, useState } from 'react';
import { board, bump, lastBumpedOrder, recallLast, sections, setMade, ticketInfo, ticketTitle, toggleLine, type Source } from '../domain/kitchen';
import { num } from '../lib/money';
import type { Row } from '../lib/store';
import { printKitchenTicket } from '../print/kitchenTicket';
import { Modal, useAction } from '../ui/kit';
import { TopBar } from '../ui/TopBar';
import { useTill } from '../ui/hooks';
import './KitchenScreen.css';

const SOURCES: Source[] = ['All', 'Tables', 'Online'];
const HOLD_MS = 600;

/** A line that reacts to a tap, or to a press held for about half a second. */
function useHold(onTap: () => void, onHold: () => void) {
  const timer = useRef<number>();
  const held = useRef(false);
  const stop = () => { window.clearTimeout(timer.current); };
  return {
    onPointerDown: () => { held.current = false; timer.current = window.setTimeout(() => { held.current = true; onHold(); }, HOLD_MS); },
    onPointerUp: () => { stop(); if (!held.current) onTap(); },
    onPointerLeave: stop, onPointerCancel: stop,
    onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
  };
}

function TicketLine({ line, onTap, onHold }: { line: Row; onTap: () => void; onHold: () => void }) {
  const hold = useHold(onTap, onHold);
  const status = String(line.KitchenStatus);
  const note = [line.Options, line.Note].filter(Boolean).join(' ');
  return (
    <li className={'ticket-line ' + (status === 'Done' ? 'done' : status === 'Short' ? 'short' : status === 'Void' ? 'void' : '')} {...hold}>
      <span className="qty-n">{num(line.Quantity)}</span>
      <span>{String(line.Name)}{note && <small>{note}</small>}</span>
      <span className="muted">
        {status === 'Short' ? 'Made ' + num(line.MadeQty) + ' of ' + num(line.Quantity) : status === 'Void' ? 'Not made' : num(line.Course) > 1 ? 'C' + num(line.Course) : ''}
      </span>
    </li>
  );
}

/** The Kitchen tab of the KDS page (Smart Till's kitchen board): tickets on the left, the tapped ticket on the right. */
export default function KitchenScreen() {
  const ctx = useTill();
  const [run] = useAction();
  const [section, setSection] = useState('');
  const [source, setSource] = useState<Source>('All');
  const [made, setMadeFor] = useState<Row | null>(null);
  const [selected, setSelected] = useState('');
  const tickets = board(ctx, section, source);
  const open = tickets.find(ticket => ticket.order.Id === selected) ?? tickets[0];

  const complete = (orderId: string) => run(async () => {
    await bump(ctx, orderId, section);
    // The slip is a bonus: a printer problem must not undo the bump.
    await printKitchenTicket(ctx, orderId).catch(() => undefined);
  });
  const lineList = (lines: Row[]) => (
    <ul className="ticket-lines">
      {lines.map(line => (
        <TicketLine key={line.Id} line={line} onTap={() => void run(() => toggleLine(ctx, line.Id))} onHold={() => setMadeFor(line)} />
      ))}
    </ul>
  );

  return (
    <div className="screen kitchen">
      <TopBar title="Kitchen">
        <button className={'chip' + (!section ? ' active' : '')} onClick={() => setSection('')}>All sections</button>
        <div className="chips kitchen-sections">
          {sections(ctx).map(row => (
            <button key={row.Id} className={'chip' + (section === row.Id ? ' active' : '')} onClick={() => setSection(row.Id)}>{String(row.Name)}</button>
          ))}
        </div>
        <div className="chips">
          {SOURCES.map(name => <button key={name} className={'tab' + (source === name ? ' active' : '')} onClick={() => setSource(name)}>{name}</button>)}
        </div>
        <button className="btn recall" disabled={!lastBumpedOrder()} onClick={() => void run(() => recallLast(ctx))}>Recall last</button>
      </TopBar>
      <div className="kitchen-body">
        <div className="kitchen-board">
          {!tickets.length ? <p className="center muted">No orders to make</p> : (
            <div className="tickets">
              {tickets.map(({ order, lines }) => (
                <section key={order.Id} className={'ticket' + (open?.order.Id === order.Id ? ' selected' : '')}>
                  <button className="ticket-head" onClick={() => setSelected(order.Id)}>
                    <strong>{ticketTitle(order)}</strong>
                    <span className="muted">{order.CreatedAt ? new Date(String(order.CreatedAt)).toTimeString().slice(0, 5) : ''}</span>
                    <small className="muted">{ticketInfo(order)}</small>
                  </button>
                  {lineList(lines)}
                  <div className="ticket-actions">
                    <button className="btn" onClick={() => void run(() => printKitchenTicket(ctx, order.Id))}>Print</button>
                    <button className="btn complete" onClick={() => void complete(order.Id)}>Complete</button>
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
        <aside className="kitchen-detail">
          {open ? <>
            <header><h2>{ticketTitle(open.order)}</h2><span className="muted">{ticketInfo(open.order)}</span></header>
            {lineList(open.lines)}
            <div className="ticket-actions">
              <button className="btn" onClick={() => void run(() => printKitchenTicket(ctx, open.order.Id))}>Print</button>
              <button className="btn complete" onClick={() => void complete(open.order.Id)}>Complete</button>
            </div>
          </> : <p className="center muted">Tap a ticket to see it here</p>}
        </aside>
      </div>
      {made && <MadePopup line={made} onClose={() => setMadeFor(null)} onPick={choice => { setMadeFor(null); void run(() => setMade(ctx, made.Id, choice)); }} />}
    </div>
  );
}

/** "How many were made?" for one line: all, some, or none (not made, "86"). */
function MadePopup({ line, onPick, onClose }: { line: Row; onPick: (made: number | 'none') => void; onClose: () => void }) {
  const quantity = num(line.Quantity);
  const counts = Array.from({ length: Math.max(0, quantity - 1) }, (_, at) => at + 1);
  return (
    <Modal title={quantity + ' x ' + String(line.Name)} onClose={onClose}>
      <p>How many were made?</p>
      <div className="chips">
        {counts.map(count => <button key={count} className="chip" onClick={() => onPick(count)}>{count} of {quantity}</button>)}
      </div>
      <div className="row-buttons">
        <button className="btn danger" onClick={() => onPick('none')}>Not made (86)</button>
        <button className="btn primary" onClick={() => onPick(quantity)}>All made</button>
      </div>
    </Modal>
  );
}
