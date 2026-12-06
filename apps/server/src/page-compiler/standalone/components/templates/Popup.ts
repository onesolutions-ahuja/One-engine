import {cssImport, defineComponent} from '../define.js';

/** A popup: the one thing that is drawn over a page rather than in its flow. */
export const popup = defineComponent({
  type: 'popup',
  name: 'Popup',
  props: {
    title: 'text',
    open: 'boolean',
    closeLabel: 'text',
    onClose: 'handler',
  },
  alias: {label: 'title'},
  children: true,
  tsx: cssImport('Popup') + `import type {ReactNode} from 'react';

export type PopupProps = {
  open?: boolean;
  title?: string;
  closeLabel?: string;
  onClose?: () => void;
  children?: ReactNode;
  className?: string;
};

export default function Popup({
  open = true,
  title,
  closeLabel = 'Close',
  onClose,
  children,
  className,
}: PopupProps) {
  if (!open) return null;
  return (
    <div className={['popup', className].filter(Boolean).join(' ')} >
      <div
        className="popup__backdrop"
        aria-hidden="true"
        onClick={onClose ? () => onClose() : undefined}
      />
      <section className="popup__panel" role="dialog" aria-modal="true" aria-label={title ?? 'Popup'}>
        <header className="popup__header">
          {title ? <h2 className="popup__title">{title}</h2> : null}
          {onClose ? (
            <button type="button" className="popup__close" aria-label={closeLabel} onClick={() => onClose()}>
              ×
            </button>
          ) : null}
        </header>
        <div className="popup__body">{children}</div>
      </section>
    </div>
  );
}
`,
  css: `.popup {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
}

.popup__backdrop {
  position: absolute;
  inset: 0;
  background: rgb(16 24 40 / 45%);
}

.popup__panel {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(560px, 100%);
  max-height: 90vh;
  overflow: auto;
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: var(--shadow-overlay);
}

.popup__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-4);
  border-bottom: 1px solid var(--color-border);
}

.popup__title {
  margin: 0;
  color: var(--color-text);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
}

.popup__close {
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-muted);
  font-size: var(--font-size-xl);
  line-height: 1;
  cursor: pointer;
}

.popup__close:hover {
  background: var(--color-surface-muted);
  color: var(--color-text);
}

.popup__body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4);
}
`,
});
