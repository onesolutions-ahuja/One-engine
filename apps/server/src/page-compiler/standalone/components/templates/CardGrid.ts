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
    selectedId: 'text',
    columns: 'number',
    rows: 'number',
    padding: 'number',
    minWidth: 'number',
    cardWidth: 'number',
    imagePlacement: 'text',
    badgeVisible: 'boolean',
    badgeAlignment: 'text',
    cardButtonPlacement: 'text',
    overlayFrosted: 'boolean',
    overlayBlur: 'number',
    detailsReveal: 'text',
    onSelect: 'handler',
    onAction: 'handler',
    className: 'text',
  },
  alias: {label: 'title', textSource: 'title'},
  empty: true,
  tsx: cssImport('CardGrid') + siblingImport('AssetImage') + siblingImport('Icon') + `import type {CSSProperties} from 'react';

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
  /** The icon saved for the button (its id); drawn before the words. */
  icon?: string;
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
  selectedId?: string;
  /** Cards across the grid; 0 or absent lets the cards flow by their own width. */
  columns?: number;
  /** Cards down the grid; 0 or absent shows every card. */
  rows?: number;
  /** Padding inside each card, in pixels. */
  padding?: number;
  /** The narrowest a card may be, in pixels. */
  minWidth?: number;
  /** A fixed card width in pixels. */
  cardWidth?: number;
  /** Where the picture sits: top, bottom, left or right of the text, or "overlay" (fills the card, text floats on it). */
  imagePlacement?: string;
  /** Whether the saved badge draws on each card. */
  badgeVisible?: boolean;
  /** Where the badge sits in the card's title row. */
  badgeAlignment?: string;
  /** Where the card's own button sits: start or end of the button row. */
  cardButtonPlacement?: string;
  /** Overlay only: the text box is see-through with a blur of the picture behind it. */
  overlayFrosted?: boolean;
  /** Overlay only: blur strength in pixels (default 12). */
  overlayBlur?: number;
  /** "selected": the description and buttons show only on the selected card. */
  detailsReveal?: string;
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
  selectedId,
  columns,
  rows,
  padding,
  minWidth,
  cardWidth,
  imagePlacement,
  badgeVisible = true,
  badgeAlignment,
  cardButtonPlacement,
  overlayFrosted,
  overlayBlur,
  detailsReveal,
  onSelect,
  onAction,
  className,
}: CardGridProps) {
  const across = columns && columns > 0 ? Math.floor(columns) : 0;
  const down = rows && rows > 0 ? Math.floor(rows) : 0;
  const limit = across && down ? across * down : 0;
  const shown = limit > 0 ? items.slice(0, limit) : items;
  const gridStyle = across || cardWidth || minWidth
    ? {
        gridTemplateColumns: across
          ? 'repeat(' + across + ', minmax(0, 1fr))'
          : cardWidth
            ? 'repeat(auto-fill, ' + cardWidth + 'px)'
            : 'repeat(auto-fill, minmax(' + (minWidth ?? 210) + 'px, 1fr))',
      }
    : undefined;
  const bodyStyle = padding !== undefined ? {padding: padding + 'px'} : undefined;
  const placement = imagePlacement === 'bottom' ? 'bottom'
    : imagePlacement === 'left' ? 'left'
      : imagePlacement === 'right' ? 'right'
        : imagePlacement === 'overlay' ? 'overlay' : 'top';
  const overlay = placement === 'overlay';
  const blur = overlayBlur !== undefined && Number.isFinite(overlayBlur) ? Math.max(0, Math.min(60, overlayBlur)) : 12;
  const overlayClass = 'card-grid__overlay' + (overlayFrosted ? ' card-grid__overlay--frosted' : '');
  const overlayStyle = overlayFrosted ? ({'--card-grid-blur': blur + 'px'} as CSSProperties) : undefined;
  return (
    <section className={['card-grid', className].filter(Boolean).join(' ')} >
      {title ? <h2 className="card-grid__heading" >{title}</h2> : null}
      {supporting ? <p className="card-grid__supporting" >{supporting}</p> : null}
      {shown.length === 0 ? (
        <p className="card-grid__empty">{empty}</p>
      ) : (
        <div className="card-grid__grid" style={gridStyle} >
          {shown.map((item, index) => {
            const id = item.id ?? String(index);
            const content = (
              <>
                <div className="card-grid__body" style={bodyStyle}>
                  <div className="card-grid__header">
                  <div className={'card-grid__title-row' + (badgeAlignment === 'left' ? ' card-grid__title-row--badge-left' : '')}>
                    <h3 className="card-grid__title">{item.title}</h3>
                    {item.badge && badgeVisible !== false ? <span className="card-grid__badge" >{item.badge}</span> : null}
                  </div>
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
                  <div className={'card-grid__actions' + (cardButtonPlacement === 'start' ? ' card-grid__actions--start' : '')}>
                    {actions.map(action => (
                      <button
                        key={action.key}
                        type="button"
                        className={'card-grid__button' + (action.key === 'customButton2' ? ' card-grid__button--2' : '')}
                        onClick={event => {
                          event.stopPropagation();
                          onAction?.(action.key, id);
                        }}
                      >
                        {action.icon ? <Icon name={action.icon} size={18} /> : null}
                        {action.label ? <span>{action.label}</span> : null}
                      </button>
                    ))}
                    {onSelect ? (
                      <button type="button" className="card-grid__card-button" onClick={event => { event.stopPropagation(); onSelect(id); }}>
                        {actionLabel}
                      </button>
                    ) : null}
                  </div>
                ) : onSelect ? (
                  <button type="button" className="card-grid__card-button" onClick={event => { event.stopPropagation(); onSelect(id); }}>
                    {actionLabel}
                  </button>
                ) : null}
              </>
            );
            return (
              <article
                key={id}
                className={'card-grid__card card-grid__card--image-' + placement + (selectedId === id ? ' is-selected' : '')
                  + (detailsReveal === 'selected' ? ' card-grid__card--reveal' : '')}
                onClick={() => onSelect?.(id)}
              >
                {item.image ? <AssetImage className="card-grid__image" src={item.image} /> : null}
                {overlay ? <div className={overlayClass} style={overlayStyle}>{content}</div> : content}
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
  min-width: 0;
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

.card-grid__card.is-selected {
  border-color: var(--color-brand);
}

.card-grid__card--image-left,
.card-grid__card--image-right {
  flex-wrap: wrap;
  flex-direction: row;
  align-items: stretch;
}

.card-grid__card--image-left .card-grid__body,
.card-grid__card--image-right .card-grid__body {
  flex: 1 1 55%;
}

.card-grid__card--image-right .card-grid__image {
  order: 2;
}

.card-grid__card--image-bottom .card-grid__image {
  order: 2;
}

.card-grid__card--image-left .card-grid__image,
.card-grid__card--image-right .card-grid__image {
  flex: 0 0 40%;
  width: 40%;
  height: auto;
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

.card-grid__title-row--badge-left {
  flex-direction: row-reverse;
  justify-content: flex-end;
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

.card-grid__actions--start {
  flex-direction: row-reverse;
}

.card-grid__header {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.card-grid__button,
.card-grid__card-button {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  padding: var(--space-1) var(--space-3);
  color: var(--color-text);
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.card-grid__card-button {
  margin-left: auto;
  border-color: var(--color-brand);
  color: var(--color-brand);
}

.card-grid__actions--start .card-grid__card-button {
  margin-left: 0;
  margin-right: auto;
}

.card-grid__card--image-overlay {
  position: relative;
  min-height: 180px;
}

.card-grid__card--image-overlay .card-grid__image {
  position: absolute;
  inset: 0;
  height: 100%;
}

.card-grid__overlay {
  position: absolute;
  left: var(--space-2);
  right: var(--space-2);
  bottom: var(--space-2);
  z-index: 1;
  display: flex;
  flex-direction: column;
  max-height: calc(100% - 2 * var(--space-2));
  overflow-y: auto;
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: var(--shadow-sm);
}

.card-grid__overlay--frosted {
  background: color-mix(in srgb, var(--color-surface) 60%, transparent);
  -webkit-backdrop-filter: blur(var(--card-grid-blur, 12px)) saturate(160%);
  backdrop-filter: blur(var(--card-grid-blur, 12px)) saturate(160%);
  border: 1px solid rgba(255, 255, 255, 0.35);
  box-shadow: none;
}

@media (prefers-reduced-transparency: reduce) {
  .card-grid__overlay--frosted {
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    background: var(--color-surface);
  }
}

.card-grid__card--reveal:not(.is-selected) .card-grid__description,
.card-grid__card--reveal:not(.is-selected) .card-grid__actions,
.card-grid__card--reveal:not(.is-selected) > .card-grid__card-button,
.card-grid__card--reveal:not(.is-selected) .card-grid__overlay > .card-grid__card-button {
  display: none;
}

.card-grid__empty {
  margin: 0;
  padding: var(--space-6);
  color: var(--color-text-muted);
  text-align: center;
}
`,
});
