import { useEffect, useState } from 'react';

/** A text that reads NOW() or TODAY() is drawn again every half minute; no other text is. */
function useClock(on: boolean): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setTick(tick => tick + 1), 30_000);
    return () => clearInterval(timer);
  }, [on]);
}

/** A line of text read from the design: company name, clock, a message. */
export function SmartText({ className, visible = true, text, clock = false }: {
  className?: string; visible?: boolean; text?: unknown; clock?: boolean;
}) {
  useClock(clock);
  if (!visible) return null;
  return (
    <div className={(className ?? '') + ' go-component go-text'}>
      <span>{text === null || text === undefined ? '' : String(text)}</span>
    </div>
  );
}
