/** data/screens.ts of a converted app: paired displays and guest tablets. */
export const SCREENS=`/**
 * The screens that follow this till: paired displays and a table's guest tablets.
 */
import { savedTill } from './auth';
import { step } from './actions';
import type { Where } from './records';

/** A screen following this till that shows the page (PAGEVALUE / RUNONPAGE / PAIRDISPLAY). */
const screens = (kind: 'value' | 'run' | 'list' | 'approve' | 'rename' | 'revoke', body: Where) =>
  step('/screens/' + kind, { deviceKey: savedTill(), ...body });

export const pageValue = (page: unknown, component: unknown, property: unknown, value: unknown) =>
  screens('value', { page: String(page ?? ''), component: String(component ?? ''),
    property: String(property ?? ''), value });
export const runOnPage = (page: unknown, name: unknown) =>
  screens('run', { page: String(page ?? ''), sub: String(name ?? '') });

/** A screen paired to this till (PAIRDISPLAY). */
export type PairedScreen = { id: string; name: string; pageApiName: string;
 online: boolean; lastSeenAt: string | null };

export async function listScreens(): Promise<PairedScreen[]> {
  const answer = (await screens('list', {})) as { screens?: PairedScreen[] } | undefined;
  return Array.isArray(answer?.screens) ? answer.screens : [];
}

/** PAIRDISPLAY(page): the 4 digits the other screen shows, and who is pairing it. */
export async function pairScreen(code: unknown, name: unknown, appId: unknown,
  page: unknown): Promise<void> {
  await screens('approve', { code: String(code ?? ''), name: String(name ?? ''),
    appId: String(appId ?? ''), pageApiName: String(page ?? '') });
}
export async function renameScreen(id: unknown, name: unknown): Promise<void> {
  await screens('rename', { id, name: String(name ?? '') });
}
export async function unpairScreen(id: unknown): Promise<void> {
  await screens('revoke', { id });
}

/** PAIRDISPLAY(page): the pairing box opens (pairScreens.tsx listens for this). */
export function pairDisplay(page: unknown): void {
  window.dispatchEvent(new CustomEvent('app:pair-display', { detail: { page: String(page ?? '') } }));
}

/** A record's paired tablets (PAIRGUEST): the table's own tablets, by its record. */
export async function listGuestScreens(recordId: unknown): Promise<PairedScreen[]> {
  const answer = (await screens('list', { guestRecordId: String(recordId ?? '') })) as
    { screens?: PairedScreen[] } | undefined;
  return Array.isArray(answer?.screens) ? answer.screens : [];
}

/** PAIRGUEST(App, RecordId): pair the tablet showing /display as that record's guest. */
export async function pairGuestScreen(code: unknown, name: unknown, app: unknown,
  recordId: unknown): Promise<void> {
  await screens('approve', { code: String(code ?? ''), name: String(name ?? ''),
    appId: String(app ?? ''), guestRecordId: String(recordId ?? '') });
}

/** PAIRGUEST(App, RecordId): the pairing box opens for that record (pairScreens.tsx). */
export function pairGuest(app: unknown, recordId: unknown): void {
  window.dispatchEvent(new CustomEvent('app:pair-guest', {
    detail: { app: String(app ?? ''), recordId: String(recordId ?? '') },
  }));
}
`;
