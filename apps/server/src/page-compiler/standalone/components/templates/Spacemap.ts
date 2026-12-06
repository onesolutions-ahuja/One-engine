import {defineComponent} from '../define.js';

/** Une `smart_spacemap` -> a floor plan: each space at its place, coloured by status. */
export const spacemap = defineComponent({
  type: 'spacemap',
  name: 'Spacemap',
  props: {
    title: 'text',
    spaces: 'options',
    onSelect: 'handler',
  },
  alias: {label: 'title'},
  empty: true,
  tsx: `import './Spacemap.css';

export type Space = {
  id: string;
  name: string;
  status?: 'free' | 'busy' | 'reserved';
  /** The tile's place and size, in percent of the map. */
  x?: number;
  y?: number;
  width?: number;
  height?: number;
};

export type SpacemapProps = {
  title?: string;
  spaces?: readonly Space[];
  onSelect?: (id: string) => void;
  className?: string;
};

export default function Spacemap({title, spaces = [], onSelect, className}: SpacemapProps) {
  return (
    <section className={['spacemap', className].filter(Boolean).join(' ')}>
      {title ? <h2 className="spacemap__title">{title}</h2> : null}
      <div className="spacemap__plan">
        {spaces.map((space) => (
          <button
            key={space.id}
            type="button"
            className={'spacemap__space spacemap__space--' + (space.status ?? 'free')}
            style={{
              left: (space.x ?? 0) + '%',
              top: (space.y ?? 0) + '%',
              width: (space.width ?? 20) + '%',
              height: (space.height ?? 20) + '%',
            }}
            onClick={onSelect ? () => onSelect(space.id) : undefined}
          >
            {space.name}
          </button>
        ))}
      </div>
    </section>
  );
}
`,
  css: `.spacemap {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
}

.spacemap__title {
  margin: 0;
  color: var(--color-text);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
}

.spacemap__plan {
  position: relative;
  min-height: 320px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface-muted);
  background-image:
    linear-gradient(var(--color-border) 1px, transparent 1px),
    linear-gradient(90deg, var(--color-border) 1px, transparent 1px);
  background-size: 25% 25%;
}

.spacemap__space {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-1);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.spacemap__space--free {
  background: color-mix(in srgb, var(--color-success) 18%, white);
  border-color: var(--color-success);
}

.spacemap__space--busy {
  background: var(--color-danger-soft);
  border-color: var(--color-danger);
}

.spacemap__space--reserved {
  background: color-mix(in srgb, var(--color-warning) 18%, white);
  border-color: var(--color-warning);
}
`,
});
