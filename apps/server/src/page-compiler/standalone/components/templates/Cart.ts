import {defineComponent} from '../define.js';

/** Une `smart_cart` -> the till's cart: its lines, its quantities and its total. */
export const cart = defineComponent({
  type: 'cart',
  name: 'Cart',
  props: {
    title: 'text',
    lines: 'options',
    total: 'number',
    empty: 'text',
    onQuantity: 'handler',
    onRemove: 'handler',
  },
  alias: {label: 'title'},
  empty: true,
  tsx: `import './Cart.css';

export type CartLine = {
  id: string;
  label: string;
  quantity: number;
  price?: number;
  image?: string;
};

export type CartProps = {
  title?: string;
  lines?: readonly CartLine[];
  /** The total to show; worked out from the lines when absent. */
  total?: number;
  empty?: string;
  onQuantity?: (id: string, delta: number) => void;
  onRemove?: (id: string) => void;
  className?: string;
};

export default function Cart({
  title = 'Cart',
  lines = [],
  total,
  empty = 'The cart is empty',
  onQuantity,
  onRemove,
  className,
}: CartProps) {
  const sum = lines.reduce((amount, line) => amount + (line.price ?? 0) * line.quantity, 0);
  const shown = total ?? sum;
  return (
    <section className={['cart', className].filter(Boolean).join(' ')}>
      <header className="cart__header">
        <h2 className="cart__title">{title}</h2>
        <span className="cart__count">{lines.length}</span>
      </header>
      {lines.length === 0 ? (
        <p className="cart__empty">{empty}</p>
      ) : (
        <ul className="cart__lines">
          {lines.map((line) => (
            <li key={line.id} className="cart__line">
              {line.image ? <img className="cart__image" src={line.image} alt="" /> : null}
              <div className="cart__body">
                <span className="cart__label">{line.label}</span>
                {line.price === undefined ? null : (
                  <span className="cart__price">{line.price.toFixed(2)}</span>
                )}
              </div>
              <div className="cart__quantity">
                <button
                  type="button"
                  className="cart__step"
                  aria-label={'One less ' + line.label}
                  onClick={onQuantity ? () => onQuantity(line.id, -1) : undefined}
                >
                  −
                </button>
                <span className="cart__count-value">{line.quantity}</span>
                <button
                  type="button"
                  className="cart__step"
                  aria-label={'One more ' + line.label}
                  onClick={onQuantity ? () => onQuantity(line.id, 1) : undefined}
                >
                  +
                </button>
              </div>
              {onRemove ? (
                <button
                  type="button"
                  className="cart__remove"
                  aria-label={'Remove ' + line.label}
                  onClick={() => onRemove(line.id)}
                >
                  ×
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <footer className="cart__footer">
        <span className="cart__total-label">Total</span>
        <span className="cart__total">{shown.toFixed(2)}</span>
      </footer>
    </section>
  );
}
`,
  css: `.cart {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
}

.cart__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--color-border);
}

.cart__title {
  margin: 0;
  color: var(--color-text);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
}

.cart__count {
  min-width: 28px;
  padding: 2px var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--color-brand-soft);
  color: var(--color-brand);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
  text-align: center;
}

.cart__lines {
  display: flex;
  flex: 1;
  flex-direction: column;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.cart__line {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-4);
  border-bottom: 1px solid var(--color-border);
}

.cart__image {
  width: 44px;
  height: 44px;
  border-radius: var(--radius-sm);
  object-fit: cover;
  background: var(--color-surface-muted);
}

.cart__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.cart__label {
  color: var(--color-text);
  font-size: var(--font-size-md);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cart__price {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.cart__quantity {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
}

.cart__step {
  width: 32px;
  height: 32px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: var(--font-size-md);
  cursor: pointer;
}

.cart__step:hover {
  border-color: var(--color-brand);
  color: var(--color-brand);
}

.cart__count-value {
  min-width: 24px;
  text-align: center;
  font-weight: var(--font-weight-medium);
}

.cart__remove {
  border: 0;
  background: transparent;
  color: var(--color-text-subtle);
  font-size: var(--font-size-lg);
  cursor: pointer;
}

.cart__remove:hover {
  color: var(--color-danger);
}

.cart__empty {
  margin: 0;
  padding: var(--space-6);
  color: var(--color-text-muted);
  text-align: center;
}

.cart__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--color-border);
  background: var(--color-surface-muted);
  border-radius: 0 0 var(--radius-lg) var(--radius-lg);
}

.cart__total-label {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.cart__total {
  color: var(--color-text);
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-bold);
}
`,
});
