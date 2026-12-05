import type { LightningPageMetadata, PageLayoutVariant } from '../../../../metadata/Definitions/metadata';

/**
 * A copy of the page being edited, kept in this browser while it has unsaved edits (audit F1/F2).
 * A crash, a reload after a deploy or a closed tab no longer loses the work: the next time the
 * page opens, Page Builder offers to bring the edits back. Save (or undoing every edit) removes it.
 */
export type DraftBackup = {
  page: LightningPageMetadata;
  /** The saved revision the edits started from (a newer save by someone else is mentioned). */
  baseRevision: number | null;
  savedAt: number;
};

const PREFIX = 'une:page-draft-backup:';
/** Older copies are dropped: after a week the page has usually moved on. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const key = (apiName: string, variant: PageLayoutVariant, appId?: string) =>
  PREFIX + (appId ? appId + '/' : '') + apiName + '/' + variant;

const storage = (): Storage | null => {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
};

export function writeDraftBackup(page: LightningPageMetadata, baseRevision: number | null | undefined, appId?: string, now = Date.now()) {
  const store = storage();
  if (!store) return;
  const value: DraftBackup = { page, baseRevision: baseRevision ?? null, savedAt: now };
  try { store.setItem(key(page.apiName, page.layoutVariant ?? 'Desktop', appId), JSON.stringify(value)); }
  catch { /* Storage full or blocked: the in-memory edits still exist. */ }
}

export function readDraftBackup(apiName: string, variant: PageLayoutVariant, appId?: string, now = Date.now()): DraftBackup | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(key(apiName, variant, appId));
    if (!raw) return null;
    const value = JSON.parse(raw) as DraftBackup;
    if (!value?.page?.components || now - Number(value.savedAt) > MAX_AGE_MS) { store.removeItem(key(apiName, variant, appId)); return null; }
    return value;
  } catch { return null; }
}

export function clearDraftBackup(apiName: string, variant: PageLayoutVariant, appId?: string) {
  try { storage()?.removeItem(key(apiName, variant, appId)); } catch { /* blocked storage */ }
}

/** Ask once whether to bring back a copy found when a page opens. */
export function restoreMessage(backup: DraftBackup, currentRevision: number | null | undefined): string {
  const when = new Date(backup.savedAt).toLocaleString();
  const newer = backup.baseRevision !== null && currentRevision != null && currentRevision > backup.baseRevision;
  return 'Page Builder found unsaved edits to this page from ' + when + '.'
    + (newer ? ' The page has been saved since then, so restoring will replace that newer version when you Save.' : '')
    + '\n\nRestore them? (Cancel throws them away.)';
}
