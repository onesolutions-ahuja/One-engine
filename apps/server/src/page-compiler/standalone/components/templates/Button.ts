import {cssImport, defineComponent} from '../define.js';

/** Une `smart_button` -> a real <button> with the page's own words. */
export const button = defineComponent({
  type: 'button',
  name: 'Button',
  props: {
    label: 'text',
    variant: 'text',
    size: 'text',
    type: 'text',
    disabled: 'boolean',
    onClick: 'handler',
  },
  alias: {caption: 'label', text: 'label', textSource: 'label'},
  empty: true,
  tsx: cssImport('Button') + `

export type ButtonProps = {
  /** The words on the button. */
  label?: string;
  variant?: 'primary' | 'secondary' | 'quiet';
  size?: 'sm' | 'md';
  type?: 'button' | 'submit' | 'reset';
  disabled?: boolean;
  onClick?: () => void;
  className?: string;
};

export default function Button({
  label = '',
  variant = 'primary',
  size = 'md',
  type = 'button',
  disabled = false,
  onClick,
  className,
}: ButtonProps) {
  const classes = ['button', 'button--' + variant, 'button--' + size, className].filter(Boolean).join(' ');
  return (
    <button className={classes} type={type} disabled={disabled} onClick={onClick} >
      {label}
    </button>
  );
}
`,
  css: `.button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: var(--control-height);
  padding: 0 var(--space-5);
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  font-family: inherit;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-tight);
  cursor: pointer;
  transition: background var(--transition-fast), border-color var(--transition-fast);
}

.button--sm {
  min-height: var(--control-height-sm);
  padding: 0 var(--space-4);
  font-size: var(--font-size-sm);
}

.button--primary {
  background: var(--color-brand);
  color: var(--color-on-brand);
}

.button--primary:hover:not(:disabled) {
  background: var(--color-brand-strong);
}

.button--secondary {
  background: var(--color-surface);
  border-color: var(--color-border);
  color: var(--color-text);
}

.button--secondary:hover:not(:disabled) {
  border-color: var(--color-brand);
  color: var(--color-brand);
}

.button--quiet {
  background: transparent;
  color: var(--color-brand);
}

.button--quiet:hover:not(:disabled) {
  background: var(--color-brand-soft);
}

.button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.button:focus-visible {
  outline: 2px solid var(--color-brand);
  outline-offset: 2px;
}

@media (max-width: 768px) {
  .button {
    width: 100%;
  }
}
`,
});
