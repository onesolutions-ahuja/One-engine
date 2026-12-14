import { useEffect, useState, type ReactNode } from 'react';

/**
 * The photo of a card. "asset:<id>" is a tenant image of Une: the page that shows this app
 * reads it with its own session (window.__goAsset) and hands back a local address.
 */
function CardPhoto({ source }: { source: unknown }) {
  const text = typeof source === 'string' ? source.trim() : '';
  const assetId = text.startsWith('asset:') ? text.slice('asset:'.length) : '';
  const [loaded, setLoaded] = useState('');
  useEffect(() => {
    setLoaded('');
    const read = (globalThis as { __goAsset?: (id: string) => Promise<string> }).__goAsset;
    if (!assetId || !read) return;
    let active = true;
    read(assetId).then(url => { if (active) setLoaded(url); }).catch(() => { if (active) setLoaded(''); });
    return () => { active = false; };
  }, [assetId]);
  const src = loaded
    || (!assetId && (text.startsWith('http') || text.startsWith('data:') || text.startsWith('/')) ? text : '');
  return src ? <img src={src} alt="" /> : null;
}

export type CardAction = { name?: string; label: string; fill?: string; ink?: string; radius?: number; visible?: boolean };

/**
 * A row of records as tappable cards: staff, products, tables. The card keeps the look the
 * design saves for it: its padding, the photo's height and place, the badge, the footer and
 * the small buttons of the card.
 */
export function SmartCardGrid({ className, visible = true, records = [], filter, title, subtitle, image,
  selectedId, onSelect, cardsPerRow = 4, cardsPerColumn = 0, gap = 12,
  imagePlacement = 'top', badge, supporting, actions = [], onAction, emptyText = 'Nothing to show',
  overlayFrosted = false, overlayBlur, detailsReveal }: {
  className?: string; visible?: boolean;
  records?: Array<Record<string, any>>;
  filter?: (row: Record<string, any>) => boolean;
  title?: (row: Record<string, any>) => ReactNode;
  subtitle?: (row: Record<string, any>) => ReactNode;
  image?: (row: Record<string, any>) => unknown;
  badge?: (row: Record<string, any>) => ReactNode;
  /** The small line under the card's value, when the design saves one. */
  supporting?: (row: Record<string, any>) => ReactNode;
  selectedId?: unknown;
  onSelect?: (row: Record<string, any>) => void;
  onAction?: (name: string, row: Record<string, any>) => void;
  cardsPerRow?: number; cardsPerColumn?: number; gap?: number;
  /** top, bottom, left, right, or overlay (photo fills the card, text floats on it). */
  imagePlacement?: string;
  /** Overlay only: the text box is see-through with a blur of the photo behind it. */
  overlayFrosted?: boolean;
  /** Overlay only: blur strength in pixels (default 12). */
  overlayBlur?: number;
  /** "selected": the supporting line and the small buttons show only on the selected card. */
  detailsReveal?: string;
  actions?: CardAction[];
  /** What the grid says when it has no card. */
  emptyText?: string;
}) {
  if (!visible) return null;
  const rows = filter ? records.filter(row => filter(row)) : records;
  const saved = String(imagePlacement || 'top').toLowerCase();
  const placement = saved === 'bottom' || saved === 'left' || saved === 'right' || saved === 'overlay' ? saved : 'top';
  const overlay = placement === 'overlay';
  const blur = overlayBlur !== undefined && Number.isFinite(overlayBlur) ? Math.max(0, Math.min(60, overlayBlur)) : 12;
  // The design's rule for a card photo: on top or bottom it takes the card's width and its own
  // height; on the left or right it takes the card's height and its own width.
  const mediaFirst = placement === 'top' || placement === 'left';
  // A card keeps the width and height the design saves; the grid holds cardsPerRow of them and
  // scrolls for the rest, as the builder does.
  const gridStyle: Record<string, string | number> = {
    gridTemplateColumns: 'repeat(' + Math.max(1, cardsPerRow)
      + ', minmax(0, var(--go-cardBody-width, 1fr)))', gap
  };
  const buttons = actions.filter(action => action && action.label && action.visible !== false);
  return (
    <div className={(className ?? '') + ' go-component go-card-grid'} style={gridStyle}>
      {rows.map((row, index) => {
        const photo = typeof image === 'function' ? image(row) : undefined;
        const selected = selectedId !== undefined && selectedId !== null && selectedId !== ''
          && String(row.Id) === String(selectedId);
        const media = typeof photo === 'string' && photo
          ? <span className="go-card-media"><CardPhoto source={photo} /></span>
          : null;
        const badgeText = typeof badge === 'function' ? badge(row) : undefined;
        const showDetails = detailsReveal !== 'selected' || selected;
        const actionRow = showDetails ? (buttons.length ? (
              <span className="go-card-actions">
                {buttons.map(button => (
                  <button key={button.label} type="button"
                    className={'go-card-action' + (/2$/.test(button.name ?? '') ? ' go-card-action-2' : '')}
                    style={{ background: button.fill, color: button.ink, borderRadius: button.radius }}
                    onClick={event => { event.stopPropagation(); onAction?.(button.label, row); }}>
                    {button.label}
                  </button>
                ))}
              </span>
            ) : null) : null;
        const text = (
          <span className="go-card-text">
            <span className="go-card-title">{title ? title(row) : String(row.Name ?? '')}</span>
            {subtitle ? <span className="go-card-subtitle">{subtitle(row)}</span> : null}
            {supporting && showDetails ? <span className="go-card-supporting">{supporting(row)}</span> : null}
          </span>
        );
        return (
          <div key={String(row.Id ?? index)} role="button" tabIndex={0}
            className={'go-card go-card-' + placement
              + (selected ? ' is-selected' : '')}
            onClick={() => onSelect?.(row)}
            onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') onSelect?.(row); }}>
            {overlay ? media : mediaFirst ? media : null}
            {overlay
              ? <span className={'go-card-float' + (overlayFrosted ? ' go-card-float-frosted' : '')}
                  style={overlayFrosted ? { ['--go-overlay-blur' as string]: blur + 'px' } : undefined}>{text}{actionRow}</span>
              : text}
            {overlay || mediaFirst ? null : media}
            {badgeText === undefined || badgeText === null || badgeText === '' ? null
              : <span className="go-card-badge">{badgeText}</span>}
            {overlay ? null : actionRow}
          </div>
        );
      })}
      {!rows.length ? <p className="go-table-empty">{emptyText}</p> : null}
    </div>
  );
}
