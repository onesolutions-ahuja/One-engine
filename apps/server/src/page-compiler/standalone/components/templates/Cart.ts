import {cssImport, defineComponent, siblingImport} from '../define.js';

/**
 * Une `smart_cart` -> the till's cart.
 *
 * A five-column table (product, price, quantity, total, discount) with a
 * supporting line, up to two custom row buttons, an optional summary, quantity
 * steps, grouping and an empty state. The rows are prepared by page logic; the
 * saved looks are CSS rules for this instance's class.
 */
export const cart = defineComponent({
  type: 'cart',
  name: 'Cart',
  props: {
    title: 'text',
    supportingText: 'text',
    lines: 'options',
    columns: 'options',
    columnVisibility: 'options',
    currencyCode: 'text',
    summaryVisible: 'boolean',
    subtotalLabel: 'text',
    subtotalValue: 'text',
    discountLabel: 'text',
    discountValue: 'text',
    taxLabel: 'text',
    taxValue: 'text',
    totalLabel: 'text',
    totalValue: 'text',
    actions: 'options',
    showQuantity: 'boolean',
    selectedId: 'text',
    emptyTitle: 'text',
    emptySubtitle: 'text',
    totalLines: 'number',
    onSelect: 'handler',
    onQuantity: 'handler',
    onAction: 'handler',
    className: 'text',
  },
  alias: {label: 'title', cartSupportingSource: 'supportingText', emptyText: 'emptyTitle'},
  empty: true,
  tsx: cssImport('Cart') + siblingImport('AssetImage') + `

export type CartAlign = 'left' | 'center' | 'right';

export type CartColumn = {
  /** The heading above the column. */
  label?: string;
  visible?: boolean;
  width?: number;
  align?: CartAlign | '';
  /** The saved bold heading, and its text size in pixels. */
  bold?: boolean;
  textSize?: number;
};

/** The saved width, weight and size of one column, as a CSS style. */
const columnStyle = (column: CartColumn): {width?: string; fontWeight?: number; fontSize?: string} => ({
  ...(column.width ? {width: column.width + 'px'} : {}),
  ...(column.bold ? {fontWeight: 700} : {}),
  ...(column.textSize ? {fontSize: column.textSize + 'px'} : {}),
});

export type CartLine = {
  id: string;
  /** Product name (column 1). */
  label?: string;
  image?: string;
  /** Supporting text under the product name. */
  supporting?: string;
  quantity?: number | null;
  /** A calculated quantity cannot be stepped. */
  fixed?: boolean;
  /** One value per column; column 1 falls back to \`label\`, column 3 to \`quantity\`. */
  cells?: readonly (string | number | null | undefined)[];
};

export type CartAction = {
  key: string;
  label: string;
  /** Where the page saved the button; empty when it saved no place. */
  placement?: CartAlign | '';
};

export type CartProps = {
  title?: string;
  /** The item count or supporting line under the header. */
  supportingText?: string;
  lines?: readonly CartLine[];
  /** The five columns, in the saved order. */
  columns?: readonly CartColumn[];
  /** Indices of the columns that are switched on; all when omitted. */
  columnVisibility?: readonly (number | string)[];
  /** Formats numeric amounts; the page passes its currency. */
  currencyCode?: string;
  summaryVisible?: boolean;
  subtotalLabel?: string;
  subtotalValue?: string | number | null;
  discountLabel?: string;
  discountValue?: string | number | null;
  taxLabel?: string;
  taxValue?: string | number | null;
  totalLabel?: string;
  totalValue?: string | number | null;
  /** Up to two custom row buttons, shown on the selected row. */
  actions?: readonly CartAction[];
  /** Shows the −/+ steps; off when the quantity is not editable. */
  showQuantity?: boolean;
  selectedId?: string;
  emptyTitle?: string;
  emptySubtitle?: string;
  /** Total lines before the max-lines limit, to say what is hidden. */
  totalLines?: number;
  onSelect?: (id: string) => void;
  onQuantity?: (id: string, delta: number) => void;
  onAction?: (key: string, id: string) => void;
  className?: string;
};

const COLUMN_HEADINGS = ['Product', 'Price', 'Quantity', 'Total', 'Discount'];

export default function Cart({
  title = 'Cart',
  supportingText,
  lines = [],
  columns = [],
  columnVisibility,
  currencyCode,
  summaryVisible = true,
  subtotalLabel = 'Subtotal',
  subtotalValue,
  discountLabel = 'Discount',
  discountValue,
  taxLabel = 'Tax',
  taxValue,
  totalLabel = 'Total',
  totalValue,
  actions = [],
  showQuantity = true,
  selectedId,
  emptyTitle = 'No items yet',
  emptySubtitle = 'Tap a product to add it to the sale.',
  totalLines,
  onSelect,
  onQuantity,
  onAction,
  className,
}: CartProps) {
  const amount = (value: string | number | null | undefined): string => {
    if (value === null || value === undefined || value === '') return '—';
    if (typeof value !== 'number') return value;
    if (!currencyCode) return value.toFixed(2);
    try {
      return new Intl.NumberFormat(undefined, {style: 'currency', currency: currencyCode}).format(value);
    } catch {
      return value.toFixed(2);
    }
  };
  const column = (index: number): CartColumn => columns[index] ?? {label: COLUMN_HEADINGS[index]};
  // An empty saved alignment is the left edge, never a broken class name.
  const alignOf = (index: number): CartAlign => column(index).align || 'left';
  const visible = [0, 1, 2, 3, 4].filter(index =>
    columnVisibility ? columnVisibility.some(item => item === index || item === 'Column ' + (index + 1)) : column(index).visible !== false);
  const cellValue = (line: CartLine, index: number): string | number | null | undefined =>
    line.cells?.[index] ?? (index === 0 ? line.label : index === 2 ? line.quantity : undefined);
  const hidden = totalLines !== undefined && totalLines > lines.length ? totalLines - lines.length : 0;
  const step = (line: CartLine, delta: number): void => {
    if (!onQuantity || line.fixed) return;
    onQuantity(line.id, delta);
  };
  return (
    <section className={['cart', className].filter(Boolean).join(' ')} aria-label="Cart">
      <header className="cart__header">
        <span className="cart__title">{title}</span>
      </header>
      <div className="cart__supporting">{supportingText}</div>
      <div className="cart__table" role="region" aria-label="Cart items" tabIndex={0}>
        <div className="cart__columns" aria-label="Cart columns">
          {visible.map(index => (
            <span
              key={index}
              className={'cart__column-heading cart__align--' + alignOf(index)}
              style={columnStyle(column(index))}
            >
              {column(index).label ?? COLUMN_HEADINGS[index]}
            </span>
          ))}
        </div>
        {visible.length === 0 ? (
          <p className="cart__note">No columns selected</p>
        ) : lines.length === 0 ? (
          <div className="cart__empty">
            <span className="cart__empty-title">{emptyTitle}</span>
            {emptySubtitle ? <span className="cart__empty-subtitle">{emptySubtitle}</span> : null}
          </div>
        ) : (
          <div className="cart__rows">
            {lines.map(line => {
              const selected = selectedId === line.id;
              return (
                <div key={line.id} className={'cart__row-wrap' + (selected ? ' is-selected' : '')}>
                  <div
                    className="cart__row"
                    role="button"
                    tabIndex={0}
                    aria-selected={selected}
                    aria-expanded={selected}
                    onClick={event => {
                      if ((event.target as HTMLElement).closest('button')) return;
                      onSelect?.(line.id);
                    }}
                    onKeyDown={event => {
                      if (event.target !== event.currentTarget) return;
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onSelect?.(line.id);
                      }
                    }}
                  >
                    {visible.map(index => {
                      const align = alignOf(index);
                      const width = columnStyle(column(index));
                      if (index === 0) {
                        return (
                          <div key={index} className={'cart__product cart__align--' + align} style={width}>
                            {line.image ? <AssetImage className="cart__image" src={line.image} /> : null}
                            <div className="cart__product-text">
                              <span className="cart__label">{line.label ?? 'Product'}</span>
                              {line.supporting ? <span className="cart__row-supporting">{line.supporting}</span> : null}
                            </div>
                          </div>
                        );
                      }
                      if (index === 2 && showQuantity && !line.fixed) {
                        return (
                          <div key={index} className={'cart__quantity cart__align--' + align} style={width}>
                            <button
                              type="button"
                              className="cart__step cart__step--decrease"
                              aria-label={'Decrease quantity for ' + (line.label ?? 'item')}
                              onClick={() => step(line, -1)}
                            >
                              −
                            </button>
                            <span className="cart__quantity-value">{cellValue(line, index) ?? 0}</span>
                            <button
                              type="button"
                              className="cart__step cart__step--increase"
                              aria-label={'Increase quantity for ' + (line.label ?? 'item')}
                              onClick={() => step(line, 1)}
                            >
                              +
                            </button>
                          </div>
                        );
                      }
                      const value = cellValue(line, index);
                      return (
                        <span key={index} className={'cart__cell cart__align--' + align} style={width}>

                          {value === null || value === undefined || value === '' ? '—' : amount(value)}
                        </span>
                      );
                    })}
                  </div>
                  {selected && actions.length > 0 ? (
                    <div className="cart__actions" role="group" aria-label="Actions for the selected item">
                      {actions.map(action => (
                        <button
                          key={action.key}
                          type="button"
                          className={'cart__button' + (action.key === 'customButton2' ? ' cart__button--2' : '')}
                          onClick={() => onAction?.(action.key, line.id)}
                        >
                          {action.label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
        {hidden > 0 ? (
          <div className="cart__cut" role="status">
            {'Showing ' + lines.length + ' of ' + (totalLines ?? lines.length) + ' lines'}
          </div>
        ) : null}
      </div>
      {summaryVisible ? (
        <section className="cart__summary" aria-label="Cart summary">
          {[
            {label: subtotalLabel, value: subtotalValue},
            {label: discountLabel, value: discountValue},
            {label: taxLabel, value: taxValue},
          ].map(row => (
            <div key={row.label} className="cart__summary-line">
              <span>{row.label}</span>
              <span>{amount(row.value)}</span>
            </div>
          ))}
          <div className="cart__total">
            <span>{totalLabel}</span>
            <span>{amount(totalValue)}</span>
          </div>
        </section>
      ) : null}
      <footer className="cart__footer" />
    </section>
  );
}
`,
  css: `.cart {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
}

.cart__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
}

.cart__title {
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
}

.cart__supporting {
  padding: 0 var(--space-4) var(--space-2);
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.cart__supporting:empty {
  display: none;
}

.cart__table {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: auto;
}

.cart__columns,
.cart__row {
  display: grid;
  grid-template-columns: minmax(0, 2.2fr) repeat(4, minmax(0, 1fr));
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-4);
}

.cart__columns {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  text-transform: uppercase;
}

.cart__column-heading,
.cart__cell {
  display: flex;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cart__align--left {
  justify-content: flex-start;
  text-align: left;
}

.cart__align--center {
  justify-content: center;
  text-align: center;
}

.cart__align--right {
  justify-content: flex-end;
  text-align: right;
}

.cart__rows {
  display: flex;
  flex-direction: column;
}

.cart__row-wrap {
  border-bottom: 1px solid var(--color-border);
}

.cart__row {
  cursor: pointer;
}

.cart__row:hover {
  background: var(--color-surface-muted);
}

.cart__product {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
}

.cart__image {
  width: 40px;
  height: 40px;
  flex: 0 0 auto;
  border-radius: var(--radius-sm);
  object-fit: cover;
  background: var(--color-surface-muted);
}

.cart__product-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.cart__label {
  overflow: hidden;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cart__row-supporting {
  overflow: hidden;
  color: var(--color-text-subtle);
  font-size: var(--font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cart__quantity {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.cart__step {
  width: 28px;
  height: 28px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  cursor: pointer;
}

.cart__quantity-value {
  min-width: 20px;
  text-align: center;
  font-size: var(--font-size-sm);
}

.cart__actions {
  display: flex;
  gap: var(--space-2);
  padding: 0 var(--space-4) var(--space-2);
}

.cart__button {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  padding: var(--space-1) var(--space-3);
  color: var(--color-text);
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.cart__empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  padding: var(--space-6) var(--space-4);
  text-align: center;
}

.cart__empty-title {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.cart__empty-subtitle {
  color: var(--color-text-subtle);
  font-size: var(--font-size-xs);
}

.cart__note,
.cart__cut {
  margin: 0;
  padding: var(--space-2) var(--space-4);
  color: var(--color-text-subtle);
  font-size: var(--font-size-xs);
}

.cart__footer {
  border-top: 1px solid var(--color-border);
}

.cart__footer:empty {
  display: none;
}

.cart__summary {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--color-border);
}

.cart__summary-line,
.cart__total {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.cart__total {
  padding-top: var(--space-2);
  border-top: 1px solid var(--color-border);
  color: var(--color-text);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
}
`,
});
