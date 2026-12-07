import {cssImport, defineComponent} from '../define.js';

/** Une `smart_label` -> the label of a field, with its required marker. */
export const fieldLabel = defineComponent({
  type: 'label',
  name: 'FieldLabel',
  props: {
    onStart: 'handler',
    text: 'text',
    htmlFor: 'text',
    required: 'boolean',
  },
  alias: {label: 'text', caption: 'text'},
  empty: true,
  tsx: cssImport('FieldLabel') + `import {useEffect} from 'react';

export type FieldLabelProps = {
  text?: string;
  /** The id of the field this names. */
  htmlFor?: string;
  required?: boolean;
  /** Runs once when this part of the screen first shows (its Start event). */
  onStart?: () => void;
  className?: string;
};

export default function FieldLabel({text = '', htmlFor, required = false, onStart, className,}: FieldLabelProps) {
  useEffect(() => {
    onStart?.();
    // Once, on first show: the Start event does not run again on a redraw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <label className={['field-label', className].filter(Boolean).join(' ')} htmlFor={htmlFor} >
      {text}
      {required ? (
        <span className="field-label__required" aria-hidden="true">
          *
        </span>
      ) : null}
    </label>
  );
}
`,
  css: `.field-label {
  display: inline-flex;
  align-items: baseline;
  gap: var(--space-1);
  color: var(--color-text-muted);
  font-family: var(--font-family);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-tight);
}

.field-label__required {
  color: var(--color-danger);
}
`,
});
