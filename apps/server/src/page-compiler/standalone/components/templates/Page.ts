import {cssImport, defineComponent} from '../define.js';

/** The screen itself: its heading, its content and the width it is drawn at. */
export const page = defineComponent({
  type: 'page',
  name: 'Page',
  props: {
    title: 'text',
    brand: 'text',
    width: 'text',
  },
  children: true,
  tsx: cssImport('Page') + `import type {ReactNode} from 'react';

export type PageProps = {
  title?: string;
  /** The tenant's name, shown beside the title. */
  brand?: string;
  /** The widest the content may get; a phone always gets the full width. */
  width?: 'narrow' | 'standard' | 'wide';
  children?: ReactNode;
  className?: string;
};

export default function Page({title, brand, width = 'standard', children, className,}: PageProps) {
  return (
    <main className={['page', 'page--' + width, className].filter(Boolean).join(' ')} >
      {title || brand ? (
        <header className="page__header">
          {brand ? <span className="page__brand">{brand}</span> : null}
          {title ? <h1 className="page__title">{title}</h1> : null}
        </header>
      ) : null}
      <div className="page__content">{children}</div>
    </main>
  );
}
`,
  css: `.page {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-height: 100vh;
  margin: 0 auto;
  padding: var(--page-padding);
  background: var(--color-surface-muted);
}

.page--narrow {
  max-width: 720px;
}

.page--standard {
  max-width: var(--page-max-width);
}

.page--wide {
  max-width: none;
}

.page__header {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.page__brand {
  color: var(--color-brand);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.page__title {
  margin: 0;
  color: var(--color-text);
  font-size: var(--font-size-display);
  font-weight: var(--font-weight-bold);
  line-height: var(--line-height-tight);
}

.page__content {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
}
`,
});
