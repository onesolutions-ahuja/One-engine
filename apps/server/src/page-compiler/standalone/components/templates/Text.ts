import {cssImport, defineComponent} from '../define.js';

/** Une `smart_text` -> a paragraph, a heading or a span, styled by size and tone. */
export const text = defineComponent({
  type: 'text',
  name: 'Text',
  props: {
    onStart: 'handler',
    text: 'text',
    size: 'text',
    tone: 'text',
    align: 'text',
    as: 'text',
  },
  // The saved looks (size, colour, alignment) are CSS for the instance, never props.
  alias: {textSource: 'text', label: 'text', caption: 'text'},
  empty: true,
  tsx: cssImport('Text') + `import {createElement, useEffect} from 'react';
import type {ReactNode} from 'react';

export type TextProps = {
  /** The words to show. Children win over \`text\` when both are given. */
  text?: string | number;
  children?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'display';
  tone?: 'default' | 'muted' | 'brand' | 'danger';
  align?: 'left' | 'center' | 'right';
  as?: 'p' | 'span' | 'h1' | 'h2' | 'h3';
  /** Runs once when this part of the screen first shows (its Start event). */
  onStart?: () => void;
  className?: string;
};

export default function Text({
  text,
  children,
  size = 'md',
  tone = 'default',
  align = 'left',
  as: Element = 'p',
  onStart,
  className,
}: TextProps) {
  useEffect(() => {
    onStart?.();
    // Once, on first show: the Start event does not run again on a redraw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const classes = ['text', 'text--' + size, 'text--' + tone, 'text--' + align, className].filter(Boolean).join(' ');
  return createElement(Element, {className: classes}, children ?? text);
}
`,
  css: `.text {
  margin: 0;
  color: var(--color-text);
  font-family: var(--font-family);
  line-height: var(--line-height-body);
}

.text--sm {
  font-size: var(--font-size-sm);
}

.text--md {
  font-size: var(--font-size-md);
}

.text--lg {
  font-size: var(--font-size-lg);
  line-height: var(--line-height-tight);
}

.text--display {
  font-size: var(--font-size-display);
  font-weight: var(--font-weight-bold);
  line-height: var(--line-height-tight);
}

.text--muted {
  color: var(--color-text-muted);
}

.text--brand {
  color: var(--color-brand);
}

.text--danger {
  color: var(--color-danger);
}

.text--left {
  text-align: left;
}

.text--center {
  text-align: center;
}

.text--right {
  text-align: right;
}
`,
});
