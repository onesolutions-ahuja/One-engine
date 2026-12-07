/**
 * Smart Till's screens are drawn at 1920 x 1080. OneTill draws the same way and scales the
 * whole screen to the window, so every till looks the same whatever its size.
 */
import { useEffect, useState, type ReactNode } from 'react';

const WIDTH = 1920;
const HEIGHT = 1080;

function useScale() {
  const read = () => (typeof window === 'undefined' ? 1 : Math.min(window.innerWidth / WIDTH, window.innerHeight / HEIGHT));
  const [scale, setScale] = useState(read);
  useEffect(() => {
    const resize = () => setScale(read());
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  return scale;
}

/** A 1920 x 1080 design, scaled and centred in the window. */
export function Fit({ className = '', children }: { className?: string; children: ReactNode }) {
  const scale = useScale();
  return (
    <div className="fit-frame">
      <div className={'fit-page ' + className} style={{ width: WIDTH, height: HEIGHT, transform: `translate(-50%, -50%) scale(${scale})` }}>
        {children}
      </div>
    </div>
  );
}
