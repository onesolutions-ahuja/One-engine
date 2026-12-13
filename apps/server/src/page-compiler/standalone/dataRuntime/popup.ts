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

/**
 * A screen change (another page, or another tab of a MultiPage) without a white flash: the
 * old screen stays on show while the new one draws, then fades into it (theme.css sets the
 * fade). It waits until the new screen stops changing, at most a moment, so a slow load
 * never holds the till. Browsers without screen transitions, and people who ask for less
 * motion, just change screen.
 */
export function softGo(change: () => void): void {
  const page = document as Document & { startViewTransition?: (update: () => Promise<void>) => unknown };
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (typeof page.startViewTransition !== 'function' || still) {
    change();
    return;
  }
  try {
    page.startViewTransition(async () => {
      change();
      await drawn(450);
    });
  } catch {
    change();
  }
}

/** Resolves once the screen has not changed for a short while, or after \`limit\` ms. */
function drawn(limit: number): Promise<void> {
  return new Promise((resolve) => {
    let quiet = 0;
    const done = (): void => {
      watch.disconnect();
      window.clearTimeout(quiet);
      window.clearTimeout(cap);
      resolve();
    };
    const watch = new MutationObserver(() => {
      window.clearTimeout(quiet);
      quiet = window.setTimeout(done, 80);
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    quiet = window.setTimeout(done, 80);
    const cap = window.setTimeout(done, limit);
  });
}
`;
