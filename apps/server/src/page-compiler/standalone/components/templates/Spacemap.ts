import {cssImport, defineComponent} from '../define.js';

/** Une `smart_spacemap` -> a floor plan: each space at its place, coloured by status. */
export const spacemap = defineComponent({
  type: 'spacemap',
  name: 'Spacemap',
  props: {
    title: 'text',
    spaces: 'options',
    shape: 'text',
    mode: 'text',
    gridSize: 'number',
    background: 'text',
    zoomToFit: 'boolean',
    onSelect: 'handler',
  },
  alias: {label: 'title'},
  empty: true,
  tsx: cssImport('Spacemap') + `

export type Space = {
  id: string;
  name: string;
  status?: 'free' | 'busy' | 'reserved';
  /** The tile's place and size, in percent of the map. */
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  /** Turned by this many degrees. */
  rotation?: number;
  /** This tile's own shape, when the record names one. */
  shape?: string;
  subLabel?: string;
  badge?: string;
  /** The tile's colour, when a formula gives one. */
  colour?: string;
};

export type SpacemapProps = {
  title?: string;
  spaces?: readonly Space[];
  /** The saved tile shape: Square, Rectangle, Round, Oval, Bench or Icon. */
  shape?: 'Square' | 'Rectangle' | 'Round' | 'Oval' | 'Bench' | 'Icon';
  mode?: 'Use' | 'Edit';
  gridSize?: number;
  background?: 'Plain' | 'Grid' | 'Image';
  zoomToFit?: boolean;
  onSelect?: (id: string) => void;
  className?: string;
};

export default function Spacemap({title,   spaces = [],
  shape = 'Rectangle',
  mode = 'Use',
  gridSize = 10,
  background = 'Plain',
  zoomToFit = false,
  onSelect, className,
}: SpacemapProps) {
  return (
    <section className={['spacemap', className].filter(Boolean).join(' ')} >
      {title ? <h2 className="spacemap__title" >{title}</h2> : null}
      <div
        className={'spacemap__plan spacemap__plan--' + background.toLowerCase()}
        
      >
        {spaces.map(space => {
          const tileShape = space.shape || shape;
          const round = tileShape === 'Round' || tileShape === 'Oval';
          const placed = space.x !== undefined && space.y !== undefined;
          // A tile's place, size, turn and colour come from its record: they differ per tile.
          const style = {
            ...(placed ? {position: 'absolute' as const, left: space.x + '%', top: space.y + '%'} : {}),
            ...(space.width ? {width: space.width + '%'} : {}),
            ...(space.height ? {height: space.height + '%'} : {}),
            ...(space.rotation ? {transform: 'rotate(' + space.rotation + 'deg)'} : {}),
            ...(space.colour ? {background: space.colour} : {}),
            ...(round ? {borderRadius: '50%'} : {}),
          };
          return (
            <button
              key={space.id}
              type="button"
              className={'spacemap__space spacemap__space--' + (space.status ?? 'free') + (mode === 'Edit' ? ' is-editable' : '')}
              
              style={style}
              onClick={onSelect ? () => onSelect(space.id) : undefined}
            >
              {space.name}
              {space.subLabel ? <span className="spacemap__sub">{space.subLabel}</span> : null}
              {space.badge ? <span className="spacemap__badge">{space.badge}</span> : null}
            </button>
          );
        })}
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
.spacemap__sub {
  display: block;
  font-size: var(--font-size-sm);
  color: var(--color-text-muted);
}

.spacemap__badge {
  margin-inline-start: var(--space-1);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
}
`,
});
