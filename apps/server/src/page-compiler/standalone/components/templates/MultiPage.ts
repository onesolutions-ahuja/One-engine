import {cssImport, defineComponent} from '../define.js';

/** Une `smart_multipage` -> a screen with several pages and a page strip. */
export const multiPage = defineComponent({
  type: 'multipage',
  name: 'MultiPage',
  props: {
    onStart: 'handler',
    pages: 'options',
    active: 'text',
    requested: 'text',
    shown: 'text',
    tabBar: 'boolean',
    onChange: 'handler',
  },
  children: true,
  tsx: cssImport('MultiPage') + `import {Children, Suspense, useEffect, useRef, useState} from 'react';
import type {ReactNode} from 'react';

export type MultiPageTab = {key: string; label: string; icon?: string};

export type MultiPageProps = {
  /** The tabs, in drawing order; each is drawn by the child at the same place. */
  pages?: readonly MultiPageTab[];
  /** The tab the page's formula says is open; a tapped tab wins until this changes. */
  active?: string;
  /** The tab the page asked for (a SCREEN that names this MultiPage and a tab). */
  requested?: string;
  /** The keys of the tabs to show, separated by commas; blank shows every tab. */
  shown?: string;
  /** False when the tabs are switched only by the page's formula. */
  tabBar?: boolean;
  children?: ReactNode;
  onChange?: (key: string) => void;
  /** Runs once when this part of the screen first shows (its Start event). */
  onStart?: () => void;
  className?: string;
};

export default function MultiPage({
  pages = [],
  active,
  requested,
  shown,
  tabBar = true,
  children,
  onChange,
  onStart,
  className,
}: MultiPageProps) {
  useEffect(() => {
    onStart?.();
    // Once, on first show: the Start event does not run again on a redraw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [picked, setPicked] = useState<string | null>(requested || null);
  const mounted = useRef(false);
  // A new asked-for tab takes over; so does a new value of the page's formula (not on first paint).
  useEffect(() => {
    if (requested) setPicked(requested);
  }, [requested]);
  useEffect(() => {
    if (mounted.current) setPicked(null);
    mounted.current = true;
  }, [active]);
  const wanted = shown ? shown.split(',').map((key) => key.trim()).filter(Boolean) : null;
  const tabs = wanted ? pages.filter((page) => wanted.includes(page.key)) : pages;
  const open = tabs.find((page) => page.key === picked) ?? tabs.find((page) => page.key === active) ?? tabs[0];
  const panels = Children.toArray(children);
  // Only the open tab is drawn: the others are never made.
  const panel = open ? panels[pages.findIndex((page) => page.key === open.key)] : null;
  const choose = (key: string) => {
    setPicked(key);
    onChange?.(key);
  };
  return (
    <section className={['multi-page', className].filter(Boolean).join(' ')} >
      {tabBar && tabs.length > 0 ? (
        <nav className="multi-page__strip" role="tablist" aria-label="Pages">
          {tabs.map((page) => (
            <button
              key={page.key}
              type="button"
              role="tab"
              aria-selected={page.key === open?.key}
              className={'multi-page__page' + (page.key === open?.key ? ' multi-page__page--active' : '')}
              onClick={() => choose(page.key)}
            >
              {page.label}
            </button>
          ))}
        </nav>
      ) : null}
      <div className="multi-page__panel" role="tabpanel"><Suspense fallback={null}>{panel ?? null}</Suspense></div>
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
