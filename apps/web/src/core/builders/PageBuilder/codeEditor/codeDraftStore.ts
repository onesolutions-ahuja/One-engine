/**
 * Code typed in the Code Editor and not saved yet, kept outside the editor window (audit F5).
 * Going back to Design closes the window but keeps the text: opening Code again shows it, Save
 * (ribbon or Code) writes it. A copy is also kept in this browser so a reload does not lose it.
 */
const PREFIX = 'une:code-draft:';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const drafts = new Map<string, string>();

const storage = (): Storage | null => {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
};
export const pageDraftKey = (app: string | undefined, page: string) => 'page:' + (app ?? '') + '/' + page;
export const moduleDraftKey = (app: string | undefined, name: string) => 'module:' + (app ?? '') + '/' + name;

export function readCodeDraft(key: string, now = Date.now()): string | undefined {
  if (drafts.has(key)) return drafts.get(key);
  try {
    const raw = storage()?.getItem(PREFIX + key);
    if (!raw) return undefined;
    const value = JSON.parse(raw) as { text?: unknown; at?: unknown };
    if (typeof value.text !== 'string' || now - Number(value.at) > MAX_AGE_MS) { storage()?.removeItem(PREFIX + key); return undefined; }
    drafts.set(key, value.text);
    return value.text;
  } catch { return undefined; }
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** Kept in memory at once; copied to browser storage 1 s after typing stops (no cost per key). */
export function writeCodeDraft(key: string, text: string | undefined) {
  if (text === undefined) { clearCodeDraft(key); return; }
  drafts.set(key, text);
  const old = timers.get(key);
  if (old) clearTimeout(old);
  timers.set(key, setTimeout(() => {
    timers.delete(key);
    const latest = drafts.get(key);
    if (latest === undefined) return;
    try { storage()?.setItem(PREFIX + key, JSON.stringify({ text: latest, at: Date.now() })); } catch { /* storage full or blocked */ }
  }, 1000));
}

export function clearCodeDraft(key: string) {
  const timer = timers.get(key);
  if (timer) { clearTimeout(timer); timers.delete(key); }
  drafts.delete(key);
  try { storage()?.removeItem(PREFIX + key); } catch { /* blocked storage */ }
}

/** Unsaved code anywhere in this app (or anywhere, with no app): leaving Page Builder asks first. */
export function hasCodeDrafts(app?: string): boolean {
  const mark = app === undefined ? '' : '/';
  for (const key of drafts.keys()) {
    if (app === undefined || key.startsWith('page:' + app + mark) || key.startsWith('module:' + app + mark)) return true;
  }
  return false;
}

/** The open Code Editor's save (or null): the ribbon's one Save button saves typed code too (audit F4). */
type CodeSave = () => Promise<unknown>;
let openCodeSave: { save: CodeSave; dirty: () => boolean } | null = null;
export function registerCodeSave(save: CodeSave, dirty: () => boolean): () => void {
  const entry = { save, dirty };
  openCodeSave = entry;
  return () => { if (openCodeSave === entry) openCodeSave = null; };
}
/** The save to run first when the ribbon's Save is pressed with unsaved code, else null. */
export function pendingCodeSave(): CodeSave | null {
  return openCodeSave && openCodeSave.dirty() ? openCodeSave.save : null;
}
