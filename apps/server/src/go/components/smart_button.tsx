import { SmartIcon } from './smart_icon.js';

/** A tappable button: its label may be a formula, its look comes from the page's CSS. */
export function SmartButton({ className, visible = true, label, onClick, disabled = false,
  icon, iconSide = 'inline' }: {
  className?: string; visible?: boolean; label?: unknown; onClick?: () => void; disabled?: boolean;
  /** The icon the design puts in the button (its shapeId names it). */
  icon?: string;
  /** Where the icon sits, as the design's text alignment asks: start, end or inline. */
  iconSide?: 'start' | 'end' | 'inline';
}) {
  if (!visible) return null;
  const text = label === null || label === undefined ? '' : String(label);
  const glyph = icon
    ? <span className="go-button-glyph" aria-hidden="true"
        style={iconSide === 'end' ? { order: 2, marginLeft: 'auto' }
          : iconSide === 'start' ? { marginRight: 'auto' } : undefined}>
        <SmartIcon icon={icon} bare />
      </span>
    : null;
  return (
    <button
      type="button"
      className={(className ?? '') + ' go-component go-button'}
      onClick={onClick}
      disabled={disabled}
    >
      {glyph}
      {text}
    </button>
  );
}
