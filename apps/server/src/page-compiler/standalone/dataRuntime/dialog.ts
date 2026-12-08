/**
 * data/dialog.ts of a converted app: the app's own message box and question.
 *
 * INFOSCREEN and CONFIRMSCREEN are the till's dialogs, never the browser's `alert`/`confirm`:
 * the page asks for one here, App.tsx draws it (dialog.tsx) over the screen the person is on,
 * and the answer comes back to the page that asked. A failed action is shown the same way.
 */
export const DIALOG = `/**
 * The app's own message box and question: one dialog at a time, drawn by App.tsx over the page.
 */
export type DialogKind = 'info' | 'confirm';

export type DialogRequest = { id: string; kind: DialogKind; message: string };

const requests = new Map<string, (answer: boolean) => void>();
let next = 0;

/** App.tsx draws the request; the page waits for the answer. */
export function showDialog(kind: DialogKind, message: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const id = 'dialog-' + String(++next);
    requests.set(id, resolve);
    window.dispatchEvent(new CustomEvent('app:dialog', { detail: { id, kind, message } }));
  });
}

/** App.tsx answers it: the page's promise resolves (Yes/OK true, No false). */
export function answerDialog(id: string, answer: boolean): void {
  const resolve = requests.get(id);
  if (!resolve) return;
  requests.delete(id);
  resolve(answer);
}

/** INFOSCREEN(message): the app's message box, with one OK. */
export async function showInfo(message: unknown): Promise<void> {
  await showDialog('info', String(message ?? ''));
}

/** CONFIRMSCREEN(message): the app's question; TRUE when Yes was tapped. */
export function askConfirm(message: unknown): Promise<boolean> {
  return showDialog('confirm', String(message ?? ''));
}

/** A tap that failed shows its own error, in the app's dialog. */
export function actionFailed(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (message) void showInfo(message);
}
`;
