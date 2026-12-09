import { SmartIcon } from './smart_icon.js';

/** A row of big shortcut buttons along the bottom of the screen. */
export function SmartDock({ className, visible = true, items = [], active, iconSize = 26, onSelect,
  label }: {
  className?: string; visible?: boolean;
  items?: Array<{ label: string; icon?: string; visible?: boolean }>;
  active?: unknown; iconSize?: number;
  onSelect?: (index: number, item: { label: string; icon?: string }) => void;
  /** The name the design gives the dock (its label). */
  label?: string;
}) {
  if (!visible) return null;
  const shown = items.filter(item => item.visible !== false);
  return (
    <div className={(className ?? '') + ' go-component go-dock'} role="navigation"
      aria-label={label || 'Navigation'}>
      {shown.map((item, index) => (
        <button key={item.label + index} type="button"
          className={'go-dock-item' + (String(active ?? '') === String(index + 1) ? ' is-active' : '')}
          onClick={() => onSelect?.(index, item)}>
          {item.icon ? <span className="go-dock-icon" style={{ width: iconSize, height: iconSize }}>
            <SmartIcon icon={item.icon} bare />
          </span> : null}
          <span className="go-dock-label">{item.label}</span>
        </button>
      ))}
    </div>
  );
}
