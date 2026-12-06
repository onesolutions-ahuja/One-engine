import {defineComponent} from '../define.js';

/** Une `smart_card_grid` -> a responsive grid of cards, one per record. */
export const cardGrid = defineComponent({
  type: 'card_grid',
  name: 'CardGrid',
  props: {
    items: 'options',
    title: 'text',
    actionLabel: 'text',
    empty: 'text',
    onSelect: 'handler',
  },
  alias: {label: 'title', textSource: 'title'},
  empty: true,
  tsx: `import './CardGrid.css';

export type CardGridItem = {
  id?: string;
  title?: string;
  description?: string;
  image?: string;
  values?: readonly {label?: string; value?: string | number}[];
};

export type CardGridProps = {
  items?: readonly CardGridItem[];
  title?: string;
  /** The word on each card's button. */
  actionLabel?: string;
  empty?: string;
  onSelect?: (id: string) => void;
  className?: string;
};

export default function CardGrid({
  items = [],
  title,
  actionLabel = 'Open',
  empty = 'Nothing to show',
  onSelect,
  className,
}: CardGridProps) {
  return (
    <section className={['card-grid', className].filter(Boolean).join(' ')}>
      {title ? <h2 className="card-grid__heading">{title}</h2> : null}
      {items.length === 0 ? (
        <p className="card-grid__empty">{empty}</p>
      ) : (
        <div className="card-grid__grid">
          {items.map((item, index) => {
            const id = item.id ?? String(index);
            return (
              <article key={id} className="card-grid__card">
                {item.image ? <img className="card-grid__image" src={item.image} alt="" /> : null}
                <div className="card-grid__body">
                  {item.title ? <h3 className="card-grid__title">{item.title}</h3> : null}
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
                {onSelect ? (
                  <button type="button" className="card-grid__action" onClick={() => onSelect(id)}>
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
  color: var(--color-text);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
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
  padding: var(--space-4);
}

.card-grid__title {
  margin: 0;
  color: var(--color-text);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-bold);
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
  font-size: var(--font-size-sm);
}

.card-grid__value dt {
  color: var(--color-text-muted);
}

.card-grid__value dd {
  margin: 0;
  color: var(--color-text);
  font-weight: var(--font-weight-medium);
}

.card-grid__action {
  margin: 0 var(--space-4) var(--space-4);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-brand);
  font-family: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.card-grid__action:hover {
  background: var(--color-brand-soft);
}

.card-grid__empty {
  margin: 0;
  padding: var(--space-5);
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-md);
  color: var(--color-text-muted);
  text-align: center;
}

@media (max-width: 768px) {
  .card-grid__grid {
    grid-template-columns: 1fr;
  }
}
`,
});
