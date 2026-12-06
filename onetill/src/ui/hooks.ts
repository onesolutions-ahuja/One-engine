/** React access to OneTill's records, session and sync state: a screen redraws when they change. */
import { useSyncExternalStore } from 'react';
import { ctx, session, store, sync } from '../lib/app';

/** Redraw on any record change; returns the action context. */
export function useTill() {
  useSyncExternalStore(listener => store.subscribe(listener), store.snapshot);
  useSyncExternalStore(listener => session.subscribe(listener), () => session.state);
  return ctx;
}
export const useSyncStatus = () => useSyncExternalStore(listener => sync.subscribe(listener), () => sync.status);
