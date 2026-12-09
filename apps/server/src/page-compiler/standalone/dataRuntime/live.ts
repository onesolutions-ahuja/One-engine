/** data/live.ts of a converted app: the live stream of saves made elsewhere, and the clock. */
export const LIVE=`/**
 * Saves made elsewhere, as the server streams them: which Object, which records.
 */
import { useEffect, useState } from 'react';
import { base, forgetToken, signedIn } from './auth';

/** A save the server reports: which Object changed, and how. */
/** A save somewhere: which Object, which rows, and the window that made it (when known). */
export type LiveChange = { object: string; ids: string[]; count: number; operation: string; client?: string };
export type LiveEvent = { kind: 'change'; change: LiveChange } | { kind: 'resync' };

const listeners = new Set<(event: LiveEvent) => void>();
let streaming = false;
const pause = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });

function tell(event: LiveEvent): void {
  for (const listener of listeners) {
    try { listener(event); } catch { /* one page's failure is not the others' */ }
  }
}

/** One line of the event stream: its event name and its data. */
const eventOf = (block: string): { name: string; data: string } => {
  let name = '', data = '';
  for (const line of block.split('\\n')) {
    if (line.startsWith('event:')) name = line.slice(6).trim();
    else if (line.startsWith('data:')) data += line.slice(5).trim();
  }
  return { name, data };
};

/** Read the stream the server sends: a save somewhere, or 'resync' (read everything again). */
async function pump(body: ReadableStream<Uint8Array>): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) { try { reader.releaseLock(); } catch { /* already closed */ } return; }
    buffer += decoder.decode(chunk.value, { stream: true });
    let end = buffer.indexOf('\\n\\n');
    while (end >= 0) {
      const event = eventOf(buffer.slice(0, end));
      buffer = buffer.slice(end + 2);
      if (event.name === 'change' && event.data) {
        try {
          const change = JSON.parse(event.data) as LiveChange;
          if (change && typeof change.object === 'string') tell({ kind: 'change', change });
        } catch { /* not a change this app can use */ }
      } else if (event.name === 'resync') tell({ kind: 'resync' });
      end = buffer.indexOf('\\n\\n');
    }
  }
}

/** One stream per window; it reconnects by itself and resyncs after a gap. */
function startStream(): void {
  if (streaming) return;
  streaming = true;
  void (async () => {
    let failures = 0, wasOpen = false;
    for (;;) {
      try {
        const response = await fetch(base + '/live-changes', {
          credentials: 'include',
          headers: { Accept: 'text/event-stream', Authorization: 'Bearer ' + await signedIn() },
        });
        // A token that ran out is refreshed, then the stream asks again.
        if (response.status === 401) { forgetToken(); continue; }
        if (!response.ok || !response.body) throw new Error('Live changes unavailable');
        failures = 0;
        // The stream was down: anything may have been saved meanwhile.
        if (wasOpen) tell({ kind: 'resync' });
        wasOpen = true;
        await pump(response.body);
        tell({ kind: 'resync' });
      } catch (error) {
        // No session in this browser: the app is signing in, not waiting for changes.
        if (error instanceof Error && error.message === 'Sign in to open this app') return;
      }
      failures = Math.min(failures + 1, 5);
      await pause(500 * Math.pow(2, failures - 1));
    }
  })();
}

/** Listen for saves; returns the function that stops listening. */
export function subscribeLive(listener: (event: LiveEvent) => void): () => void {
  listeners.add(listener);
  startStream();
  return () => { listeners.delete(listener); };
}

/**
 * Draw again every \`ms\`: what a page shows from NOW() (every second) or TODAY() (every minute)
 * changes by itself. Returns how many times it has ticked, for a memo to depend on.
 */
export function useClockTick(ms: number): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), ms);
    return () => window.clearInterval(timer);
  }, [ms]);
  return tick;
}
`;
