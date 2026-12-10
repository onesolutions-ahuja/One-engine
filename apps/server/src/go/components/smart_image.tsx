import { useEffect, useState } from 'react';

/**
 * An Une image, by its reference of the design:
 *   "asset:<id>"  a file of the tenant's media library, read with the session of the page
 *                 that shows this app (the host sets window.__goAsset)
 *   a URL, or a data URL: shown as it is
 */
type AssetReader = (id: string) => Promise<string>;
const reader = (): AssetReader | undefined =>
  (globalThis as { __goAsset?: AssetReader }).__goAsset;

/** The design's imageFill, as the builder draws it: fit = whole image, fill = covers the box, stretch. */
const FIT: Record<string, 'contain' | 'cover' | 'fill'> = { fit: 'contain', contain: 'contain', fill: 'cover', cover: 'cover', stretch: 'fill' };

export function SmartImage({ className, visible = true, src, alt = '', fit, text, placement = 'top', radius }: {
  className?: string; visible?: boolean; src?: unknown; alt?: string;
  /** imageFill of the design: fit, fill or stretch. */
  fit?: string;
  /** The text beside the image (textSource, e.g. the company name). */
  text?: unknown;
  /** imagePlacement: where the image sits next to the text (left, right, top, bottom). */
  placement?: string;
  /** imageRadius of the design, in px. */
  radius?: number;
}) {
  const source = typeof src === 'string' ? src.trim() : '';
  const assetId = source.startsWith('asset:') ? source.slice('asset:'.length) : '';
  const [loaded, setLoaded] = useState('');
  useEffect(() => {
    setLoaded('');
    const read = reader();
    if (!assetId || !read) return;
    let active = true;
    read(assetId)
      .then(url => { if (active) setLoaded(url); })
      .catch(() => { if (active) setLoaded(''); });
    return () => { active = false; };
  }, [assetId]);
  if (!visible) return null;
  const usable = loaded
    || (!assetId && (source.startsWith('http') || source.startsWith('data:') || source.startsWith('/'))
      ? source
      : '');
  const caption = text === undefined || text === null ? '' : String(text);
  const side = String(placement || 'top').toLowerCase();
  const style = {
    objectFit: FIT[String(fit ?? '').toLowerCase()] ?? 'cover',
    borderRadius: Number.isFinite(radius) ? radius + 'px' : undefined,
    ...(caption ? (side === 'left' || side === 'right' ? { width: 'auto', height: '100%', maxWidth: '60%' } : { height: 'auto', maxHeight: '70%' }) : {})
  } as const;
  return (
    <div className={(className ?? '') + ' go-component go-image' + (caption ? ' go-image-with-text go-image-' + side : '')}>
      {usable
        ? <img src={usable} alt={alt} style={style} />
        : caption ? null : <span className="go-image-empty">{assetId ? '' : source || 'No image'}</span>}
      {caption ? <span className="go-image-text">{caption}</span> : null}
    </div>
  );
}
