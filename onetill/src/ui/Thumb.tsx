/** A product's small photo in a list row; grey stripes when there is no photo (or it cannot load). */
import { useState } from 'react';

export function Thumb({ src, size = 40 }: { src: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const style = { width: size, height: size };
  return src && !failed
    ? <img className="thumb" style={style} src={src} alt="" loading="lazy" onError={() => setFailed(true)} />
    : <span className="thumb thumb-empty" style={style} aria-hidden="true" />;
}
