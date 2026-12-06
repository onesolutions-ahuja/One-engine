import {cssImport, defineComponent} from '../define.js';

/** Une `smart_navigation` -> the app's menu, as links or buttons. */
export const navigation = defineComponent({
  type: 'navigation',
  name: 'Navigation',
  props: {
    items: 'options',
    active: 'text',
    title: 'text',
    onSelect: 'handler',
  },
  alias: {label: 'title'},
  empty: true,
  tsx: cssImport('Navigation') + `

export type NavigationItem = {key: string; label: string; href?: string};

export type NavigationProps = {
  items?: readonly NavigationItem[];
  active?: string;
  title?: string;
  onSelect?: (key: string) => void;
  className?: string;
};

export default function Navigation({items = [], active, title, onSelect, className,}: NavigationProps) {
  return (
    <nav className={['navigation', className].filter(Boolean).join(' ')} aria-label={title ?? 'Menu'} >
      {title ? <span className="navigation__title">{title}</span> : null}
      <ul className="navigation__list">
        {items.map((item) => {
          const classes = 'navigation__item' + (item.key === active ? ' navigation__item--active' : '');
          return (
            <li key={item.key} className="navigation__entry">
              {item.href ? (
                <a
                  className={classes}
                  href={item.href}
                  aria-current={item.key === active ? 'page' : undefined}
                  onClick={onSelect ? () => onSelect(item.key) : undefined}
                >
                  {item.label}
                </a>
              ) : (
                <button
                  type="button"
                  className={classes}
                  aria-current={item.key === active ? 'page' : undefined}
                  onClick={onSelect ? () => onSelect(item.key) : undefined}
                >
                  {item.label}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
`,
  css: `.navigation {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}

.navigation__title {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.navigation__list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.navigation__item {
  display: block;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-md);
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}

.navigation__item:hover {
  background: var(--color-brand-soft);
  color: var(--color-brand);
}

.navigation__item--active {
  background: var(--color-brand-soft);
  color: var(--color-brand);
  font-weight: var(--font-weight-medium);
}

@media (max-width: 768px) {
  .navigation__list {
    flex-direction: row;
    flex-wrap: wrap;
  }
}
`,
});
