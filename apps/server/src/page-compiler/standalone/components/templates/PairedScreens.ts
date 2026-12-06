import {cssImport, defineComponent} from '../define.js';

/** Une `smart_paired_screens` -> the till screen beside the customer display. */
export const pairedScreens = defineComponent({
  type: 'paired_screens',
  name: 'PairedScreens',
  props: {
    title: 'text',
    secondary: 'options',
  },
  alias: {label: 'title'},
  children: true,
  tsx: cssImport('PairedScreens') + `import type {ReactNode} from 'react';

export type PairedScreensProps = {
  title?: string;
  /** The operator's side. Children win when both are given. */
  primary?: ReactNode;
  /** The customer's side. */
  secondary?: ReactNode;
  children?: ReactNode;
  className?: string;
};

export default function PairedScreens({title, primary, secondary, children, className,}: PairedScreensProps) {
  return (
    <div className={['paired-screens', className].filter(Boolean).join(' ')} >
      {title ? <h2 className="paired-screens__title">{title}</h2> : null}
      <div className="paired-screens__panes">
        <div className="paired-screens__pane paired-screens__pane--main">{primary ?? children}</div>
        <div className="paired-screens__pane paired-screens__pane--guest">{secondary}</div>
      </div>
    </div>
  );
}
`,
  css: `.paired-screens {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
}

.paired-screens__title {
  margin: 0;
  color: var(--color-text);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
}

.paired-screens__panes {
  display: flex;
  gap: var(--space-3);
  min-width: 0;
}

.paired-screens__pane {
  min-width: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
}

.paired-screens__pane--main {
  flex: 3;
}

.paired-screens__pane--guest {
  flex: 2;
  background: var(--color-surface-muted);
}

@media (max-width: 1024px) {
  .paired-screens__panes {
    flex-direction: column;
  }
}
`,
});
