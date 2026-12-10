import { useEffect, useState } from 'react';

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

/**
 * Records as small cards: staff, customers, devices. The card keeps the look the design saves
 * for it: a photo, a few labelled fields, a badge, and the grid of cardsPerRow cards.
 */
export function SmartIdCard({ className, visible = true, records = [], fields = ['Name'], image,
  imageHeight = 96, cardsPerRow = 3, cardsPerColumn = 0, gap = 14, headerHeight = 0, labelColor, labelSize,
  badge, badgeVisible = true, selectionMode, onSelect }: {
  className?: string; visible?: boolean; records?: Array<Record<string, any>>;
  fields?: Array<string | { field: string; label?: string }>;
  image?: (row: Record<string, any>) => unknown;
  imageHeight?: number;
  cardsPerRow?: number; cardsPerColumn?: number; gap?: number;
  labelColor?: string; labelSize?: number;
  badge?: (row: Record<string, any>) => unknown;
  badgeVisible?: boolean;
  selectionMode?: string;
  headerHeight?: number;
  onSelect?: (row: Record<string, any>) => void;
}) {
  if (!visible) return null;
  const rows = fields.map(entry => typeof entry === 'string'
    ? { field: entry, label: entry }
    : { field: entry.field, label: entry.label ?? entry.field });
  const grid: Record<string, string | number> = {
    display: 'grid',
    gridTemplateColumns: 'repeat(' + Math.max(1, cardsPerRow) + ', minmax(0, 1fr))',
    gap,
    background: 'transparent',
    padding: 0,
    overflow: cardsPerColumn > 0 ? 'auto' : 'visible'
  };
  if (cardsPerColumn > 0) grid.gridTemplateRows = 'repeat(' + cardsPerColumn + ', minmax(0, auto))';
  return (
    <div className={(className ?? '') + ' go-component go-id-card'} style={grid}>
      {records.map((row, index) => {
        const photo = typeof image === 'function' ? image(row) : undefined;
        const badgeText = badgeVisible && typeof badge === 'function' ? badge(row) : undefined;
        return (
          <div key={String(row.Id ?? index)} role="button" tabIndex={0}
            style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 4,
              background: '#fff', borderRadius: 12, padding: 10, cursor: 'pointer', overflow: 'hidden' }}
            onClick={() => onSelect?.(row)}
            onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') onSelect?.(row); }}>
            {typeof photo === 'string' && photo ? (
              <span className="go-id-card-photo"
                style={{ display: 'block', width: '100%', height: imageHeight, borderRadius: 8,
                overflow: 'hidden', background: 'var(--go-image-fill, #f4f6f9)', flex: '0 0 auto' }}>
                <CardPhoto source={photo} />
              </span>
            ) : null}
            {headerHeight > 0 ? <span style={{ height: headerHeight }} /> : null}
            {rows.map((entry, position) => (
              <div className={'go-id-card-row go-id-card-field-' + (position + 1)} key={entry.field}>
                <span style={{ color: labelColor || undefined, fontSize: labelSize || undefined }}>{entry.label}</span>
                <strong>
                  {String(row[entry.field] ?? '')}
                </strong>
              </div>
            ))}
            {badgeText === undefined || badgeText === null || badgeText === '' ? null : (
              <span className="go-id-card-badge"
                style={{ position: 'absolute', top: 6, right: 6, padding: '0 8px', height: 20,
                display: 'flex', alignItems: 'center', borderRadius: 999, fontSize: 11,
                background: 'var(--go-badge-fill, #b42318)', color: 'var(--go-badge-ink, #fff)' }}>
                {String(badgeText)}
              </span>
            )}
          </div>
        );
      })}
      {!records.length ? <p className="go-table-empty">No record</p> : null}
      {selectionMode ? null : null}
    </div>
  );
}
