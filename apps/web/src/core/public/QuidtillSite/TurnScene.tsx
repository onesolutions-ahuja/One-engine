import { useEffect, useRef } from 'react';
import { quidtillFile } from './quidtillHost';

/** The till turns as you scroll: your side, the customer's side, then the receipt. */
export const TURN_FRAMES = 73;
const TURN_ENDS = 54 / (TURN_FRAMES - 1);
const steps = [
  { from: 0, to: 0.26, title: 'You ring it up', text: 'A 15.6-inch touch screen on your side. Tap, scan or search, then take the money.' },
  { from: 0.42, to: 0.74, title: 'They see every item', text: 'A second 15.6-inch touch screen on their side, with your own adverts next to the total.' },
  { from: 0.84, to: 1, title: 'The receipt comes out here', text: 'The 80mm printer is inside the stand. No extra box and no extra cable on your counter.' },
];

export function TurnScene() {
  const section = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const texts = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(() => {
    const area = section.current, target = canvas.current, context = target?.getContext('2d');
    if (!area || !target || !context) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { area.classList.add('is-still'); return; }
    const frames: HTMLImageElement[] = [];
    let shown = -1, queued = 0, loading = false;
    const draw = () => {
      queued = 0;
      const box = area.getBoundingClientRect(), length = box.height - window.innerHeight;
      const done = Math.min(1, Math.max(0, -box.top / Math.max(1, length)));
      // The turn takes three quarters of the scroll; the receipt prints in the rest.
      const at = done < 0.76 ? (done / 0.76) * TURN_ENDS : TURN_ENDS + ((done - 0.76) / 0.2) * (1 - TURN_ENDS);
      const wanted = Math.round(Math.min(1, at) * (TURN_FRAMES - 1));
      steps.forEach((step, index) => texts.current[index]?.classList.toggle('is-on', done >= step.from && done <= step.to));
      let frame = wanted;
      while (frame > 0 && !(frames[frame]?.complete && frames[frame].naturalWidth)) frame -= 1;
      if (frame === shown || !frames[frame]?.naturalWidth) return;
      shown = frame;
      context.clearRect(0, 0, target.width, target.height);
      context.drawImage(frames[frame], 0, 0, target.width, target.height);
    };
    const ask = () => { if (!queued) queued = window.requestAnimationFrame(draw); };
    const load = () => {
      if (loading) return;
      loading = true;
      for (let index = 0; index < TURN_FRAMES; index += 1) {
        const image = new Image();
        image.onload = () => { if (index >= shown) shown = shown === index ? -1 : shown; ask(); };
        image.src = quidtillFile(`turn/${String(index).padStart(2, '0')}.webp`);
        frames[index] = image;
      }
    };
    const near = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { load(); near.disconnect(); } }, { rootMargin: '100% 0px' });
    near.observe(area);
    window.addEventListener('scroll', ask, { passive: true });
    window.addEventListener('resize', ask);
    ask();
    return () => { near.disconnect(); window.removeEventListener('scroll', ask); window.removeEventListener('resize', ask); window.cancelAnimationFrame(queued); };
  }, []);
  return <section className="qt-turn" ref={section} aria-label="Around the QDM700"><div className="qt-turn-view">
    <canvas ref={canvas} width={1200} height={760} aria-hidden="true" />
    <div className="qt-turn-text">{steps.map((step, index) => <div key={step.title} ref={(element) => { texts.current[index] = element; }}>
      <h2>{step.title}</h2><p>{step.text}</p>
      <img src={quidtillFile(`turn/${['00', '54', '72'][index]}.webp`)} alt="" loading="lazy" width={1200} height={760} /></div>)}</div>
  </div></section>;
}
