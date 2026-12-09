import {cssImport, defineComponent} from '../define.js';

/** Une `smart_container` -> a box that holds other boxes, in a row or a column. */
export const container = defineComponent({
  type: 'container',
  name: 'Container',
  props: {
    onStart: 'handler',
    title: 'text',
    direction: 'text',
    gap: 'text',
    padding: 'text',
  },
  alias: {label: 'title'},
  children: true,
  tsx: cssImport('Container') + `import {useEffect} from 'react';
import type {ReactNode} from 'react';

export type ContainerProps = {
  title?: string;
  direction?: 'row' | 'column';
  gap?: 'none' | 'sm' | 'md' | 'lg';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  children?: ReactNode;
  /** Runs once when this part of the screen first shows (its Start event). */
  onStart?: () => void;
  className?: string;
};

export default function Container({
  title,
  direction = 'column',
  gap = 'md',
  padding = 'md',
  children,
  onStart,
  className,
}: ContainerProps) {
  useEffect(() => {
    onStart?.();
    // Once, on first show: the Start event does not run again on a redraw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const classes = [
    'container',
    'container--' + direction,
    'container--gap-' + gap,
    'container--padding-' + padding,
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <section className={classes} >
      {title ? <h2 className="container__title">{title}</h2> : null}
      {children}
    </section>
  );
}
`,
  css: `.container {
  display: flex;
  min-width: 0;
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.container--row {
  flex-direction: row;
  align-items: stretch;
}

.container--column {
  flex-direction: column;
}

.container--gap-none {
  gap: 0;
}

.container--gap-sm {
  gap: var(--space-2);
}

.container--gap-md {
  gap: var(--space-4);
}

.container--gap-lg {
  gap: var(--space-6);
}

.container--padding-none {
  padding: 0;
}

.container--padding-sm {
  padding: var(--space-2);
}

.container--padding-md {
  padding: var(--space-4);
}

.container--padding-lg {
  padding: var(--space-6);
}

.container__title {
  margin: 0 0 var(--space-2);
  color: var(--color-text);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
}

@media (max-width: 768px) {
  .container--row {
    flex-direction: column;
  }
}
`,
});
