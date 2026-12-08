/**
 * data/popup.ts of a converted app: a page opened over the one the person is on.
 *
 * SCREEN(page, popup, …) opens its page in the app's own popup, above the current screen; the
 * till keeps what it was doing. CLOSESCREEN() closes that popup only, and does nothing at all
 * when no popup is open (a button that runs it never leaves the till).
 */
export const POPUP = `/** The page opened over the current one (SCREEN(page, popup, …)), or ''. */
let open = '';

/** The page opened as a popup, as App.tsx draws it. */
export const openPopupPath = (): string => open;

/** SCREEN(page, popup, …): the page is drawn over this one, and this one keeps its state. */
export function openPopup(to: unknown): void {
  const target = String(to ?? '');
  if (!target) return;
  open = target;
  window.dispatchEvent(new CustomEvent('app:popup', { detail: { to: target } }));
}

/** CLOSESCREEN(): closes the popup, and only the popup. No popup means nothing happens. */
export function closeScreen(): void {
  if (!open) return;
  open = '';
  window.dispatchEvent(new CustomEvent('app:popup-closed'));
}
`;
