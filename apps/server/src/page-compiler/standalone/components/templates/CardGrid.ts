import {cssImport, defineComponent, siblingImport} from '../define.js';

/**
 * Une `smart_card_grid` -> a grid of cards, one per record.
 *
 * A card is made of the saved parts: header (title), supporting line,
 * badge, image, body, footer and up to two custom buttons. The grid's saved
 * looks are CSS rules for this instance's class, not inline styles.
 */
export const cardGrid = defineComponent({
  type: 'card_grid',
  name: 'CardGrid',
  props: {
    items: 'options',
    title: 'text',
    supporting: 'text',
    actionLabel: 'text',
    actions: 'options',
    empty: 'text',
    loading: 'boolean',
    selectedId: 'text',
    onSelect: 'handler',
    onAction: 'handler',
    className: 'text',
  },
  alias: {label: 'title', textSource: 'title'},
  empty: true,
  tsx: cssImport('CardGrid') + siblingImport('AssetImage') + `

export type CardGridItem = {
  id?: string;
  title?: string;
  description?: string;
  image?: string;
  badge?: string;
  footer?: string;
  values?: readonly {label?: string; value?: string | number}[];
};

export type CardGridAction = {
  key: 'customButton1' | 'customButton2' | 'cardButton';
  label: string;
};

export type CardGridProps = {
  items?: readonly CardGridItem[];
  title?: string;
  supporting?: string;
  /** The word on each card's main button. */
  actionLabel?: string;
  /** The saved custom buttons, drawn on every card. */
  actions?: readonly CardGridAction[];
  empty?: string;
  /** The first read has not finished: the empty text is not the truth yet. */
  loading?: boolean;
  selectedId?: string;
  onSelect?: (id: string) => void;
  onAction?: (action: CardGridAction['key'], id: string) => void;
  className?: string;
};

export default function CardGrid({
  items = [],
  title,
  supporting,
  actionLabel = 'Open',
  actions = [],
  empty = 'Nothing to show',
  loading = false,
  selectedId,
  onSelect,
  onAction,
  className,
}: CardGridProps) {
  return (
    <section className={['card-grid', className].filter(Boolean).join(' ')} >
      {title ? <h2 className="card-grid__heading" >{title}</h2> : null}
      {supporting ? <p className="card-grid__supporting" >{supporting}</p> : null}
      {items.length === 0 ? (
        loading ? (
          <p className="card-grid__empty" aria-live="polite">Loading…</p>
        ) : (
          <p className="card-grid__empty">{empty}</p>
        )
      ) : (
        <div className="card-grid__grid" >
          {items.map((item, index) => {
            // A card whose record has no Id is not a record: tapping it must not clear the pick.
            const id = item.id == null ? '' : String(item.id);
            return (
              <article
                key={id || String(index)}
                className={'card-grid__card' + (id && selectedId === id ? ' is-selected' : '')}
                onClick={() => { if (id) onSelect?.(id); }}
              >
                {item.image ? <AssetImage className="card-grid__image" src={item.image} /> : null}
                <div className="card-grid__body">
                  <div className="card-grid__title-row">
                    <h3 className="card-grid__title">{item.title}</h3>
                    {item.badge ? <span className="card-grid__badge" >{item.badge}</span> : null}
                  </div>
                  {item.description ? <p className="card-grid__description">{item.description}</p> : null}
                  {item.values && item.values.length > 0 ? (
                    <dl className="card-grid__values">
                      {item.values.map((entry, at) => (
                        <div key={at} className="card-grid__value">
                          {entry.label ? <dt>{entry.label}</dt> : null}
                          <dd>{entry.value}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </div>
                {item.footer ? <div className="card-grid__footer" >{item.footer}</div> : null}
                {actions.length > 0 ? (
                  <div className="card-grid__actions">
                    {actions.map(action => (
                      <button
                        key={action.key}
                        type="button"
                        className="card-grid__action"
                        
                        onClick={event => {
                          event.stopPropagation();
                          onAction?.(action.key, id);
                        }}
                      >
                        {action.label}
                      </button>
                    ))}
                    {onSelect ? (
                      <button type="button" className="card-grid__action card-grid__action--main" onClick={event => { event.stopPropagation(); if (id) onSelect?.(id); }}>
                        {actionLabel}
                      </button>
                    ) : null}
                  </div>
                ) : onSelect ? (
                  <button type="button" className="card-grid__action card-grid__action--main" onClick={event => { event.stopPropagation(); if (id) onSelect?.(id); }}>
                    {actionLabel}
                  </button>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
`,
  css: `.card-grid {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
}

.card-grid__heading {
  margin: 0;
  padding: 0 var(--space-1);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
}

.card-grid__supporting {
  margin: 0;
  padding: 0 var(--space-1);
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.card-grid__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: var(--space-4);
}

.card-grid__card {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: var(--shadow-sm);
  cursor: pointer;
}

.card-grid__image {
  width: 100%;
  height: 120px;
  object-fit: cover;
  background: var(--color-surface-muted);
}

.card-grid__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
}

.card-grid__title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.card-grid__title {
  margin: 0;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-bold);
}

.card-grid__badge {
  flex: 0 0 auto;
  padding: 2px var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--color-brand-soft);
  color: var(--color-brand);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
}

.card-grid__description {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.card-grid__values {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin: 0;
}

.card-grid__value {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
  font-size: var(--font-size-xs);
  color: var(--color-text-muted);
}

.card-grid__value dd {
  margin: 0;
  color: var(--color-text);
}

.card-grid__footer {
  padding: var(--space-2) var(--space-4);
  border-top: 1px solid var(--color-border);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
}

.card-grid__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  padding: 0 var(--space-4) var(--space-3);
}

.card-grid__action {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  padding: var(--space-1) var(--space-3);
  color: var(--color-text);
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.card-grid__action--main {
  margin-left: auto;
  border-color: var(--color-brand);
  color: var(--color-brand);
}

.card-grid__empty {
  margin: 0;
  padding: var(--space-6);
  color: var(--color-text-muted);
  text-align: center;
}
`,
});
