import {cssImport, defineComponent, siblingImport} from '../define.js';

/**
 * Une `smart_id_card` -> one record as a card.
 *
 * The design draws the card from parts — header, image, supporting line,
 * badge, up to ten labelled fields with their own looks, a footer and its
 * custom button — and shows an empty state when no record is open.
 */
export const idCard = defineComponent({
  type: 'id_card',
  name: 'IdCard',
  props: {
    name: 'text',
    role: 'text',
    image: 'text',
    badge: 'text',
    fields: 'options',
    labels: 'list',
    actions: 'list',
    empty: 'text',
    onAction: 'handler',
    className: 'text',
  },
  alias: {textSource: 'name', imageSource: 'image', badgeText: 'badge', label: 'name'},
  empty: true,
  tsx: cssImport('IdCard') + siblingImport('AssetImage') + `

export type IdCardField = {label?: string; value?: string | number | null};

export type IdCardProps = {
  name?: string;
  role?: string;
  image?: string;
  badge?: string;
  fields?: readonly IdCardField[];
  /** The saved field labels, in order, when the fields carry no label of their own. */
  labels?: readonly string[];
  actions?: readonly string[];
  empty?: string;
  onAction?: (action: string) => void;
  className?: string;
};

export default function IdCard({
  name = '',
  role,
  image,
  badge,
  fields = [],
  labels = [],
  actions = [],
  empty = 'No record selected',
  onAction,
  className,
}: IdCardProps) {
  const shown = fields.length > 0 ? fields : [];
  const emptyCard = !name && shown.length === 0;
  return (
    <article className={['id-card', className].filter(Boolean).join(' ')} >
      {emptyCard ? (
        <p className="id-card__empty">{empty}</p>
      ) : (
        <>
          <header className="id-card__header" >
            {image ? (
              <AssetImage className="id-card__image" src={image} />
            ) : (
              <span className="id-card__initials" aria-hidden="true">
                {name.slice(0, 1).toUpperCase()}
              </span>
            )}
            <div className="id-card__identity">
              <h2 className="id-card__name">{name}</h2>
              {role ? <span className="id-card__role" >{role}</span> : null}
            </div>
            {badge ? <span className="id-card__badge" >{badge}</span> : null}
          </header>
          {shown.length > 0 ? (
            <dl className="id-card__fields" >
              {shown.map((field, index) => (
                <div key={index} className="id-card__field" >
                  <dt>{field.label ?? labels[index] ?? ''}</dt>
                  <dd>{field.value === null || field.value === undefined || field.value === '' ? '—' : field.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {actions.length > 0 ? (
            <footer className="id-card__actions" >
              {actions.map(action => (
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
        </>
      )}
    </article>
  );
}
`,
  css: `.id-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: var(--shadow-sm);
}

.id-card__header {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-4);
}

.id-card__image,
.id-card__initials {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--color-brand-soft);
  color: var(--color-brand);
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-bold);
  object-fit: cover;
}

.id-card__identity {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.id-card__name {
  margin: 0;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
}

.id-card__role {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.id-card__badge {
  flex: 0 0 auto;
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
  gap: var(--space-2);
  margin: 0;
  padding: 0 var(--space-4) var(--space-4);
}

.id-card__field {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
  padding-bottom: var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.id-card__field dt {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.id-card__field dd {
  margin: 0;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  text-align: right;
}

.id-card__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--color-border);
}

.id-card__action {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  padding: var(--space-1) var(--space-3);
  color: var(--color-text);
  font-size: var(--font-size-sm);
  cursor: pointer;
}

.id-card__empty {
  margin: 0;
  padding: var(--space-6);
  color: var(--color-text-muted);
  text-align: center;
}
`,
});
