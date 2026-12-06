import {defineComponent} from '../define.js';

/** Une `smart_id_card` -> one record as a card: picture, name, fields and actions. */
export const idCard = defineComponent({
  type: 'id_card',
  name: 'IdCard',
  props: {
    name: 'text',
    role: 'text',
    image: 'text',
    badge: 'text',
    fields: 'options',
    actions: 'list',
    onAction: 'handler',
  },
  alias: {textSource: 'name', imageSource: 'image', badgeText: 'badge', label: 'name'},
  empty: true,
  tsx: `import './IdCard.css';

export type IdCardField = {label: string; value: string | number};

export type IdCardProps = {
  name?: string;
  role?: string;
  image?: string;
  badge?: string;
  fields?: readonly IdCardField[];
  /** The words on the card's buttons. */
  actions?: readonly string[];
  onAction?: (action: string) => void;
  className?: string;
};

export default function IdCard({
  name = '',
  role,
  image,
  badge,
  fields = [],
  actions = [],
  onAction,
  className,
}: IdCardProps) {
  return (
    <article className={['id-card', className].filter(Boolean).join(' ')}>
      <header className="id-card__header">
        {image ? (
          <img className="id-card__image" src={image} alt="" />
        ) : (
          <span className="id-card__initials" aria-hidden="true">
            {name.slice(0, 1).toUpperCase()}
          </span>
        )}
        <div className="id-card__identity">
          <h2 className="id-card__name">{name}</h2>
          {role ? <span className="id-card__role">{role}</span> : null}
        </div>
        {badge ? <span className="id-card__badge">{badge}</span> : null}
      </header>
      {fields.length > 0 ? (
        <dl className="id-card__fields">
          {fields.map((field, index) => (
            <div key={index} className="id-card__field">
              <dt>{field.label}</dt>
              <dd>{field.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {actions.length > 0 ? (
        <footer className="id-card__actions">
          {actions.map((action) => (
            <button
              key={action}
              type="button"
              className="id-card__action"
              onClick={onAction ? () => onAction(action) : undefined}
            >
              {action}
            </button>
          ))}
        </footer>
      ) : null}
    </article>
  );
}
`,
  css: `.id-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: var(--shadow-sm);
}

.id-card__header {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.id-card__image,
.id-card__initials {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: var(--color-brand-soft);
  color: var(--color-brand);
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-bold);
  object-fit: cover;
  flex: none;
}

.id-card__identity {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.id-card__name {
  margin: 0;
  color: var(--color-text);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
}

.id-card__role {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.id-card__badge {
  padding: 2px var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--color-brand-soft);
  color: var(--color-brand);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
}

.id-card__fields {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin: 0;
  padding: var(--space-2) 0 0;
  border-top: 1px solid var(--color-border);
}

.id-card__field {
  display: flex;
  justify-content: space-between;
  gap: var(--space-3);
  font-size: var(--font-size-sm);
}

.id-card__field dt {
  color: var(--color-text-muted);
}

.id-card__field dd {
  margin: 0;
  color: var(--color-text);
  font-weight: var(--font-weight-medium);
}

.id-card__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.id-card__action {
  flex: 1;
  min-height: var(--control-height-sm);
  padding: 0 var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-brand);
  font-family: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.id-card__action:hover {
  background: var(--color-brand-soft);
}
`,
});
