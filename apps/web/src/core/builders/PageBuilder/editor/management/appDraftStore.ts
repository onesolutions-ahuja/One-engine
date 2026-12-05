import type { LightningPageMetadata, PageLayoutVariant } from '../../../../metadata/Definitions/metadata';

/**
 * Unsaved edits of an app's pages while Page Builder edits the whole app (opened from App Manager).
 * Switching pages keeps the page's edits here instead of asking to discard them; Save / Publish
 * write every kept page together. Page Builder remounts per page, so this lives outside React.
 */
export type AppDraft = {
  page: LightningPageMetadata; saved: LightningPageMetadata;
  /** The page's undo history when it was left: coming back keeps every step (audit F11). */
  undo?: LightningPageMetadata[];
};

const drafts = new Map<string, Map<string, AppDraft>>();
const key = (apiName: string, variant: PageLayoutVariant) => apiName + '/' + variant;

export const keepAppDraft = (appId: string, page: LightningPageMetadata, saved: LightningPageMetadata,
  undo?: readonly LightningPageMetadata[]) => {
  const app = drafts.get(appId) ?? new Map<string, AppDraft>();
  const id = key(page.apiName, page.layoutVariant ?? 'Desktop');
  app.set(id, { page, saved, undo: undo ? [...undo] : app.get(id)?.undo });
  drafts.set(appId, app);
};

export const appDraftFor = (appId: string, apiName: string, variant: PageLayoutVariant): AppDraft | undefined =>
  drafts.get(appId)?.get(key(apiName, variant));

export const dropAppDraft = (appId: string, apiName: string, variant: PageLayoutVariant) => {
  drafts.get(appId)?.delete(key(apiName, variant));
};

/** Every kept page of the app except the one open in the editor. */
export const otherAppDrafts = (appId: string, open?: { apiName: string; variant: PageLayoutVariant }): AppDraft[] =>
  [...(drafts.get(appId)?.entries() ?? [])]
    .filter(([id]) => !open || id !== key(open.apiName, open.variant))
    .map(([, draft]) => draft);

export const hasAppDrafts = (appId: string) => Boolean(drafts.get(appId)?.size || deletes.get(appId)?.size);

/** App pages deleted with the red × on the page bar: only marked here. Save deletes them for good;
 * until then they can be restored, and leaving without saving keeps them. */
const deletes = new Map<string, Set<string>>();
export const markAppPageDelete = (appId: string, apiName: string) => {
  deletes.set(appId, new Set([...(deletes.get(appId) ?? []), apiName]));
};
export const restoreAppPage = (appId: string, apiName: string) => { deletes.get(appId)?.delete(apiName); };
export const pendingAppPageDeletes = (appId?: string): ReadonlySet<string> => (appId && deletes.get(appId)) || new Set();
export const clearAppPageDelete = (appId: string, apiName: string) => { deletes.get(appId)?.delete(apiName); };

/** Restore of an app version: every kept edit and pending delete of the app is dropped. */
export const forgetAppDrafts = (appId: string) => { drafts.delete(appId); deletes.delete(appId); };
