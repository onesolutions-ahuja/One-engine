import {cssImport, defineComponent, siblingImport} from '../define.js';

/** Une `smart_profile_grid` -> people as tiles with their picture and role. */
export const profileGrid = defineComponent({
  type: 'profile_grid',
  name: 'ProfileGrid',
  props: {
    title: 'text',
    people: 'options',
    empty: 'text',
    loading: 'boolean',
    selectedId: 'text',
    onSelect: 'handler',
  },
  alias: {label: 'title'},
  empty: true,
  tsx: cssImport('ProfileGrid') + siblingImport('AssetImage') + `

export type Profile = {id: string; name: string; role?: string; image?: string; badge?: string};

export type ProfileGridProps = {
  title?: string;
  people?: readonly Profile[];
  empty?: string;
  /** The first read has not finished: the empty text is not the truth yet. */
  loading?: boolean;
  selectedId?: string;
  onSelect?: (id: string) => void;
  className?: string;
};

export default function ProfileGrid({
  title,
  people = [],
  empty = 'Nobody to show',
  loading = false,
  selectedId,
  onSelect,
  className,
}: ProfileGridProps) {
  return (
    <section className={['profile-grid', className].filter(Boolean).join(' ')} >
      {title ? <h2 className="profile-grid__title" >{title}</h2> : null}
      {people.length === 0 ? (
        <p className="profile-grid__empty" aria-live="polite">
          {loading ? 'Loading…' : empty}
        </p>
      ) : (
        <ul className="profile-grid__list" >
          {people.map(person => (
            <li key={person.id} className="profile-grid__profile">
              <button
                type="button"
                className={'profile-grid__button' + (selectedId === person.id ? ' is-selected' : '')}
                
                onClick={onSelect ? () => onSelect(person.id) : undefined}
              >
                {person.image ? (
                  <AssetImage className="profile-grid__image" src={person.image} />
                ) : (
                  <span className="profile-grid__initials" aria-hidden="true" >
                    {person.name.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span className="profile-grid__name">{person.name}</span>
                {person.role ? <span className="profile-grid__role" >{person.role}</span> : null}
                {person.badge ? <span className="profile-grid__badge" >{person.badge}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
`,
  css: `.profile-grid {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
}

.profile-grid__title {
  margin: 0;
  color: var(--color-text);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
}

.profile-grid__list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.profile-grid__button {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-1);
  width: 100%;
  padding: var(--space-4) var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  color: var(--color-text);
  font-family: inherit;
  cursor: pointer;
}

.profile-grid__button:hover {
  border-color: var(--color-brand);
}

.profile-grid__image,
.profile-grid__initials {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 64px;
  border-radius: 50%;
  background: var(--color-brand-soft);
  color: var(--color-brand);
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-bold);
  object-fit: cover;
}

.profile-grid__name {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-medium);
  text-align: center;
}

.profile-grid__role {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  text-align: center;
}

.profile-grid__empty {
  margin: 0;
  padding: var(--space-5);
  color: var(--color-text-muted);
  text-align: center;
}
`,
});
