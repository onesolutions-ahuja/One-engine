import {cssImport, defineComponent, siblingImport} from '../define.js';

/** Une `smart_ticket_board` -> tickets as cards, each with its status. */
export const ticketBoard = defineComponent({
  type: 'ticket_board',
  name: 'TicketBoard',
  props: {
    title: 'text',
    tickets: 'options',
    empty: 'text',
    warnMinutes: 'number',
    lateMinutes: 'number',
    newSeconds: 'number',
    selectedId: 'text',
    actions: 'options',
    badgeVisible: 'boolean',
    cardPadding: 'number',
    onOpen: 'handler',
    onAction: 'handler',
    onLongPress: 'handler',
    onChange: 'handler',
  },
  alias: {label: 'title'},
  empty: true,
  tsx: cssImport('TicketBoard') + siblingImport('Icon') + `

export type Ticket = {
  id: string;
  title: string;
  subtitle?: string;
  status?: string;
  /** How long the ticket has been open; drives the amber/red tone. */
  ageMinutes?: number;
  isNew?: boolean;
  lines?: readonly string[];
  badge?: string;
  /** The section of the board the ticket belongs to. */
  section?: string;
  tone?: 'default' | 'brand' | 'success' | 'warning' | 'danger';
};

export type TicketBoardProps = {
  title?: string;
  tickets?: readonly Ticket[];
  empty?: string;
  /** Amber after this many minutes; red after the second. */
  warnMinutes?: number;
  lateMinutes?: number;
  newSeconds?: number;
  /** The ticket the page has selected. */
  selectedId?: string;
  /** The saved custom buttons, drawn on every ticket. */
  /** The two saved buttons: words, an icon (its id), or both. */
  actions?: readonly {key: string; label: string; icon?: string}[];
  /** Whether the saved badge draws on each ticket. */
  badgeVisible?: boolean;
  /** Padding inside each ticket, in pixels. */
  cardPadding?: number;
  onOpen?: (id: string) => void;
  onAction?: (key: string, id: string) => void;
  /** A ticket moved on (an action tapped): its id and the action, for its Change event. */
  onChange?: (id: string, key: string) => void;
  /** A press held on a ticket. */
  onLongPress?: (id: string) => void;
  className?: string;
};

export default function TicketBoard({
  title,
  tickets = [],
  empty = 'No tickets',
  warnMinutes = 10,
  lateMinutes = 15,
  newSeconds = 60,
  selectedId,
  actions = [],
  badgeVisible = true,
  cardPadding,
  onOpen,
  onAction,
  onChange,
  onLongPress,
  className,
}: TicketBoardProps) {
  return (
    <section className={['ticket-board', className].filter(Boolean).join(' ')} >
      {title ? <h2 className="ticket-board__header">{title}</h2> : null}
      {tickets.length === 0 ? (
        <p className="ticket-board__empty">{empty}</p>
      ) : (
        <ul className="ticket-board__list ticket-board__grid">
          {tickets.map(ticket => {
            const tone = ticket.tone ?? (ticket.ageMinutes !== undefined && ticket.ageMinutes >= lateMinutes
              ? 'danger'
              : ticket.ageMinutes !== undefined && ticket.ageMinutes >= warnMinutes ? 'warning' : 'default');
            const isNew = ticket.isNew ?? (ticket.ageMinutes !== undefined && ticket.ageMinutes * 60 <= newSeconds);
            return (
              <li
                key={ticket.id}
                className={'ticket-board__ticket ticket-board__row' + (ticket.id === selectedId ? ' is-selected' : '')}
                style={cardPadding !== undefined ? {padding: cardPadding + 'px'} : undefined}
                onContextMenu={onLongPress ? (event) => { event.preventDefault(); onLongPress(ticket.id); } : undefined}
              >
                <div className="ticket-board__head">
                  <div className="ticket-board__body">
                    <span className="ticket-board__name">{ticket.title}</span>
                    {ticket.subtitle ? <span className="ticket-board__row-supporting">{ticket.subtitle}</span> : null}
                  </div>
                  {ticket.badge && badgeVisible !== false ? <span className="ticket-board__badge">{ticket.badge}</span> : null}
                  {isNew ? <span className="ticket-board__new" >New</span> : null}
                  {ticket.status ? (
                    <span className={'ticket-board__status ticket-board__status--' + tone} >
                      {ticket.status}
                    </span>
                  ) : null}
                </div>
                {ticket.lines && ticket.lines.length > 0 ? (
                  <ul className="ticket-board__lines">
                    {ticket.lines.map((line, index) => <li key={index}>{line}</li>)}
                  </ul>
                ) : null}
                {(onAction || onChange) && actions.length > 0 ? (
                  <div className="ticket-board__actions">
                    {actions.map(action => (
                      <button key={action.key} type="button" className={'ticket-board__button' + (action.key === 'customButton2' ? ' ticket-board__button--2' : '')} onClick={() => { onAction?.(action.key, ticket.id); onChange?.(ticket.id, action.key); }} aria-label={action.label || action.icon}>
                        {action.icon ? <Icon name={action.icon} size={18} /> : null}
                        {action.label ? <span>{action.label}</span> : null}
                      </button>
                    ))}
                  </div>
                ) : null}
                {onOpen ? (
                  <button type="button" className="ticket-board__button ticket-board__button--open" onClick={() => onOpen(ticket.id)}>
                    Open
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
`,
  css: `.ticket-board {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
}

.ticket-board__header {
  margin: 0;
  color: var(--color-text);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
}

.ticket-board__list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.ticket-board__ticket {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.ticket-board__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.ticket-board__ticket.is-selected {
  border-color: var(--color-brand);
}

.ticket-board__badge {
  padding: 0 var(--space-2);
  border-radius: var(--radius-md);
  background: var(--color-brand-soft);
  color: var(--color-brand);
  font-size: var(--font-size-sm);
}

.ticket-board__actions {
  display: flex;
  gap: var(--space-2);
}

.ticket-board__name {
  color: var(--color-text);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-medium);
}

.ticket-board__row-supporting {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
}

.ticket-board__status {
  padding: 2px var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  white-space: nowrap;
}

.ticket-board__status--brand {
  background: var(--color-brand-soft);
  color: var(--color-brand);
}

.ticket-board__status--success {
  background: color-mix(in srgb, var(--color-success) 14%, white);
  color: var(--color-success);
}

.ticket-board__status--warning {
  background: color-mix(in srgb, var(--color-warning) 14%, white);
  color: var(--color-warning);
}

.ticket-board__status--danger {
  background: var(--color-danger-soft);
  color: var(--color-danger);
}

.ticket-board__button {
  padding: var(--space-1) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-brand);
  font-family: inherit;
  font-size: var(--font-size-sm);
  cursor: pointer;
}

.ticket-board__button:hover {
  background: var(--color-brand-soft);
}

.ticket-board__empty {
  margin: 0;
  padding: var(--space-5);
  color: var(--color-text-muted);
  text-align: center;
}
`,
});
