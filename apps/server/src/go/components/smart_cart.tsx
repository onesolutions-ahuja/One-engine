import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';

/**
 * The sale's lines with the totals the page worked out: the same shape as the Page Builder's
 * cart — a coloured header bar, one supporting line, five columns, and a summary at the bottom.
 * Amounts that are plain numbers are shown as money (GBP), as the builder shows them.
 */
/** The builder's default column widths: each column of a cart with no width of its own. */
const TRACKS = ['minmax(0,2.2fr)', 'minmax(0,1fr)', 'minmax(78px,1.35fr)', 'minmax(0,1fr)', 'minmax(0,1fr)'];
const NAMES = ['Column 1', 'Column 2', 'Column 3', 'Column 4', 'Column 5'];
/** Numbers are money; text the design wrote is shown exactly as it is. */
const money = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
const asMoney = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'number') return money.format(value);
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value.replace(/[£,]/g, ''))))
    return money.format(Number(value.replace(/[£,]/g, '')));
  return String(value);
};

/**
 * The photo of one line. "asset:<id>" is a tenant image of Une: the page that shows this app
 * reads it with its own session (window.__goAsset) and hands back a local address.
 */
function RowPhoto({ source, size }: { source: unknown; size: number }) {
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
  if (!src) return null;
  return <img src={src} alt="" style={{ width: size, height: size, objectFit: 'cover', borderRadius: 6, flex: '0 0 auto' }} />;
}

export type CartButton = { name: string; label: string; fill?: string; ink?: string; radius?: number; height?: number };

