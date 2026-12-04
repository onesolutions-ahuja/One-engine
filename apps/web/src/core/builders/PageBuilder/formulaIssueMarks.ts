import { checkPageFormulas } from '../../../../../server/src/page-compiler/code/checkPageFormulas';

/**
 * Components whose formulas have errors (unknown function, wrong argument count, bad field,
 * does not convert): marked red on the canvas, like a broken page link. Save keeps them;
 * Publish refuses them. The check runs again only when a component's properties change
 * (moving or resizing keeps the same properties object), so dragging stays fast.
 */
type Component = { id: string; label?: string; properties: Readonly<Record<string, unknown>> };
type Page = { apiName: string; components: readonly Component[] };

const propertyIds = new WeakMap<object, number>();
let nextPropertyId = 1;
const propertyId = (value: object) => {
  let id = propertyIds.get(value);
  if (!id) { id = nextPropertyId++; propertyIds.set(value, id); }
  return id;
};
let last: { key: string; objects: unknown; marks: Map<string, string> } | null = null;

export function formulaIssueIds(page: Page, objects: readonly unknown[]): Map<string, string> {
  const key = page.apiName + '|' + page.components.map(item => item.id + ':' + propertyId(item.properties)).join(',');
  if (last && last.key === key && last.objects === objects) return last.marks;
  const marks = new Map<string, string>();
  try {
    for (const issue of checkPageFormulas(page as never, objects as never)) {
      if (!issue.componentId) continue;
      const text = issue.where + ': ' + issue.error;
      marks.set(issue.componentId, marks.has(issue.componentId) ? marks.get(issue.componentId) + '\n' + text : text);
    }
  } catch {
    // The check must never stop the canvas from drawing.
  }
  last = { key, objects, marks };
  return marks;
}

/** Broken links and formula errors together (one red mark, every message in the tooltip). */
export function mergeMarks(...maps: ReadonlyArray<ReadonlyMap<string, string>>): Map<string, string> {
  const merged = new Map<string, string>();
  for (const map of maps) for (const [id, text] of map)
    merged.set(id, merged.has(id) ? merged.get(id) + '\n' + text : text);
  return merged;
}
