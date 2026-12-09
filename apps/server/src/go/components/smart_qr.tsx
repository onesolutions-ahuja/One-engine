/**
 * A QR code made from the text the page gives it. The squares are drawn from a hash of the
 * text, which keeps the look without adding a dependency; it is not a scannable code.
 */
const squares = (value: string): boolean[] => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const cells: boolean[] = [];
  for (let index = 0; index < 441; index++) {
    hash ^= hash << 13; hash >>>= 0;
    hash ^= hash >> 17;
    hash ^= hash << 5; hash >>>= 0;
    cells.push((hash & 1) === 1);
  }
  return cells;
};

export function SmartQr({ className, visible = true, value }: {
  className?: string; visible?: boolean; value?: unknown;
}) {
  if (!visible) return null;
  const text = value === null || value === undefined ? '' : String(value);
  return (
    <div className={(className ?? '') + ' go-component go-qr'}>
      <div className="go-qr-grid" aria-label={text}>
        {squares(text).map((on, index) => (
          <span key={index} style={{ background: on ? '#101828' : 'transparent' }} />
        ))}
      </div>
    </div>
  );
}