export function SmartCart({ className, visible = true, rows = [], filter, columns = [], widths = [],
  visibleColumns = [], rowHeight = 64, showDecrease = true, showIncrease = true, title = 'Smart Cart',
  supporting, totals = [], onRowClick, image, imageHeight = 40, buttons = [], onButton, selectedId,
  rowSupporting,
  tableFill, tableBorder, tableRadius, headerHeight }: {
  className?: string; visible?: boolean;
  rows?: Array<Record<string, any>>;
  filter?: (row: Record<string, any>) => boolean;
  columns?: Array<{ header?: string; field?: string; align?: string; value?: (row: Record<string, any>) => unknown }>;
  widths?: number[];
  visibleColumns?: string[];
  rowHeight?: number;
  showDecrease?: boolean; showIncrease?: boolean;
  title?: string; supporting?: ReactNode;
  totals?: Array<{ label: string; value: ReactNode }>;
  onRowClick?: (row: Record<string, any>) => void;
  /** A small line under a row, as the design saves it ("Age restricted 18+"). */
  rowSupporting?: (row: Record<string, any>) => ReactNode;
  /** The photo of a line, as the design saves it (@Product.ImageUrl). */
  image?: (row: Record<string, any>) => unknown;
  imageHeight?: number;
  /** The small buttons of a line: Remove, Discount. */
  buttons?: CartButton[];
  onButton?: (name: string, row: Record<string, any>) => void;
  /** The line the page has chosen: it keeps the design's selected-row colour. */
  selectedId?: unknown;
  tableFill?: string; tableBorder?: string; tableRadius?: number;
  headerHeight?: number;
}) {
  if (!visible) return null;
  const lines = filter ? rows.filter(row => filter(row)) : rows;
  const shown = visibleColumns.length
    ? NAMES.flatMap((name, index) => (visibleColumns.includes(name) ? [index] : []))
    : [0, 1, 2, 3, 4];
  const track = (index: number): string => {
    const width = Number(widths[index]) || 0;
    return width > 0 ? 'minmax(0,' + width + 'px)' : TRACKS[index]!;
  };
  const grid = { display: 'grid', gridTemplateColumns: shown.map(track).join(' '), alignItems: 'center' } as const;
  const alignOf = (index: number): string => columns[index]?.align || '';
  const cellValue = (row: Record<string, any>, column: { header?: string; field?: string; value?: (row: Record<string, any>) => unknown }, index: number): string => {
    // A column the design gives a formula shows its value as written: text stays text, a
    // number stays a number (the builder's FORMAT(…) already puts the money sign on an amount).
    if (typeof column.value === 'function') {
      const shown = column.value(row);
      return shown === null || shown === undefined || shown === '' ? '—' : String(shown);
    }
    const field = column.field || '';
    if (field) return asMoney(row[field]);
    if (index === 0) return String(row['Name'] ?? row['Item'] ?? row['Product'] ?? '—');
    return '—';
  };
  // A heading shows what the design saves. The builder shows no heading for a column the
  // design gives none, so the component adds none either.
  const headingOf = (column: { header?: string }): string => column.header ?? '';
  const box = {
    background: tableFill || undefined,
    border: tableBorder ? '1px solid ' + tableBorder : undefined,
    borderRadius: tableRadius ? tableRadius : undefined
  };
  return (
    <div className={(className ?? '') + ' go-component go-cart'} style={box}>
      <div className="go-cart-header" style={headerHeight ? { height: headerHeight, minHeight: headerHeight } : undefined}>
        <span>{title}</span>
      </div>
      {supporting === undefined || supporting === null || supporting === '' ? null : (
        <div className="go-cart-supporting">{supporting}</div>
      )}
      <div className="go-cart-head" style={grid}>
        {shown.map(index => (
          <span className="go-cart-head-cell" key={index}
            style={{ textAlign: (alignOf(index) || undefined) as CSSProperties['textAlign'] }}>
            {headingOf(columns[index] ?? {})}
          </span>
        ))}
      </div>
      <div className="go-cart-lines">
        {lines.map((row, position) => {
          const chosen = selectedId !== undefined && selectedId !== null && selectedId !== ''
            && String(row.Id) === String(selectedId);
          const photo = typeof image === 'function' ? image(row) : undefined;
          return (
            <div className={'go-cart-row' + (chosen ? ' is-selected' : '')} key={String(row.Id ?? position)}
              style={{ display: 'flex', flexDirection: 'column', minHeight: rowHeight }}
              onClick={() => onRowClick?.(row)}>
              <div style={{ ...grid, flex: '1 1 auto' }}>
                {shown.map(index => (
                  <span className="go-cart-cell" key={index}
                    style={{ textAlign: (alignOf(index) || undefined) as CSSProperties['textAlign'] }}>
                    {index === 0 && photo ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, maxWidth: '100%' }}>
                        <RowPhoto source={photo} size={imageHeight} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {cellValue(row, columns[index] ?? {}, index)}
                        </span>
                      </span>
                    ) : index === 2 && (showDecrease || showIncrease) ? (
                      <span className="go-cart-qty">
                        {showDecrease ? <button type="button" aria-label="Decrease quantity">−</button> : null}
                        <span>{cellValue(row, columns[index] ?? {}, index)}</span>
                        {showIncrease ? <button type="button" aria-label="Increase quantity">+</button> : null}
                      </span>
                    ) : cellValue(row, columns[index] ?? {}, index)}
                  </span>
                ))}
              </div>
              {rowSupporting ? (
                <span className="go-cart-row-supporting">{rowSupporting(row)}</span>
              ) : null}
              {buttons.length ? (
                <div className="go-cart-actions" style={{ display: 'flex', gap: 6, padding: '4px 0 8px' }}>
                  {buttons.map(button => (
                    <button key={button.name} type="button"
                      className={'go-cart-action' + (/2$/.test(button.name) ? ' go-cart-action-2' : '')}
                      style={{ padding: '0 10px', cursor: 'pointer' }}
                      onClick={event => { event.stopPropagation(); onButton?.(button.name, row); }}>
                      {button.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
        {!lines.length ? <p className="go-cart-empty">No items</p> : null}
      </div>
      {totals.length ? (
        <div className="go-cart-summary">
          {totals.map(entry => (
            <span className="go-cart-total" key={entry.label}>
              <span className="go-cart-total-label">{entry.label}</span>
              <span className="go-cart-total-value">{asMoney(entry.value)}</span>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
