import {cssImport, defineComponent} from '../define.js';

/** Une `smart_multipage` -> a screen with several pages and a page strip. */
export const multiPage = defineComponent({
  type: 'multipage',
  name: 'MultiPage',
  props: {
    pages: 'list',
    active: 'text',
    onChange: 'handler',
  },
  children: true,
  tsx: cssImport('MultiPage') + `import {Children, useState} from 'react';
import type {ReactNode} from 'react';

export type MultiPageProps = {
  /** The page names, in drawing order. */
  pages?: readonly string[];
  /** The open page's name. Without it the component keeps the open page itself. */
  active?: string;
  children?: ReactNode;
  onChange?: (page: string) => void;
  className?: string;
};

export default function MultiPage({pages = [], active, children, onChange, className,}: MultiPageProps) {
  const [own, setOwn] = useState(0);
  const chosen = active === undefined ? own : Math.max(0, pages.indexOf(active));
  const current = Math.min(chosen, Math.max(0, pages.length - 1));
  const panels = Children.toArray(children);
  const choose = (index: number) => {
    if (active === undefined) setOwn(index);
    const page = pages[index];
    if (page !== undefined) onChange?.(page);
  };
  return (
    <section className={['multi-page', className].filter(Boolean).join(' ')} >
      {pages.length > 1 ? (
        <nav className="multi-page__strip" aria-label="Pages">
          {pages.map((page, index) => (
            <button
              key={page}
              type="button"
              className={'multi-page__page' + (index === current ? ' multi-page__page--active' : '')}
              aria-current={index === current ? 'page' : undefined}
              onClick={() => choose(index)}
            >
              {page}
            </button>
          ))}
        </nav>
      ) : null}
      <div className="multi-page__panel">{panels[current] ?? null}</div>
    </section>
  );
}
`,
  css: `.multi-page {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
}

.multi-page__strip {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.multi-page__page {
  padding: var(--space-2) var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: var(--color-surface);
  color: var(--color-text-muted);
  font-family: inherit;
  font-size: var(--font-size-sm);
  cursor: pointer;
}

.multi-page__page--active {
  background: var(--color-brand);
  border-color: var(--color-brand);
  color: var(--color-on-brand);
}

.multi-page__panel {
  min-width: 0;
}
`,
});
