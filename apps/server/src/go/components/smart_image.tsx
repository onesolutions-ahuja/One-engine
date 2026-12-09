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

export function SmartImage({ className, visible = true, src, alt = '' }: {
  className?: string; visible?: boolean; src?: unknown; alt?: string;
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
  return (
    <div className={(className ?? '') + ' go-component go-image'}>
      {usable
        ? <img src={usable} alt={alt} />
        : <span className="go-image-empty">{assetId ? '' : source || 'No image'}</span>}
    </div>
  );
}
